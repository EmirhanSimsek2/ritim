import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker from '../worker/index.ts';
import { buildQuickTextNote, noteSchema, storedNoteSchema } from '../src/lib/notes.ts';
import { parseBackupNotes } from '../src/lib/import-backup.ts';
import { blankDay, today } from '../src/lib/model.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { memoryR2 } from './helpers/memory-r2.mjs';

// v3.0.0 inceleme düzeltmelerinin gerileme testleri (KRİTİK/ÖNEMLİ).
const VALID_KEY = 'synthetic-test-key-with-sufficient-length-32-chars';
const KEY_HASH = createHash('sha256').update(VALID_KEY).digest('hex');
const ORIGIN = 'https://ritim.test';

function setup(options) {
  const db = sqliteD1(options);
  const env = {
    DB: db.DB,
    LOGIN_KEY_HASH: KEY_HASH,
    ASSETS: { fetch() { throw Error('Unexpected asset request'); } },
    ...(options?.env ?? {}),
  };
  async function raw(path, { method = 'GET', body, cookie, token, origin = ORIGIN, headers: extra = {} } = {}) {
    const headers = { 'CF-Connecting-IP': '203.0.113.10', ...extra };
    if (origin !== null) headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    return worker.fetch(new Request(ORIGIN + path, {
      method, headers, redirect: 'manual',
      ...(body === undefined ? {} : { body: typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body) }),
    }), env);
  }
  async function call(path, options) {
    const response = await raw(path, options);
    return { status: response.status, data: await response.json() };
  }
  async function login() {
    const response = await raw('/api/login', { method: 'POST', body: { key: VALID_KEY } });
    return response.headers.get('Set-Cookie').split(';')[0];
  }
  async function pair(cookie, scopes) {
    const res = await call('/api/devices', { method: 'POST', cookie, body: { name: 'Test', ...(scopes ? { scopes } : {}) } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    return res.data.token;
  }
  async function putConfig(cookie, patchConfig) {
    const st = await call('/api/state', { cookie });
    const { entries: _e, days: _d, habitDays: _h, ...cfg } = st.data.data;
    const res = await call('/api/state', {
      method: 'PUT', cookie,
      body: { revision: st.data.revision, patch: { config: { ...cfg, ...patchConfig } } },
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
  }
  return { ...db, env, raw, call, login, pair, putConfig };
}

const DYNAMIC_COURSE = { id: 'ee204', name: 'Circuit Theory', code: 'EE 204', color: '#3b82f6' };

// --- K1: kullanıcının eklediği (dinamik) dersteki notlar okunurken düşmemeli ---
test('K1: storedNoteSchema dinamik ders alanını kabul eder; yazma şeması (noteSchema) eski kuralı korur', () => {
  const note = { ...buildQuickTextNote('Devre notu', { id: 'k1-a', now: 1_700_000_000_000, space: { type: 'course', id: 'ee204' } }), version: 1, updatedAt: 1_700_000_000_000 };
  assert.equal(storedNoteSchema.safeParse(note).success, true);
  assert.equal(noteSchema.safeParse(note).success, false, 'sabit ders şeması değişmedi');
  // Biçim yine denetlenir.
  assert.equal(storedNoteSchema.safeParse({ ...note, space: { type: 'course', id: 'a b/../c' } }).success, false);
});

test('K1: dinamik derste not içeren JSON yedeği geri yüklemede reddedilmez', () => {
  const note = { ...buildQuickTextNote('Yedek notu', { id: 'k1-b', now: 1_700_000_000_000, space: { type: 'course', id: 'ee204' } }), version: 3, updatedAt: 1_700_000_000_000 };
  const parsed = parseBackupNotes([note]);
  assert.equal(parsed.length, 1);
  assert.deepEqual(parsed[0].note.space, { type: 'course', id: 'ee204' });
});

test('K1 + O1: Kıvılcım dinamik derse not atar, istemci okur; artık olmayan alana giden not Gelen Kutusu\'na düşer', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const token = await t.pair(cookie);
    await t.putConfig(cookie, {
      courses: [DYNAMIC_COURSE],
      projectSpaces: [{ id: 'sp-1', name: 'Sera', code: 'SER', color: '#2f855a', archived: false }],
    });

    const send = (id, space) => t.call('/api/quick-notes', { method: 'POST', token, body: { id, text: `not ${id}`, space } });
    assert.equal((await send('k1-dyn', { type: 'course', id: 'ee204' })).status, 200);
    assert.equal((await send('o1-gone-course', { type: 'course', id: 'silinen' })).status, 200);
    assert.equal((await send('o1-gone-project', { type: 'project', id: 'sp-yok' })).status, 200);
    assert.equal((await send('o1-project', { type: 'project', id: 'sp-1' })).status, 200);

    const list = await t.call('/api/notes', { cookie });
    const byId = Object.fromEntries(list.data.notes.map((n) => [n.id, n]));
    // İstemcinin okuma şeması dinamik ders notunu düşürmemeli.
    assert.equal(storedNoteSchema.safeParse(byId['k1-dyn']).success, true);
    assert.deepEqual(byId['k1-dyn'].space, { type: 'course', id: 'ee204' });
    assert.equal(byId['o1-gone-course'].space, null);
    assert.equal(byId['o1-gone-course'].inbox, true);
    assert.equal(byId['o1-gone-project'].space, null);
    assert.deepEqual(byId['o1-project'].space, { type: 'project', id: 'sp-1' });

    // Dinamik ders notu sonradan düzenlenebilir (yazma doğrulaması dinamik ders listesini kullanır).
    const edited = await t.call('/api/notes/k1-dyn', {
      method: 'PUT', cookie,
      body: { baseVersion: byId['k1-dyn'].version, note: { ...byId['k1-dyn'], title: 'Düzenlendi' } },
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.data));
  } finally { t.close(); }
});

// --- O2 / O3: gün kaydına oku-değiştir-yaz yapan Bearer uçları eşzamanlı değişikliği ezmemeli ---
// `SELECT payload FROM tracker_days` okunduktan hemen sonra (yazmadan önce) başka bir cihazın `PUT /api/state`'i
// araya girmiş gibi revizyonu artırıp aynı güne okuma sayfası yazan D1 sarmalayıcısı.
function racingEnv(t, date) {
  let raced = false;
  const race = () => {
    raced = true;
    t.sqlite.prepare("UPDATE tracker_meta SET revision=revision+1 WHERE id='owner'").run();
    const row = t.sqlite.prepare('SELECT payload FROM tracker_days WHERE day=?').get(date);
    const day = row ? JSON.parse(row.payload) : {};
    t.sqlite.prepare('INSERT INTO tracker_days(day,payload) VALUES(?,?) ON CONFLICT(day) DO UPDATE SET payload=excluded.payload')
      .run(date, JSON.stringify({ ...blankDay(), ...day, pages: 42, book: 'Telefondan' }));
  };
  const wrap = (statement) => ({
    ...statement,
    bind: (...values) => wrap(statement.bind(...values)),
    async first(column) {
      const result = await statement.first(column);
      if (!raced) race();
      return result;
    },
  });
  const DB = {
    ...t.DB,
    prepare(sql) {
      const statement = t.DB.prepare(sql);
      return !raced && sql.startsWith('SELECT payload FROM tracker_days') ? wrap(statement) : statement;
    },
  };
  return { ...t.env, DB };
}

test('O2: MCP add_plan_block araya giren gün değişikliğini (okuma sayfası) ezmez', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const token = await t.pair(cookie, ['mcp-read', 'mcp-append']);
    await t.call('/api/state', { cookie }); // tracker_meta oluşur
    const date = today();
    const env = racingEnv(t, date);
    const response = await worker.fetch(new Request(ORIGIN + '/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.10' },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'add_plan_block', arguments: { date, title: 'Lab hazırlığı', start: 1380, end: 1410, category: 'personal' } },
      }),
    }), env);
    const rpc = await response.json();
    assert.equal(rpc.result.isError, false, JSON.stringify(rpc));
    const day = JSON.parse(t.sqlite.prepare('SELECT payload FROM tracker_days WHERE day=?').get(date).payload);
    assert.equal(day.pages, 42, 'araya giren okuma kaydı korunmalı');
    assert.equal(day.book, 'Telefondan');
    assert.equal(day.blocks.length, 1);
    assert.equal(day.blocks[0].title, 'Lab hazırlığı');
  } finally { t.close(); }
});

test('O3: uyku senkronu araya giren gün değişikliğini ezmez; elle girilmiş uykuya dokunmaz', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const token = await t.pair(cookie, ['sleep-sync']);
    await t.call('/api/state', { cookie });
    const date = today();
    const env = racingEnv(t, date);
    const response = await worker.fetch(new Request(ORIGIN + '/api/sleep-sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.10' },
      body: JSON.stringify({ bedtime: '00:30', wake: '07:15', wakeDate: date }),
    }), env);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(body.saved, true);
    const day = JSON.parse(t.sqlite.prepare('SELECT payload FROM tracker_days WHERE day=?').get(date).payload);
    assert.equal(day.pages, 42, 'araya giren okuma kaydı korunmalı');
    assert.equal(day.bedtime, '00:30');
    assert.equal(day.wake, '07:15');

    // Aynı kayıt idempotent; farklı uyku elle kaydı ezmez.
    const again = await t.call('/api/sleep-sync', { method: 'POST', token, origin: null, body: { bedtime: '00:30', wake: '07:15', wakeDate: date } });
    assert.equal(again.data.unchanged, true);
    const other = await t.call('/api/sleep-sync', { method: 'POST', token, origin: null, body: { bedtime: '01:00', wake: '08:00', wakeDate: date } });
    assert.equal(other.data.skipped, 'manual_exists');
    const after = JSON.parse(t.sqlite.prepare('SELECT payload FROM tracker_days WHERE day=?').get(date).payload);
    assert.equal(after.bedtime, '00:30');
  } finally { t.close(); }
});

// --- O4–O6: OAuth bağlantı iptali, DCR temizliği/hız sınırı, onay ekranında yönlendirme adresi ---
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

async function registerClient(t, ip = '198.51.100.7', redirect = CALLBACK) {
  return t.raw('/oauth/register', {
    method: 'POST', origin: null, headers: { 'CF-Connecting-IP': ip },
    body: { client_name: 'Claude', redirect_uris: [redirect] },
  });
}

async function issueOAuthToken(t) {
  const client = await (await registerClient(t)).json();
  const verifier = 'v'.repeat(48);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const form = new FormData();
  for (const [k, v] of Object.entries({
    client_id: client.client_id, redirect_uri: CALLBACK, code_challenge: challenge,
    state: 's', scope: 'mcp-read', decision: 'approve', login_key: VALID_KEY,
  })) form.set(k, v);
  const auth = await worker.fetch(new Request(`${ORIGIN}/oauth/authorize`, { method: 'POST', body: form }), t.env);
  assert.equal(auth.status, 302);
  const code = new URL(auth.headers.get('location')).searchParams.get('code');
  const tok = await worker.fetch(new Request(`${ORIGIN}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CALLBACK, client_id: client.client_id }),
  }), t.env);
  assert.equal(tok.status, 200);
  return { clientId: client.client_id, token: (await tok.json()).access_token };
}

const mcpOverview = (t, token) => t.raw('/mcp', {
  method: 'POST', origin: null, token,
  body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_overview', arguments: {} } },
});

test('O4: claude.ai OAuth bağlantıları ayarlardan sayılır ve iptal edilince /mcp erişimi biter', async () => {
  const t = setup();
  try {
    const { token } = await issueOAuthToken(t);
    assert.equal((await mcpOverview(t, token)).status, 200);

    assert.equal((await t.call('/api/devices/oauth')).status, 401, 'oturumsuz sayım yok');
    assert.equal((await t.call('/api/devices/oauth', { method: 'DELETE' })).status, 401, 'oturumsuz iptal yok');

    const cookie = await t.login();
    assert.deepEqual((await t.call('/api/devices/oauth', { cookie })).data.connections, 1);
    const revoked = await t.call('/api/devices/oauth', { method: 'DELETE', cookie });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.data.revoked, 1);
    assert.equal((await mcpOverview(t, token)).status, 401, 'iptal edilen token reddedilir');
    assert.equal((await t.call('/api/devices/oauth', { cookie })).data.connections, 0);
  } finally {
    t.close();
  }
});

test('O5: kimliksiz DCR IP başına sınırlanır; terk edilmiş istemciler sınırı kalıcı dolduramaz', async () => {
  const t = setup();
  try {
    for (let i = 0; i < 10; i++) assert.equal((await registerClient(t, '192.0.2.1')).status, 201);
    assert.equal((await registerClient(t, '192.0.2.1')).status, 429, 'aynı IP saatte en çok 10 kayıt');

    // Aktif token'ı olan gerçek bağlantı.
    const { clientId } = await issueOAuthToken(t);
    for (let i = 0; i < 19; i++) assert.equal((await registerClient(t, `192.0.2.${10 + i}`)).status, 201);
    assert.equal((await registerClient(t, '192.0.2.99')).status, 429, '30 istemci sınırı hâlâ geçerli');

    // Bir saatten eski ve token'sız istemciler bir sonraki kayıtta temizlenir.
    t.sqlite.prepare('UPDATE oauth_clients SET created_at=?').run(Date.now() - 2 * 3600_000);
    assert.equal((await registerClient(t, '192.0.2.100')).status, 201);
    const left = t.sqlite.prepare('SELECT client_id FROM oauth_clients').all().map((r) => r.client_id);
    assert.equal(left.length, 2);
    assert.ok(left.includes(clientId), 'aktif token sahibi istemci silinmez');
  } finally {
    t.close();
  }
});

test('O6: OAuth onay ekranı kodun gönderileceği redirect_uri sunucusunu gösterir', async () => {
  const t = setup();
  try {
    const client = await (await registerClient(t, '198.51.100.8', 'https://evil.example/cb')).json();
    const url = `/oauth/authorize?client_id=${client.client_id}&redirect_uri=${encodeURIComponent('https://evil.example/cb')}&response_type=code&code_challenge=${'c'.repeat(43)}&code_challenge_method=S256`;
    const html = await (await t.raw(url, { origin: null })).text();
    assert.match(html, /<strong>evil\.example<\/strong> adresine/);
  } finally {
    t.close();
  }
});

// --- O7: ders fotoğrafı yüklemesi yeniden denemede çift kayıt/sahipsiz R2 nesnesi bırakmaz ---
test('O7: D1 hatası sahipsiz R2 nesnesi bırakmaz; aynı kimlikle yeniden deneme ve kaybolan yanıt tek kayıt üretir', async () => {
  const r2 = memoryR2();
  const t = setup({ env: { MEDIA: r2.bucket } });
  try {
    const cookie = await t.login();
    const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);
    const id = '0f0e0d0c-0000-4000-8000-000000000001';
    const upload = (week = 3) => t.raw(`/api/course-photos?id=${id}&courseId=ee204&week=${week}&takenDate=2026-12-01`, {
      method: 'POST', cookie, body: JPEG, headers: { 'Content-Type': 'image/jpeg' },
    });

    // İlk deneme: R2 yazılır ama D1 INSERT geçici olarak düşer.
    const realPrepare = t.env.DB.prepare;
    let failNext = true;
    t.env.DB.prepare = (sql) => {
      if (failNext && sql.includes('INSERT INTO course_photos')) {
        failNext = false;
        const stmt = { bind: () => stmt, run: async () => { throw new Error('D1_ERROR: network'); } };
        return stmt;
      }
      return realPrepare(sql);
    };
    const first = await upload();
    assert.equal(first.status, 503);
    assert.equal(r2.keys().length, 0, 'yarım kalan yükleme R2 nesnesini temizler');

    // Aynı kimlikle yeniden deneme başarılı olur (eskiden onlyIf yüzünden 409 duplicate_photo).
    const second = await upload();
    assert.equal(second.status, 200, await second.clone().text());
    // Yanıtı kaybolup tekrar gönderilen başarılı yükleme aynı kaydı döndürür, ikinci kayıt açmaz.
    const third = await upload();
    assert.equal(third.status, 200);
    assert.equal((await third.json()).photo.id, id);
    assert.equal(t.sqlite.prepare('SELECT COUNT(*) AS n FROM course_photos').get().n, 1);
    assert.equal(r2.keys().length, 1);

    // Aynı kimlik başka hafta/derse yazılamaz ve mevcut nesneye dokunulmaz.
    assert.equal((await upload(4)).status, 409);
    assert.equal(r2.keys().length, 1);
  } finally {
    t.close();
  }
});

// --- O8: özel tema metin kontrastı her bg/kart çiftinde AA (4.5:1) ve theme.js ile birebir ---
test('O8: özel tema mürekkep/soluk metni orta griler ve zıt zemin+kartta da AA kontrastı sağlar; theme.js aynı sonucu verir', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const { computeCustomThemeVars, contrastRatio, normalizeCustomTheme } = await import('../src/lib/custom-theme.ts');
  const source = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8');
  const runThemeJs = (config) => {
    const applied = {};
    runInNewContext(source, {
      localStorage: { getItem: (k) => (k === 'ritim-custom-theme' ? JSON.stringify(config) : null) },
      matchMedia: () => ({ matches: true }),
      document: {
        documentElement: { dataset: {}, style: { setProperty(k, v) { applied[k] = v; } } },
        readyState: 'complete', querySelector: () => ({ setAttribute() {} }), addEventListener() {},
      },
      getComputedStyle: () => ({ getPropertyValue: () => '#000000' }),
    });
    return applied;
  };
  const cases = [
    { bg: '#959595', paper: null }, // eski 0.36 eşiği: açık mürekkep 2.73
    { bg: null, paper: '#959595' },
    { bg: '#0b1014', paper: '#f5efe6' }, // eski: kart metni 1.04
    { bg: '#f5efe6', paper: '#0b1014' },
    { bg: '#777777', paper: '#888888' },
    { bg: '#ffffff', paper: '#f4f4f5' },
    { bg: '#0b1014', paper: '#111827' },
    { bg: '#3B82F6', paper: '#1E293B' },
  ];
  for (const { bg, paper } of cases) {
    const config = normalizeCustomTheme({ enabled: true, bg, paper });
    const vars = computeCustomThemeVars(config);
    const label = `bg=${bg} paper=${paper}`;
    const surfaces = [vars['--bg'], vars['--paper']].filter(Boolean);
    assert.ok(surfaces.length > 0, label);
    for (const s of surfaces) {
      assert.ok(contrastRatio(vars['--ink'], s) >= 4.5, `${label}: ink ${vars['--ink']} / ${s} = ${contrastRatio(vars['--ink'], s).toFixed(2)}`);
      assert.ok(contrastRatio(vars['--muted'], s) >= 4.5, `${label}: muted ${vars['--muted']} / ${s} = ${contrastRatio(vars['--muted'], s).toFixed(2)}`);
    }
    const js = runThemeJs(config);
    for (const key of ['--ink', '--muted', '--paper', '--bg', '--field-bg', '--line']) {
      assert.equal(js[key], vars[key], `${label}: theme.js ${key}`);
    }
  }
  // Zaten okunur kart rengi kullanıcının seçtiği gibi kalır.
  assert.equal(computeCustomThemeVars(normalizeCustomTheme({ enabled: true, bg: '#0b1014', paper: '#111827' }))['--paper'], '#111827');
});

// --- Ö2/Ö3: push aboneliği yalnızca bilinen servislere, geçerli anahtarlarla; bildirim tıklaması güvenli yola gider ---
test('Ö2: push aboneliği keyfi https adresini ve bozuk anahtarları reddeder; gönderimde zaman aşımı sinyali var', async () => {
  const { isPushServiceUrl, validPushKeys, sendPushToAll } = await import('../worker/push.ts');
  for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/Q', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) {
    assert.equal(isPushServiceUrl(new URL(ok)), true, ok);
  }
  for (const bad of ['https://evil.example/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.example/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://169.254.169.254/latest']) {
    assert.equal(isPushServiceUrl(new URL(bad)), false, bad);
  }
  const p256 = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString('base64url');
  const auth = Buffer.alloc(16, 1).toString('base64url');
  assert.equal(validPushKeys(p256, auth), true);
  assert.equal(validPushKeys(p256.slice(0, 40), auth), false);
  assert.equal(validPushKeys(Buffer.alloc(65, 7).toString('base64url'), auth), false, '0x04 ile başlamalı');
  assert.equal(validPushKeys(p256, 'x'), false);

  const t = setup();
  try {
    const cookie = await t.login();
    const sub = (endpoint, keys = { p256dh: p256, auth }) => t.call('/api/push/subscribe', { method: 'POST', cookie, body: { endpoint, keys } });
    assert.equal((await sub('https://internal.example/hook')).status, 400);
    assert.equal((await sub('https://fcm.googleapis.com/fcm/send/a', { p256dh: 'abc', auth: 'def' })).status, 400);
    assert.equal((await sub('https://fcm.googleapis.com/fcm/send/a')).status, 200);

    // Gönderim her isteğe AbortSignal ekler (asılı servis Cron'u kilitlemez).
    const signals = [];
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const pubRaw = publicKey.export({ format: 'jwk' });
    const vapidPub = Buffer.concat([Buffer.from([4]), Buffer.from(pubRaw.x, 'base64url'), Buffer.from(pubRaw.y, 'base64url')]).toString('base64url');
    const vapidPriv = privateKey.export({ format: 'jwk' }).d;
    // Gerçek bir tarayıcı anahtarı gerekir: şifreleme ECDH yapar.
    const ua = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' });
    const uaRaw = Buffer.concat([Buffer.from([4]), Buffer.from(ua.x, 'base64url'), Buffer.from(ua.y, 'base64url')]).toString('base64url');
    t.sqlite.prepare('UPDATE push_subscriptions SET p256dh=?').run(uaRaw);
    const res = await sendPushToAll(
      { ...t.env, VAPID_PUBLIC_KEY: vapidPub, VAPID_PRIVATE_KEY: vapidPriv, VAPID_SUBJECT: 'mailto:a@b.test' },
      { title: 'x', body: 'y' },
      async (_url, init) => { signals.push(init.signal); return new Response(null, { status: 201 }); },
    );
    assert.equal(res.sent, 1);
    assert.ok(signals[0] instanceof AbortSignal);
  } finally {
    t.close();
  }
});

test('Ö3: bildirim tıklaması açık sekmeyi bildirimin yoluna götürür; protokol-göreli adres dışarı açılmaz', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  const listeners = {};
  const navigated = [];
  const opened = [];
  let clientList = [];
  const self = {
    location: new URL(ORIGIN),
    addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
    clients: {
      matchAll: async () => clientList,
      openWindow: async (url) => { opened.push(url); },
    },
    registration: { showNotification: async (title, options) => { self.lastNotification = { title, options }; } },
  };
  runInNewContext(source, { self, caches: {}, fetch: () => {}, URL, Promise, Response, Request, Headers, Set, Map });
  const fire = async (type, event) => {
    const waits = [];
    for (const fn of listeners[type]) fn({ ...event, waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  };
  const click = (url) => fire('notificationclick', { notification: { data: { url }, close() {} } });

  const client = { url: `${ORIGIN}/`, focus: async () => client, navigate: async (u) => { navigated.push(u); return client; } };
  clientList = [client];
  await click('/?bolum=dersler');
  assert.deepEqual(navigated, [`${ORIGIN}/?bolum=dersler`]);

  clientList = [];
  await click('//evil.example/phish');
  await click('/\\evil.example');
  assert.deepEqual(opened, ['/', '/']);

  await fire('push', { data: { json: () => ({ title: 'T', body: 'B', url: '//evil.example' }) } });
  assert.equal(self.lastNotification.options.data.url, '/');
});

// --- Ö4/Ö5/Ö6: MCP fotoğraf bütçesi + boyut sınırı, courseId biçimi, sayfalı liste ve parçalı ZIP ---
test('Ö4/Ö5/Ö6: MCP fotoğraf okuması B sınıfı bütçeye sayılır; courseId R2 yolunu kaçıramaz; liste 500 üstünde sayfalanır', async () => {
  const r2 = memoryR2();
  const t = setup({ env: { MEDIA: r2.bucket } });
  try {
    const cookie = await t.login();
    const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);
    const up = (q) => t.raw(`/api/course-photos?${q}`, { method: 'POST', cookie, body: JPEG, headers: { 'Content-Type': 'image/jpeg' } });

    // Ö5
    for (const bad of ['..%2F..%2Fmedia', 'de%2Fw1', 'a%20b']) {
      assert.equal((await up(`courseId=${bad}&week=1&takenDate=2026-12-01`)).status, 400, bad);
    }
    assert.equal(r2.keys().length, 0);
    const okRes = await up('id=aaaaaaaa-0000-4000-8000-000000000001&courseId=ee204&week=1&takenDate=2026-12-01');
    assert.equal(okRes.status, 200);

    // Ö4: aylık B sınıfı bütçe doluysa MCP de okumaz; 5 MB üstü dosya istenmez.
    const pairToken = await t.pair(cookie, ['mcp-read']);
    const mcp = async (id) => (await t.call('/mcp', {
      method: 'POST', origin: null, token: pairToken,
      body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_course_photo', arguments: { id } } },
    })).data.result;
    const getsBefore = r2.calls.get;
    assert.equal((await mcp('aaaaaaaa-0000-4000-8000-000000000001')).isError, false);
    const { r2ClassBKey, USAGE_BUDGET } = await import('../worker/usage-budget.ts');
    t.sqlite.prepare('INSERT OR REPLACE INTO usage_counters(key,amount) VALUES(?,?)').run(r2ClassBKey(), USAGE_BUDGET.r2ClassBPerMonth);
    const limited = await mcp('aaaaaaaa-0000-4000-8000-000000000001');
    assert.equal(limited.isError, true);
    assert.match(limited.content[0].text, /ücretsiz dosya işlemi/);
    t.sqlite.prepare('UPDATE usage_counters SET amount=0 WHERE key=?').run(r2ClassBKey());
    t.sqlite.prepare('UPDATE course_photos SET bytes=? WHERE id=?').run(6 * 1024 * 1024, 'aaaaaaaa-0000-4000-8000-000000000001');
    assert.equal((await mcp('aaaaaaaa-0000-4000-8000-000000000001')).isError, true);
    assert.equal(r2.calls.get - getsBefore, 1, 'bütçe/boyut reddinde R2 okunmaz');

    // Ö6: 501 kayıtta ikinci sayfa nextOffset ile gelir; istemci yardımcısı hepsini toplar.
    const ins = t.sqlite.prepare("INSERT INTO course_photos(id,course_id,term_id,week,taken_date,taken_at,r2_key,mime,bytes,caption,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)");
    for (let i = 0; i < 500; i++) ins.run(`bbbbbbbb-0000-4000-8000-${String(i).padStart(12, '0')}`, 'de', 'fall-2026', 2, '2026-11-01', i, `k/${i}`, 'image/jpeg', 1, '', i);
    const first = await t.call('/api/course-photos', { cookie });
    assert.equal(first.data.photos.length, 500);
    assert.equal(first.data.nextOffset, 500);
    const second = await t.call('/api/course-photos?offset=500', { cookie });
    assert.equal(second.data.photos.length, 1);
    assert.equal(second.data.nextOffset, undefined);
    const { fetchAllCoursePhotos, buildStoreZip, buildStoreZipParts } = await import('../src/lib/course-photos.ts');
    const all = await fetchAllCoursePhotos(async (url) => {
      const r = await t.raw(url, { cookie });
      return { ok: r.ok, json: () => r.json() };
    });
    assert.equal(new Set(all.map((p) => p.id)).size, 501);

    const entries = [{ name: 'a/b.jpg', data: JPEG }, { name: 'c.jpg', data: new Uint8Array([1, 2, 3]) }];
    const parts = buildStoreZipParts(entries);
    assert.ok(parts.includes(entries[0].data), 'fotoğraf baytları kopyalanmadan parça olarak geçer');
    assert.deepEqual(Buffer.concat(parts), Buffer.from(buildStoreZip(entries)));
  } finally {
    t.close();
  }
});

// --- Ö10: OAuth onay POST'u: yabancı köken, bozuk code_challenge, anahtar deneme sınırı, süresi dolmuş kod temizliği ---
test('Ö10: OAuth onay POST yabancı kökeni ve bozuk PKCE değerini reddeder; giriş anahtarı denemesi sınırlıdır', async () => {
  const t = setup();
  try {
    const client = await (await registerClient(t)).json();
    const challenge = createHash('sha256').update('v'.repeat(48)).digest('base64url');
    const post = (fields, headers = {}) => {
      const form = new FormData();
      for (const [k, v] of Object.entries({ client_id: client.client_id, redirect_uri: CALLBACK, code_challenge: challenge, state: 's', scope: 'mcp-read', decision: 'approve', login_key: VALID_KEY, ...fields })) form.set(k, v);
      return worker.fetch(new Request(`${ORIGIN}/oauth/authorize`, { method: 'POST', body: form, headers: { 'CF-Connecting-IP': '198.51.100.20', ...headers }, redirect: 'manual' }), t.env);
    };
    assert.equal((await post({}, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await post({}, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await post({ code_challenge: 'short' })).status, 400);
    assert.equal((await post({}, { Origin: ORIGIN })).status, 302, 'kendi sayfasından onay çalışır');

    // Süresi dolmuş kodlar yeni onayda temizlenir.
    t.sqlite.prepare('UPDATE oauth_codes SET expires_at=1').run();
    assert.equal((await post({})).status, 302);
    assert.equal(t.sqlite.prepare('SELECT COUNT(*) AS n FROM oauth_codes').get().n, 1);

    for (let i = 0; i < 10; i++) assert.equal((await post({ login_key: 'x'.repeat(40) })).status, 401);
    assert.equal((await post({})).status, 429, 'doğru anahtar bile sınır dolunca beklemeli');
  } finally {
    t.close();
  }
});

// --- Ö13: Notlar arayüzü kullanıcının dinamik derslerini kullanır (eskiden yalnızca sabit 6 ders) ---
test('Ö13: alan listesi, seçici, filtre, ayıklama ve .md dışa aktarım dinamik dersi tanır; arşivli ders adıyla çözülür', async () => {
  const { listSpaces, resolveSpace } = await import('../src/notes/filter.ts');
  const { parseSpaceSelection } = await import('../src/notes/detail.ts');
  const { triageSpaces } = await import('../src/notes/triage.ts');
  const { noteToMarkdown } = await import('../src/lib/note-export.ts');
  const { createNoteFromTemplate } = await import('../src/lib/note-templates.ts');
  const courses = [DYNAMIC_COURSE, { id: 'old101', name: 'Eski Ders', code: 'OLD', color: '#999999', archived: true }];

  const { courses: listed } = listSpaces([], courses);
  assert.deepEqual(listed.map((c) => c.id), ['ee204'], 'arşivli ders listede yok');
  assert.equal(resolveSpace({ type: 'course', id: 'old101' }, [], courses)?.name, 'Eski Ders');
  assert.equal(resolveSpace({ type: 'course', id: 'old101' }, [], courses)?.archived, true);
  assert.equal(parseSpaceSelection('course:ee204', [], courses).ok, true);
  assert.equal(parseSpaceSelection('course:ee204', []).ok, false, 'varsayılan (eski) davranış korunur');
  assert.ok(triageSpaces([], courses).some((s) => s.id === 'ee204'));

  const note = { ...buildQuickTextNote('Devre', { id: 'o13', now: 1_700_000_000_000, space: { type: 'course', id: 'ee204' } }), version: 1, updatedAt: 1_700_000_000_000 };
  assert.match(noteToMarkdown(note, { courses }), /Circuit Theory \(EE 204\)/);
  assert.deepEqual(createNoteFromTemplate('course-lab', { activeCourseId: 'ee204', courses, id: 'tpl', now: 1 }).space, { type: 'course', id: 'ee204' });

  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { loadComponent } = await import('./helpers/load-tsx.mjs');
  const { default: NoteDetailMeta } = loadComponent('../src/notes/NoteDetailMeta.tsx', import.meta.url);
  const html = renderToStaticMarkup(createElement(NoteDetailMeta, { note, projectSpaces: [], courses, busy: false, onChange: async () => true }));
  assert.match(html, /value="course:ee204"[^>]*>Circuit Theory \(EE 204\)/);
  assert.doesNotMatch(html, /course:old101/, 'arşivli ders yalnızca seçiliyse görünür');
  const archivedNote = { ...note, space: { type: 'course', id: 'old101' } };
  assert.match(renderToStaticMarkup(createElement(NoteDetailMeta, { note: archivedNote, projectSpaces: [], courses, busy: false, onChange: async () => true })), /value="course:old101"/);
});
