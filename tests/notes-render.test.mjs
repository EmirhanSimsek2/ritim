import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { demoNotes, demoProjectSpaces } from '../src/lib/demo.ts';
import * as model from '../src/lib/model.ts';
import * as notesModel from '../src/lib/notes.ts';
import * as notesApi from '../src/lib/notes-api.ts';
import * as noteExport from '../src/lib/note-export.ts';
import * as noteTemplates from '../src/lib/note-templates.ts';
import * as projectSpacesLib from '../src/lib/project-spaces.ts';
import * as transcribeLib from '../src/lib/transcribe.ts';
import * as voiceLib from '../src/lib/voice.ts';
import * as noteDetail from '../src/notes/detail.ts';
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
const ErrorBoundaryMod = loadComponent('../src/components/ErrorBoundary.tsx');
const AudioPlayerMod = loadComponent('../src/components/AudioPlayer.tsx', {
  '../lib/voice': voiceLib,
});
const NoteAudioSectionMod = loadComponent('../src/notes/NoteAudioSection.tsx', {
  '../components/AudioPlayer': AudioPlayerMod,
  '../lib/transcribe': transcribeLib,
});
const NoteDetailMetaMod = loadComponent('../src/notes/NoteDetailMeta.tsx', {
  '../lib/model': model,
  '../lib/notes': notesModel,
  './detail': noteDetail,
});
const NoteDocViewMod = loadComponent('../src/notes/NoteDocView.tsx', {
  './detail': noteDetail,
});
const ProjectSpaceManagerMod = loadComponent('../src/notes/ProjectSpaceManager.tsx', {
  '../lib/project-spaces': projectSpacesLib,
});
const IdeaBoardMod = loadComponent('../src/notes/IdeaBoard.tsx', {
  '../components/Empty': EmptyMod,
  './filter': notesFilter,
  './board': ideaBoardLib,
});
const { default: NotesView } = loadComponent('../src/notes/NotesView.tsx', {
  '../components/Empty': EmptyMod,
  '../components/ErrorBoundary': ErrorBoundaryMod,
  './NoteEditor': { default: () => null },
  '../lib/notes-api': notesApi,
  '../lib/note-export': noteExport,
  '../lib/note-templates': noteTemplates,
  './filter': notesFilter,
  './board': ideaBoardLib,
  './IdeaBoard': IdeaBoardMod,
  './NoteAudioSection': NoteAudioSectionMod,
  './NoteDetailMeta': NoteDetailMetaMod,
  './NoteDocView': NoteDocViewMod,
  './ProjectSpaceManager': ProjectSpaceManagerMod,
});
const { default: NoteDetailMeta } = NoteDetailMetaMod;
const { default: ProjectSpaceManager } = ProjectSpaceManagerMod;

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
  assert.match(inboxHtml, /Fikir Panosu/);
  assert.match(inboxHtml, /Arşiv/);
  assert.match(inboxHtml, /type="search"/);
  assert.match(inboxHtml, /Güç kaynağı dalgalanma ölçümü/);
  assert.match(inboxHtml, /data-testid="note-detail-meta"/);
  assert.match(inboxHtml, /data-template-create="project-idea"/);
  assert.match(inboxHtml, /data-template-create="course-lab"/);
  assert.match(inboxHtml, /data-template-apply="project-idea"/);
  assert.match(inboxHtml, /data-template-apply="course-lab"/);
  assert.match(inboxHtml, /\.md indir/);
  assert.match(inboxHtml, /Yazdır/);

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

  const spacesHtml = renderView({
    initialSection: 'spaces',
    onProjectSpaceAction: async () => true,
  });
  assert.match(spacesHtml, /Ders alanları/);
  assert.match(spacesHtml, /Proje alanları/);
  assert.match(spacesHtml, /Yeni proje alanı/);
  assert.match(spacesHtml, /Akıllı Sera/);
  assert.match(spacesHtml, /Signals and Systems/);
  assert.match(spacesHtml, /background:#3c8c6c/);

  const archiveHtml = renderView({ initialSection: 'archive' });
  assert.match(archiveHtml, /Arşivlenmiş not yok\./);

  const boardHtml = renderView({ initialSection: 'board' });
  assert.match(boardHtml, /data-testid="idea-board"/);
  assert.match(boardHtml, /data-stage="idea"/);
  assert.match(boardHtml, /data-stage="research"/);
  assert.match(boardHtml, /data-stage="design"/);
  assert.match(boardHtml, /data-stage="prototype"/);
  assert.match(boardHtml, /data-stage="done"/);
  assert.match(boardHtml, /Yeni fikir/);
  assert.doesNotMatch(boardHtml, /aria-label="Tür filtresi"/);
  assert.match(boardHtml, /aria-label="Öncelik filtresi"/);
  assert.match(boardHtml, /#esp32/);
  assert.doesNotMatch(boardHtml, /#matlab/);
  assert.match(boardHtml, /data-testid="note-detail-meta"/);
});

test('NoteDetailMeta alan, aşama, öncelik, etiket, BOM ve https link denetimlerini render eder', () => {
  const idea = notes.find((n) => n.id === 'demo-note-sera-esp32');
  const ideaHtml = renderToStaticMarkup(
    createElement(NoteDetailMeta, {
      note: idea,
      projectSpaces: spaces,
      busy: false,
      onChange: async () => true,
    }),
  );
  assert.match(ideaHtml, /aria-label="Alan"/);
  assert.match(ideaHtml, /Signals and Systems \(EE 204\)/);
  assert.match(ideaHtml, /Akıllı Sera \(SERA\)/);
  assert.match(ideaHtml, /aria-label="Aşama"/);
  assert.match(ideaHtml, /aria-label="Öncelik"/);
  assert.match(ideaHtml, /#esp32/);
  assert.match(ideaHtml, /type="checkbox"/);
  assert.match(ideaHtml, /ESP32-WROOM-32 geliştirme kartı/);
  assert.match(ideaHtml, /rel="noopener noreferrer"/);
  assert.match(ideaHtml, /ESP32-WROOM-32 Datasheet/);

  // Normal notta aşama alanı gösterilmez; https olmayan bağlantı link olarak render edilmez.
  const regular = {
    ...notes.find((n) => n.id === 'demo-note-inbox'),
    space: { type: 'project', id: 'archived-1' },
    inbox: false,
    links: [
      { id: 'bad', label: 'Güvensiz', url: 'javascript:alert(1)', kind: 'other' },
    ],
  };
  const regularHtml = renderToStaticMarkup(
    createElement(NoteDetailMeta, {
      note: regular,
      projectSpaces: [
        ...spaces,
        { id: 'archived-1', name: 'Eski Proje', code: 'ESKI', color: '#6b9eca', archived: true },
      ],
      busy: false,
      onChange: async () => true,
    }),
  );
  assert.doesNotMatch(regularHtml, /aria-label="Aşama"/);
  assert.doesNotMatch(regularHtml, /href="javascript:/);
  assert.match(regularHtml, /Eski Proje \(ESKI\) · Arşiv/);
});

test('ProjectSpaceManager aktif ve arşivlenmiş proje alanlarını yönetim butonlarıyla render eder', () => {
  const html = renderToStaticMarkup(
    createElement(ProjectSpaceManager, {
      projectSpaces: [
        ...spaces,
        { id: 'archived-1', name: 'Eski Proje', code: 'ESKI', color: '#ae77bd', archived: true },
      ],
      spaceCounts: { 'project:demo-space-sera': 1 },
      selectedSpaceKey: null,
      busy: false,
      onSelectSpace: () => {},
      onAction: async () => true,
    }),
  );
  assert.match(html, /Yeni proje alanı/);
  assert.match(html, /Akıllı Sera alanını düzenle/);
  assert.match(html, /Arşivlenmiş proje alanları \(1\)/);
  assert.match(html, /Eski Proje/);
  assert.match(html, /Arşivden çıkar/);
});

test('NotesView sesli notta AudioPlayer ve Yazıya dök akışını bağlar; demo modunda ağ çağrısı yapmaz', () => {
  const voiceNote = {
    ...notesApi.createEmptyNote({ id: 'voice-note-1', now: 1_700_000_000_000 }),
    title: 'Sesli not 04.12.2026 10:15',
    media: [
      {
        id: 'audio-note-0001',
        kind: 'audio',
        mime: 'audio/webm;codecs=opus',
        bytes: 4096,
        name: 'ses-20261204-1015.webm',
        createdAt: 1_700_000_000_000,
        transcript: 'Regülatör ölçümünü yarın tekrarla.',
        summary: ['5V regülatör testi planlandı'],
      },
    ],
  };

  const liveHtml = renderView({
    demo: false,
    initialSection: 'inbox',
    initialNotes: [voiceNote],
  });
  assert.match(liveHtml, /data-testid="note-audio-section"/);
  assert.match(liveHtml, /<audio[^>]*src="\/api\/media\/audio-note-0001"/);
  assert.match(liveHtml, /data-transcribe-media="audio-note-0001"/);
  assert.match(liveHtml, /Yeniden yazıya dök/);
  assert.match(liveHtml, /5V regülatör testi planlandı/);
  assert.match(liveHtml, /Regülatör ölçümünü yarın tekrarla\./);

  const demoHtml = renderView({
    demo: true,
    initialSection: 'inbox',
    initialNotes: [voiceNote],
  });
  assert.match(demoHtml, /data-testid="note-audio-section"/);
  assert.doesNotMatch(demoHtml, /<audio\b/);
  assert.match(demoHtml, /data-transcribe-media="audio-note-0001"[^>]*disabled/);
  assert.match(demoHtml, /önizlemede kapalıdır/);
});
