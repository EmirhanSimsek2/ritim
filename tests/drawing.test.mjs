import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SCENE_LIMIT_BYTES,
  EXCALIDRAW_ASSET_PATH,
  buildScene,
  checkDrawingSave,
  drawingNoteFields,
  drawingPreviewSrc,
  isValidSvg,
  sceneExceedsLimit,
  svgToDataUri,
} from '../src/notes/drawing.ts';
import { copyExcalidrawAssets } from '../scripts/copy-excalidraw-assets.mjs';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>';

test('§5.1: asset yolu kendi alan adımız; sahne sınırı 1,5 MB', () => {
  assert.equal(EXCALIDRAW_ASSET_PATH, '/excalidraw-assets/');
  assert.equal(SCENE_LIMIT_BYTES, 1_500_000);
});

test('buildScene silinmiş öğeleri ve kullanılmayan dosyaları atar', () => {
  const scene = buildScene(
    [{ id: 'a', fileId: 'f1' }, { id: 'b', isDeleted: true, fileId: 'f2' }, { id: 'c' }],
    undefined,
    { f1: { data: 'x' }, f2: { data: 'y' } },
  );
  assert.equal(scene.type, 'excalidraw');
  assert.equal(scene.elements.length, 2);
  assert.deepEqual(Object.keys(scene.files), ['f1']);
  assert.equal(scene.appState.viewBackgroundColor, '#ffffff');
});

test('1,5 MB üstü sahne kaydedilmeden önce uyarıyla engellenir ve Ekler önerilir', () => {
  const big = { elements: [{ id: 'x' }], files: { f: 'a'.repeat(SCENE_LIMIT_BYTES) } };
  assert.equal(sceneExceedsLimit(big), true);
  const check = checkDrawingSave(big, SVG);
  assert.equal(check.ok, false);
  assert.match(check.error, /1,5 MB/);
  assert.match(check.error, /Ek/);
});

test('boş çizim ve geçersiz SVG reddedilir; geçerli çizim kabul edilir', () => {
  assert.equal(checkDrawingSave({ elements: [] }, SVG).ok, false);
  assert.equal(checkDrawingSave({ elements: [{ id: 'a' }] }, '<div></div>').ok, false);
  assert.equal(checkDrawingSave({ elements: [{ id: 'a' }] }, SVG).ok, true);
  assert.equal(isValidSvg('<svg>' + 'x'.repeat(300_000) + '</svg>'), false);
});

test('önizleme data:image/svg+xml URI olur; geçersiz SVG gösterilmez', () => {
  assert.ok(svgToDataUri(SVG).startsWith('data:image/svg+xml;charset=utf-8,%3Csvg'));
  assert.equal(drawingPreviewSrc({ drawing: null }), null);
  assert.equal(drawingPreviewSrc({ drawing: { updatedAt: 1, svg: '<script></script>' } }), null);
  assert.ok(drawingPreviewSrc({ drawing: { updatedAt: 1, svg: SVG } }));
});

test('hızlı çizim notu gelen kutusuna düşer', () => {
  const fields = drawingNoteFields(SVG, 1_700_000_000_000);
  assert.equal(fields.inbox, true);
  assert.match(fields.title, /^Çizim · /);
  assert.deepEqual(fields.drawing, { updatedAt: 1_700_000_000_000, svg: SVG });
});

test('copy-excalidraw-assets fontları dist/excalidraw-assets altına kopyalar, paket yoksa net hata verir', () => {
  const root = mkdtempSync(join(tmpdir(), 'ritim-excal-'));
  try {
    const fonts = join(root, 'src-fonts');
    mkdirSync(join(fonts, 'Excalifont'), { recursive: true });
    writeFileSync(join(fonts, 'Excalifont', 'a.woff2'), 'font');
    const target = join(root, 'out', 'excalidraw-assets');
    copyExcalidrawAssets({ rootDir: root, sourceFontsDir: fonts, targetAssetsDir: target });
    assert.equal(readFileSync(join(target, 'fonts', 'Excalifont', 'a.woff2'), 'utf8'), 'font');

    assert.throws(
      () => copyExcalidrawAssets({ rootDir: root, sourceFontsDir: join(root, 'yok'), targetAssetsDir: target }),
      /npm install/,
    );
    assert.ok(existsSync(target));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('§5.1: Excalidraw yalnızca DrawingEditor içinde statik import edilir; diğerleri React.lazy ile yükler', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(read('../src/notes/DrawingEditor.tsx'), /from '@excalidraw\/excalidraw'/);
  for (const file of [
    '../src/Tracker.tsx',
    '../src/components/QuickCapture.tsx',
    '../src/notes/NotesView.tsx',
    '../src/notes/DrawingPanel.tsx',
    '../src/notes/DrawingEditorHost.tsx',
  ]) {
    assert.doesNotMatch(read(file), /@excalidraw\/excalidraw/, `${file} Excalidraw'ı statik import etmemeli`);
  }
  assert.match(read('../src/notes/DrawingEditorHost.tsx'), /lazy\(\(\) => import\('\.\/DrawingEditor'\)\)/);
  assert.match(read('../src/components/QuickCapture.tsx'), /lazy\(\(\) => import\('\.\.\/notes\/DrawingEditorHost'\)\)/);
  // asset yolu env modülü Excalidraw'dan önce içe aktarılmalı
  const editor = read('../src/notes/DrawingEditor.tsx');
  assert.ok(editor.indexOf("./excalidraw-env.ts") < editor.indexOf('@excalidraw/excalidraw'));
});

test('drawing.css yalnızca palet değişkenleri kullanır (SVG zemini hariç)', () => {
  const css = readFileSync(new URL('../src/drawing.css', import.meta.url), 'utf8');
  const hex = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
  assert.ok(hex.every((h) => h.toLowerCase() === '#fff'), `beklenmeyen sabit renk: ${hex}`);
  assert.ok(css.includes('--paper') && css.includes('--ink'));
});
