import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

test('v3 Faz 1: Excalidraw paketi ve editör importları kod tabanından tamamen kalktı', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  for (const file of [
    '../package.json',
    '../src/Tracker.tsx',
    '../src/components/QuickCapture.tsx',
    '../src/notes/NotesView.tsx',
    '../src/notes/DrawingPanel.tsx',
  ]) {
    assert.doesNotMatch(read(file), /@excalidraw\/excalidraw/, `${file} Excalidraw içermemeli`);
  }
});

test('drawing.css yalnızca palet değişkenleri kullanır (SVG zemini hariç)', () => {
  const css = readFileSync(new URL('../src/drawing.css', import.meta.url), 'utf8');
  const hex = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
  assert.ok(hex.every((h) => h.toLowerCase() === '#fff'), `beklenmeyen sabit renk: ${hex}`);
  assert.ok(css.includes('--line'));
});
