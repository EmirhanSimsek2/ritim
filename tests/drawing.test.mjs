import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allSourceFiles, moduleImports, srcRel } from './helpers/import-graph.mjs';
import {
  SVG_LIMIT_CHARS,
  drawingPreviewSrc,
  isValidSvg,
  svgToDataUri,
} from '../src/notes/drawing.ts';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>';

test('v3 Faz 1: eski çizimli notlar için salt-okunur SVG doğrulama ve önizleme korunur', () => {
  assert.equal(SVG_LIMIT_CHARS, 300_000);
  assert.equal(isValidSvg(SVG), true);
  assert.equal(isValidSvg('<div></div>'), false);
  assert.equal(isValidSvg('<svg>' + 'x'.repeat(300_000) + '</svg>'), false);
  assert.ok(svgToDataUri(SVG).startsWith('data:image/svg+xml;charset=utf-8,%3Csvg'));
  assert.equal(drawingPreviewSrc({ drawing: null }), null);
  assert.equal(drawingPreviewSrc({ drawing: { updatedAt: 1, svg: '<script></script>' } }), null);
  assert.ok(drawingPreviewSrc({ drawing: { updatedAt: 1, svg: SVG } }));
});

test('v3 Faz 1: Excalidraw paketi bağımlılıklardan ve tüm src/ modüllerinden tamamen kalktı', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    assert.ok(!Object.keys(pkg[field] ?? {}).some((name) => name.startsWith('@excalidraw/')), `package.json ${field} Excalidraw içermemeli`);
  }
  const importers = allSourceFiles().flatMap((file) => {
    const { packages } = moduleImports(file);
    const lazy = readFileSync(file, 'utf8').match(/import\(\s*['"]@excalidraw\//);
    return packages.some(({ specifier }) => specifier.startsWith('@excalidraw/')) || lazy ? [srcRel(file)] : [];
  });
  assert.deepEqual(importers, []);
});
