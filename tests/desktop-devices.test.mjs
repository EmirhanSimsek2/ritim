import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import worker from '../worker/index.ts';
import { QUICK_NOTES_PER_DAY, MAX_DEVICES, quickNoteKey } from '../worker/devices.ts';
import { buildPairingCode, parsePairingCode, readAppearance } from '../src/lib/desktop-devices.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

// §10: Masaüstü Hızlı Not — cihaz anahtarları ve POST /api/quick-notes.
const VALID_KEY = 'synthetic-test-key-with-sufficient-length-32-chars';
const KEY_HASH = createHash('sha256').update(VALID_KEY).digest('hex');
const ORIGIN = 'https://ritim.test';

function setup(options) {
  const db = sqliteD1(options);
  const env = {
    DB: db.DB, LOGIN_KEY_HASH: KEY_HASH,
    ASSETS: { fetch() { throw Error('Unexpected asset request'); } },
  };
  async function call(path, { method = 'GET', body, cookie, token, origin = ORIGIN } = {}) {
    const headers = { 'CF-Connecting-IP': '203.0.113.10' };
    if (origin !== null) headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await worker.fetch(new Request(ORIGIN + path, {
      method, headers,
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    }), env);
    return { status: response.status, data: await response.json() };
  }
  async function login() {
    const response = await worker.fetch(new Request(ORIGIN + '/api/login', {
      method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: VALID_KEY }),
    }), env);
    return response.headers.get('Set-Cookie').split(';')[0];
  }
  async function pair(cookie, name = 'Masaüstü') {
    const res = await call('/api/devices', { method: 'POST', cookie, body: { name } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    return res.data;
  }
  return { ...db, call, login, pair };
}

const quick = (id, text, capturedAt) => ({ id, text, ...(capturedAt === undefined ? {} : { capturedAt }) });

test('Cihaz uçları oturum ister; anahtar yalnızca özetiyle saklanır ve bir kez döner', async () => {
  const t = setup();
  try {
    for (const [path, method] of [['/api/devices', 'GET'], ['/api/devices', 'POST'], ['/api/devices/d1', 'DELETE']]) {
      const res = await t.call(path, { method, body: method === 'POST' ? { name: 'x' } : undefined });
      assert.equal(res.status, 401, `${method} ${path}`);
    }
    const cookie = await t.login();
    assert.equal((await t.call('/api/devices', { method: 'POST', cookie, body: { name: 'x' }, origin: 'https://evil.test' })).status, 403);

    const { device, token } = await t.pair(cookie, '  Ev   bilgisayarı ');
    assert.match(token, /^[a-f0-9]{64}$/);
    assert.equal(device.name, 'Ev bilgisayarı');
    assert.equal(device.lastUsedAt, null);
    const row = t.sqlite.prepare('SELECT token_hash FROM device_tokens').get();
    assert.equal(row.token_hash, createHash('sha256').update(token).digest('hex'));
    assert.ok(!JSON.stringify(t.sqlite.prepare('SELECT * FROM device_tokens').all()).includes(token));

    const list = await t.call('/api/devices', { cookie });
    assert.equal(list.status, 200);
    assert.deepEqual(list.data.devices.map((d) => d.name), ['Ev bilgisayarı']);
    assert.ok(!JSON.stringify(list.data).includes(token), 'liste anahtarı geri vermemeli');

    for (const name of ['', '   ', 'x'.repeat(61), 42]) {
      assert.equal((await t.call('/api/devices', { method: 'POST', cookie, body: { name } })).status, 400, String(name));
    }
    assert.equal((await t.call('/api/devices/yok', { method: 'DELETE', cookie })).status, 404);
    assert.equal((await t.call(`/api/devices/${device.id}`, { method: 'DELETE', cookie })).status, 200);
    assert.deepEqual((await t.call('/api/devices', { cookie })).data.devices, []);
  } finally { t.close(); }
});

test(`En çok ${MAX_DEVICES} cihaz bağlanır`, async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    for (let i = 0; i < MAX_DEVICES; i++) await t.pair(cookie, `Cihaz ${i}`);
    const res = await t.call('/api/devices', { method: 'POST', cookie, body: { name: 'Fazla' } });
    assert.equal(res.status, 409);
    assert.equal(res.data.code, 'device_limit');
  } finally { t.close(); }
});

test('Hızlı not: Gelen Kutusu notu oluşur, uygulamanın not listesinde görünür', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const { device, token } = await t.pair(cookie);
    const before = Date.now();
    const capturedAt = before - 3_600_000; // çevrimdışıyken bir saat önce yazılmış
    const res = await t.call('/api/quick-notes', {
      method: 'POST', token, body: quick('dq-1', 'Osiloskop probunu kalibre et #ölçüm\nikinci satır', capturedAt),
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.ok, true);
    assert.equal(res.data.version, 1);

    const notes = (await t.call('/api/notes', { cookie })).data.notes;
    assert.equal(notes.length, 1);
    const [note] = notes;
    assert.equal(note.id, 'dq-1');
    assert.equal(note.inbox, true);
    assert.equal(note.kind, 'note');
    assert.equal(note.title, 'Osiloskop probunu kalibre et #ölçüm');
    assert.deepEqual(note.tags, ['ölçüm']);
    assert.equal(note.text, 'Osiloskop probunu kalibre et #ölçüm\nikinci satır');
    assert.equal(note.createdAt, capturedAt, 'yazılma zamanı korunur');
    assert.ok(note.updatedAt >= before, 'updatedAt sunucu saatidir; since imleci geç gelen notu kaçırmaz');

    // Uygulamanın `since` imleci yazılma zamanından sonra olsa da not çekilir.
    const pulled = (await t.call(`/api/notes?since=${capturedAt + 1}`, { cookie })).data.notes;
    assert.deepEqual(pulled.map((n) => n.id), ['dq-1']);

    const listed = (await t.call('/api/devices', { cookie })).data.devices;
    assert.ok(listed.find((d) => d.id === device.id).lastUsedAt >= before);
  } finally { t.close(); }
});

test('Hızlı not: aynı kimlikle yeniden gönderim kopya üretmez, düzenlenmiş notu ezmez', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const { token } = await t.pair(cookie);
    const body = quick('dq-retry', 'Zaman aşımına uğrayan gönderim', Date.now() - 1000);
    assert.equal((await t.call('/api/quick-notes', { method: 'POST', token, body })).status, 200);

    // Not uygulamada düzenlendi; yardımcı aynı kimlikle yeniden gönderiyor.
    const [stored] = (await t.call('/api/notes', { cookie })).data.notes;
    const edited = { ...stored, title: 'Düzenlendi', text: 'Düzenlendi' };
    assert.equal((await t.call('/api/notes/dq-retry', { method: 'PUT', cookie, body: { baseVersion: 1, note: edited } })).status, 200);

    const again = await t.call('/api/quick-notes', { method: 'POST', token, body });
    assert.equal(again.status, 200);
    assert.equal(again.data.duplicate, true);
    const notes = (await t.call('/api/notes', { cookie })).data.notes;
    assert.equal(notes.length, 1);
    assert.equal(notes[0].title, 'Düzenlendi');
    assert.equal(notes[0].version, 2);
    const used = t.sqlite.prepare('SELECT amount FROM usage_counters WHERE key=?').get(quickNoteKey());
    assert.equal(used.amount, 1, 'yeniden gönderim günlük sayaçtan pay almaz');
  } finally { t.close(); }
});

test('Hızlı not: gelecek tarih şimdiye çekilir; geçersiz zaman sunucu saatini kullanır', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const { token } = await t.pair(cookie);
    const before = Date.now();
    await t.call('/api/quick-notes', { method: 'POST', token, body: quick('dq-future', 'Gelecek', before + 86_400_000 * 30) });
    await t.call('/api/quick-notes', { method: 'POST', token, body: quick('dq-bad', 'Geçersiz', 'dün') });
    await t.call('/api/quick-notes', { method: 'POST', token, body: quick('dq-none', 'Zamansız') });
    const after = Date.now();
    for (const note of (await t.call('/api/notes', { cookie })).data.notes) {
      assert.ok(note.createdAt >= before && note.createdAt <= after, `${note.id}: ${note.createdAt}`);
    }
  } finally { t.close(); }
});

test('Hızlı not: geçersiz istekler reddedilir, not yazılmaz', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const { token } = await t.pair(cookie);
    const cases = [
      [quick('dq-1', '   \n  '), 400, 'empty_note'],
      [quick('bad id!', 'Metin'), 400, 'invalid_id'],
      [quick('', 'Metin'), 400, 'invalid_id'],
      [{ id: 'dq-2', text: 42 }, 400, 'invalid_text'],
      [quick('dq-3', 'x'.repeat(20_001)), 413, 'too_large'],
      ['{bozuk', 400, 'invalid_request'],
      [[1, 2], 400, 'invalid_request'],
    ];
    for (const [body, status, code] of cases) {
      const res = await t.call('/api/quick-notes', { method: 'POST', token, body });
      assert.equal(res.status, status, JSON.stringify(body).slice(0, 40));
      assert.equal(res.data.code, code);
    }
    assert.equal(t.sqlite.prepare('SELECT COUNT(*) AS n FROM notes').get().n, 0);
  } finally { t.close(); }
});

test('Cihaz anahtarı: yalnızca not ekler; kaldırılınca 401; oturum çerezi bu uca yetmez', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const { device, token } = await t.pair(cookie);
    // Anahtar veri okuyamaz / değiştiremez (oturum çerezi gerekir).
    for (const [path, method] of [['/api/state', 'GET'], ['/api/notes', 'GET'], ['/api/devices', 'GET'], ['/api/devices', 'POST']]) {
      const res = await t.call(path, { method, token, body: method === 'POST' ? { name: 'x' } : undefined });
      assert.equal(res.status, 401, `${method} ${path}`);
    }
    // Oturum çereziyle (anahtarsız) hızlı not uç noktası kullanılamaz.
    assert.equal((await t.call('/api/quick-notes', { method: 'POST', cookie, body: quick('dq-c', 'Çerez') })).status, 401);
    // Biçimsiz / bilinmeyen anahtar.
    assert.equal((await t.call('/api/quick-notes', { method: 'POST', token: 'abc', body: quick('dq-x', 'x') })).status, 401);
    assert.equal((await t.call('/api/quick-notes', { method: 'POST', token: 'f'.repeat(64), body: quick('dq-x', 'x') })).status, 401);
    // Yabancı Origin (CSRF koruması) bu uçta da geçerli.
    assert.equal((await t.call('/api/quick-notes', { method: 'POST', token, origin: 'https://evil.test', body: quick('dq-o', 'x') })).status, 403);

    assert.equal((await t.call('/api/quick-notes', { method: 'POST', token, body: quick('dq-ok', 'Geçerli') })).status, 200);
    await t.call(`/api/devices/${device.id}`, { method: 'DELETE', cookie });
    const revoked = await t.call('/api/quick-notes', { method: 'POST', token, body: quick('dq-after', 'Kaldırıldı') });
    assert.equal(revoked.status, 401);
    assert.equal(revoked.data.code, 'device_unauthorized');
    assert.deepEqual((await t.call('/api/notes', { cookie })).data.notes.map((n) => n.id), ['dq-ok']);
  } finally { t.close(); }
});

test(`Hızlı not: günlük ${QUICK_NOTES_PER_DAY} sınırı 429 döner; sorgu bütçesi küçük kalır`, async () => {
  const t = setup({ maxQueries: 4 });
  try {
    const cookie = await t.login();
    t.resetQueries();
    const { token } = await t.pair(cookie);
    t.resetQueries();
    assert.equal((await t.call('/api/quick-notes', { method: 'POST', token, body: quick('dq-a', 'Bir') })).status, 200);
    t.resetQueries();
    t.sqlite.prepare('UPDATE usage_counters SET amount=? WHERE key=?').run(QUICK_NOTES_PER_DAY, quickNoteKey());
    const res = await t.call('/api/quick-notes', { method: 'POST', token, body: quick('dq-b', 'İki') });
    assert.equal(res.status, 429);
    assert.equal(res.data.code, 'quick_note_limit');
    t.resetQueries();
    // Sınır doluyken bile daha önce kaydedilmiş notun yeniden gönderimi başarılı sayılır (kuyruk tıkanmaz).
    assert.equal((await t.call('/api/quick-notes', { method: 'POST', token, body: quick('dq-a', 'Bir') })).data.duplicate, true);
  } finally { t.close(); }
});

test('Bağlantı kodu: oluştur/ayrıştır, geçersiz kodları reddet', () => {
  const token = 'a'.repeat(64);
  const code = buildPairingCode({ origin: 'https://ritim.example.workers.dev', token, palette: 'ocean', theme: 'system' });
  assert.equal(code, `ritim1|https://ritim.example.workers.dev|${token}|ocean|system`);
  assert.deepEqual(parsePairingCode(`  ${code}\n`), {
    origin: 'https://ritim.example.workers.dev', token, palette: 'ocean', theme: 'system',
  });
  assert.ok(parsePairingCode(`ritim1|http://127.0.0.1:5174|${token}|forest|dark`), 'yerel wrangler dev');
  for (const bad of [
    '',
    `ritim2|https://a.test|${token}|ocean|dark`,
    `ritim1|http://a.test|${token}|ocean|dark`,
    `ritim1|https://a.test/yol|${token}|ocean|dark`,
    `ritim1|https://a.test|${'A'.repeat(64)}|ocean|dark`,
    `ritim1|https://a.test|${token}|neon|dark`,
    `ritim1|https://a.test|${token}|ocean|dim`,
    `ritim1|https://a.test|${token}|ocean`,
  ]) assert.equal(parsePairingCode(bad), null, bad);
});

test('readAppearance: uygulamadaki palet/tema; yoksa veya engelliyse varsayılan', () => {
  const store = (values) => ({ getItem: (key) => values[key] ?? null });
  assert.deepEqual(readAppearance(store({ 'ritim-palette': 'amber', 'ritim-theme': 'light' })), { palette: 'amber', theme: 'light' });
  assert.deepEqual(readAppearance(store({ 'ritim-palette': 'neon', 'ritim-theme': 'x' })), { palette: 'youtube', theme: 'dark' });
  assert.deepEqual(readAppearance({ getItem() { throw Error('blocked'); } }), { palette: 'youtube', theme: 'dark' });
});

test('Ayarlar kartı: önizlemede kapalı, hesapta bağlantı formu ve boş cihaz listesi', () => {
  const { default: DesktopQuickNoteSettings } = loadComponent('../src/components/DesktopQuickNoteSettings.tsx', import.meta.url);
  const client = { list: async () => [], create: async () => { throw Error('x'); }, remove: async () => {} };
  const demo = renderToStaticMarkup(createElement(DesktopQuickNoteSettings, { demo: true, client }));
  assert.match(demo, /Masaüstü Kıvılcım/);
  assert.match(demo, /önizlemede kapalıdır/);
  assert.doesNotMatch(demo, /Bağlantı kodu oluştur/);

  const live = renderToStaticMarkup(createElement(DesktopQuickNoteSettings, { client }));
  assert.match(live, /Bağlantı kodu oluştur/);
  assert.match(live, /Henüz bağlı cihaz yok/);
  assert.doesNotMatch(live, /disabled=""/);

  const offline = renderToStaticMarkup(createElement(DesktopQuickNoteSettings, { readOnly: true, client }));
  assert.match(offline, /Çevrimdışıyken/);
  assert.match(offline, /disabled=""/);
});

test('Hızlı not alanları: GET /api/quick-notes/spaces ve space alanlı POST /api/quick-notes çalışır', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const { token } = await t.pair(cookie);

    // Anahtarsız reddedilir
    const unauth = await t.call('/api/quick-notes/spaces');
    assert.equal(unauth.status, 401);

    // Proje alanı ekle ve /api/quick-notes/spaces ile oku
    const st = await t.call('/api/state', { cookie });
    const { entries: _e, days: _d, habitDays: _h, ...cfg } = st.data.data;
    const putSt = await t.call('/api/state', {
      method: 'PUT',
      cookie,
      body: {
        revision: st.data.revision,
        patch: {
          config: {
            ...cfg,
            projectSpaces: [
              { id: 'sp-deneme', name: 'Deneme Space', code: 'D1', color: '#2f855a', archived: false, createdAt: 1_700_000_000_000 },
              { id: 'sp-arch', name: 'Eski', code: 'ES', color: '#888888', archived: true, createdAt: 1_700_000_000_001 },
            ],
          },
        },
      },
    });
    assert.equal(putSt.status, 200);

    const spRes = await t.call('/api/quick-notes/spaces', { token });
    assert.equal(spRes.status, 200);
    assert.ok(Array.isArray(spRes.data.spaces));
    assert.equal(spRes.data.spaces[0].type, 'project');
    assert.equal(spRes.data.spaces[0].id, 'sp-deneme');
    assert.equal(spRes.data.spaces[0].color, '#2f855a');
    assert.ok(!spRes.data.spaces.some((s) => s.id === 'sp-arch'), 'arşivli alan gelmemeli');
    assert.ok(spRes.data.spaces.some((s) => s.type === 'course' && s.id === 'de'), 'dersler listelenmeli');

    // Seçili alana not gönder -> inbox: false, space dolu
    const posted = await t.call('/api/quick-notes', {
      method: 'POST',
      token,
      body: { ...quick('qn-space-1', 'Alana giden not'), space: { type: 'project', id: 'sp-deneme' } },
    });
    assert.equal(posted.status, 200);
    const notes = await t.call('/api/notes', { cookie });
    const saved = notes.data.notes.find((n) => n.id === 'qn-space-1');
    assert.deepEqual(saved.space, { type: 'project', id: 'sp-deneme' });
    assert.equal(saved.inbox, false);

    // Geçersiz alan reddedilir
    const bad = await t.call('/api/quick-notes', {
      method: 'POST',
      token,
      body: { ...quick('qn-space-bad', 'x'), space: { type: 'bogus', id: '1' } },
    });
    assert.equal(bad.status, 400);
    assert.equal(bad.data.code, 'invalid_space');
  } finally {
    t.close();
  }
});
