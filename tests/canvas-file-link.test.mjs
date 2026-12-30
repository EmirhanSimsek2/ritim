import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { LINK_TTL_MS, MAX_ORIGINAL_BYTES } from '../worker/canvas-file-link.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';

const ORIGIN = 'https://ritim.test';
const CANVAS = 'https://canvas.example.edu';
const STORAGE = 'https://files.storage.example.net';
const TOKEN = 'canvas-secret-token-9876543210';
const VERIFIER = 'super-secret-verifier-abc123xyz';
const BYTES = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 31) % 256);

const json = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

const meta = (id, extra = {}) => ({
  id,
  display_name: 'Çalışma (1).pdf',
  'content-type': 'application/pdf',
  size: BYTES.byteLength,
  updated_at: '2026-12-24T19:41:00Z',
  url: `${CANVAS}/files/${id}/download?download_frd=1&verifier=${VERIFIER}`,
  ...extra,
});

/** Canvas with one file: metadata from the API, bytes from a storage host behind a redirect. */
async function setup(t, { file = {}, storage, scopes = ['mcp-read'], canvasToken = TOKEN } = {}) {
  const d1 = sqliteD1();
  const calls = [];
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  t.after(() => {
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
    d1.close();
  });
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    calls.push({ url, init });
    const api = /^\/api\/v1\/(?:courses\/\d+\/)?files\/(\d+)$/.exec(url.pathname);
    if (api) return json(meta(Number(api[1]), file));
    if (/^\/files\/\d+\/download$/.test(url.pathname))
      return new Response(null, { status: 302, headers: { location: `${STORAGE}/blob?signature=xyz` } });
    if (url.origin === STORAGE)
      return storage?.() ?? new Response(BYTES, { headers: { 'content-type': 'application/pdf' } });
    return new Response('not found', { status: 404 });
  };
  const deviceToken = 'd'.repeat(64);
  await d1.DB.prepare('INSERT INTO device_tokens(id,name,token_hash,created_at,scopes) VALUES(?,?,?,?,?)')
    .bind('dev-1', 'Claude', await digest(deviceToken), Date.now(), scopes.join(','))
    .run();
  const env = {
    DB: d1.DB,
    LOGIN_KEY_HASH: 'a'.repeat(64),
    ASSETS: { fetch: async () => new Response('asset') },
    CANVAS_BASE_URL: CANVAS,
    ...(canvasToken ? { CANVAS_TOKEN: canvasToken } : {}),
  };
  const rpc = async (method, params) => {
    const res = await worker.fetch(
      new Request(`${ORIGIN}/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${deviceToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
      env,
    );
    return res.json();
  };
  const link = async (args = { fileId: 5001, courseId: 42 }) => {
    const { result } = await rpc('tools/call', { name: 'get_canvas_file_link', arguments: args });
    const text = result.content[0].text;
    return { isError: result.isError, text, data: result.isError ? null : JSON.parse(text) };
  };
  const open = (url, init) => worker.fetch(new Request(url, init), env);
  return { env, calls, rpc, link, open };
}

const assertNoSecrets = (text) => {
  assert.ok(!text.includes(TOKEN), 'the Canvas token must never leave the Worker');
  assert.ok(!text.includes(VERIFIER), 'the Canvas download verifier must never leave the Worker');
};

test('get_canvas_file_link: the link returns the original bytes without any login', async (t) => {
  const { calls, link, open } = await setup(t);
  const { text, data } = await link();
  assertNoSecrets(text);
  assert.equal(data.name, 'Çalışma (1).pdf');
  assert.equal(data.sizeBytes, BYTES.byteLength);
  assert.equal(data.expiresInSeconds, 300);
  assert.match(data.url, /^https:\/\/ritim\.test\/api\/canvas-file\/\d{13}-5001-42-[a-f0-9]{64}$/);
  assert.equal(calls.length, 1, 'making a link only reads the metadata');

  const res = await open(data.url);
  assert.equal(res.status, 200);
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), BYTES);
  assert.equal(res.headers.get('content-type'), 'application/octet-stream');
  assert.equal(res.headers.get('cache-control'), 'no-store, private');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(res.headers.get('content-security-policy'), /sandbox/);
  assert.equal(
    res.headers.get('content-disposition'),
    `attachment; filename*=UTF-8''${encodeURIComponent('Çalışma _1_.pdf')}`,
  );
  assertNoSecrets(JSON.stringify([...res.headers]));

  for (const { url, init } of calls) {
    assert.equal(init.method, 'GET', 'Canvas is only ever read');
    if (init.headers?.Authorization) assert.equal(url.origin, CANVAS, 'the token goes to Canvas only');
  }
  assert.ok(calls.some(({ url }) => url.pathname === '/api/v1/courses/42/files/5001'));
});

test('get_canvas_file_link: works without a course and for types that cannot be read as text', async (t) => {
  const { calls, link, open } = await setup(t, {
    file: { display_name: 'lab.zip', 'content-type': 'application/zip' },
  });
  const { data } = await link({ fileId: 7 });
  assert.equal(data.courseId, null);
  assert.equal((await open(data.url)).status, 200);
  assert.ok(calls.some(({ url }) => url.pathname === '/api/v1/files/7'));
});

test('canvas file link: expires, and opens no other file, course or time', async (t) => {
  const { calls, link, open } = await setup(t);
  const { data } = await link();
  const [, expires, signature] = /canvas-file\/(\d+)-5001-42-([a-f0-9]+)$/.exec(data.url);
  const base = `${ORIGIN}/api/canvas-file/`;
  const before = calls.length;
  for (const bad of [
    `${expires}-5002-42-${signature}`,
    `${expires}-5001-43-${signature}`,
    `${Number(expires) + 1}-5001-42-${signature}`,
    `${expires}-5001-42-${'0'.repeat(64)}`,
    `${expires}-5001-42-${signature.slice(1)}`,
    `${expires}-5001-42`,
    '',
  ]) {
    const res = await open(base + bad);
    assert.equal(res.status, 404, bad);
    assert.equal((await res.json()).code, 'not_found');
  }
  const issuedAt = Number(expires) - LINK_TTL_MS;
  Date.now = () => issuedAt + LINK_TTL_MS - 1;
  assert.equal((await open(data.url)).status, 200, 'valid until the last moment');
  const afterValid = calls.length;
  Date.now = () => issuedAt + LINK_TTL_MS;
  assert.equal((await open(data.url)).status, 404, 'then it is over');
  assert.equal(calls.length, afterValid, 'a refused link never reaches Canvas');
  assert.ok(afterValid > before);
});

test('canvas file link: GET only; a new or missing Canvas token ends open links', async (t) => {
  const { env, link, open } = await setup(t);
  const { data } = await link();
  assert.equal((await open(data.url, { method: 'POST' })).status, 405);
  assert.equal((await open(data.url, { method: 'HEAD' })).status, 405);
  env.CANVAS_TOKEN = 'another-token';
  assert.equal((await open(data.url)).status, 404);
  delete env.CANVAS_TOKEN;
  assert.equal((await open(data.url)).status, 404);
});

test('get_canvas_file_link: refuses locked, hidden and oversized files, and needs mcp-read', async (t) => {
  await t.test('locked', async (t) => {
    const { link } = await setup(t, { file: { locked_for_user: true, lock_explanation: '<p>Haftaya açılacak</p>' } });
    const { isError, text } = await link();
    assert.equal(isError, true);
    assert.match(text, /kilitli: Haftaya açılacak/);
  });
  await t.test('hidden', async (t) => {
    const { link } = await setup(t, { file: { hidden_for_user: true } });
    assert.equal((await link()).isError, true);
  });
  await t.test('too large', async (t) => {
    const { link } = await setup(t, { file: { size: MAX_ORIGINAL_BYTES + 1 } });
    assert.match((await link()).text, /çok büyük/);
  });
  await t.test('not connected', async (t) => {
    const { link } = await setup(t, { canvasToken: null });
    assert.match((await link()).text, /Canvas bağlı değil/);
  });
  await t.test('scope', async (t) => {
    const { rpc } = await setup(t, { scopes: ['mcp-append'] });
    const names = (await rpc('tools/list')).result.tools.map((tool) => tool.name);
    assert.ok(!names.includes('get_canvas_file_link'));
    const denied = await rpc('tools/call', { name: 'get_canvas_file_link', arguments: { fileId: 1 } });
    assert.equal(denied.error.code, -32003);
  });
});

test('canvas file link: a Canvas failure or a login page is an error, never a broken file', async (t) => {
  const answers = [
    () => new Response('<html>login</html>', { headers: { 'content-type': 'text/html; charset=utf-8' } }),
    () => new Response(`denied ${VERIFIER}`, { status: 500 }),
  ];
  for (const storage of answers) {
    await t.test(async (t) => {
      const { link, open } = await setup(t, { storage });
      const { data } = await link();
      const res = await open(data.url);
      assert.equal(res.status, 502);
      const body = await res.text();
      assertNoSecrets(body);
      assert.equal(JSON.parse(body).code, 'server_unavailable');
    });
  }
});
