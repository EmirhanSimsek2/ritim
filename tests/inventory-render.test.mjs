import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { demoInventory } from '../src/lib/demo.ts';
import { createApiInventoryClient, createMemoryInventoryClient } from '../src/lib/inventory-api.ts';
import {
  categoryChoices,
  categoryCounts,
  categoryLabel,
  clampQuantity,
  createQuantityBatcher,
  filterInventory,
  groupInventory,
  integratedCandidates,
} from '../src/inventory/logic.ts';
import { translate } from '../src/i18n/index.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: InventoryView } = loadComponent('../src/inventory/InventoryView.tsx', import.meta.url);
const { default: InventoryItemForm } = loadComponent('../src/inventory/InventoryItemForm.tsx', import.meta.url);
const { default: CommandPalette } = loadComponent('../src/components/CommandPalette.tsx', import.meta.url);
const { default: InventoryCategoryMove } = loadComponent('../src/inventory/InventoryCategoryMove.tsx', import.meta.url);

const items = demoInventory(1_700_000_000_000);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const noop = () => {};

function renderView(props = {}) {
  return renderToStaticMarkup(
    createElement(InventoryView, { client: createMemoryInventoryClient(), initialItems: items, ...props }),
  );
}

test('InventoryView: arama, kategori filtresi, kategoriye gruplu liste, − / + düğmeleri ve Parça ekle render edilir', () => {
  const html = renderView();
  assert.match(html, /data-testid="inventory-view"/);
  assert.match(html, /type="search"/);
  assert.match(html, /data-testid="inventory-category-filter"/);
  assert.match(html, /data-testid="inventory-add-btn"/);
  assert.match(html, /Parça ekle/);
  // Gruplar varsayılan kategori sırasında; her satırda ad, değer, adet ve − / + var.
  const order = ['Mikrodenetleyici', 'Sensör', 'Transistör / MOSFET', 'Direnç', 'Kondansatör', 'LED', 'Modül', 'Kablo / Konnektör'];
  const positions = order.map((name) => html.indexOf(`data-category="${name}"`));
  assert.ok(positions.every((position) => position >= 0), 'her kategori grubu görünmeli');
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'gruplar varsayılan sırada olmalı');
  assert.match(html, /Arduino Uno R3/);
  assert.match(html, /ATmega328P/);
  assert.match(html, /data-inventory-dec="demo-inv-1"/);
  assert.match(html, /data-inventory-inc="demo-inv-1"/);
  assert.match(html, /aria-label="Arduino Uno R3: adedi azalt"/);
  assert.match(html, /aria-label="Arduino Uno R3: düzenle"/);
  assert.match(html, /10 çeşit · 224 adet/);
  // Form kapalıyken diyalog yok.
  assert.doesNotMatch(html, /data-testid="inventory-form"/);
});

test('InventoryView: boş envanterde yönlendirme gösterilir', () => {
  const html = renderView({ initialItems: [] });
  assert.match(html, /Envanterin henüz boş/);
  assert.match(html, /data-testid="inventory-add-btn"/);
  assert.doesNotMatch(html, /inventory-group"/);
});

test('InventoryView: çevrimdışı önbellek/bekleyen bandı ve 409 çakışma seçenekleri render edilir', () => {
  const html = renderView({
    initialFromCache: true,
    initialPending: 2,
    initialConflicts: [
      {
        seq: 7,
        kind: 'inventory-put',
        itemId: items[0].id,
        localItem: { ...items[0], quantity: 9 },
        serverItem: { ...items[0], quantity: 4, version: 2 },
        error: 'Parça başka bir cihazda değişti.',
      },
    ],
  });
  assert.match(html, /data-testid="inventory-offline-banner"/);
  assert.match(html, /Çevrimdışı önbellekten gösteriliyor/);
  assert.match(html, /2 değişiklik senkron bekliyor/);
  assert.match(html, /data-testid="inventory-conflict-panel"/);
  assert.match(html, /Arduino Uno R3 başka bir cihazda değişti/);
  assert.match(html, /Bu cihazda: 9 adet/);
  assert.match(html, /Sunucuda: 4 adet/);
  assert.match(html, /data-conflict-server="7"/);
  assert.match(html, /data-conflict-local="7"/);
  assert.match(html, /Sunucudakini al/);
  assert.match(html, /Benimkini uygula/);
});

test('InventoryItemForm: yeni parça formu özel kategori seçeneğini sunar; düzenlemede onaylı silme düğmesi vardır', () => {
  const base = {
    categories: categoryChoices(items),
    defaultCategory: 'Sensör',
    busy: false,
    error: '',
    onSubmit: noop,
    onDelete: noop,
    onClose: noop,
  };
  const addHtml = renderToStaticMarkup(createElement(InventoryItemForm, { ...base, item: null }));
  assert.match(addHtml, /data-testid="inventory-form"/);
  assert.match(addHtml, /role="dialog"/);
  assert.match(addHtml, /Özel kategori…/);
  assert.match(addHtml, /<option value="Sensör" selected/);
  assert.doesNotMatch(addHtml, /data-testid="inventory-delete-btn"/);
  assert.doesNotMatch(addHtml, /data-testid="inventory-delete-confirm"/);

  const editHtml = renderToStaticMarkup(createElement(InventoryItemForm, { ...base, item: items[0] }));
  assert.match(editHtml, /Parçayı düzenle/);
  assert.match(editHtml, /value="Arduino Uno R3"/);
  assert.match(editHtml, /data-testid="inventory-delete-btn"/);
  // Silme ilk tıklamada değil, onay adımından sonra yapılır: onay paneli başlangıçta kapalıdır.
  assert.doesNotMatch(editHtml, /inventory-delete-yes/);

  // Özel kategorili parça: kategori seçicide bulunur (kaybolmaz).
  const custom = { ...items[0], category: 'Step motor' };
  const customHtml = renderToStaticMarkup(
    createElement(InventoryItemForm, { ...base, categories: categoryChoices([custom]), item: custom }),
  );
  assert.match(customHtml, /<option value="Step motor" selected/);
});

test('categoryLabel: varsayılan kategoriler dile göre çevrilir, özel kategoriler olduğu gibi kalır', () => {
  const tr = (key) => translate('tr', key);
  const en = (key) => translate('en', key);
  assert.equal(categoryLabel('Sensör', tr), 'Sensör');
  assert.equal(categoryLabel('Sensör', en), 'Sensor');
  assert.equal(categoryLabel('Kablo / Konnektör', en), 'Cable / Connector');
  assert.equal(categoryLabel('Step motor', en), 'Step motor');
  assert.equal(categoryLabel('constructor', en), 'constructor');
});

test('CommandPalette: Envanter\'e git ve Parça ekle komutları yalnızca işleyiciler verilince görünür', () => {
  const props = {
    open: true,
    navItems: [{ id: 'inventory', label: 'Envanter' }],
    notes: [],
    onClose: noop,
    onNavigate: noop,
    onQuickCapture: noop,
    onSelectNote: noop,
  };
  const without = renderToStaticMarkup(createElement(CommandPalette, props));
  assert.doesNotMatch(without, /action-inventory-go/);
  const withHandlers = renderToStaticMarkup(
    createElement(CommandPalette, { ...props, onOpenInventory: noop, onAddInventoryItem: noop }),
  );
  assert.match(withHandlers, /data-command-id="action-inventory-go"/);
  assert.match(withHandlers, /Envanter&#x27;e git/);
  assert.match(withHandlers, /data-command-id="action-inventory-add"/);
  assert.match(withHandlers, /Parça ekle/);
  assert.match(withHandlers, /data-command-id="tab-inventory"/);
});

test('logic: Türkçe duyarsız arama, kategori filtresi, gruplama ve özel kategori sırası', () => {
  assert.equal(filterInventory(items, 'IRLZ', null).length, 1);
  assert.equal(filterInventory(items, 'kirmizi', null)[0]?.name, 'LED');
  assert.equal(filterInventory(items, 'sensor', null).length, 2);
  assert.equal(filterInventory(items, '', 'LED').length, 1);
  assert.equal(filterInventory(items, 'dht', 'LED').length, 0);

  const withCustom = [
    ...items,
    { ...items[0], id: 'c1', name: 'NEMA 17', category: 'Step motor' },
    { ...items[0], id: 'c2', name: 'Buzzer', category: 'Ağ' },
  ];
  const groups = groupInventory(withCustom);
  const names = groups.map((group) => group.category);
  assert.deepEqual(names.slice(0, 3), ['Mikrodenetleyici', 'Sensör', 'Transistör / MOSFET']);
  assert.deepEqual(names.slice(-2), ['Ağ', 'Step motor'], 'özel kategoriler sonda, alfabetik');
  const micro = groups.find((group) => group.category === 'Mikrodenetleyici');
  assert.deepEqual(micro.items.map((item) => item.name), ['Arduino Uno R3', 'ESP32 DevKit V1']);

  assert.equal(categoryCounts(withCustom).find((entry) => entry.category === 'Sensör').count, 2);
  assert.ok(categoryChoices(withCustom).includes('Step motor'));
  assert.ok(categoryChoices([]).includes('Diğer'));

  assert.equal(clampQuantity(-3), 0);
  assert.equal(clampQuantity(2_000_000), 1_000_000);
  assert.equal(clampQuantity(4.9), 4);
});

test('createQuantityBatcher: hızlı dokunuşlar birleşir ve yalnızca son değer gönderilir', async () => {
  const sent = [];
  const batcher = createQuantityBatcher({
    delayMs: 15,
    send: async (id, quantity) => {
      sent.push([id, quantity]);
    },
  });
  batcher.tap('a', 1);
  batcher.tap('a', 2);
  batcher.tap('a', 3);
  batcher.tap('b', 7);
  assert.equal(batcher.hasPending('a'), true);
  await sleep(60);
  assert.deepEqual(sent.sort(), [['a', 3], ['b', 7]]);
  assert.equal(batcher.hasPending('a'), false);

  // flush gecikmeyi beklemeden bekleyen değeri gönderir.
  sent.length = 0;
  batcher.tap('a', 9);
  await batcher.flush('a');
  assert.deepEqual(sent, [['a', 9]]);
});

test('createQuantityBatcher: gönderim sürerken gelen dokunuşlar aynı anda ikinci istek açmaz', async () => {
  const sent = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let release = noop;
  const batcher = createQuantityBatcher({
    delayMs: 10,
    send: async (id, quantity) => {
      sent.push([id, quantity]);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => {
        release = resolve;
      });
      inFlight--;
    },
  });
  batcher.tap('a', 1);
  await sleep(30); // 1 gönderimde, sunucu yanıtı bekleniyor
  batcher.tap('a', 2);
  batcher.tap('a', 3);
  await sleep(30); // gecikme doldu ama ilk gönderim bitmediği için yeni istek yok
  assert.deepEqual(sent, [['a', 1]]);
  release();
  await sleep(10); // son değer (3) ayrıca gönderilir
  assert.deepEqual(sent, [['a', 1], ['a', 3]]);
  const done = batcher.flush('a');
  release();
  await done;
  assert.equal(maxInFlight, 1);
  assert.equal(batcher.hasPending('a'), false);
});

test('Bellek-içi istemci: sürüm kilidi sunucuyla aynı çalışır (ekle, güncelle, 409, sil)', async () => {
  const client = createMemoryInventoryClient();
  const [first] = await client.list();
  const added = { ...first, id: 'yeni-1', name: 'Servo', version: 1 };
  const created = await client.save(added, 0);
  assert.equal(created.ok, true);
  assert.equal(created.item.version, 1);
  const dup = await client.save(added, 0);
  assert.equal(dup.ok, false);
  assert.equal(dup.conflict, true, 'baseVersion=0 yalnızca yoksa ekler');
  const stale = await client.save({ ...added, quantity: 5 }, 2);
  assert.equal(stale.ok, false);
  assert.equal(stale.conflict, true, 'sürüm tutmazsa 409');
  assert.equal(stale.serverItem.version, 1);
  const updated = await client.save({ ...added, quantity: 5 }, 1);
  assert.equal(updated.ok, true);
  assert.equal(updated.item.version, 2);
  assert.equal((await client.remove('yeni-1', 1)).ok, false, 'eski sürümle silinemez');
  assert.equal((await client.remove('yeni-1', 2)).ok, true);
  assert.equal((await client.list()).length, 10);
});

test('API istemcisi: GET/PUT/DELETE adresleri, 409 gövdesindeki sunucu kaydı ve geçersiz kayıtların elenmesi', async () => {
  const calls = [];
  const server = { ...items[0], version: 4 };
  const fetcher = async (url, init = {}) => {
    calls.push([init.method ?? 'GET', url, init.body]);
    if (url === '/api/inventory') {
      return Response.json({ items: [items[1], { id: 'bozuk' }] });
    }
    if (init.method === 'PUT') {
      const body = JSON.parse(init.body);
      if (body.baseVersion === 1) return Response.json({ error: 'çakıştı', item: server }, { status: 409 });
      return Response.json({ version: body.baseVersion + 1, updatedAt: 123 });
    }
    return Response.json({ ok: true });
  };
  const client = createApiInventoryClient({ fetch: fetcher, timeoutMs: 0 });
  const listed = await client.list();
  assert.deepEqual(listed.map((item) => item.id), [items[1].id], 'geçersiz kayıt atlanmalı');

  const conflict = await client.save(items[0], 1);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.serverItem.version, 4);

  const saved = await client.save(items[0], 3);
  assert.equal(saved.ok, true);
  assert.equal(saved.item.version, 4);
  assert.equal(saved.item.updatedAt, 123);

  assert.equal((await client.remove('demo-inv-1', 4)).ok, true);
  assert.deepEqual(calls.at(-1).slice(0, 2), ['DELETE', '/api/inventory/demo-inv-1?baseVersion=4']);
});

test('Envanter: sade bağlama — tembel yükleme, NAV_ITEMS sırası, ?bolum=envanter ve palet değişkenli CSS', () => {
  const tracker = readFileSync(new URL('../src/Tracker.tsx', import.meta.url), 'utf8');
  assert.match(tracker, /const\s+InventoryView\s*=\s*lazy\(\(\)\s*=>\s*import\(['"]\.\/inventory\/InventoryView['"]\)\)/);
  assert.doesNotMatch(tracker, /^import\s+(?!type\b).*from\s+['"]\.\/inventory\//m);
  assert.match(tracker, /<ErrorBoundary\s+scope="inventory">\s*<Suspense\s+fallback=\{<TabLoading\b/);
  assert.match(
    tracker,
    /id: 'notes'[^\n]*\n\s*\{ id: 'inventory', label: 'Envanter'[^\n]*\n\s*\{ id: 'projects', label: 'Projeler'[^\n]*\n\s*\{ id: 'settings'/,
  );
  assert.match(tracker, /const SECONDARY_TABS = \[[^\]]*'inventory'[^\]]*\]/);
  assert.match(tracker, /section === 'envanter'\) return 'inventory'/);

  const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(main, /inventory\.css/, 'inventory.css ilk açılış paketine girmemeli');
  const view = readFileSync(new URL('../src/inventory/InventoryView.tsx', import.meta.url), 'utf8');
  assert.match(view, /import\s+['"]\.\.\/inventory\.css['"]/);
  assert.match(view, /const\s+loadItems\s*=\s*useCallback\([\s\S]*?\[commit,\s*syncFromCache\]/);

  const css = readFileSync(new URL('../src/inventory.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'inventory.css içinde sabit hex renk olmamalı');
  assert.doesNotMatch(css, /\b(?:rgb|hsl)a?\(/, 'inventory.css içinde sabit renk işlevi olmamalı');
  for (const token of ['--paper', '--ink', '--line', '--muted', '--green', '--light']) {
    assert.ok(css.includes(token), `inventory.css içinde ${token} kullanılmalı`);
  }
});

test('InventoryView: azalan parçada rozet, "Azalanlar" filtresi ve "Azalanları kopyala"; form eşik alanını gösterir', () => {
  const plain = items.map(({ minQuantity, ...rest }) => rest);
  const low = { ...plain[0], id: 'low-1', quantity: 1, minQuantity: 5 };
  const html = renderView({ initialItems: [low, ...plain.slice(1)] });
  assert.match(html, /data-item-id="low-1" data-low="true"/);
  assert.match(html, /class="inventory-low-badge"/);
  assert.match(html, /<option value="__low__">Azalanlar \(1\)<\/option>/);
  assert.match(html, /data-testid="inventory-copy-low"/);

  const none = renderView({ initialItems: plain });
  assert.doesNotMatch(none, /inventory-low-badge|inventory-copy-low|__low__/, 'eşik yoksa uyarı görünmez');

  const form = renderToStaticMarkup(
    createElement(InventoryItemForm, {
      item: low, categories: ['Diğer'], defaultCategory: 'Diğer', busy: false, error: '',
      onSubmit: noop, onDelete: noop, onClose: noop,
    }),
  );
  assert.match(form, /name="minQuantity"[^>]*value="5"/);
  assert.match(form, /Azalma uyarısı \(en az\)/);
});

const chip = (id, name, category, spec = '') => ({ ...items[0], id, name, category, spec });

test('integratedCandidates: başka kategorideki çipler bulunur; Entegre olanlar ve gizlenenler atlanır', () => {
  const list = [
    ...items,
    chip('ic-1', 'NE555', 'Diğer', 'DIP-8'),
    chip('ic-2', 'LM358', 'Modül'),
    chip('ic-3', '74HC595', 'Entegre'),
    chip('ic-4', 'LM2596 buck', 'Modül', 'Ayarlı kart'),
  ];
  assert.deepEqual(integratedCandidates(list).map((item) => item.id), ['ic-1', 'ic-2']);
  assert.deepEqual(integratedCandidates(list, new Set(['ic-2'])).map((item) => item.id), ['ic-1']);
  assert.deepEqual(integratedCandidates(items), []);
  assert.equal(categoryLabel('Entegre', (key) => translate('en', key)), 'Integrated circuit');
});

test('InventoryView: Kategori değiştir düğmesi her zaman, Entegre önerisi yalnızca aday çip varken görünür', () => {
  const plain = renderView();
  assert.match(plain, /data-testid="inventory-catmove-btn"/);
  assert.doesNotMatch(plain, /data-testid="inventory-ic-suggest"/);
  const html = renderView({ initialItems: [...items, chip('ic-1', 'NE555', 'Diğer'), chip('ic-2', 'LM358', 'Modül')] });
  assert.match(html, /data-testid="inventory-ic-suggest"/);
  assert.match(html, /Entegre olabilecek 2 parça/);
  assert.match(html, /data-testid="inventory-ic-review"/);
  assert.match(html, /data-testid="inventory-ic-dismiss"/);
});

test('InventoryCategoryMove: önerilenler başta ve işaretli, hedefteki parçalar gizli, düğme sayıyı ve hedefi söyler', () => {
  const list = [...items, chip('ic-1', 'NE555', 'Diğer'), chip('ic-2', 'LM358', 'Modül'), chip('ic-3', '74HC595', 'Entegre')];
  const html = renderToStaticMarkup(createElement(InventoryCategoryMove, {
    items: list,
    categories: ['Mikrodenetleyici', 'Entegre', 'Diğer'],
    initialTarget: 'Entegre',
    suggestedIds: ['ic-1', 'ic-2'],
    busy: false,
    error: '',
    onSubmit: noop,
    onClose: noop,
  }));
  assert.match(html, /data-testid="inventory-catmove"/);
  assert.match(html, /aria-modal="true"/);
  const order = [...html.matchAll(/data-catmove-item="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order.slice(0, 2), ['ic-2', 'ic-1']);
  assert.ok(!order.includes('ic-3'), 'zaten Entegre olan listelenmez');
  assert.equal(order.length, items.length + 2);
  assert.equal((html.match(/checked=""/g) ?? []).length, 2);
  assert.match(html, /2 parçayı “Entegre” kategorisine taşı/);
  assert.doesNotMatch(html, /data-testid="catmove-custom"/);

  const custom = renderToStaticMarkup(createElement(InventoryCategoryMove, {
    items: list, categories: ['Diğer'], initialTarget: 'Step motor', busy: false, error: '', onSubmit: noop, onClose: noop,
  }));
  assert.match(custom, /data-testid="catmove-custom"[^>]*value="Step motor"|value="Step motor"[^>]*data-testid="catmove-custom"/);
  assert.match(custom, /data-testid="catmove-submit"[^>]*disabled=""|disabled=""[^>]*data-testid="catmove-submit"/);
});
