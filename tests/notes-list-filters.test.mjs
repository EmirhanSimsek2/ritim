import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { demoNotes, demoProjectSpaces, DEMO_PROJECT_SPACE_ID } from '../src/lib/demo.ts';
import { createEmptyNote } from '../src/lib/notes-api.ts';
import {
  defaultNotesFilter,
  filterNotes,
  filterRevealingNote,
  filterRevealingNoteSimple,
} from '../src/notes/filter.ts';
import { mountInDom } from './helpers/happy-dom-root.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: NotesView } = loadComponent('../src/notes/NotesView.tsx', import.meta.url, {
  './NoteEditor': { default: () => null },
});
const { default: SpaceFilterMenu } = loadComponent(
  '../src/notes/SpaceFilterMenu.tsx',
  import.meta.url,
);

const spaces = demoProjectSpaces();
const sampleNotes = demoNotes(1_700_000_000_000);

test('§9.1 filterNotes alan filtresini Tümü ve Arşiv görünümlerinde uygular', () => {
  const archivedCourse = {
    ...createEmptyNote({
      id: 'arch-course',
      space: { type: 'course', id: 'ss' },
      inbox: false,
      now: 1_700_000_000_000,
    }),
    title: 'Arşivli ders notu',
    archived: true,
  };
  const notes = [...sampleNotes, archivedCourse];

  const allCourse = filterNotes(notes, {
    ...defaultNotesFilter('all'),
    spaceKey: 'course:ss',
  });
  assert.deepEqual(
    allCourse.map((n) => n.id),
    ['demo-note-ss-lab'],
  );

  const allProject = filterNotes(notes, {
    ...defaultNotesFilter('all'),
    spaceKey: `project:${DEMO_PROJECT_SPACE_ID}`,
  });
  assert.deepEqual(
    allProject.map((n) => n.id),
    ['demo-note-sera-esp32'],
  );

  const archivedFiltered = filterNotes(notes, {
    ...defaultNotesFilter('archive'),
    spaceKey: 'course:ss',
  });
  assert.deepEqual(
    archivedFiltered.map((n) => n.id),
    ['arch-course'],
  );
});

test('§9.1 filterRevealingNoteSimple yalnızca Tümü, Gelen Kutusu veya Arşiv döndürür', () => {
  const archive = defaultNotesFilter('archive');
  const spaced = createEmptyNote({ id: 'n-sp', space: { type: 'course', id: 'ss' }, inbox: false });
  assert.equal(filterRevealingNoteSimple(spaced, archive).section, 'all');

  const inboxNote = createEmptyNote({ id: 'n-in', inbox: true });
  assert.equal(filterRevealingNoteSimple(inboxNote, archive).section, 'inbox');

  const archived = { ...createEmptyNote({ id: 'n-ar' }), archived: true };
  assert.equal(filterRevealingNoteSimple(archived, defaultNotesFilter('all')).section, 'archive');
});

test('§9.1 NotesView tek segment (Tümü · Gelen Kutusu · Arşiv), tek Yeni not düğmesi ve sade liste kartı render eder', () => {
  const html = renderToStaticMarkup(
    createElement(NotesView, {
      demo: true,
      projectSpaces: spaces,
      initialNotes: sampleNotes,
    }),
  );

  // Tek segment: Tümü · Gelen Kutusu · Arşiv (sırayla); Alanlar ve Fikir Panosu yok.
  const idxAll = html.indexOf('data-section="all"');
  const idxInbox = html.indexOf('data-section="inbox"');
  const idxArchive = html.indexOf('data-section="archive"');
  assert.ok(idxAll > -1 && idxInbox > idxAll && idxArchive > idxInbox, 'segment sırası Tümü · Gelen Kutusu · Arşiv olmalı');
  assert.doesNotMatch(html, /data-section="spaces"/);
  assert.doesNotMatch(html, /data-section="board"/);
  assert.doesNotMatch(html, /Fikir Panosu/);

  // Şablon oluşturma ve "Yeni fikir" düğmeleri yok, tek "Yeni not" düğmesi var.
  assert.match(html, /data-testid="new-note-btn"/);
  assert.doesNotMatch(html, /data-template-create=/);
  assert.doesNotMatch(html, /Yeni fikir/);

  // Alan ve öncelik açılır menüleri var; tür filtresi ve ayrı etiket çubuğu yok.
  assert.match(html, /data-testid="space-filter-trigger"/);
  assert.match(html, /data-testid="priority-filter"/);
  assert.doesNotMatch(html, /aria-label="Tür filtresi"/);
  assert.doesNotMatch(html, /notes-tag-bar/);

  // Dar ekran geri düğmesi ve iki sütun workspace özniteliği mevcut.
  assert.match(html, /data-mobile-pane="list"/);
  assert.match(html, /data-testid="notes-back-btn"/);
  assert.match(html, /Listeye dön/);

  // Liste bölümü yalnızca kart başlığı, önizleme, tarih, alan noktası, yüksek/orta öncelik ve tıklanabilir etiket içerir.
  const listStart = html.indexOf('class="notes-list"');
  const detailStart = html.indexOf('notes-detail-panel');
  assert.ok(listStart > -1 && detailStart > listStart, 'liste ve ayrıntı sütunları render edilmeli');
  const listSection = html.slice(listStart, detailStart);
  assert.doesNotMatch(listSection, /note-kind-badge/, 'liste kartında tür rozeti olmamalı');
  assert.doesNotMatch(listSection, /note-meta-pill/, 'liste kartında eski meta rozetleri olmamalı');
  assert.doesNotMatch(listSection, /Malzeme \d+\/\d+/, 'liste kartında BOM sayacı olmamalı');
  assert.doesNotMatch(listSection, /\d+ bağlantı/, 'liste kartında bağlantı sayacı olmamalı');
  assert.doesNotMatch(
    listSection,
    />(Fikir|Araştırma|Tasarım|Prototip|Tamamlandı)</,
    'liste kartında aşama rozeti olmamalı',
  );
  assert.doesNotMatch(listSection, /data-priority="low"/, 'liste kartında düşük öncelik gösterilmemeli');
  assert.doesNotMatch(listSection, />Düşük</, 'liste kartında Düşük öncelik metni olmamalı');

  assert.match(listSection, /data-priority="high"[^>]*>Yüksek</);
  assert.match(listSection, /data-priority="medium"[^>]*>Orta</);
  assert.match(listSection, /class="note-card-space"/);
  assert.match(listSection, /notes-space-dot/);
  assert.match(listSection, /SERA/);
  assert.match(listSection, /EE 204/);
  assert.match(listSection, /data-card-tag="esp32"[^>]*>#esp32<\/button>/);
  assert.match(listSection, /<time datetime="/i);
});

test('§9.1 SpaceFilterMenu dersleri, projeleri ve içinde Alanları düzenle seçeneğini gösterir', () => {
  const html = renderToStaticMarkup(
    createElement(SpaceFilterMenu, {
      projectSpaces: spaces,
      spaceCounts: { 'course:ss': 1, [`project:${DEMO_PROJECT_SPACE_ID}`]: 1 },
      selectedSpaceKey: null,
      initialOpen: true,
      onSelectSpace: () => {},
      onManageSpaces: () => {},
    }),
  );

  assert.match(html, /role="menu"/);
  assert.match(html, /Tüm alanlar/);
  assert.match(html, /Dersler/);
  assert.match(html, /Signals and Systems/);
  assert.match(html, /Projeler/);
  assert.match(html, /Akıllı Sera/);
  assert.match(html, /data-testid="manage-spaces-btn"/);
  assert.match(html, /Alanları düzenle/);
});

test('§9.1 notes.css tek satır önizleme ve dar ekran liste→not geçişi tanımlar', () => {
  const css = readFileSync(new URL('../src/notes.css', import.meta.url), 'utf8');
  assert.match(css, /\.note-card-excerpt[\s\S]*?text-overflow:\s*ellipsis/);
  assert.match(css, /\.notes-workspace\[data-mobile-pane='list'\]\s+\.notes-detail-panel/);
  assert.match(css, /\.notes-workspace\[data-mobile-pane='detail'\]\s+\.notes-list-pane/);
});

test('D4: alan şeridi yok; adlı alan menüsü projeleri, dersleri, sayıları ve "Alanları düzenle"yi verir', async () => {
  const view = await mountInDom(NotesView, {
    demo: true,
    projectSpaces: spaces,
    initialNotes: sampleNotes,
    onProjectSpaceAction: async () => true,
  });
  try {
    const { host } = view;
    assert.equal(host.querySelector('[data-testid="space-rail"], [data-rail-space], .notes-space-rail'), null);
    assert.equal(host.querySelector('[data-testid="space-filter-menu"]'), null, 'menü kapalı başlamalı');
    const trigger = host.querySelector('[data-testid="space-filter-trigger"]');
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');

    await view.click(trigger);
    const option = (key) => host.querySelector(`[data-space-option="${key}"]`);
    const project = `project:${DEMO_PROJECT_SPACE_ID}`;
    assert.equal(option('all').getAttribute('aria-checked'), 'true');
    assert.equal(option(project).querySelector('.notes-space-menu-name').textContent, 'Akıllı Sera');
    assert.equal(option('course:ss').querySelector('.notes-space-menu-name').textContent, 'Signals and Systems');
    assert.equal(option(project).querySelector('.notes-space-menu-count').textContent, '1');

    await view.click(option(project));
    assert.equal(host.querySelectorAll('.note-card').length, 1);
    assert.equal(trigger.getAttribute('aria-label'), 'Alan filtresi: Akıllı Sera');
    await view.click(trigger);
    await view.click(host.querySelector('[data-testid="manage-spaces-btn"]'));
    assert.ok(host.querySelector('[data-testid="project-spaces-dialog"]'));
  } finally {
    await view.cleanup();
  }
});

// (faz2-review.test.mjs'ten taşındı)
test('Arşivde kopya saklanınca görünüm kopyanın listesine geçer', () => {
  const copy = createEmptyNote({ id: 'kopya', inbox: true });
  const archiveFilter = defaultNotesFilter('archive');
  assert.equal(filterNotes([copy], archiveFilter).length, 0);
  const next = filterRevealingNote(copy, archiveFilter);
  assert.equal(next.section, 'inbox');
  assert.equal(filterNotes([copy], next).length, 1);

  const spaced = createEmptyNote({ id: 'k2', space: { type: 'course', id: 'de' }, inbox: false });
  assert.equal(filterRevealingNote(spaced, archiveFilter).section, 'spaces');

  const visible = defaultNotesFilter('inbox');
  assert.equal(filterRevealingNote(copy, visible), visible, 'zaten görünürse filtre değişmez');
});
