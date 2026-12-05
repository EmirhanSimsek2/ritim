// §11.3: Gelen Kutusu ayıklama — saf mantık (sıra, tuşlar, yamalar) ve pencere çizimi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { demoNotes, demoProjectSpaces } from '../src/lib/demo.ts';
import { createEmptyNote } from '../src/lib/notes-api.ts';
import {
  nextTriageIndex,
  triageKeyAction,
  triagePatch,
  triageQueue,
  triageSpaces,
} from '../src/notes/triage.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: InboxTriage } = loadComponent('../src/notes/InboxTriage.tsx', import.meta.url);

function inboxNote(id, createdAt, extra = {}) {
  return { ...createEmptyNote({ id, inbox: true, now: createdAt }), title: `Not ${id}`, ...extra };
}

test('sıra: yalnızca arşivde olmayan Gelen Kutusu notları, en eskiden yeniye', () => {
  const notes = [
    inboxNote('c', 300),
    inboxNote('a', 100),
    inboxNote('x', 50, { archived: true }),
    { ...createEmptyNote({ id: 'y', now: 10 }), inbox: false },
    inboxNote('b', 200),
  ];
  assert.deepEqual(triageQueue(notes), ['a', 'b', 'c']);
});

test('tuşlar: 1–9 yalnızca var olan alanlara, harfler eylemlere; değiştiricili basış yok sayılır', () => {
  assert.deepEqual(triageKeyAction('1', 3), { type: 'space', index: 0 });
  assert.deepEqual(triageKeyAction('3', 3), { type: 'space', index: 2 });
  assert.equal(triageKeyAction('4', 3), null);
  assert.equal(triageKeyAction('1', 0), null);
  assert.deepEqual(triageKeyAction('A', 0), { type: 'archive' });
  assert.deepEqual(triageKeyAction('k', 0), { type: 'keep' });
  assert.deepEqual(triageKeyAction('s', 0), { type: 'skip' });
  assert.deepEqual(triageKeyAction('ArrowRight', 0), { type: 'skip' });
  assert.deepEqual(triageKeyAction('d', 0), { type: 'delete' });
  assert.deepEqual(triageKeyAction('Delete', 0), { type: 'delete' });
  assert.deepEqual(triageKeyAction('Enter', 0), { type: 'open' });
  assert.deepEqual(triageKeyAction('Escape', 0), { type: 'close' });
  assert.equal(triageKeyAction('x', 0), null);
  assert.equal(triageKeyAction('a', 0, { ctrl: true }), null);
  assert.equal(triageKeyAction('1', 3, { meta: true }), null);
});

test('yamalar notu Gelen Kutusu\'ndan çıkarır; atla/sil/aç yama üretmez', () => {
  const spaces = triageSpaces(demoProjectSpaces());
  assert.ok(spaces.length > 0, 'önizleme alanları boş');
  assert.deepEqual(triagePatch({ type: 'space', index: 0 }, spaces), {
    space: { type: spaces[0].type, id: spaces[0].id },
    inbox: false,
  });
  assert.equal(triagePatch({ type: 'space', index: 99 }, spaces), null);
  assert.deepEqual(triagePatch({ type: 'archive' }, spaces), { archived: true, inbox: false });
  assert.deepEqual(triagePatch({ type: 'keep' }, spaces), { inbox: false });
  for (const type of ['skip', 'delete', 'open', 'close']) {
    assert.equal(triagePatch({ type }, spaces), null, type);
  }
});

test('alanlar: önce dersler, sonra projeler; arşivlenmiş proje yok', () => {
  const spaces = triageSpaces(demoProjectSpaces());
  const firstProject = spaces.findIndex((space) => space.type === 'project');
  if (firstProject >= 0) {
    assert.ok(spaces.slice(firstProject).every((space) => space.type === 'project'));
  }
  assert.ok(spaces.every((space) => !space.archived));
});

test('sıradaki not: işlenmiş, silinmiş ya da başka yerden taşınmış notlar atlanır', () => {
  const queue = ['a', 'b', 'c', 'd'];
  const notes = [
    inboxNote('a', 1, { inbox: false }),
    inboxNote('c', 3, { archived: true }),
    inboxNote('d', 4),
  ];
  assert.equal(nextTriageIndex(queue, 0, notes), 3);
  assert.equal(nextTriageIndex(queue, 4, notes), -1);
  assert.equal(nextTriageIndex(queue, 0, []), -1);
});

const noop = async () => true;

test('pencere ilk Gelen Kutusu notunu, ilerlemeyi, numaralı alanları ve tuş ipuçlarını gösterir', () => {
  const notes = [inboxNote('b', 200, { title: 'İkinci' }), inboxNote('a', 100, { title: 'Birinci', text: 'Kısa gövde' })];
  const html = renderToStaticMarkup(
    createElement(InboxTriage, {
      notes,
      projectSpaces: demoProjectSpaces(),
      onUpdate: noop,
      onDelete: noop,
      onOpen: () => {},
      onClose: () => {},
    }),
  );
  assert.match(html, /data-testid="inbox-triage"/);
  assert.match(html, /role="dialog"/);
  assert.match(html, /Birinci/);
  assert.doesNotMatch(html, /İkinci/);
  assert.match(html, /1 \/ 2/);
  assert.match(html, /<kbd>1<\/kbd>/);
  assert.match(html, /Arşivle/);
  assert.match(html, /Gelen Kutusu&#x27;ndan çıkar/);
  assert.match(html, /Esc kapat/);
});

test('Gelen Kutusu boşsa bitti ekranı çıkar', () => {
  const props = { onUpdate: noop, onDelete: noop, onOpen: () => {}, onClose: () => {} };
  const empty = renderToStaticMarkup(
    createElement(InboxTriage, { ...props, notes: demoNotes().filter((n) => !n.inbox), projectSpaces: [] }),
  );
  assert.match(empty, /data-testid="inbox-triage-done"/);
  assert.match(empty, /Gelen Kutusu bitti/);
});
