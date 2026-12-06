import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CATEGORIES, MAX_QUANTITY, inventoryItemSchema, matchesInventory,
} from '../src/lib/inventory.ts';
import { demoInventory } from '../src/lib/demo.ts';
import { parseBackupInventory, prepareImport } from '../src/lib/import-backup.ts';
import { collectBackupInventory } from '../src/lib/export-backup.ts';
import { initialState, stateSchema } from '../src/lib/model.ts';

const item = (patch = {}) => ({
  id: 'p1', name: 'Arduino Uno', category: 'Mikrodenetleyici', spec: 'ATmega328P',
  quantity: 3, createdAt: 1000, updatedAt: 1000, version: 1, ...patch,
});

test('Şema: geçerli parça kabul edilir, spec isteğe bağlıdır ve boşluklar kırpılır', () => {
  assert.equal(inventoryItemSchema.safeParse(item()).success, true);
  const { spec, ...noSpec } = item({ name: '  LED  ' });
  const parsed = inventoryItemSchema.parse(noSpec);
  assert.equal(parsed.spec, '');
  assert.equal(parsed.name, 'LED');
});

test('Şema: sınırlar (ad 1–120, kategori ≤40, spec ≤200, adet 0–1 000 000 tam sayı)', () => {
  const bad = (patch) => assert.equal(inventoryItemSchema.safeParse(item(patch)).success, false, JSON.stringify(patch).slice(0, 60));
  const ok = (patch) => assert.equal(inventoryItemSchema.safeParse(item(patch)).success, true, JSON.stringify(patch).slice(0, 60));
  bad({ name: '' }); bad({ name: '   ' }); bad({ name: 'a'.repeat(121) }); ok({ name: 'a'.repeat(120) });
  bad({ category: '' }); bad({ category: 'k'.repeat(41) }); ok({ category: 'k'.repeat(40) });
  bad({ spec: 's'.repeat(201) }); ok({ spec: 's'.repeat(200) });
  bad({ quantity: -1 }); bad({ quantity: 1.5 }); bad({ quantity: MAX_QUANTITY + 1 });
  ok({ quantity: 0 }); ok({ quantity: MAX_QUANTITY });
  bad({ id: '' }); bad({ version: 0 }); bad({ quantity: '3' });
});

test('Varsayılan kategoriler şartnameyle aynı ve ≤40 karakter', () => {
  assert.deepEqual([...DEFAULT_CATEGORIES], [
    'Mikrodenetleyici', 'Sensör', 'Transistör / MOSFET', 'Entegre', 'Direnç', 'Kondansatör',
    'LED', 'Modül', 'Kablo / Konnektör', 'Diğer',
  ]);
  for (const category of DEFAULT_CATEGORIES) assert.equal(inventoryItemSchema.safeParse(item({ category })).success, true);
});

test('Arama: ad + değer + kategori, Türkçe duyarsız', () => {
  const direnc = item({ name: 'Direnç', category: 'Direnç', spec: '10 kΩ ¼W' });
  assert.equal(matchesInventory(direnc, 'DİRENÇ'), true);
  assert.equal(matchesInventory(direnc, 'direnc'), true);
  assert.equal(matchesInventory(direnc, '10 k'), true);
  const mosfet = item({ name: 'IRLZ44N', category: 'Transistör / MOSFET', spec: '' });
  assert.equal(matchesInventory(mosfet, 'irlz44n'), true);
  assert.equal(matchesInventory(mosfet, 'transistor'), true);
  assert.equal(matchesInventory(mosfet, 'mosfet irlz'), true);
  const sensor = item({ name: 'Işık sensörü', category: 'Sensör', spec: '' });
  assert.equal(matchesInventory(sensor, 'ISIK SENSORU'), true);
  assert.equal(matchesInventory(sensor, 'sensor'), true);
  assert.equal(matchesInventory(sensor, 'kondansatör'), false);
  assert.equal(matchesInventory(sensor, ''), true);
});

test('Demo: ~10 geçerli, benzersiz örnek parça', () => {
  const items = demoInventory(1_800_000_000_000);
  assert.ok(items.length >= 8 && items.length <= 12);
  assert.equal(new Set(items.map((i) => i.id)).size, items.length);
  for (const entry of items) assert.equal(inventoryItemSchema.safeParse(entry).success, true, entry.name);
  assert.ok(items.some((i) => i.category === 'Mikrodenetleyici'));
});

test('Yedek: envanter olmayan eski yedek geçerli; alan doğrulanır', () => {
  assert.deepEqual(parseBackupInventory(undefined), []);
  const incoming = stateSchema.parse(initialState());
  const legacy = prepareImport(incoming, 1);
  assert.equal(legacy.begin.inventory, 0);
  assert.deepEqual(legacy.inventory, []);
  const parsed = parseBackupInventory([item(), item({ id: 'p2' })]);
  const prepared = prepareImport(incoming, 1, [], parsed);
  assert.equal(prepared.begin.inventory, 2);
  assert.deepEqual(prepared.inventory.flat(), parsed);
  assert.throws(() => parseBackupInventory('x'), /envanter/);
  assert.throws(() => parseBackupInventory([item({ quantity: -1 })]), /envanter/);
  assert.throws(() => parseBackupInventory([item(), item()]), /envanter/);
});

test('Yedek: büyük envanter 20 kayıtlık parçalara bölünür', () => {
  const many = Array.from({ length: 45 }, (_, i) => item({ id: 'p' + i }));
  const chunks = prepareImport(stateSchema.parse(initialState()), 1, [], many).inventory;
  assert.deepEqual(chunks.map((c) => c.length), [20, 20, 5]);
});

test('Dışa aktarım: collectBackupInventory /api/inventory listesini döner', async () => {
  const paths = [];
  const items = await collectBackupInventory(async (path) => { paths.push(path); return { items: [item()] }; });
  assert.deepEqual(paths, ['/api/inventory']);
  assert.deepEqual(items, [item()]);
  assert.deepEqual(await collectBackupInventory(async () => ({})), []);
});

test('Azalma uyarısı: eşik altı azalan; eşik yok/0, eşiğe eşit ve eksilmeyen parça azalan değil', async () => {
  const { isLowStock, lowStockShortage, lowStockItems, lowStockShoppingList } = await import('../src/lib/inventory.ts');
  assert.equal(inventoryItemSchema.safeParse(item({ minQuantity: 5 })).success, true);
  assert.equal(inventoryItemSchema.safeParse(item({ minQuantity: -1 })).success, false);
  assert.equal(inventoryItemSchema.safeParse(item({ minQuantity: 1.5 })).success, false);
  assert.equal(inventoryItemSchema.safeParse(item()).success, true, 'eşiksiz eski kayıt geçerli kalır');

  assert.equal(isLowStock(item({ quantity: 2, minQuantity: 5 })), true);
  assert.equal(lowStockShortage(item({ quantity: 2, minQuantity: 5 })), 3);
  assert.equal(isLowStock(item({ quantity: 5, minQuantity: 5 })), false);
  assert.equal(isLowStock(item({ quantity: 0 })), false);
  assert.equal(isLowStock(item({ quantity: 0, minQuantity: 0 })), false);
  assert.equal(isLowStock(item({ quantity: 0, minQuantity: 3, reusable: true })), false);

  const list = [
    item({ id: 'a', name: 'LED', spec: 'kırmızı', quantity: 4, minQuantity: 5 }),
    item({ id: 'b', name: 'Direnç', spec: '10k', quantity: 0, minQuantity: 20 }),
    item({ id: 'c', name: 'Kablo', spec: '', quantity: 50, minQuantity: 10 }),
  ];
  assert.deepEqual(lowStockItems(list).map((i) => i.id), ['b', 'a'], 'en çok eksik olan önce');
  assert.deepEqual(lowStockShoppingList(list), ['20 × Direnç 10k', '1 × LED kırmızı']);
});

test('Azalanlar alışveriş listesi Hızlı ekle ayrıştırıcısıyla geri okunur', async () => {
  const { lowStockShoppingList } = await import('../src/lib/inventory.ts');
  const { parseShoppingList } = await import('../src/inventory/bulk.ts');
  const lines = lowStockShoppingList([item({ name: 'Direnç', spec: '10k', quantity: 0, minQuantity: 20 })]);
  const [row] = parseShoppingList(lines.join('\n'));
  assert.equal(row.quantity, 20);
  assert.equal(row.name, 'Direnç');
  assert.equal(row.spec, '10k');
});
