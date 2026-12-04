import test from 'node:test';
import assert from 'node:assert/strict';
import { demoNotes, demoProjectSpaces, DEMO_PROJECT_SPACE_ID } from '../src/lib/demo.ts';
import { noteSchema } from '../src/lib/notes.ts';
import {
  addBomItem,
  addNoteLink,
  addNoteTags,
  changeNoteKind,
  formatSpaceSelection,
  isSafeHttpsUrl,
  parsePrioritySelection,
  parseSpaceSelection,
  parseStageSelection,
  removeBomItem,
  removeNoteLink,
  removeNoteTag,
  SPACE_VALUE_INBOX,
  SPACE_VALUE_NONE,
  toggleBomItem,
  updateBomItemQty,
} from '../src/notes/detail.ts';

const spaces = demoProjectSpaces();
const baseNotes = demoNotes(1_700_000_000_000);
const inboxNote = baseNotes.find((n) => n.id === 'demo-note-inbox');
const ideaNote = baseNotes.find((n) => n.id === 'demo-note-sera-esp32');

test('Alan seçimi ders, proje alanı, gelen kutusu ve alansız durumları doğru çevirir', () => {
  assert.equal(formatSpaceSelection({ space: null, inbox: true }), SPACE_VALUE_INBOX);
  assert.equal(formatSpaceSelection({ space: null, inbox: false }), SPACE_VALUE_NONE);
  assert.equal(formatSpaceSelection({ space: { type: 'course', id: 'ss' }, inbox: false }), 'course:ss');

  const toCourse = parseSpaceSelection('course:ss', spaces);
  assert.deepEqual(toCourse, { ok: true, value: { space: { type: 'course', id: 'ss' }, inbox: false } });

  const toProject = parseSpaceSelection(`project:${DEMO_PROJECT_SPACE_ID}`, spaces);
  assert.deepEqual(toProject, {
    ok: true,
    value: { space: { type: 'project', id: DEMO_PROJECT_SPACE_ID }, inbox: false },
  });

  const toInbox = parseSpaceSelection(SPACE_VALUE_INBOX, spaces);
  assert.deepEqual(toInbox, { ok: true, value: { space: null, inbox: true } });

  const toNone = parseSpaceSelection(SPACE_VALUE_NONE, spaces);
  assert.deepEqual(toNone, { ok: true, value: { space: null, inbox: false } });

  assert.equal(parseSpaceSelection('course:bilinmeyen', spaces).ok, false);
  assert.equal(parseSpaceSelection('project:bilinmeyen', spaces).ok, false);
  assert.equal(parseSpaceSelection('gecersiz', spaces).ok, false);
});

test('Tür, aşama ve öncelik dönüşümleri noteSchema kuralını korur', () => {
  const becameIdea = { ...inboxNote, ...changeNoteKind(inboxNote, 'idea') };
  assert.equal(becameIdea.kind, 'idea');
  assert.equal(becameIdea.stage, 'idea');
  assert.equal(noteSchema.safeParse(becameIdea).success, true);

  const becameLab = { ...ideaNote, ...changeNoteKind(ideaNote, 'lab') };
  assert.equal(becameLab.kind, 'lab');
  assert.equal(becameLab.stage, null);
  assert.equal(noteSchema.safeParse(becameLab).success, true);

  assert.equal(parseStageSelection('prototype'), 'prototype');
  assert.equal(parseStageSelection(''), null);
  assert.equal(parseStageSelection('unknown'), null);

  assert.equal(parsePrioritySelection('high'), 'high');
  assert.equal(parsePrioritySelection(''), null);
  assert.equal(parsePrioritySelection('urgent'), null);
});

test('Etiket ekleme ve silme Türkçe küçük harf, # temizleme ve sınırları uygular', () => {
  const added = addNoteTags(['esp32'], '#İLERİ, GÜÇ  #IŞIK, esp32');
  assert.equal(added.ok, true);
  assert.deepEqual(added.value, ['esp32', 'ileri', 'güç', 'ışık']);
  assert.equal(noteSchema.safeParse({ ...inboxNote, tags: added.value }).success, true);

  assert.deepEqual(removeNoteTag(added.value, 'güç'), ['esp32', 'ileri', 'ışık']);

  assert.equal(addNoteTags(['esp32'], '   ').ok, false);
  assert.equal(addNoteTags(['esp32'], '#esp32').ok, false);
  assert.equal(addNoteTags([], 'a#b').ok, false);
  assert.equal(addNoteTags([], 'x'.repeat(41)).ok, false);

  const thirty = Array.from({ length: 30 }, (_, i) => `t${i}`);
  assert.equal(addNoteTags(thirty, 'fazla').ok, false);
});

test('BOM kontrol listesi ekleme, işaretleme, adet değiştirme ve silme doğrulanır', () => {
  const added = addBomItem([], { id: 'b1', part: '  STM32F411  ', qty: '2', note: ' Black Pill ' });
  assert.equal(added.ok, true);
  assert.deepEqual(added.value, [
    { id: 'b1', part: 'STM32F411', qty: 2, done: false, note: 'Black Pill' },
  ]);
  assert.equal(noteSchema.safeParse({ ...inboxNote, bom: added.value }).success, true);

  const toggled = toggleBomItem(added.value, 'b1');
  assert.equal(toggled[0].done, true);

  const bumped = updateBomItemQty(toggled, 'b1', 5);
  assert.equal(bumped.ok, true);
  assert.equal(bumped.value[0].qty, 5);
  assert.equal(updateBomItemQty(toggled, 'b1', 0).ok, false);
  assert.equal(updateBomItemQty(toggled, 'b1', 100001).ok, false);
  assert.equal(updateBomItemQty(toggled, 'b1', 1.5).ok, false);

  assert.deepEqual(removeBomItem(bumped.value, 'b1'), []);

  assert.equal(addBomItem([], { part: '  ', qty: 1 }).ok, false);
  assert.equal(addBomItem([], { part: 'Direnç', qty: 0 }).ok, false);
  assert.equal(addBomItem([], { part: 'Direnç', qty: '1.5' }).ok, false);
  assert.equal(addBomItem([], { part: 'x'.repeat(121), qty: 1 }).ok, false);
  assert.equal(addBomItem([], { part: 'Direnç', qty: 1, note: 'x'.repeat(201) }).ok, false);

  const fullBom = Array.from({ length: 200 }, (_, i) => ({
    id: `b-${i}`,
    part: `Parça ${i}`,
    qty: 1,
    done: false,
    note: '',
  }));
  assert.equal(addBomItem(fullBom, { part: 'Fazla', qty: 1 }).ok, false);
});

test('Bağlantılar yalnızca https:// adreslerini kabul eder', () => {
  assert.equal(isSafeHttpsUrl('https://github.com/espressif/esp-idf'), true);
  assert.equal(isSafeHttpsUrl('http://example.com'), false);
  assert.equal(isSafeHttpsUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpsUrl('data:text/html,<svg>'), false);

  const added = addNoteLink([], {
    id: 'l1',
    url: '  https://github.com/espressif/esp-idf  ',
    label: '  ESP-IDF  ',
    kind: 'github',
  });
  assert.equal(added.ok, true);
  assert.deepEqual(added.value, [
    { id: 'l1', url: 'https://github.com/espressif/esp-idf', label: 'ESP-IDF', kind: 'github' },
  ]);
  assert.equal(noteSchema.safeParse({ ...inboxNote, links: added.value }).success, true);

  assert.deepEqual(removeNoteLink(added.value, 'l1'), []);

  assert.equal(addNoteLink([], { url: 'http://example.com', kind: 'other' }).ok, false);
  assert.equal(addNoteLink([], { url: 'javascript:alert(1)', kind: 'other' }).ok, false);
  assert.equal(addNoteLink([], { url: '', kind: 'other' }).ok, false);
  assert.equal(
    addNoteLink([], { url: 'https://example.com/' + 'a'.repeat(500), kind: 'other' }).ok,
    false,
  );
  assert.equal(
    addNoteLink([], { url: 'https://example.com', label: 'a'.repeat(121), kind: 'other' }).ok,
    false,
  );

  const fullLinks = Array.from({ length: 50 }, (_, i) => ({
    id: `l-${i}`,
    url: `https://example.com/${i}`,
    label: `Link ${i}`,
    kind: 'other',
  }));
  assert.equal(addNoteLink(fullLinks, { url: 'https://example.com/51', kind: 'other' }).ok, false);
});
