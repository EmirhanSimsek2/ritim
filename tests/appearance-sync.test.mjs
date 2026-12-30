// v3.1 Paket 6: görünüm tercihlerini hesapla eşitleme — şema, yerel okuma/yazma, karar, yedek, Worker koruması, Ayarlar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  APPEARANCE_BACKUP_KEY,
  APPEARANCE_KEYS,
  APPEARANCE_MARKER_KEY,
  MAX_APPEARANCE_TOTAL,
  appearanceSchema,
  backupLocalAppearance,
  clearAppearanceBackup,
  decideAppearanceSync,
  isUntouchedAppearance,
  keepTemplates,
  readAppearanceBackup,
  readAppearanceMarker,
  readLocalAppearance,
  readTemplateBase,
  sameAppearance,
  writeAppearanceMarker,
  writeLocalAppearance,
  writeTemplateBase,
} from '../src/lib/appearance-sync.ts';
import { initialState, stateSchema } from '../src/lib/model.ts';
import { getPatch } from '../src/lib/patch.ts';
import { demoState } from '../src/lib/demo.ts';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

function store(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}

const ZEN = {
  'ritim-theme': 'dark',
  'ritim-palette': 'night',
  'ritim-custom-theme': JSON.stringify({ enabled: true, accent: '#7c5cff', stops: [{ x: 20, y: 30, color: '#7c5cff' }] }),
  'ritim-locale': 'tr',
};

test('şema: yalnızca eşitlenen anahtarlar; değer ve toplam boyut sınırı; eski kayıtlarda alan yok', () => {
  assert.equal(appearanceSchema.safeParse({ values: ZEN, updatedAt: 1 }).success, true);
  assert.equal(appearanceSchema.safeParse({ values: { 'ritim-session': 'x' }, updatedAt: 1 }).success, false);
  assert.equal(appearanceSchema.safeParse({ values: { 'ritim-theme': 'x'.repeat(16_001) }, updatedAt: 1 }).success, false);
  const big = Object.fromEntries(APPEARANCE_KEYS.slice(0, 3).map((k) => [k, 'x'.repeat(15_000)]));
  assert.ok(3 * 15_000 > MAX_APPEARANCE_TOTAL);
  assert.equal(appearanceSchema.safeParse({ values: big, updatedAt: 1 }).success, false);
  assert.equal(stateSchema.safeParse(initialState()).success, true);
  assert.equal(stateSchema.safeParse({ ...initialState(), appearance: { values: ZEN, updatedAt: 5 } }).success, true);
  assert.equal(stateSchema.safeParse(demoState()).success, true);
});

test('yerel okuma/yazma: yalnızca eşitlenen anahtarlar; uzakta olmayan eşitlenen anahtar silinir, diğerleri korunur', () => {
  const s = store({ ...ZEN, 'ritim-notif-dismissed': '{"a":"2026-12-09"}', 'ritim-last-backup-at': '123' });
  assert.deepEqual(readLocalAppearance(s), ZEN);
  writeLocalAppearance({ 'ritim-theme': 'light', 'ritim-palette': 'ocean' }, s);
  assert.deepEqual(readLocalAppearance(s), { 'ritim-theme': 'light', 'ritim-palette': 'ocean' });
  assert.equal(s.map.get('ritim-notif-dismissed'), '{"a":"2026-12-09"}', 'cihaza özel susturmalar eşitlenmez');
  assert.equal(s.map.get('ritim-last-backup-at'), '123', 'cihazın yedek bilgisi eşitlenmez');
  assert.deepEqual(readLocalAppearance(null), {});
  const blocked = { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); }, removeItem() {} };
  assert.deepEqual(readLocalAppearance(blocked), {});
  assert.doesNotThrow(() => writeLocalAppearance(ZEN, blocked));
  assert.equal(sameAppearance({ 'ritim-theme': 'dark' }, { 'ritim-theme': 'dark' }), true);
  assert.equal(sameAppearance({ 'ritim-theme': 'dark' }, {}), false);
});

test('karar: uzak yeni → uygula (aynıysa yalnızca işaretle); uzak yok → yerel doluysa yaz; yerel değiştiyse yaz', () => {
  const remote = { values: ZEN, updatedAt: 200 };
  assert.deepEqual(decideAppearanceSync(remote, {}, 0), { kind: 'apply', values: ZEN, updatedAt: 200 });
  assert.deepEqual(decideAppearanceSync(remote, { 'ritim-theme': 'dark' }, 100).kind, 'apply');
  assert.deepEqual(decideAppearanceSync(remote, ZEN, 0), { kind: 'mark', updatedAt: 200 });
  assert.deepEqual(decideAppearanceSync(undefined, {}, 0), { kind: 'none' });
  assert.deepEqual(decideAppearanceSync(undefined, ZEN, 0), { kind: 'push', values: ZEN });
  assert.deepEqual(decideAppearanceSync(remote, ZEN, 200), { kind: 'none' });
  const changed = { ...ZEN, 'ritim-palette': 'forest' };
  assert.deepEqual(decideAppearanceSync(remote, changed, 200), { kind: 'push', values: changed });
});

test('işaret ve yerel yedek: üzerine yazılmadan önceki görünüm saklanır, bozuk yedek yok sayılır', () => {
  const s = store();
  assert.equal(readAppearanceMarker(s), 0);
  writeAppearanceMarker(1234, s);
  assert.equal(s.map.get(APPEARANCE_MARKER_KEY), '1234');
  assert.equal(readAppearanceMarker(s), 1234);
  assert.equal(readAppearanceMarker(store({ [APPEARANCE_MARKER_KEY]: 'abc' })), 0);

  backupLocalAppearance({}, 1, s);
  assert.equal(readAppearanceBackup(s), null, 'boş görünüm yedeklenmez');
  backupLocalAppearance(ZEN, 99, s);
  assert.deepEqual(readAppearanceBackup(s), { savedAt: 99, values: ZEN });
  clearAppearanceBackup(s);
  assert.equal(readAppearanceBackup(s), null);
  assert.equal(readAppearanceBackup(store({ [APPEARANCE_BACKUP_KEY]: '{bozuk' })), null);
  assert.equal(readAppearanceBackup(store({ [APPEARANCE_BACKUP_KEY]: JSON.stringify({ savedAt: 1, values: { kotu: 'x' } }) })), null);
});

const TEMPLATES = 'ritim-custom-theme-templates';
const tpl = (id, name = id) => ({ id, name, config: { enabled: true, stops: [{ id: 's1', color: '#10b981', x: 50, y: 50 }] } });
const withTemplates = (values, ...list) => ({ ...values, [TEMPLATES]: JSON.stringify(list) });
const ids = (values) => JSON.parse(values[TEMPLATES] ?? '[]').map((item) => item.id);

test('depolaması boşalan cihazın hali "önceki görünüm" olmaz; eski sürümün bıraktığı boş yedek de sunulmaz', () => {
  const wiped = [{}, { 'ritim-locale': 'tr' }, { 'ritim-locale': 'tr', 'ritim-theme': 'dark', 'ritim-palette': 'youtube' }];
  for (const values of wiped) {
    const s = store();
    assert.equal(isUntouchedAppearance(values), true);
    backupLocalAppearance(values, 1, s);
    assert.equal(s.map.has(APPEARANCE_BACKUP_KEY), false);
    assert.equal(readAppearanceBackup(store({ [APPEARANCE_BACKUP_KEY]: JSON.stringify({ savedAt: 1, values }) })), null);
  }
  assert.equal(isUntouchedAppearance({ 'ritim-locale': 'en' }), false);
  assert.equal(isUntouchedAppearance(withTemplates({}, tpl('a'))), false);
});

test('şablonlar: başka cihazın görünümü uygulanırken henüz eşitlenmemiş şablon kalır, silinen geri gelmez', () => {
  const remote = { values: withTemplates(ZEN, tpl('a')), updatedAt: 200 };
  const added = decideAppearanceSync(remote, withTemplates({ 'ritim-theme': 'light' }, tpl('b')), 100, []);
  assert.equal(added.kind, 'apply');
  assert.equal(added.values['ritim-theme'], 'dark');
  assert.deepEqual(ids(added.values), ['a', 'b']);
  // 'b' was in the account at the last sync, so another device deleted it.
  const deleted = decideAppearanceSync(remote, withTemplates(ZEN, tpl('b'), tpl('a')), 100, ['a', 'b']);
  assert.deepEqual(ids(deleted.values), ['a']);
  // A template saved here after the last sync, on top of one the account already has.
  const both = decideAppearanceSync(remote, withTemplates(ZEN, tpl('b'), tpl('a')), 100, ['a']);
  assert.deepEqual(ids(both.values), ['a', 'b']);
});

test('şablonlar: hesaba yazarken yalnızca burada silinenler gider; bozuk değer hiçbirini düşürmez', () => {
  const account = withTemplates(ZEN, tpl('a'), tpl('b'));
  assert.deepEqual(ids(keepTemplates({ 'ritim-locale': 'tr' }, account)), ['a', 'b']);
  assert.deepEqual(ids(keepTemplates(withTemplates(ZEN, tpl('a')), account, ['a', 'b'])), ['a']);
  assert.deepEqual(ids(keepTemplates({ ...ZEN, [TEMPLATES]: '{bozuk' }, account)), ['a', 'b']);
  const same = withTemplates(ZEN, tpl('a', 'Yeni ad'));
  assert.equal(keepTemplates(same, withTemplates(ZEN, tpl('a', 'Eski ad'))), same, 'aynı şablonda bu taraf kazanır');
  const s = store();
  assert.deepEqual(readTemplateBase(s), []);
  writeTemplateBase(account, s);
  assert.deepEqual(readTemplateBase(s), ['a', 'b']);
  writeTemplateBase({}, s);
  assert.deepEqual(readTemplateBase(s), []);
});

test('Worker PUT /api/state: görünüm senkronunu bilmeyen istemci hesaptaki görünüm kopyasını silmez', async () => {
  const { DB, close } = sqliteD1();
  try {
    const key = 'c'.repeat(40);
    const env = { DB, LOGIN_KEY_HASH: await digest(key), ASSETS: { fetch: async () => new Response('ok') } };
    const origin = 'https://ritim.test';
    const login = await worker.fetch(
      new Request(`${origin}/api/login`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ key }) }),
      env,
    );
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const get = async () => (await worker.fetch(new Request(`${origin}/api/state`, { headers: { cookie } }), env)).json();
    const put = (revision, patch) =>
      worker.fetch(
        new Request(`${origin}/api/state`, {
          method: 'PUT',
          headers: { origin, cookie, 'content-type': 'application/json' },
          body: JSON.stringify({ revision, patch }),
        }),
        env,
      );
    const first = await get();
    const withAppearance = { ...first.data, appearance: { values: ZEN, updatedAt: 500 } };
    const r1 = await put(first.revision, getPatch(first.data, withAppearance));
    assert.equal(r1.status, 200);
    const { entries: _e, days: _d, habitDays: _h, appearance: _a, ...legacy } = withAppearance;
    legacy.activities = [...legacy.activities, 'Yüzme'];
    const r2 = await put((await r1.json()).revision, { config: legacy });
    assert.equal(r2.status, 200);
    const after = await get();
    assert.deepEqual(after.data.appearance, { values: ZEN, updatedAt: 500 });
    const bad = { ...after.data, appearance: { values: { 'ritim-session': 'x' }, updatedAt: 600 } };
    assert.equal((await put(after.revision, getPatch(after.data, bad))).status, 400);
  } finally {
    close();
  }
});

test('Ayarlar › Görünüm: senkron açıklaması ve "tüm cihazlara uygula"; yedek varsa "önceki görünüme dön"', () => {
  const { default: SettingsView } = loadComponent('../src/components/SettingsView.tsx', import.meta.url);
  const props = {
    state: demoState(),
    revision: 1,
    demo: false,
    saving: false,
    syncError: '',
    syncLabel: '',
    exportData() {},
    logout() {},
    onEditActivities() {},
    reload: async () => true,
    onPushAppearance() {},
  };
  const html = renderToStaticMarkup(createElement(SettingsView, props));
  assert.match(html, /data-testid="appearance-sync"/);
  assert.match(html, /son değiştirdiğin cihaz kazanır/);
  assert.match(html, /Bu cihazın görünümünü tüm cihazlara uygula/);
  assert.doesNotMatch(html, /önceki görünümüne dön/);
  const withBackup = renderToStaticMarkup(
    createElement(SettingsView, { ...props, hasAppearanceBackup: true, onRestoreAppearance() {} }),
  );
  assert.match(withBackup, /Bu cihazın önceki görünümüne dön/);
  const demo = renderToStaticMarkup(createElement(SettingsView, { ...props, onPushAppearance: undefined }));
  assert.doesNotMatch(demo, /appearance-sync/);
});
