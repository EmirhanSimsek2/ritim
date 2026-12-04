import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { demoNotes, demoProjectSpaces } from '../src/lib/demo.ts';
import * as model from '../src/lib/model.ts';
import * as notesModel from '../src/lib/notes.ts';
import * as notesApi from '../src/lib/notes-api.ts';
import * as projectSpacesLib from '../src/lib/project-spaces.ts';
import * as noteDetail from '../src/notes/detail.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const NoteDetailMetaMod = loadComponent('../src/notes/NoteDetailMeta.tsx', import.meta.url, {
  '../lib/model': model,
  '../lib/notes': notesModel,
  './detail': noteDetail,
});
const ProjectSpaceManagerMod = loadComponent('../src/notes/ProjectSpaceManager.tsx', import.meta.url, {
  '../lib/project-spaces': projectSpacesLib,
});
const { default: NotesView } = loadComponent('../src/notes/NotesView.tsx', import.meta.url, {
  './NoteEditor': { default: () => null },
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

test('NotesView Tümü, Gelen Kutusu ve Arşiv görünümlerini, açılır filtreleri ve XSS kaçışını güvenle render eder', () => {
  const inboxHtml = renderView({ initialSection: 'inbox' });
  assert.match(inboxHtml, /data-section="all"[^>]*><span>Tümü<\/span>/);
  assert.match(inboxHtml, /data-section="inbox"[^>]*><span>Gelen Kutusu<\/span>/);
  assert.match(inboxHtml, /data-section="archive"[^>]*><span>Arşiv<\/span>/);
  assert.doesNotMatch(inboxHtml, /data-section="spaces"/);
  assert.doesNotMatch(inboxHtml, /data-section="board"/);
  assert.doesNotMatch(inboxHtml, /Fikir Panosu/);
  assert.match(inboxHtml, /data-testid="new-note-btn"/);
  assert.doesNotMatch(inboxHtml, /data-template-create=/);
  assert.doesNotMatch(inboxHtml, /Yeni fikir/);
  assert.match(inboxHtml, /type="search"/);
  assert.match(inboxHtml, /data-testid="space-filter-trigger"/);
  assert.match(inboxHtml, /data-testid="priority-filter"/);
  assert.doesNotMatch(inboxHtml, /aria-label="Tür filtresi"/);
  assert.doesNotMatch(inboxHtml, /notes-tag-bar/);
  assert.match(inboxHtml, /Güç kaynağı dalgalanma ölçümü/);
  assert.match(inboxHtml, /data-testid="note-detail-meta"/);
  // §9.1: şablon çubuğu, tür/aşama seçicileri, BOM ve Bağlantılar düzenleyicisi arayüzden kalktı.
  assert.doesNotMatch(inboxHtml, /data-template-apply=/);
  assert.doesNotMatch(inboxHtml, /Şablon ekle/);
  assert.doesNotMatch(inboxHtml, /aria-label="Tür"/);
  assert.doesNotMatch(inboxHtml, /aria-label="Aşama"/);
  assert.doesNotMatch(inboxHtml, /Malzeme listesi|Bağlantılar/);
  assert.doesNotMatch(inboxHtml, /note-kind-badge/);
  // .md indir / Yazdır / Sabitle / Arşivle / Sil yalnızca "⋯" menüsünde (kapalıyken işaretlemede yok).
  assert.match(inboxHtml, /aria-label="Not işlemleri"[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"/);
  assert.doesNotMatch(inboxHtml, /\.md indir/);
  assert.match(inboxHtml, /aria-label="Nota ekle"[^>]*aria-haspopup="menu"/);
  assert.match(inboxHtml, /data-testid="notes-back-btn"/);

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
  // §9.1: Bağlantılar düzenleyicisi arayüzden kalktı; ayrıntıda harici bağlantı çıkmaz.
  assert.doesNotMatch(allHtml, /target="_blank"/);
  assert.match(allHtml, /&lt;script&gt;/);
  assert.doesNotMatch(allHtml, /<script>/);

  const archiveHtml = renderView({ initialSection: 'archive' });
  assert.match(archiveHtml, /Arşivlenmiş not yok\./);

  // Kaldırılan eski görünüm adları (spaces/board) güvenle Tümü görünümüne düşer.
  for (const legacySection of ['spaces', 'board']) {
    const fallbackHtml = renderView({ initialSection: legacySection });
    assert.match(fallbackHtml, /class="notes-section-btn selected" aria-pressed="true" data-section="all"/);
    assert.doesNotMatch(fallbackHtml, /data-testid="idea-board"/);
  }
});

test('NoteDetailMeta tek satırda alan, öncelik, etiket çipleri ve "etiket ekle" render eder; tür/aşama/BOM/bağlantı yok', () => {
  // Eski veri (aşamalı fikir, BOM ve bağlantılı) bozulmaz ama arayüzde görünmez.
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
  assert.match(ideaHtml, /aria-label="Öncelik"/);
  assert.match(ideaHtml, /#esp32/);
  assert.match(ideaHtml, /placeholder="etiket ekle"/);
  assert.doesNotMatch(ideaHtml, /aria-label="Tür"/);
  assert.doesNotMatch(ideaHtml, /aria-label="Aşama"/);
  assert.doesNotMatch(ideaHtml, /type="checkbox"/);
  assert.doesNotMatch(ideaHtml, /ESP32-WROOM-32 geliştirme kartı/);
  assert.doesNotMatch(ideaHtml, /ESP32-WROOM-32 Datasheet/);
  assert.doesNotMatch(ideaHtml, /Malzeme listesi|Bağlantılar/);
  assert.ok(idea.bom.length > 0 && idea.links.length > 0, 'veri modeli korunur');

  // Arşivlenmiş proje alanı seçici içinde etiketlenir.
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
