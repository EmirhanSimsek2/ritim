import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { moduleImports, srcPath, srcRel } from './helpers/import-graph.mjs';

// Tracker iş mantığı hook'ları (src/tracker/use*.ts) birbirini ve Tracker.tsx'i değer olarak içe aktarmaz:
// bağlantılar Tracker.tsx'ten parametreyle verilir, böylece döngüsel bağımlılık oluşamaz (yalnızca `import type` serbest).
const hooks = readdirSync(srcPath('tracker'))
  .filter((name) => /^use[A-Z].*\.ts$/.test(name))
  .map((name) => srcPath(`tracker/${name}`));

test('src/tracker/use*.ts hook dosyaları mevcut', () => {
  assert.ok(hooks.length >= 5, `beklenen hook dosyaları bulunamadı: ${hooks.map(srcRel).join(', ')}`);
});

test('Tracker hook\'ları birbirini ve Tracker.tsx\'i statik değer olarak içe aktarmaz (döngü yok)', () => {
  const forbidden = new Set([...hooks.map(srcRel), 'Tracker.tsx']);
  const offenders = hooks.flatMap((file) =>
    moduleImports(file)
      .static.map(srcRel)
      .filter((target) => forbidden.has(target))
      .map((target) => `${srcRel(file)} → ${target}`),
  );
  assert.deepEqual(offenders, []);
});

test('Tracker hook\'ları Notlar / Envanter modüllerini statik olarak içe aktarmaz (§0.8 / §9.2)', () => {
  const offenders = hooks.flatMap((file) =>
    moduleImports(file)
      .static.map(srcRel)
      .filter((target) => /^(notes|inventory|projects)\//.test(target) || target === 'lib/project-spaces.ts')
      .map((target) => `${srcRel(file)} → ${target}`),
  );
  assert.deepEqual(offenders, []);
});
