import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dynamicTargets, moduleImports, srcPath, srcRel, staticClosure } from './helpers/import-graph.mjs';

// İlk yükleme paketi = src/main.tsx'ten yalnızca statik importlarla ulaşılan modüller.
// Hangi dosyada tanımlandıklarına değil, import grafiğine bakar; Tracker.tsx bölünse de geçerli kalır.
const eager = staticClosure(srcPath('main.tsx'));
const eagerRel = new Set([...eager].map(srcRel));
const lazyTargets = new Set([...dynamicTargets(eager)].map(srcRel));

test('§0.8 / §9.2: Notlar, Envanter ve project-spaces ilk pakette değil; import() ile tembel yüklenir', () => {
  for (const rel of ['notes/NotesView.tsx', 'inventory/InventoryView.tsx', 'lib/project-spaces.ts']) {
    assert.ok(!eagerRel.has(rel), `${rel} ilk yükleme paketine statik olarak girmemeli`);
    assert.ok(lazyTargets.has(rel), `${rel} ilk paketten import() ile yüklenmeli`);
  }
});

test('notes.css ve inventory.css ilk pakette değil; kendi tembel sekmeleriyle birlikte yüklenir', () => {
  assert.ok(!eagerRel.has('notes.css'), 'notes.css ilk açılış paketine girmemeli');
  assert.ok(!eagerRel.has('inventory.css'), 'inventory.css ilk açılış paketine girmemeli');
  const notesChunk = new Set([...staticClosure(srcPath('notes/NotesView.tsx'))].map(srcRel));
  const inventoryChunk = new Set([...staticClosure(srcPath('inventory/InventoryView.tsx'))].map(srcRel));
  assert.ok(notesChunk.has('notes.css'), 'NotesView parçası notes.css yüklemeli');
  assert.ok(inventoryChunk.has('inventory.css'), 'InventoryView parçası inventory.css yüklemeli');
});

test('İzlence (syllabus) mantığı, ayrıştırıcısı, paneli ve CSS dosyası ilk pakete girmez', () => {
  for (const rel of ['lib/syllabus.ts', 'lib/syllabus-parse.ts', 'grades/SyllabusPanel.tsx', 'syllabus.css']) {
    assert.ok(!eagerRel.has(rel), `${rel} ilk yükleme paketine girmemeli`);
  }
  const gradesChunk = new Set([...staticClosure(srcPath('grades/GradesView.tsx'))].map(srcRel));
  assert.ok(!gradesChunk.has('grades/SyllabusPanel.tsx'), 'SyllabusPanel GradesView içinden tembel yüklenmeli');
  assert.ok(!gradesChunk.has('lib/syllabus.ts'), 'syllabus.ts GradesView statik grafiğine girmemeli');
  assert.ok(!gradesChunk.has('lib/syllabus-parse.ts'), 'syllabus-parse.ts GradesView statik grafiğine girmemeli');
});

test('Ağır editör paketleri (TipTap, lowlight, highlight.js) ilk pakete statik olarak girmez', () => {
  const heavy = [...eager].flatMap((file) =>
    moduleImports(file).packages
      .filter(({ specifier }) => /^(@tiptap\/|lowlight$|highlight\.js)/.test(specifier))
      .map(({ specifier }) => `${srcRel(file)} → ${specifier}`),
  );
  assert.deepEqual(heavy, []);
});

test('Kıvılcım (QuickCapture) ve Ctrl+K (CommandPalette) her sekmede anında çalışmak için ilk pakette', () => {
  assert.ok(eagerRel.has('components/QuickCapture.tsx'));
  assert.ok(eagerRel.has('components/CommandPalette.tsx'));
});

// Hata: ana sayfa kısayol kartının (.habit-home-link) stili yalnızca tembel yüklenen habits.css'teydi;
// Alışkanlıklar sayfası açılmadan kart stilsiz kalıyor, ikon / metin / ok alt alta diziliyordu.
test('Ana sayfa kısayol kartı (.habit-home-link) stili ilk açılışta yüklenen bir CSS dosyasında tanımlı', () => {
  const eagerCss = [...eager].filter((file) => file.endsWith('.css'));
  const defining = eagerCss.filter((file) =>
    /(^|\})\s*\.habit-home-link\s*\{[^}]*display:\s*flex/m.test(readFileSync(file, 'utf8')),
  );
  assert.ok(defining.length > 0, '.habit-home-link { display: flex } ilk paketteki bir CSS dosyasında olmalı');
});
