import { digest, randomHex } from './crypto.ts';
import type { DeviceScope } from './devices.ts';
import type { McpAuthInfo, McpEnv } from './mcp.ts';
import { toBase64Url } from './web-push-crypto.ts';
import { readJsonObject } from './http.ts';

// v3 Faz 7: Tek kullanıcılı Ritim Worker için standart OAuth 2.1 + PKCE (S256) + DCR.
// claude.ai (Web/iPhone/iPad) Custom Connectors Remote MCP bağlantısını destekler.

export interface OAuthEnv extends McpEnv {
  LOGIN_KEY_HASH: string;
}

const ALLOWED_OAUTH_SCOPES = new Set<DeviceScope>(['mcp-read', 'mcp-append', 'mcp-delete']);
const MAX_CLIENTS = 30;
// Kayıt olup bir saat içinde token almamış istemci terk edilmiş sayılır ve yeni kayıtta temizlenir;
// kimliksiz DCR böylece 30'luk sınırı kalıcı olarak dolduramaz.
const STALE_CLIENT_MS = 60 * 60_000;
const REGISTER_WINDOW_MS = 60 * 60_000;
const MAX_REGISTER_PER_IP = 10;
const CODE_TTL_MS = 5 * 60_000;
const TOKEN_TTL_MS = 30 * 86400_000;
const OAUTH_BEARER_RE = /^Bearer ([a-f0-9]{64})$/;
// SHA-256 özetinin base64url hâli tam 43 karakterdir; doğrulayıcı ile karşılaştırma bunun dışında hep başarısız olur.
const PKCE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
const LOGIN_WINDOW_MS = 15 * 60_000;
const MAX_FAILED_LOGIN = 10;

const MAX_REGISTER_BYTES = 16_000;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
};

function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...CORS_HEADERS,
    },
  });
}

/**
 * CSP sources the consent form may end up at. Chromium applies `form-action` to the redirect after the POST too, so
 * with 'self' alone the browser silently drops the way back to the client. Registration is open to anyone and a URL
 * host may hold `;`, so only a plain host is ever written into the header.
 */
function consentFormTargets(redirectUri: string): string {
  const { origin } = new URL(redirectUri);
  return /^https?:\/\/[a-z0-9.-]+(?::\d+)?$/.test(origin) ? `'self' ${origin}` : "'self'";
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function equalConst(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function isAllowedRedirectUri(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:') return true;
    if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function parseRequestedOAuthScopes(raw: string | null | undefined): DeviceScope[] {
  const parts = (raw ?? '')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s): s is DeviceScope => ALLOWED_OAUTH_SCOPES.has(s as DeviceScope));
  return parts.length ? Array.from(new Set(parts)) : ['mcp-read'];
}

async function pkceS256(verifier: string): Promise<string> {
  const hash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  );
  return toBase64Url(hash);
}

/** `/mcp` isteklerinde OAuth 2.1 access token doğrulayıcısı. */
export async function authenticateOAuthToken(
  request: Request,
  env: McpEnv,
): Promise<McpAuthInfo | null> {
  const m = OAUTH_BEARER_RE.exec(request.headers.get('authorization') ?? '');
  if (!m) return null;
  const row = await env.DB.prepare(
    'SELECT scopes,expires_at FROM oauth_tokens WHERE token_hash=?',
  )
    .bind(await digest(m[1]))
    .first<{ scopes: string; expires_at: number }>();
  if (!row || row.expires_at <= Date.now()) return null;
  const scopes = parseRequestedOAuthScopes(row.scopes);
  return { scopes };
}

export async function mcpOAuthRequest(
  request: Request,
  path: string,
  env: OAuthEnv,
  isSignedIn: () => Promise<boolean>,
): Promise<Response | null> {
  const url = new URL(request.url);
  const origin = url.origin;

  if (
    request.method === 'OPTIONS' &&
    (path.startsWith('/.well-known/oauth-') || path.startsWith('/oauth/'))
  ) {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  // RFC 9728 — Protected Resource Metadata
  if (path === '/.well-known/oauth-protected-resource' && request.method === 'GET') {
    return json({
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      scopes_supported: ['mcp-read', 'mcp-append', 'mcp-delete'],
      bearer_methods_supported: ['header'],
    });
  }

  // RFC 8414 — Authorization Server Metadata
  if (path === '/.well-known/oauth-authorization-server' && request.method === 'GET') {
    return json({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['mcp-read', 'mcp-append', 'mcp-delete'],
    });
  }

  // RFC 7591 — Dynamic Client Registration
  if (path === '/oauth/register' && request.method === 'POST') {
    // Open to anyone (RFC 7591), so the body is capped before it is parsed.
    const raw = await readJsonObject(request, MAX_REGISTER_BYTES);
    if (!raw) return json({ error: 'invalid_client_metadata' }, 400);
    const body = raw as { client_name?: unknown; redirect_uris?: unknown };
    const uris = Array.isArray(body.redirect_uris)
      ? body.redirect_uris.filter((u): u is string => typeof u === 'string' && isAllowedRedirectUri(u))
      : [];
    if (uris.length === 0 || uris.length > 10) {
      return json({ error: 'invalid_redirect_uri', error_description: 'En az bir geçerli https/localhost redirect_uri gerekli.' }, 400);
    }
    const clientName =
      typeof body.client_name === 'string' && body.client_name.trim()
        ? body.client_name.trim().slice(0, 80)
        : 'MCP Client';
    const clientId = `mcp_${randomHex(16)}`;
    const now = Date.now();
    const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
    const bucket = await digest(`oauth-register:${ip}:${Math.floor(now / REGISTER_WINDOW_MS)}`);
    const attempt = await env.DB.prepare(
      'INSERT INTO login_attempts(bucket,attempts,expires_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts',
    )
      .bind(bucket, now + REGISTER_WINDOW_MS * 2)
      .first<{ attempts: number }>();
    if ((attempt?.attempts ?? 99) > MAX_REGISTER_PER_IP) {
      return json({ error: 'slow_down', error_description: 'Çok sayıda kayıt denemesi. Bir saat sonra tekrar dene.' }, 429);
    }
    const [, , res] = await env.DB.batch([
      env.DB.prepare('DELETE FROM oauth_codes WHERE expires_at<=?').bind(now),
      env.DB.prepare(
        'DELETE FROM oauth_clients WHERE created_at<? AND client_id NOT IN (SELECT client_id FROM oauth_tokens WHERE expires_at>?) AND client_id NOT IN (SELECT client_id FROM oauth_codes)',
      ).bind(now - STALE_CLIENT_MS, now),
      env.DB.prepare(
        'INSERT INTO oauth_clients(client_id,client_name,redirect_uris,created_at) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM oauth_clients)<?',
      ).bind(clientId, clientName, JSON.stringify(uris), now, MAX_CLIENTS),
    ]);
    if (!res.meta.changes) {
      return json({ error: 'server_error', error_description: 'Kayıtlı istemci sınırına ulaşıldı.' }, 429);
    }
    return json(
      {
        client_id: clientId,
        client_name: clientName,
        redirect_uris: uris,
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code'],
        response_types: ['code'],
      },
      201,
    );
  }

  // OAuth 2.1 Authorization Endpoint (GET: onay ekranı, POST: onay + tek kullanımlık kod)
  if (path === '/oauth/authorize') {
    if (request.method === 'GET') {
      const clientId = url.searchParams.get('client_id') ?? '';
      const redirectUri = url.searchParams.get('redirect_uri') ?? '';
      const responseType = url.searchParams.get('response_type') ?? '';
      const codeChallenge = url.searchParams.get('code_challenge') ?? '';
      const method = url.searchParams.get('code_challenge_method') ?? '';
      const state = url.searchParams.get('state') ?? '';
      const requestedScopes = parseRequestedOAuthScopes(url.searchParams.get('scope'));
      const deleteRequested = requestedScopes.includes('mcp-delete');
      const filteredBase = requestedScopes.filter((s) => s !== 'mcp-delete');
      const baseScopes: DeviceScope[] = filteredBase.length ? filteredBase : ['mcp-read'];
      const hasAppend = baseScopes.includes('mcp-append');
      const scopeNotice = [
        hasAppend
          ? 'Bu bağlantı yeni kayıt ekleyebilir ve ders izlencesindeki hafta kayıtlarını, ders notunu ve planlanan konuları değiştirebilir. Günlük plan bloklarını da düzenleyebilir. Diğer mevcut kayıtların üzerine yazamaz.'
          : 'Bu bağlantı kayıt ekleyemez ve değiştiremez.',
        deleteRequested
          ? 'İstemci ek olarak ders izlencesi ve plan bloğu silme izni (<code>mcp-delete</code>) de istiyor. Kutuyu işaretlemezsen silme kapalı kalır.'
          : 'Silme kapalıdır.',
      ].join(' ');

      if (responseType !== 'code' || method !== 'S256' || !PKCE_CHALLENGE_RE.test(codeChallenge)) {
        return json({ error: 'invalid_request', error_description: 'PKCE S256 ve response_type=code zorunludur.' }, 400);
      }
      const client = await env.DB.prepare(
        'SELECT client_name,redirect_uris FROM oauth_clients WHERE client_id=?',
      )
        .bind(clientId)
        .first<{ client_name: string; redirect_uris: string }>();
      if (!client) return json({ error: 'invalid_client' }, 400);
      const allowedUris = JSON.parse(client.redirect_uris) as string[];
      if (!allowedUris.includes(redirectUri)) return json({ error: 'invalid_redirect_uri' }, 400);

      const signed = await isSignedIn();
      const html = `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ritim · MCP İzni</title>
<style>body{font-family:system-ui,sans-serif;background:#121212;color:#f1f1f1;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px}
.card{box-sizing:border-box;max-width:420px;width:100%;background:#1e1e1e;border:1px solid #333;border-radius:14px;padding:22px}
h1{font-size:18px;margin:0 0 8px}p{font-size:13px;color:#b5b5b5;line-height:1.5}
label{display:block;font-size:13px;margin:12px 0 6px}input[type=password]{width:100%;padding:10px;border-radius:8px;border:1px solid #444;background:#121212;color:#fff;box-sizing:border-box}
label.check{display:flex;align-items:flex-start;gap:8px;cursor:pointer;margin:12px 0;color:#f1f1f1}
label.check input{margin-top:3px;flex:none}
.btns{display:flex;gap:8px;margin-top:16px}button{flex:1;padding:10px;border-radius:8px;border:0;font-weight:600;cursor:pointer}
.ok{background:#f1f1f1;color:#111}.no{background:#2d2d2d;color:#eee}</style></head><body>
<form class="card" method="POST" action="/oauth/authorize">
<h1>Ritim MCP Bağlantı Onayı</h1>
<p><strong>${escapeHtml(client.client_name)}</strong> hesabına şu yetkilerle bağlanmak istiyor: <code>${escapeHtml(baseScopes.join(', '))}</code>.</p>
<p>Onaylarsan erişim kodu <strong>${escapeHtml(new URL(redirectUri).host)}</strong> adresine gönderilecek. Bu adresi tanımıyorsan reddet.</p>
<p>${scopeNotice}</p>
<input type="hidden" name="client_id" value="${escapeHtml(clientId)}">
<input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}">
<input type="hidden" name="code_challenge" value="${escapeHtml(codeChallenge)}">
<input type="hidden" name="state" value="${escapeHtml(state)}">
<input type="hidden" name="scope" value="${escapeHtml(baseScopes.join(' '))}">
${deleteRequested ? '<label class="check"><input type="checkbox" name="allow_delete" value="1"> <span>Ders izlencesi öğelerini ve plan bloklarını silmeye (<code>mcp-delete</code>) izin ver</span></label>' : ''}
${signed ? '' : '<label>Ritim Giriş Anahtarın<input type="password" name="login_key" required minlength="32" maxlength="200" autocomplete="current-password"></label>'}
<div class="btns">
<button type="submit" name="decision" value="deny" class="no">Reddet</button>
<button type="submit" name="decision" value="approve" class="ok">Onayla</button>
</div></form></body></html>`;

      return new Response(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Frame-Options': 'DENY',
          'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; form-action ${consentFormTargets(redirectUri)}; frame-ancestors 'none'`,
        },
      });
    }

    if (request.method === 'POST') {
      // Onay formu yalnızca bu sayfadan gönderilir: başka siteden otomatik gönderilen form reddedilir.
      const formOrigin = request.headers.get('origin');
      const fetchSite = request.headers.get('sec-fetch-site');
      if ((formOrigin && formOrigin !== origin) || fetchSite === 'cross-site') {
        return json({ error: 'access_denied', error_description: 'Onay yalnızca Ritim onay sayfasından verilebilir.' }, 403);
      }
      const form = await request.formData();
      const clientId = String(form.get('client_id') ?? '');
      const redirectUri = String(form.get('redirect_uri') ?? '');
      const codeChallenge = String(form.get('code_challenge') ?? '');
      // GET'teki kural POST'ta da geçerli (gizli alan elle değiştirilebilir): RFC 7636 S256 değeri 43 karakter base64url.
      if (!PKCE_CHALLENGE_RE.test(codeChallenge)) {
        return json({ error: 'invalid_request', error_description: 'PKCE S256 code_challenge geçersiz.' }, 400);
      }
      const state = String(form.get('state') ?? '');
      const decision = String(form.get('decision') ?? '');
      const requestedBase = parseRequestedOAuthScopes(String(form.get('scope') ?? '')).filter(
        (s) => s !== 'mcp-delete',
      );
      const allowDelete = form.get('allow_delete') === '1' || form.get('allow_delete') === 'on';
      const baseScopes: DeviceScope[] = requestedBase.length ? requestedBase : ['mcp-read'];
      const scopes: DeviceScope[] = allowDelete ? [...baseScopes, 'mcp-delete'] : baseScopes;

      const client = await env.DB.prepare('SELECT redirect_uris FROM oauth_clients WHERE client_id=?')
        .bind(clientId)
        .first<{ redirect_uris: string }>();
      if (!client) return json({ error: 'invalid_client' }, 400);
      const allowedUris = JSON.parse(client.redirect_uris) as string[];
      if (!allowedUris.includes(redirectUri)) return json({ error: 'invalid_redirect_uri' }, 400);

      const target = new URL(redirectUri);
      if (decision !== 'approve') {
        target.searchParams.set('error', 'access_denied');
        if (state) target.searchParams.set('state', state);
        return Response.redirect(target.toString(), 302);
      }

      let authorized = await isSignedIn();
      if (!authorized) {
        // /api/login ile aynı kova: giriş anahtarı bu formdan sınırsız denenemez.
        const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
        const bucket = await digest(ip + ':' + Math.floor(Date.now() / LOGIN_WINDOW_MS));
        const failed = await env.DB.prepare('SELECT attempts FROM login_attempts WHERE bucket=?')
          .bind(bucket)
          .first<{ attempts: number }>();
        if ((failed?.attempts ?? 0) >= MAX_FAILED_LOGIN) {
          return json({ error: 'access_denied', error_description: 'Çok sayıda deneme yapıldı. 15 dakika sonra tekrar dene.' }, 429);
        }
        const key = String(form.get('login_key') ?? '').trim();
        if (
          key.length >= 32 &&
          key.length <= 200 &&
          /^[a-f0-9]{64}$/.test(env.LOGIN_KEY_HASH ?? '') &&
          equalConst(await digest(key), env.LOGIN_KEY_HASH)
        ) {
          authorized = true;
        } else {
          await env.DB.prepare(
            'INSERT INTO login_attempts(bucket,attempts,expires_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1',
          )
            .bind(bucket, Date.now() + LOGIN_WINDOW_MS * 2)
            .run();
        }
      }
      if (!authorized) {
        return json({ error: 'access_denied', error_description: 'Giriş doğrulanamadı.' }, 401);
      }

      const code = randomHex(32);
      const now = Date.now();
      await env.DB.batch([
        env.DB.prepare('DELETE FROM oauth_codes WHERE expires_at<=?').bind(now),
        env.DB.prepare(
          'INSERT INTO oauth_codes(code_hash,client_id,redirect_uri,code_challenge,scopes,expires_at) VALUES(?,?,?,?,?,?)',
        ).bind(await digest(code), clientId, redirectUri, codeChallenge, scopes.join(','), now + CODE_TTL_MS),
      ]);

      target.searchParams.set('code', code);
      if (state) target.searchParams.set('state', state);
      return Response.redirect(target.toString(), 302);
    }
  }

  // OAuth 2.1 Token Endpoint (PKCE S256 + tek kullanımlık kod)
  if (path === '/oauth/token' && request.method === 'POST') {
    const contentType = (request.headers.get('content-type') ?? '').toLowerCase();
    let params: URLSearchParams;
    if (contentType.includes('application/json')) {
      const obj = (await request.json().catch(() => ({}))) as Record<string, string>;
      params = new URLSearchParams(obj);
    } else {
      params = new URLSearchParams(await request.text());
    }

    if (params.get('grant_type') !== 'authorization_code') {
      return json({ error: 'unsupported_grant_type' }, 400);
    }
    const code = params.get('code') ?? '';
    const codeVerifier = params.get('code_verifier') ?? '';
    const redirectUri = params.get('redirect_uri') ?? '';
    const clientId = params.get('client_id') ?? '';
    if (!code || !codeVerifier || !redirectUri || !clientId) {
      return json({ error: 'invalid_request' }, 400);
    }

    const codeHash = await digest(code);
    const row = await env.DB.prepare(
      'SELECT client_id,redirect_uri,code_challenge,scopes,expires_at FROM oauth_codes WHERE code_hash=?',
    )
      .bind(codeHash)
      .first<{
        client_id: string;
        redirect_uri: string;
        code_challenge: string;
        scopes: string;
        expires_at: number;
      }>();

    // Kodu her durumda tek kullanımlık olarak hemen sil.
    const del = await env.DB.prepare('DELETE FROM oauth_codes WHERE code_hash=?').bind(codeHash).run();
    if (!row || !del.meta.changes || row.expires_at <= Date.now()) {
      return json({ error: 'invalid_grant' }, 400);
    }
    if (row.client_id !== clientId || row.redirect_uri !== redirectUri) {
      return json({ error: 'invalid_grant' }, 400);
    }
    const computedChallenge = await pkceS256(codeVerifier);
    if (!equalConst(computedChallenge, row.code_challenge)) {
      return json({ error: 'invalid_grant', error_description: 'PKCE doğrulaması başarısız.' }, 400);
    }

    const accessToken = randomHex(32);
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM oauth_tokens WHERE expires_at<=?').bind(now),
      env.DB.prepare(
        'INSERT INTO oauth_tokens(token_hash,client_id,scopes,expires_at,created_at) VALUES(?,?,?,?,?)',
      ).bind(await digest(accessToken), clientId, row.scopes, now + TOKEN_TTL_MS, now),
    ]);

    return json({
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: Math.floor(TOKEN_TTL_MS / 1000),
      scope: row.scopes.split(',').join(' '),
    });
  }

  return null;
}
