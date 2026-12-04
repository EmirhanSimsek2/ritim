import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { demoNotes, demoProjectSpaces } from '../src/lib/demo.ts';
import { createEmptyNote } from '../src/lib/notes-api.ts';
import * as notesFilter from '../src/notes/filter.ts';
import * as ideaBoardLib from '../src/notes/board.ts';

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
const { default: IdeaBoard } = loadComponent('../src/notes/IdeaBoard.tsx', {
  '../components/Empty': EmptyMod,
  './filter': notesFilter,
  './board': ideaBoardLib,
});

const spaces = demoProjectSpaces();
const baseNotes = demoNotes(1_700_000_000_000);

test('board.ts aşama sırası, gruplama, klavye navigasyonu ve sürükle-bırak yardımcılarını doğru çalıştırır', () => {
  assert.deepEqual(ideaBoardLib.IDEA_STAGES, [
    'idea',
    'research',
    'design',
    'prototype',
    'done',
  ]);
  assert.equal(ideaBoardLib.resolveIdeaStage(null), 'idea');
  assert.equal(ideaBoardLib.resolveIdeaStage('design'), 'design');

  const unstagedIdea = {
    ...createEmptyNote({ id: 'idea-unstaged', kind: 'idea', now: 1_700_000_000_000 }),
    title: 'Aşamasız fikir',
    stage: null,
  };
  const archivedIdea = {
    ...createEmptyNote({ id: 'idea-archived', kind: 'idea', now: 1_700_000_000_000 }),
    title: 'Arşivli fikir',
    stage: 'done',
    archived: true,
  };
  const columns = ideaBoardLib.groupIdeasByStage([...baseNotes, unstagedIdea, archivedIdea]);
  assert.deepEqual(
    columns.idea.map((n) => n.id),
    ['idea-unstaged'],
  );
  assert.deepEqual(
    columns.research.map((n) => n.id),
    ['demo-note-stm32-scope'],
  );
  assert.deepEqual(columns.design, []);
  assert.deepEqual(
    columns.prototype.map((n) => n.id),
    ['demo-note-sera-esp32'],
  );
  assert.deepEqual(columns.done, []);

  assert.equal(ideaBoardLib.adjacentStage('idea', 'prev'), null);
  assert.equal(ideaBoardLib.adjacentStage('idea', 'next'), 'research');
  assert.equal(ideaBoardLib.adjacentStage('research', 'prev'), 'idea');
  assert.equal(ideaBoardLib.adjacentStage('done', 'next'), null);
  assert.equal(ideaBoardLib.adjacentStage(null, 'next'), 'research');

  assert.equal(ideaBoardLib.stageForKey('research', 'ArrowLeft'), 'idea');
  assert.equal(ideaBoardLib.stageForKey('research', 'ArrowRight'), 'design');
  assert.equal(ideaBoardLib.stageForKey('research', 'Home'), 'idea');
  assert.equal(ideaBoardLib.stageForKey('research', 'End'), 'done');
  assert.equal(ideaBoardLib.stageForKey('idea', 'Home'), null);
  assert.equal(ideaBoardLib.stageForKey(null, 'Home'), 'idea');
  assert.equal(ideaBoardLib.stageForKey('done', 'End'), null);
  assert.equal(ideaBoardLib.stageForKey('research', 'Enter'), null);

  assert.equal(ideaBoardLib.canMoveIdeaToStage({ kind: 'idea', stage: 'research' }, 'design'), true);
  assert.equal(ideaBoardLib.canMoveIdeaToStage({ kind: 'idea', stage: 'design' }, 'design'), false);
  assert.equal(ideaBoardLib.canMoveIdeaToStage({ kind: 'idea', stage: null }, 'idea'), true);
  assert.equal(ideaBoardLib.canMoveIdeaToStage({ kind: 'note', stage: null }, 'idea'), false);

  assert.equal(
    ideaBoardLib.readDraggedNoteId({
      getData(mime) {
        return mime === ideaBoardLib.IDEA_DRAG_MIME ? '  note-42  ' : '';
      },
    }),
    'note-42',
  );
  assert.equal(
    ideaBoardLib.readDraggedNoteId({
      getData(mime) {
        return mime === 'text/plain' ? 'fallback-id' : '';
      },
    }),
    'fallback-id',
  );
  assert.equal(ideaBoardLib.readDraggedNoteId(null), null);
});

test('IdeaBoard 5 aşama sütununu, sürüklenebilir kartları, klavye düğmelerini ve XSS kaçışını render eder', () => {
  const firstIdea = {
    ...createEmptyNote({ id: 'first-idea', kind: 'idea', now: 1_700_000_000_000 }),
    title: '<script>alert(1)</script>',
    stage: 'idea',
    priority: 'low',
    tags: ['deneme'],
  };
  const doneIdea = {
    ...createEmptyNote({ id: 'done-idea', kind: 'idea', now: 1_700_000_000_000 }),
    title: 'Tamamlanan kart',
    stage: 'done',
    priority: 'high',
  };
  const ideas = [
    ...baseNotes.filter((n) => n.kind === 'idea'),
    firstIdea,
    doneIdea,
  ];

  const html = renderToStaticMarkup(
    createElement(IdeaBoard, {
      ideas,
      totalIdeasCount: ideas.length,
      hasActiveFilters: false,
      projectSpaces: spaces,
      selectedNoteId: 'demo-note-sera-esp32',
      busy: false,
      onSelectNote: () => {},
      onMoveStage: async () => true,
      onTagClick: () => {},
    }),
  );

  // 5 sütun doğru sırada görünür.
  const stagePositions = ['idea', 'research', 'design', 'prototype', 'done'].map((stage) =>
    html.indexOf(`class="idea-board-column" data-stage="${stage}"`),
  );
  for (let i = 0; i < stagePositions.length; i++) {
    assert.ok(stagePositions[i] > -1, `sütun eksik: ${i}`);
    if (i > 0) assert.ok(stagePositions[i] > stagePositions[i - 1], 'sütun sırası yanlış');
  }

  assert.match(html, /Fikir/);
  assert.match(html, /Araştırma/);
  assert.match(html, /Tasarım/);
  assert.match(html, /Prototip/);
  assert.match(html, /Tamamlandı/);

  // Kartlar sürüklenebilir ve klavye/buton aşama kontrolleri var.
  assert.match(html, /draggable="true"/);
  assert.match(html, /ESP32 Sera Sulama Prototipi/);
  assert.match(html, /STM32 Cep Osiloskopu/);
  assert.match(html, /ESP32 Sera Sulama Prototipi fikrini Tasarım aşamasına geri al/);
  assert.match(html, /ESP32 Sera Sulama Prototipi fikrini Tamamlandı aşamasına ilerlet/);
  assert.match(html, /aria-label="ESP32 Sera Sulama Prototipi aşamasını seç"/);

  // İlk aşamada geri, son aşamada ileri butonu devre dışı (açıklamalı etiketle).
  assert.match(html, /disabled="" aria-label="İlk aşamada"/);
  assert.match(html, /disabled="" aria-label="Son aşamada"/);

  // XSS kaçışı.
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>/);

  // Filtreli boş durum.
  const emptyFiltered = renderToStaticMarkup(
    createElement(IdeaBoard, {
      ideas: [],
      totalIdeasCount: 2,
      hasActiveFilters: true,
      projectSpaces: spaces,
      selectedNoteId: null,
      busy: false,
      onSelectNote: () => {},
      onMoveStage: async () => true,
      onClearFilters: () => {},
    }),
  );
  assert.match(emptyFiltered, /Seçili öncelik, etiket veya arama filtresine uyan fikir bulunamadı\./);
  assert.match(emptyFiltered, /Filtreleri temizle/);
});
