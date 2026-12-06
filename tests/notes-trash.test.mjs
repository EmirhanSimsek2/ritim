import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { demoNotes, demoProjectSpaces } from '../src/lib/demo.ts';
import { createEmptyNote } from '../src/lib/notes-api.ts';
import { isTrashed, noteSchema } from '../src/lib/notes.ts';
import {
  collectTags,
  countBySection,
  countBySpace,
  defaultNotesFilter,
  filterNotes,
  filterRevealingNoteSimple,
} from '../src/notes/filter.ts';
import { groupIdeasByStage } from '../src/notes/board.ts';
import { triageQueue } from '../src/notes/triage.ts';
import { searchPaletteNotes } from '../src/lib/quick-capture.ts';
import {
  LONG_PRESS_MS,
  exceedsTolerance,
  isHorizontalSwipe,
  swipeDecision,
  swipeOffset,
  swipeThreshold,
} from '../src/notes/gestures.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const NOW = 1_700_000_000_000;

function trashedInbox() {
  return {
    ...createEmptyNote({ id: 'trashed-1', now: NOW + 10 }),
    title: 'Silinen fikir',
    text: 'çöp kutusu araması #eski',
    tags: ['eski'],
    kind: 'idea',
    stage: 'idea',
    inbox: true,
    trashedAt: NOW + 20,
  };
}

test('trashedAt isteğe bağlıdır: eski notlar geçerli kalır, çöpteki not doğrulanır', () => {
  const legacy = createEmptyNote({ id: 'legacy', now: NOW });
  assert.equal(noteSchema.safeParse(legacy).success, true);
  assert.equal(isTrashed(legacy), false);
  assert.equal(noteSchema.safeParse({ ...legacy, trashedAt: null }).success, true);
  const parsed = noteSchema.parse(trashedInbox());
  assert.equal(parsed.trashedAt, NOW + 20);
  assert.equal(isTrashed(parsed), true);
  assert.equal(noteSchema.safeParse({ ...legacy, trashedAt: -1 }).success, false);
});

test('çöpteki not Tümü/Gelen Kutusu/Arşiv/pano/ayıklama/palette görünmez, yalnızca Çöp bölümünde görünür', () => {
  const notes = [...demoNotes(NOW), trashedInbox()];
  const counts = countBySection(notes);
  assert.equal(counts.trash, 1);
  assert.equal(counts.inbox, 1, 'çöpteki gelen kutusu notu sayılmaz');

  for (const section of ['all', 'inbox', 'archive']) {
    const ids = filterNotes(notes, defaultNotesFilter(section)).map((n) => n.id);
    assert.ok(!ids.includes('trashed-1'), `${section} çöpteki notu göstermemeli`);
  }
  assert.deepEqual(
    filterNotes(notes, defaultNotesFilter('trash')).map((n) => n.id),
    ['trashed-1'],
  );
  // Çöp içinde arama da çalışır.
  assert.equal(filterNotes(notes, { ...defaultNotesFilter('trash'), query: 'cop kutusu' }).length, 1);

  assert.ok(!triageQueue(notes).includes('trashed-1'));
  const board = groupIdeasByStage(notes);
  assert.ok(!Object.values(board).flat().some((n) => n.id === 'trashed-1'));
  assert.ok(!searchPaletteNotes(notes, 'Silinen').some((n) => n.id === 'trashed-1'));
  assert.ok(!collectTags(notes, 'all').includes('eski'));
  assert.deepEqual(collectTags(notes, 'trash'), ['eski']);
  assert.deepEqual(
    countBySpace([{ ...trashedInbox(), space: { type: 'course', id: 'ss' } }]),
    {},
  );
});

test('geri yüklenen not görünür olduğu bölüme, çöpe atılan not Çöp bölümüne yönlendirilir', () => {
  const note = trashedInbox();
  assert.equal(filterRevealingNoteSimple(note, defaultNotesFilter('all')).section, 'trash');
  const restored = { ...note, trashedAt: null };
  assert.equal(filterRevealingNoteSimple(restored, defaultNotesFilter('trash')).section, 'inbox');
});

test('kaydırma eşiği, yön izinleri ve basılı tutma toleransı', () => {
  assert.equal(LONG_PRESS_MS, 450);
  assert.equal(swipeThreshold(200), 90);
  assert.equal(swipeThreshold(360), 126);
  assert.equal(swipeThreshold(1000), 160);
  const both = { left: true, right: true };

  assert.equal(isHorizontalSwipe(30, 5), true);
  assert.equal(isHorizontalSwipe(30, 28), false, 'çapraz hareket sayfa kaydırması sayılır');
  assert.equal(isHorizontalSwipe(8, 0), false);
  assert.equal(exceedsTolerance(6, 6), false);
  assert.equal(exceedsTolerance(9, 9), true);

  assert.equal(swipeDecision(-80, 360, both), null, 'eşik altı bırakma işlem yapmaz');
  assert.equal(swipeDecision(-130, 360, both), 'left');
  assert.equal(swipeDecision(130, 360, both), 'right');
  assert.equal(swipeDecision(-200, 360, { left: false, right: true }), null);

  assert.equal(swipeOffset(-50, 360, { left: false, right: true }), 0, 'izinsiz yöne kart kaymaz');
  assert.equal(swipeOffset(-100, 360, both), -100);
  assert.ok(Math.abs(swipeOffset(-300, 360, both)) < 300, 'eşikten sonra direnç uygulanır');
});

test('Notlar listesi: kartlar kaydırılabilir sarmalayıcıda, Çöp segmenti ve çöp bölümünde boşaltma düğmesi', () => {
  const { default: NotesView } = loadComponent('../src/notes/NotesView.tsx', import.meta.url, {
    './NoteEditor': { default: () => null },
  });
  const notes = [...demoNotes(NOW), trashedInbox()];
  const html = renderToStaticMarkup(
    createElement(NotesView, {
      demo: true,
      projectSpaces: demoProjectSpaces(),
      initialNotes: notes,
    }),
  );
  assert.match(html, /data-section="trash"/);
  assert.match(html, /class="note-swipe"/);
  assert.match(html, /note-card-more/);
  assert.doesNotMatch(html, /data-note-id="trashed-1"/, 'Tümü görünümü çöpteki notu göstermez');

  const trashHtml = renderToStaticMarkup(
    createElement(NotesView, {
      demo: true,
      projectSpaces: demoProjectSpaces(),
      initialNotes: notes,
      initialSection: 'trash',
    }),
  );
  assert.match(trashHtml, /data-note-id="trashed-1"/);
  assert.match(trashHtml, /data-testid="empty-trash-btn"/);
  assert.match(trashHtml, /data-testid="trash-banner"/, 'çöpteki notun ayrıntısında geri yükle bandı');
});

test('seçenek menüsü: damla tıklanan noktadan açılır ("⋯" sağa hizalı), öğeler sırayla belirir, telefonda alt sayfa', () => {
  const { default: NoteActionSheet } = loadComponent('../src/notes/NoteActionSheet.tsx', import.meta.url);
  const items = ['open', 'pin', 'trash'].map((id) => ({ id, label: id, onSelect: () => {}, danger: id === 'trash' }));
  const hadWindow = 'window' in globalThis;
  globalThis.window = { innerWidth: 1200, innerHeight: 800, matchMedia: () => ({ matches: false }) };
  try {
    const popover = renderToStaticMarkup(
      createElement(NoteActionSheet, {
        title: 'Not',
        items,
        anchor: { x: 900, y: 300, align: 'end' },
        sheet: false,
        closeLabel: 'Vazgeç',
        onClose: () => {},
      }),
    );
    assert.match(popover, /class="note-action-backdrop is-popover"/);
    // Sağ kenar 900'e hizalı → left 660; damla kökeni menünün sağ üst köşesi.
    assert.match(popover, /left:660px;top:300px;transform-origin:240px 0px/);
    assert.match(popover, /data-action="pin" style="--i:1"/);
    assert.doesNotMatch(popover, /note-action-cancel/);

    const sheet = renderToStaticMarkup(
      createElement(NoteActionSheet, { title: 'Not', items, anchor: { x: 10, y: 10 }, sheet: true, closeLabel: 'Vazgeç', onClose: () => {} }),
    );
    assert.match(sheet, /class="note-action-backdrop is-sheet"/);
    assert.match(sheet, /class="note-action-cancel"[^>]*>Vazgeç</);
    assert.doesNotMatch(sheet, /transform-origin/);
  } finally {
    if (!hadWindow) delete globalThis.window;
  }
});
