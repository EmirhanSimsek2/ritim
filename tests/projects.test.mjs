import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  MAX_TOTAL_PARTS,
  applyReturn,
  applyTransfer,
  createPart,
  createProject,
  findInventoryMatch,
  partStatus,
  planTransfer,
  projectProgress,
  projectsSchema,
  sortProjects,
  suggestInventory,
} from '../src/lib/projects.ts';
import { initialState, stateSchema } from '../src/lib/model.ts';
import { demoInventory, demoProjects, demoState } from '../src/lib/demo.ts';
import { createMemoryInventoryClient } from '../src/lib/inventory-api.ts';
import { inventoryItemSchema } from '../src/lib/inventory.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const NOW = 1_700_000_000_000;
const inv = (over) => ({
  id: 'i1',
  name: 'ESP32 DevKit V1',
  category: 'Mikrodenetleyici',
  spec: 'ESP32-WROOM-32',
  quantity: 4,
  createdAt: NOW,
  updatedAt: NOW,
  version: 1,
  ...over,
});

test('eski durum (projects alanı yok) ve eski envanter (reusable yok) geçerli kalır', () => {
  const { projects, ...legacy } = initialState();
  const parsed = stateSchema.parse(legacy);
  assert.deepEqual(parsed.projects, []);
  assert.equal(inventoryItemSchema.parse(inv()).reusable, undefined);
  assert.equal(inventoryItemSchema.parse(inv({ reusable: true })).reusable, true);
  assert.equal(stateSchema.safeParse(demoState()).success, true);
});

test('proje şeması: tekrar eden kimlik, taken > allocated ve toplam parça sınırı reddedilir', () => {
  const p = createProject('  Robot kol ', NOW, 'p1');
  assert.equal(p.name, 'Robot kol');
  assert.equal(projectsSchema.safeParse([p]).success, true);
  assert.equal(projectsSchema.safeParse([p, p]).success, false);
  const bad = { ...p, parts: [{ ...createPart('LED', 2, 'a'), allocated: 1, taken: 2 }] };
  assert.equal(projectsSchema.safeParse([bad]).success, false);
  const many = Array.from({ length: 8 }, (_, i) => ({
    ...createProject(`P${i}`, NOW, `p${i}`),
    parts: Array.from({ length: 80 }, (_, j) => createPart(`x${j}`, 1, `x${i}-${j}`)),
  }));
  assert.ok(8 * 80 > MAX_TOTAL_PARTS);
  assert.equal(projectsSchema.safeParse(many).success, false);
});

test('envanter önerisi: Türkçe duyarsız, tam eşleşme önce; bağlı parça adı değişse de bulunur', () => {
  const items = demoInventory(NOW);
  const s = suggestInventory('esp32', items);
  assert.equal(s[0].name, 'ESP32 DevKit V1');
  assert.equal(suggestInventory('toprak nemi', items)[0].name, 'Kapasitif toprak nemi sensörü');
  assert.deepEqual(suggestInventory('dalgıç pompa', items), []);
  assert.deepEqual(suggestInventory('   ', items), []);
  const linked = findInventoryMatch({ name: 'Ana kart', inventoryId: 'demo-inv-1' }, items);
  assert.equal(linked.name, 'Arduino Uno R3');
  // Bağlı parça silinmişse ada göre eşleşir.
  assert.equal(findInventoryMatch({ name: 'DHT22', inventoryId: 'yok' }, items).name, 'DHT22');
});

test('durumlar ve aktarım planı: yeterli, kısmi, tükenmiş, yok, eksilmeyen, hazır', () => {
  const part = createPart('ESP32', 3, 'a');
  assert.equal(partStatus(part, null), 'missing');
  assert.equal(partStatus(part, inv({ quantity: 0 })), 'empty');
  assert.equal(partStatus(part, inv({ quantity: 2 })), 'partial');
  assert.equal(partStatus(part, inv({ quantity: 5 })), 'available');
  assert.equal(partStatus(part, inv({ quantity: 0, reusable: true })), 'available', 'eksilmeyen parça stok 0 olsa da kullanılabilir');
  assert.deepEqual(planTransfer(part, inv({ quantity: 2 })), { allocate: 2, take: 2 });
  assert.deepEqual(planTransfer(part, inv({ quantity: 9 })), { allocate: 3, take: 3 });
  assert.deepEqual(planTransfer(part, inv({ reusable: true })), { allocate: 3, take: 0 });
  assert.equal(planTransfer(part, inv({ quantity: 0 })), null);
  assert.equal(planTransfer(part, null), null);
  assert.equal(partStatus({ ...part, allocated: 3, taken: 3 }, null), 'ready');
});

test('aktar → kısmi kalan → tamamla → iade: allocated/taken doğru izlenir', () => {
  let project = { ...createProject('Sera', NOW, 'p1'), parts: [createPart('ESP32', 3, 'a'), createPart('LED', 2, 'b')] };
  project = applyTransfer(project, 'a', 'i1', { allocate: 2, take: 2 }, NOW + 1);
  assert.deepEqual(
    project.parts.map((p) => [p.allocated, p.taken, p.inventoryId]),
    [[2, 2, 'i1'], [0, 0, null]],
  );
  assert.equal(partStatus(project.parts[0], inv({ quantity: 0 })), 'empty');
  project = applyTransfer(project, 'a', 'i1', { allocate: 1, take: 1 }, NOW + 2);
  assert.equal(partStatus(project.parts[0], null), 'ready');
  assert.deepEqual(projectProgress(project), { ready: 1, total: 2 });
  project = applyReturn(project, 'a', NOW + 3);
  assert.deepEqual([project.parts[0].allocated, project.parts[0].taken], [0, 0]);
  assert.equal(project.updatedAt, NOW + 3);
  assert.equal(projectsSchema.safeParse([project]).success, true);
});

test('sıralama: aktif → tamamlandı → arşiv, aynı durumda son güncellenen önce', () => {
  const a = { ...createProject('A', NOW, 'a'), status: 'archived' };
  const b = { ...createProject('B', NOW + 5, 'b'), status: 'done' };
  const c = createProject('C', NOW + 1, 'c');
  const d = createProject('D', NOW + 9, 'd');
  assert.deepEqual(sortProjects([a, b, c, d]).map((p) => p.id), ['d', 'c', 'b', 'a']);
});

test('ProjectsView: liste, seçili projede durum çipleri, aktar düğmeleri ve eksik parça', () => {
  const { default: ProjectsView } = loadComponent('../src/projects/ProjectsView.tsx', import.meta.url);
  const items = [
    ...demoInventory(NOW),
    inv({ id: 'bb', name: 'Breadboard', category: 'Diğer', spec: '830 delik', quantity: 1, reusable: true }),
  ];
  const projects = demoProjects(NOW);
  const html = renderToStaticMarkup(
    createElement(ProjectsView, {
      projects,
      inventoryClient: createMemoryInventoryClient(() => items),
      initialInventory: items,
      initialSelectedId: 'demo-project-sera',
      onSaveProjects: async () => true,
    }),
  );
  assert.match(html, /data-testid="projects-view"/);
  assert.match(html, /data-project-id="demo-project-sera"/);
  assert.match(html, /1\/5 parça hazır/);
  assert.match(html, /data-part-id="demo-part-1" [^>]*|data-part-status="ready" data-part-id="demo-part-1"/);
  assert.match(html, /data-part-status="available" data-part-id="demo-part-2"/);
  assert.match(html, /data-part-status="available" data-part-id="demo-part-4"/);
  assert.match(html, /Envanterde · eksilmez/);
  assert.match(html, /data-part-status="missing" data-part-id="demo-part-5"/);
  assert.match(html, /data-transfer="demo-part-2"/);
  assert.doesNotMatch(html, /data-transfer="demo-part-5"/, 'envanterde olmayan parça aktarılamaz');
  assert.match(html, /data-testid="project-transfer-all"/);
  assert.match(html, /Eksikleri kopyala/);
});

test('ProjectsView: boş durumda yönlendirme metni ve salt okunur kipte düğmeler kapalı', () => {
  const { default: ProjectsView } = loadComponent('../src/projects/ProjectsView.tsx', import.meta.url);
  const html = renderToStaticMarkup(
    createElement(ProjectsView, {
      projects: [],
      inventoryClient: createMemoryInventoryClient(() => []),
      initialInventory: [],
      readOnly: true,
      onSaveProjects: async () => true,
    }),
  );
  assert.match(html, /Henüz proje yok/);
  assert.match(html, /disabled="" data-testid="project-create-btn"/);
  assert.equal(html.match(/Henüz proje yok/g).length, 1, "boş durum metni bir kez görünür");
});

test('ProjectsView: eksik parçalarda "Aldım", birden fazlaysa "Hepsini aldım"; hazır parçada yok', () => {
  const { default: ProjectsView } = loadComponent('../src/projects/ProjectsView.tsx', import.meta.url);
  const items = demoInventory(NOW);
  const html = renderToStaticMarkup(
    createElement(ProjectsView, {
      projects: demoProjects(NOW),
      inventoryClient: createMemoryInventoryClient(() => items),
      initialInventory: items,
      initialSelectedId: 'demo-project-sera',
      onSaveProjects: async () => true,
    }),
  );
  assert.match(html, /data-buy="demo-part-5"/, 'envanterde olmayan parça satın alınabilir');
  assert.doesNotMatch(html, /data-buy="demo-part-1"/, 'hazır parçada "Aldım" olmamalı');
  assert.doesNotMatch(html, /data-buy="demo-part-2"/, 'stokta yeterli parçada "Aldım" olmamalı');
});
