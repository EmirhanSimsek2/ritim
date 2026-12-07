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
    assert.match(await getAuth.text(), /Claude iOS/);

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
