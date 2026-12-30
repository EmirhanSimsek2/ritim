import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { toBase64Url } from '../worker/web-push-crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';

const ORIGIN = 'https://ritim.test';

async function sha256B64Url(str) {
  const buf = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)));
  return toBase64Url(buf);
}

test('OAuth 2.1 + PKCE + DCR: claude.ai Custom Connector tam akışı, yanlış PKCE reddi ve /mcp erişimi', async () => {
  const { DB, close } = sqliteD1();
  try {
    const loginKey = 'f'.repeat(40);
    const env = {
      DB,
      LOGIN_KEY_HASH: await digest(loginKey),
      ASSETS: { fetch: async () => new Response('ok') },
    };

    // 1) Discovery belgeleri
    const prm = await (await worker.fetch(new Request(`${ORIGIN}/.well-known/oauth-protected-resource`), env)).json();
    assert.equal(prm.resource, `${ORIGIN}/mcp`);
    const asm = await (await worker.fetch(new Request(`${ORIGIN}/.well-known/oauth-authorization-server`), env)).json();
    assert.equal(asm.token_endpoint, `${ORIGIN}/oauth/token`);
    assert.deepEqual(asm.code_challenge_methods_supported, ['S256']);

    // 2) Dynamic Client Registration (geçersiz http redirect reddedilir, https kabul edilir)
    const badReg = await worker.fetch(
      new Request(`${ORIGIN}/oauth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ client_name: 'Bad', redirect_uris: ['http://evil.example/cb'] }),
      }),
      env,
    );
    assert.equal(badReg.status, 400);

    const regRes = await worker.fetch(
      new Request(`${ORIGIN}/oauth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Claude iOS',
          redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
        }),
      }),
      env,
    );
    assert.equal(regRes.status, 201);
    const client = await regRes.json();
    assert.ok(client.client_id.startsWith('mcp_'));

    // 3) Authorize GET onay sayfası döner
    const verifier = 'v'.repeat(48);
    const challenge = await sha256B64Url(verifier);
    const authUrl = `${ORIGIN}/oauth/authorize?client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('https://claude.ai/api/mcp/auth_callback')}&response_type=code&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256&scope=mcp-read+mcp-append&state=xyz`;
    const getAuth = await worker.fetch(new Request(authUrl), env);
    assert.equal(getAuth.status, 200);
    const consentHtml = await getAuth.text();
    assert.match(consentHtml, /Claude iOS/);
    assert.match(consentHtml, /hafta kayıtlarını, ders notunu ve planlanan konuları değiştirebilir/);
    assert.match(consentHtml, /Silme kapalıdır/);
    assert.doesNotMatch(consentHtml, /allow_delete/);
    const readOnlyHtml = await (
      await worker.fetch(new Request(authUrl.replace('mcp-read+mcp-append', 'mcp-read')), env)
    ).text();
    assert.match(readOnlyHtml, /kayıt ekleyemez ve değiştiremez/);
    assert.doesNotMatch(readOnlyHtml, /planlanan konuları değiştirebilir/);

    // 4) Authorize POST (kişisel anahtarla onay -> 302 redirect + tek kullanımlık code)
    const form = new FormData();
    form.set('client_id', client.client_id);
    form.set('redirect_uri', 'https://claude.ai/api/mcp/auth_callback');
    form.set('code_challenge', challenge);
    form.set('state', 'xyz');
    form.set('scope', 'mcp-read mcp-append');
    form.set('decision', 'approve');
    form.set('login_key', loginKey);

    const postAuth = await worker.fetch(
      new Request(`${ORIGIN}/oauth/authorize`, { method: 'POST', body: form }),
      env,
    );
    assert.equal(postAuth.status, 302);
    const loc = new URL(postAuth.headers.get('location'));
    assert.equal(loc.searchParams.get('state'), 'xyz');
    const code = loc.searchParams.get('code');
    assert.ok(code && code.length === 64);

    // 5) Yanlış PKCE verifier reddedilir ve kod tüketilir -> yeni kod alıp doğru verifier ile token al
    const badTok = await worker.fetch(
      new Request(`${ORIGIN}/oauth/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          code_verifier: 'wrong-verifier',
          redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
          client_id: client.client_id,
        }),
      }),
      env,
    );
    assert.equal(badTok.status, 400);

    // Yeni kod al
    const form2 = new FormData();
    form2.set('client_id', client.client_id);
    form2.set('redirect_uri', 'https://claude.ai/api/mcp/auth_callback');
    form2.set('code_challenge', challenge);
    form2.set('state', 'abc');
    form2.set('scope', 'mcp-read mcp-append');
    form2.set('decision', 'approve');
    form2.set('login_key', loginKey);
    const postAuth2 = await worker.fetch(
      new Request(`${ORIGIN}/oauth/authorize`, { method: 'POST', body: form2 }),
      env,
    );
    const code2 = new URL(postAuth2.headers.get('location')).searchParams.get('code');

    const tokRes = await worker.fetch(
      new Request(`${ORIGIN}/oauth/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: code2,
          code_verifier: verifier,
          redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
          client_id: client.client_id,
        }),
      }),
      env,
    );
    assert.equal(tokRes.status, 200);
    const tokJson = await tokRes.json();
    assert.ok(tokJson.access_token);

    // Aynı kod ikinci kez kullanılamaz
    const replay = await worker.fetch(
      new Request(`${ORIGIN}/oauth/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: code2,
          code_verifier: verifier,
          redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
          client_id: client.client_id,
        }),
      }),
      env,
    );
    assert.equal(replay.status, 400);

    // 6) OAuth access token ile /mcp üzerinden get_overview çalışır
    const mcpRes = await worker.fetch(
      new Request(`${ORIGIN}/mcp`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${tokJson.access_token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'get_overview', arguments: {} },
        }),
      }),
      env,
    );
    assert.equal(mcpRes.status, 200);
    const mcpJson = await mcpRes.json();
    assert.equal(mcpJson.result.isError, false);
  } finally {
    close();
  }
});

test('OAuth mcp-delete: keşif belgeleri listeler, onay kutusu varsayılan işaretli değildir, işaretlenmezse verilmez', async () => {
  const { DB, close } = sqliteD1();
  try {
    const loginKey = 'g'.repeat(40);
    const env = { DB, LOGIN_KEY_HASH: await digest(loginKey), ASSETS: { fetch: async () => new Response('ok') } };
    const prm = await (await worker.fetch(new Request(`${ORIGIN}/.well-known/oauth-protected-resource`), env)).json();
    assert.deepEqual(prm.scopes_supported, ['mcp-read', 'mcp-append', 'mcp-delete']);
    const asm = await (await worker.fetch(new Request(`${ORIGIN}/.well-known/oauth-authorization-server`), env)).json();
    assert.deepEqual(asm.scopes_supported, ['mcp-read', 'mcp-append', 'mcp-delete']);

    const client = await (
      await worker.fetch(
        new Request(`${ORIGIN}/oauth/register`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }),
        }),
        env,
      )
    ).json();
    const verifier = 'w'.repeat(48);
    const challenge = await sha256B64Url(verifier);

    // GET ekranı mcp-delete istendiğinde işaretlenmemiş kutu gösterir ve eski yanlış cümleyi içermez
    const getAuth = await worker.fetch(
      new Request(
        `${ORIGIN}/oauth/authorize?client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('https://claude.ai/api/mcp/auth_callback')}&response_type=code&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256&scope=mcp-read+mcp-append+mcp-delete&state=s1`,
      ),
      env,
    );
    const html = await getAuth.text();
    assert.match(html, /type="checkbox" name="allow_delete" value="1">/);
    assert.doesNotMatch(html, /name="allow_delete"[^>]*checked/);
    assert.doesNotMatch(html, /Silme ve geçmiş tarih değiştirme hiçbir zaman açık değildir/);
    assert.match(html, /planlanan konuları değiştirebilir/);

    async function exchange(extraFields) {
      const form = new FormData();
      form.set('client_id', client.client_id);
      form.set('redirect_uri', 'https://claude.ai/api/mcp/auth_callback');
      form.set('code_challenge', challenge);
      form.set('state', 's1');
      form.set('scope', 'mcp-read mcp-append mcp-delete');
      form.set('decision', 'approve');
      form.set('login_key', loginKey);
      for (const [k, v] of Object.entries(extraFields)) form.set(k, v);
      const res = await worker.fetch(new Request(`${ORIGIN}/oauth/authorize`, { method: 'POST', body: form }), env);
      const code = new URL(res.headers.get('location')).searchParams.get('code');
      const tok = await (
        await worker.fetch(
          new Request(`${ORIGIN}/oauth/token`, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              grant_type: 'authorization_code',
              code,
              code_verifier: verifier,
              redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
              client_id: client.client_id,
            }),
          }),
          env,
        )
      ).json();
      return tok;
    }

    // Kutu işaretli değilse client scope içinde mcp-delete gönderse bile tokena verilmez
    const withoutDelete = await exchange({});
    assert.equal(withoutDelete.scope, 'mcp-read mcp-append');
    const listWithout = await (
      await worker.fetch(
        new Request(`${ORIGIN}/mcp`, {
          method: 'POST',
          headers: { authorization: `Bearer ${withoutDelete.access_token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        }),
        env,
      )
    ).json();
    assert.ok(!listWithout.result.tools.some((t) => t.name === 'delete_syllabus_item'));

    // Kutu işaretlenirse mcp-delete verilir
    const withDelete = await exchange({ allow_delete: '1' });
    assert.equal(withDelete.scope, 'mcp-read mcp-append mcp-delete');
    const listWith = await (
      await worker.fetch(
        new Request(`${ORIGIN}/mcp`, {
          method: 'POST',
          headers: { authorization: `Bearer ${withDelete.access_token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
        }),
        env,
      )
    ).json();
    assert.ok(listWith.result.tools.some((t) => t.name === 'delete_syllabus_item'));
  } finally {
    close();
  }
});

test('OAuth consent page: its CSP lets the browser follow the redirect to this client only', async () => {
  const { DB, close } = sqliteD1();
  try {
    const env = { DB, LOGIN_KEY_HASH: 'a'.repeat(64), ASSETS: { fetch: async () => new Response('ok') } };
    const formAction = async (redirectUri) => {
      const reg = await worker.fetch(
        new Request(`${ORIGIN}/oauth/register`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ client_name: 'Client', redirect_uris: [redirectUri] }),
        }),
        env,
      );
      const { client_id } = await reg.json();
      const query = new URLSearchParams({
        client_id,
        redirect_uri: redirectUri,
        response_type: 'code',
        code_challenge: await sha256B64Url('v'.repeat(48)),
        code_challenge_method: 'S256',
      });
      const res = await worker.fetch(new Request(`${ORIGIN}/oauth/authorize?${query}`), env);
      assert.equal(res.status, 200);
      const directives = res.headers.get('content-security-policy').split('; ');
      assert.equal(directives.length, 4, 'no directive can be added through the address');
      return directives.find((d) => d.startsWith('form-action'));
    };
    assert.equal(await formAction('https://claude.ai/api/mcp/auth_callback'), "form-action 'self' https://claude.ai");
    assert.equal(await formAction('http://localhost:6274/cb'), "form-action 'self' http://localhost:6274");
    assert.equal(await formAction('https://evil.example;script-src/cb'), "form-action 'self'");
  } finally {
    close();
  }
});
