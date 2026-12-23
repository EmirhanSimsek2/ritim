import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as model from '../src/lib/model.ts';
import { learningTagName } from '../src/lib/learnings.ts';
import { mountInDom } from './helpers/happy-dom-root.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: LearningsCard, WeekLearningsCard } = loadComponent('../src/components/LearningsCard.tsx', import.meta.url);
const { default: LearningReviewCard } = loadComponent('../src/components/LearningReviewCard.tsx', import.meta.url);
const { default: EntryForm } = loadComponent('../src/components/EntryForm.tsx', import.meta.url);
const { default: EntryList } = loadComponent('../src/tracker/EntryList.tsx', import.meta.url);
const { default: CheckinCard } = loadComponent('../src/tracker/CheckinCard.tsx', import.meta.url);
const { default: Stat } = loadComponent('../src/tracker/Stat.tsx', import.meta.url);
const { useEntryForms } = loadComponent('../src/tracker/useEntryForms.ts', import.meta.url);

const noop = () => {};
const html = (component, props) => renderToStaticMarkup(createElement(component, props));
const entry = (id, topic = id) => ({
  id, date: model.today(), kind: 'study', subject: 'ss', seconds: 1200, topic, method: '', focus: null,
  learning: '', result: '', attempted: null, correct: null, obstacle: '',
});
const custom = { ...model.COURSES[0], id: 'robotik', name: 'Robotik Atölyesi' };
const archived = { ...custom, id: 'eski', name: 'Arşiv Dersi', archived: true };
const courses = [custom, archived];

test('stat box is a button only when it has an action', () => {
  const props = { icon: null, label: 'Uyku', value: '7 sa', note: 'not', color: 'blue' };
  assert.match(html(Stat, props), /^<article class="stat-card blue">/);
  assert.doesNotMatch(html(Stat, props), /<button|<svg/);
  assert.match(html(Stat, { ...props, action: { onClick: noop } }), /^<button type="button" class="stat-card stat-action blue"><div>/);
  assert.match(
    html(Stat, { ...props, action: { onClick: noop, expanded: false, controls: 'x' } }),
    /aria-expanded="false" aria-controls="x"/,
  );
});

test('phone check-in rows open the diary; disabled or on wide screens they are plain rows without the "+"', async () => {
  const day = { ...model.blankDay(), amEnergy: 4 };
  for (const props of [{ disabled: true, rowsOpenDiary: true }, { disabled: false }]) {
    const plain = html(CheckinCard, { day, onOpenDiary: noop, ...props });
    assert.equal(plain.match(/<button/g).length, 1, 'only "Günlüğümü doldur" is left');
    assert.match(plain, /<div class="checkin-row evening">/);
    assert.equal(plain.match(/check-circle/g).length, 1, 'the empty evening row has no "+"');
  }

  let opened = 0;
  const view = await mountInDom(CheckinCard, { day, disabled: false, rowsOpenDiary: true, onOpenDiary: () => opened++ });
  try {
    const rows = [...view.host.querySelectorAll('button.checkin-row')];
    assert.equal(rows.length, 2);
    for (const row of rows) await view.click(row);
    assert.equal(opened, 2);
  } finally {
    await view.cleanup();
  }
});

test('phone record rows are one edit button, and plain rows while offline or saving', () => {
  const props = { entries: [entry('a')], courses: model.COURSES, saving: false, readOnly: false, collapsed: true, onEdit: noop, onDelete: noop };
  const row = html(EntryList, props);
  assert.match(row, /<button type="button" class="entry-row" data-entry-id="a">/);
  assert.match(row, /<span class="sr-only">Düzenle<\/span>/);
  assert.doesNotMatch(row, /entry-action/);
  for (const lock of [{ readOnly: true }, { saving: true }]) {
    const plain = html(EntryList, { ...props, ...lock });
    assert.doesNotMatch(plain, /<button/);
    assert.match(plain, /<div class="entry-row" data-entry-id="a">/);
  }
  const desktop = html(EntryList, { ...props, collapsed: false });
  assert.equal(desktop.match(/<button class="entry-action/g).length, 2);
});

test('focus returns to the edited record although its row was replaced while saving', async () => {
  let set;
  function Host() {
    const [state, setState] = useState({ saving: false, dialog: false });
    set = setState;
    return createElement('div', null,
      createElement(EntryList, {
        entries: [entry('a'), entry('b')], courses: model.COURSES, saving: state.saving, readOnly: false, collapsed: true,
        onEdit: () => setState({ saving: false, dialog: true }), onDelete: noop,
      }),
      state.dialog && createElement('div', { role: 'dialog' }));
  }
  const view = await mountInDom(Host);
  try {
    const row = () => view.host.querySelector('[data-entry-id="a"]');
    const before = row();
    before.focus();
    await view.click(before);
    await view.act(async () => set({ saving: true, dialog: true }));
    assert.equal(row().tagName, 'DIV');
    await view.act(async () => set({ saving: false, dialog: true }));
    assert.notEqual(view.win.document.activeElement, row(), 'focus must not leave an open dialog');
    await view.act(async () => set({ saving: false, dialog: false }));
    assert.notEqual(row(), before);
    assert.equal(view.win.document.activeElement, row());
  } finally {
    await view.cleanup();
  }
});

test('the record form has "Sil" only when it gets a delete handler', () => {
  const props = { state: model.initialState(), entry: entry('a'), date: model.today(), saving: false, submit: noop };
  assert.doesNotMatch(html(EntryForm, props), /danger/);
  assert.match(html(EntryForm, { ...props, onDelete: noop }), /<button type="button" class="text-button danger entry-delete">Sil<\/button>/);
});

test('deleting from the form closes it only after a successful delete', async () => {
  const stored = entry('a');
  const data = { ...model.initialState(), entries: [stored, entry('b')] };
  const saves = [];
  const modals = [];
  let forms;
  let saveResult = true;
  function Host() {
    forms = useEntryForms({
      isOffline: false, date: model.today(), modal: { type: 'entry', entry: stored }, setModal: (m) => modals.push(m),
      busy: { current: false }, latest: { current: { data, revision: 1 } },
      save: async (next) => { saves.push(next); return saveResult; },
      setError: noop, setToast: noop, subj: () => 'Ders', timerKind: 'study', setTimerSubject: noop,
      resolveMailSuggestion: async () => true,
    });
    return null;
  }
  const view = await mountInDom(Host);
  const originalConfirm = globalThis.confirm;
  try {
    const remove = () => view.act(async () => { await forms.handlers.deleteEntry(stored); });
    globalThis.confirm = () => false;
    await remove();
    assert.deepEqual([saves.length, modals.length, forms.deletedEntries.length], [0, 0, 0], 'cancel');

    globalThis.confirm = () => true;
    saveResult = false;
    await remove();
    assert.deepEqual([saves.length, modals.length, forms.deletedEntries.length], [1, 0, 0], 'failed save');

    saveResult = true;
    await remove();
    assert.deepEqual(saves[1].entries.map((e) => e.id), ['b']);
    assert.deepEqual(modals, [null]);
    assert.deepEqual(forms.deletedEntries, [{ entry: stored, index: 0 }], 'undo stays possible');
  } finally {
    globalThis.confirm = originalConfirm;
    await view.cleanup();
  }
});

test('phone learnings card: the form opens on demand, closes after a save and keeps the text when the save fails', async () => {
  const actions = [];
  let result = true;
  const view = await mountInDom(LearningsCard, {
    items: [{ id: 'one', text: 'İlk madde', tag: 'robotik' }], courses, activities: [], isFutureDay: false, saving: false,
    collapsible: true, onChange: async (action) => { actions.push(action); return result; },
  });
  try {
    const { host, win, act } = view;
    const add = () => host.querySelector('.learning-add');
    const form = () => host.querySelector('form');
    const input = () => form().querySelector('input');
    const type = (value) => act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(input(), value);
      input().dispatchEvent(new win.Event('input', { bubbles: true }));
    });
    const submit = () => act(async () => { form().dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })); });
    const cancel = () => [...form().querySelectorAll('button')].find((b) => b.textContent === 'Vazgeç');
    const assertClosed = () => {
      assert.equal(form(), null);
      assert.equal(add().getAttribute('aria-expanded'), 'false');
      assert.equal(win.document.activeElement, add(), 'focus goes back to "+ Ekle"');
    };

    assert.equal(form(), null);
    await view.click(add());
    assert.equal(add().getAttribute('aria-expanded'), 'true');
    assert.equal(win.document.activeElement, input());

    await type('Yeni madde');
    result = false;
    await submit();
    assert.equal(input().value, 'Yeni madde', 'a failed save keeps the form and the text');
    result = true;
    await submit();
    assert.deepEqual([actions[1].type, actions[1].item.text], ['add', 'Yeni madde']);
    assertClosed();

    await view.click(host.querySelector('[aria-label^="Öğrenme maddesini düzenle"]'));
    assert.equal(input().value, 'İlk madde');
    assert.equal(form().querySelector('select').value, 'robotik');
    await view.click(cancel());
    assertClosed();

    await view.click(add());
    assert.equal(input().value, '', 'cancel empties the form');
  } finally {
    await view.cleanup();
  }
});

test('desktop learnings card keeps the open form', () => {
  const markup = html(LearningsCard, { items: [], courses, activities: [], isFutureDay: false, saving: false, onChange: noop });
  assert.match(markup, /<form/);
  assert.doesNotMatch(markup, /learning-add|Vazgeç/);
});

test("the tag list has the user's active courses, plus an archived one only while it is the current tag", async () => {
  const items = [{ id: 'one', text: 'Arşivli', tag: 'eski' }];
  const view = await mountInDom(LearningsCard, {
    items, courses, activities: ['Spor'], isFutureDay: false, saving: false, onChange: async () => true,
  });
  try {
    const options = () => [...view.host.querySelectorAll('option')].map((o) => o.value);
    assert.deepEqual(options(), ['', 'robotik', 'Spor'], 'no built-in or archived course');
    await view.click(view.host.querySelector('[aria-label^="Öğrenme maddesini düzenle"]'));
    assert.deepEqual(options(), ['', 'robotik', 'eski', 'Spor']);
    assert.equal(view.host.querySelector('select').value, 'eski');
  } finally {
    await view.cleanup();
  }
});

test('a custom course name shows on all three learning cards', () => {
  const today = model.today();
  const items = [{ id: 'one', text: 'Madde', tag: 'robotik' }];
  const state = { ...model.initialState(), courses };
  const withDay = (date) => ({ ...state, days: { [date]: { ...model.blankDay(), learnings: items } } });
  const cards = [
    html(LearningsCard, { items, courses, activities: [], isFutureDay: false, saving: false, onChange: noop }),
    html(WeekLearningsCard, { state: withDay(today), week: model.weekStart(today) }),
    html(LearningReviewCard, { state: withDay(model.shiftDate(today, -1)), date: today }),
  ];
  for (const card of cards) assert.match(card, /<span class="learning-tag">Robotik Atölyesi<\/span>/);

  assert.equal(learningTagName('robotik', courses), 'Robotik Atölyesi');
  assert.equal(learningTagName('ss', courses), 'Signals and Systems', 'old built-in tags keep their name');
  assert.equal(learningTagName('Spor', courses), 'Spor');
});

test('My day on phones: the reading box shows the goal status and turns into plain text when it cannot open', async () => {
  const { default: TodayView } = loadComponent('../src/tracker/TodayView.tsx', import.meta.url, {
    '../lib/device': { usePhoneViewport: () => true, useMediaQuery: () => true },
  });
  const { scheduleGoals } = loadComponent('../src/lib/goals.ts', import.meta.url);
  const today = model.today();
  const yesterday = model.shiftDate(today, -1);
  const state = scheduleGoals(model.initialState(), {
    from: model.weekStart(yesterday), studyMode: 'weekly', courseHours: {}, studyTotal: null, pages: 20, sleepHours: null,
  });
  const show = async (date, day, props = {}) => {
    const week = model.weekStart(date);
    const view = await mountInDom(TodayView, {
      state, date, day: { ...model.blankDay(), ...day }, week, report: model.summarise(state, week, model.shiftDate(week, 6)),
      upcoming: [], elapsedMs: 0, saving: false, readOnly: false, showNotifications: false, urgentMailCount: 0,
      showHabits: false, showLowStock: false, inventoryClient: {}, examCard: () => null, onNavigate: noop, onChangeDate: noop,
      onOpenEntry: noop, onDeleteEntry: noop, onOpenModal: noop, onSleepFeel: noop, onChangeLearning: async () => true,
      onCompleteProjectStep: noop, onAddProjectToPlan: noop, onOpenProject: noop, ...props,
    });
    try {
      assert.ok(view.host.querySelector('.today-phone'));
      const [sleep, reading] = [...view.host.querySelectorAll('.stat-card')].slice(2);
      return { note: reading.querySelector('p').textContent, reading: reading.tagName, sleep: sleep.tagName };
    } finally {
      await view.cleanup();
    }
  };
  assert.deepEqual(await show(today, { pages: 25, book: 'Kitap' }), { note: 'Hedef tamam · Kitap', reading: 'BUTTON', sleep: 'BUTTON' });
  assert.equal((await show(today, { pages: 5, book: 'Kitap' })).note, '5 / 20 sayfa · Kitap');
  // Yesterday has no sleep record, so there is no night card to open.
  assert.deepEqual(await show(yesterday, {}), { note: 'Okunmadı', reading: 'BUTTON', sleep: 'ARTICLE' });
  assert.deepEqual(await show(today, {}, { readOnly: true }).then((r) => [r.reading, r.sleep]), ['ARTICLE', 'BUTTON']);
  assert.deepEqual(await show(model.shiftDate(today, 1), {}), { note: 'Günlük sayfa toplamı', reading: 'ARTICLE', sleep: 'ARTICLE' });
});
