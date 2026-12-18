import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEMO_PROJECT_SPACE_ID,
  demoInventory,
  demoNotes,
  demoProjects,
  demoProjectSpaces,
  demoState,
} from '../src/lib/demo.ts';
import { projectSpaceSchema, stateSchema } from '../src/lib/model.ts';
import { noteSchema, noteText } from '../src/lib/notes.ts';
import { matchesQuery } from '../src/lib/search.ts';

test('demoState tüm modlarda stateSchema doğrulamasından geçer ve Akıllı Sera proje alanını içerir', () => {
  for (const [planner, goals] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ]) {
    const state = demoState(planner, goals);
    const parsed = stateSchema.safeParse(state);
    assert.equal(
      parsed.success,
      true,
      parsed.success ? '' : JSON.stringify(parsed.error.issues),
    );
    assert.equal(state.projectSpaces.length, 1);
    const [sera] = state.projectSpaces;
    assert.equal(projectSpaceSchema.safeParse(sera).success, true);
    assert.equal(sera.id, DEMO_PROJECT_SPACE_ID);
    assert.equal(sera.name, 'Akıllı Sera');
    assert.equal(sera.code, 'SERA');
    assert.equal(sera.archived, false);
  }
});

test('demoNotes tüm notları noteSchema doğrulamasından geçirir ve §3.3 içeriğini karşılar', () => {
  const spaceIds = new Set(demoProjectSpaces().map((space) => space.id));
  const notes = demoNotes(1_765_000_000_000);
  assert.equal(notes.length, 4);
  assert.equal(new Set(notes.map((note) => note.id)).size, 4);

  for (const note of notes) {
    const parsed = noteSchema.safeParse(note);
    assert.equal(
      parsed.success,
      true,
      parsed.success ? '' : `${note.id}: ${JSON.stringify(parsed.error.issues)}`,
    );
    assert.ok(note.createdAt <= note.updatedAt);
    assert.ok(note.text.length > 0);
    assert.equal(note.text, noteText(note.doc));
    assert.deepEqual(note.media, []);
    if (note.space?.type === 'project') {
      assert.ok(spaceIds.has(note.space.id));
    }
  }

  const ideas = notes.filter((note) => note.kind === 'idea');
  assert.equal(ideas.length, 2);

  const esp32 = ideas.find((note) => note.stage === 'prototype');
  assert.ok(esp32);
  assert.deepEqual(esp32.space, { type: 'project', id: DEMO_PROJECT_SPACE_ID });
  assert.equal(esp32.inbox, false);
  assert.equal(esp32.bom.length, 6);
  assert.ok(esp32.links.some((link) => link.kind === 'datasheet'));
  assert.ok(esp32.links.some((link) => link.kind === 'github'));

  const stm32 = ideas.find((note) => note.stage === 'research');
  assert.ok(stm32);
  assert.equal(stm32.inbox, false);
  assert.ok(stm32.bom.length > 0);
  assert.ok(stm32.links.length > 0);

  const labs = notes.filter((note) => note.kind === 'lab');
  assert.equal(labs.length, 1);
  assert.deepEqual(labs[0].space, { type: 'course', id: 'ss' });
  assert.equal(labs[0].stage, null);
  assert.equal(labs[0].inbox, false);

  const inboxNotes = notes.filter((note) => note.inbox);
  assert.equal(inboxNotes.length, 1);
  assert.equal(inboxNotes[0].space, null);
  assert.equal(inboxNotes[0].stage, null);
});

test('demoNotes bağımsız kopya döner, 0 zaman damgasında güvenlidir ve aramayla eşleşir', () => {
  const first = demoNotes(0);
  for (const note of first) assert.equal(noteSchema.safeParse(note).success, true);

  first[0].title = 'Değiştirildi';
  first[0].bom[0].done = false;
  const second = demoNotes();
  assert.notEqual(second[0].title, 'Değiştirildi');
  assert.equal(second[0].bom[0].done, true);

  assert.ok(second.some((note) => matchesQuery(note, 'esp32 sera sulama')));
  assert.ok(second.some((note) => matchesQuery(note, 'stm32 osiloskop')));
  assert.ok(second.some((note) => matchesQuery(note, 'fft pencereleme')));
  assert.ok(second.some((note) => matchesQuery(note, 'guc olcum')));
});

test('English demo data passes the schemas, keeps the same ids and has no Turkish sample text', () => {
  const turkish = /[çğıöşüÇĞİÖŞÜ]/;
  for (const [planner, goals] of [
    [false, false],
    [true, true],
  ]) {
    const tr = demoState(planner, goals);
    const en = demoState(planner, goals, 'en');
    const parsed = stateSchema.safeParse(en);
    assert.equal(parsed.success, true, parsed.success ? '' : JSON.stringify(parsed.error.issues));
    assert.equal(en.projectSpaces[0].id, DEMO_PROJECT_SPACE_ID);
    assert.equal(en.projectSpaces[0].name, 'Smart Greenhouse');
    assert.deepEqual(Object.keys(en.days).sort(), Object.keys(tr.days).sort());
    for (const day of Object.values(en.days)) {
      // Activity subjects ('Dinlenme', 'Kişisel proje', ...) are canonical keys the UI translates.
      for (const block of day.blocks) assert.doesNotMatch(block.title, turkish, block.title);
      for (const learning of day.learnings) assert.doesNotMatch(learning.text, turkish, learning.text);
      assert.doesNotMatch(day.notes, turkish);
    }
    assert.doesNotMatch(en.terms[0].name, turkish);
    for (const goal of en.milestoneGoals) assert.doesNotMatch(`${goal.title} ${goal.unit}`, turkish);
  }

  for (const project of demoProjects(1_765_000_000_000, 'en')) {
    assert.doesNotMatch(project.name, turkish, project.name);
    for (const step of project.steps ?? []) assert.doesNotMatch(step.text, turkish, step.text);
  }
  for (const item of demoInventory(1_765_000_000_000, 'en')) {
    assert.doesNotMatch(`${item.name} ${item.spec}`, turkish, item.name);
  }
  assert.equal(demoInventory(0, 'en').filter((item) => item.minQuantity).length, 1);

  const notes = demoNotes(1_765_000_000_000, 'en');
  assert.deepEqual(
    notes.map((note) => note.id),
    demoNotes(1_765_000_000_000).map((note) => note.id),
  );
  for (const note of notes) {
    assert.equal(noteSchema.safeParse(note).success, true, note.id);
    assert.doesNotMatch(note.text, turkish, note.id);
    assert.doesNotMatch(note.title, turkish, note.id);
    for (const tag of note.tags) assert.doesNotMatch(tag, turkish, tag);
  }
  assert.ok(notes.some((note) => matchesQuery(note, 'greenhouse irrigation')));
});
