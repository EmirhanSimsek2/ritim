import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { demoNotes, demoProjectSpaces } from '../src/lib/demo.ts';
import * as notesApi from '../src/lib/notes-api.ts';
import * as notesFilter from '../src/notes/filter.ts';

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

const EmptyMod = loadComponent('../src/components/Empty.tsx');
const { default: NotesView } = loadComponent('../src/notes/NotesView.tsx', {
  '../components/Empty': EmptyMod,
  '../lib/notes-api': notesApi,
  './filter': notesFilter,
});

const spaces = demoProjectSpaces();
const notes = demoNotes(1_700_000_000_000);

function renderView(props = {}) {
  return renderToStaticMarkup(
    createElement(NotesView, {
      demo: true,
      projectSpaces: spaces,
      initialNotes: notes,
      ...props,
    }),
  );
}

test('NotesView Gelen Kutusu, Tümü, Alanlar ve Arşiv görünümlerini güvenle render eder', () => {
  const inboxHtml = renderView({ initialSection: 'inbox' });
  assert.match(inboxHtml, /Gelen Kutusu/);
  assert.match(inboxHtml, /Tümü/);
  assert.match(inboxHtml, /Alanlar/);
  assert.match(inboxHtml, /Arşiv/);
  assert.match(inboxHtml, /type="search"/);
  assert.match(inboxHtml, /Güç kaynağı dalgalanma ölçümü/);

  const allHtml = renderView({
    initialSection: 'all',
    initialNotes: [
      ...notes,
      {
        ...notesApi.createEmptyNote({ id: 'xss-note', now: 1_700_000_000_000 }),
        title: '<script>alert(1)</script>',
        text: 'Güvenli metin',
      },
    ],
  });
  assert.match(allHtml, /ESP32 Sera Sulama Prototipi/);
  assert.match(allHtml, /rel="noopener noreferrer"/);
  assert.match(allHtml, /&lt;script&gt;/);
  assert.doesNotMatch(allHtml, /<script>/);

  const spacesHtml = renderView({ initialSection: 'spaces' });
  assert.match(spacesHtml, /Ders alanları/);
  assert.match(spacesHtml, /Proje alanları/);
  assert.match(spacesHtml, /Akıllı Sera/);
  assert.match(spacesHtml, /Signals and Systems/);
  assert.match(spacesHtml, /background:#3c8c6c/);

  const archiveHtml = renderView({ initialSection: 'archive' });
  assert.match(archiveHtml, /Arşivlenmiş not yok\./);
});
