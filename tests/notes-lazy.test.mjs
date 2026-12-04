import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const require = createRequire(import.meta.url);

function loadComponent(relPath, mocks = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(relPath, import.meta.url), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const customRequire = (name) => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.endsWith('.css')) return {};
    return require(name);
  };
  new Function('require', 'module', 'exports', compiled.outputText)(
    customRequire,
    mod,
    mod.exports,
  );
  return mod.exports;
}

const { default: TabLoading } = loadComponent('../src/components/TabLoading.tsx');

test('TabLoading palet uyumlu bekleme göstergesini erişilebilir biçimde render eder', () => {
  const defaultHtml = renderToStaticMarkup(createElement(TabLoading));
  assert.match(defaultHtml, /role="status"/);
  assert.match(defaultHtml, /aria-live="polite"/);
  assert.match(defaultHtml, /data-testid="tab-loading"/);
  assert.match(defaultHtml, /Bölüm yükleniyor…/);

  const customHtml = renderToStaticMarkup(
    createElement(TabLoading, { label: 'Notlar & Fikirler yükleniyor…' }),
  );
  assert.match(customHtml, /Notlar &amp; Fikirler yükleniyor…/);
});

test('tab-loading.css yalnızca palet değişkenleri kullanır, sabit hex renk içermez', () => {
  const css = readFileSync(new URL('../src/tab-loading.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'tab-loading.css içinde sabit hex renk olmamalı');
  for (const token of ['--paper', '--line', '--light', '--green', '--muted']) {
    assert.ok(css.includes(token), `tab-loading.css içinde ${token} kullanılmalı`);
  }
});

test('§0.8: Notlar & Fikirler sekmesi ve kendi modülleri tembel yüklenir; Hızlı Not ve Ctrl+K anında kalır', () => {
  const tracker = readFileSync(new URL('../src/Tracker.tsx', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
  const notesView = readFileSync(new URL('../src/notes/NotesView.tsx', import.meta.url), 'utf8');

  // NotesView statik import edilmemeli; React.lazy + Suspense + ErrorBoundary ile sarılmalı.
  assert.doesNotMatch(
    tracker,
    /^import\s+(?!type\b).*from\s+['"]\.\/notes\//m,
    'Tracker.tsx src/notes/ altından statik değer import etmemeli',
  );
  assert.match(tracker, /const\s+NotesView\s*=\s*lazy\(\(\)\s*=>\s*import\(['"]\.\/notes\/NotesView['"]\)\)/);
  assert.match(tracker, /<ErrorBoundary\s+scope="notes">\s*<Suspense\s+fallback=\{<TabLoading\b/);

  // Yalnızca Notlar sekmesinin kullandığı project-spaces modülü statik değer olarak ana pakete girmemeli.
  assert.doesNotMatch(
    tracker,
    /^import\s+(?!type\b).*from\s+['"]\.\/lib\/project-spaces['"]/m,
    'Tracker.tsx project-spaces modülünü statik değer olarak import etmemeli',
  );
  assert.match(tracker, /import\(['"]\.\/lib\/project-spaces['"]\)/);

  // notes.css ilk açılış paketinden çıkarılıp NotesView tembel parçasına bağlanmalı.
  assert.doesNotMatch(main, /import\s+['"]\.\/notes\.css['"]/, 'main.tsx notes.css import etmemeli');
  assert.match(notesView, /import\s+['"]\.\.\/notes\.css['"]/, 'NotesView.tsx notes.css import etmeli');

  // Hızlı Not ve Ctrl+K her sekmede anında çalışmak üzere statik importlu kalmalı.
  assert.match(tracker, /^import\s+QuickCapture\s+from\s+['"]\.\/components\/QuickCapture['"]/m);
  assert.match(tracker, /^import\s+CommandPalette\s+from\s+['"]\.\/components\/CommandPalette['"]/m);
});
