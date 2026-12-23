import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { initialState } from '../src/lib/model.ts';
import { demoState } from '../src/lib/demo.ts';
import { syllabusGradebook } from '../src/lib/grades-seed.ts';
import { currentSemesterKey } from '../src/academic/current-semester.ts';
import { weekToOpen } from '../src/grades/current-week.ts';
import { mountInDom } from './helpers/happy-dom-root.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

// DOM nodes are compared as booleans: a failing assert on a node would format the whole tree.
// School pages on tablets and desktop. `wide` answers every min-width query of the page.
const device = (phone, wide = false) => ({ usePhoneViewport: () => phone, useMediaQuery: () => wide });
const load = (path, phone, wide) =>
  loadComponent(path, import.meta.url, { '../lib/device': device(phone, wide) }).default;
const tick = (view) => view.act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const setValue = (view, el, value) =>
  view.act(async () => {
    Object.getOwnPropertyDescriptor(view.win.HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new view.win.Event('input', { bubbles: true }));
  });

const acadCourse = (code, year, season, attempts = []) => ({
  id: code, code, name: code, year, season, credit: 3, ects: 5, required: true, prereqs: [], attempts, note: '',
});
const taking = [{ term: '26-27 Güz', grade: null }];
const passed = [{ term: '25-26 Güz', grade: 'A' }];

test('currentSemesterKey: most courses being taken, else the first unfinished, else the last', () => {
  const sem = (year, season, ...attempts) => ({ year, season, courses: attempts.map((a, i) => acadCourse(`X${i}`, year, season, a)) });
  assert.equal(currentSemesterKey([]), null);
  assert.equal(currentSemesterKey([sem(1, 'fall', taking), sem(2, 'fall', taking, taking)]), '2-fall');
  assert.equal(currentSemesterKey([sem(1, 'fall', taking), sem(2, 'fall', taking)]), '2-fall', 'a retake does not win a tie');
  assert.equal(currentSemesterKey([sem(1, 'fall', passed), sem(1, 'spring', passed, []), sem(2, 'fall', [])]), '1-spring');
  assert.equal(currentSemesterKey([sem(1, 'fall', passed), sem(1, 'spring', passed)]), '1-spring');
});

test('weekToOpen: the current week, or the last planned week before it', () => {
  const weeks = [1, 2, 3, 5].map((week) => ({ week }));
  assert.equal(weekToOpen(weeks, 3), 3);
  assert.equal(weekToOpen(weeks, 4), 3);
  assert.equal(weekToOpen(weeks, 20), 5);
  assert.equal(weekToOpen([{ week: 4 }], 2), null);
  assert.equal(weekToOpen(weeks, null), null);
});

test('Curriculum: only the current semester starts open; phones keep every semester listed', async () => {
  const academic = {
    courses: [acadCourse('EE101', 1, 'fall', passed), acadCourse('EE204', 2, 'fall', taking), acadCourse('EE301', 3, 'fall')],
  };
  const props = { academic, disabled: false, onSave: async () => true, onDelete: async () => true };
  const view = await mountInDom(load('../src/academic/CurriculumTable.tsx', false), props);
  try {
    const open = () => [...view.host.querySelectorAll('details[data-semester]')].filter((d) => d.open).map((d) => d.dataset.semester);
    assert.deepEqual(open(), ['2-fall']);
    assert.equal(view.host.querySelectorAll('tr[data-course]').length, 3, 'closed semesters keep their rows');
    assert.match(view.host.querySelector('[data-semester="1-fall"] summary').textContent, /1\s*\/\s*1/);
    await view.click(view.host.querySelector('[data-semester="1-fall"] summary'));
    await tick(view);
    assert.deepEqual(open(), ['1-fall', '2-fall']);
  } finally {
    await view.cleanup();
  }
  const phone = await mountInDom(load('../src/academic/CurriculumTable.tsx', true), props);
  try {
    assert.equal(phone.host.querySelector('details') === null, true);
    assert.equal(phone.host.querySelectorAll('div.academic-semester h3').length, 3);
    assert.equal(phone.host.querySelector('.is-compact') === null, true);
  } finally {
    await phone.cleanup();
  }
});

/** GradesView with a real save round trip; `undo` collects the undo offers. */
async function mountGrades(phone, book = syllabusGradebook(), ok = true) {
  const { useState } = await import('react');
  const View = load('../src/grades/GradesView.tsx', phone);
  const undo = [];
  const box = {};
  const view = await mountInDom(function Host() {
    const [state, setState] = useState({ ...initialState(), gradebook: book });
    box.state = state;
    return createElement(View, {
      state,
      demo: true,
      onSave: async (gradebook) => {
        if (ok) setState((s) => ({ ...s, gradebook }));
        return ok;
      },
      onUndoable: (message, restore) => undo.push({ message, restore }),
    });
  });
  return { ...view, undo, box };
}

test('Grades: summary table first, details on demand; a half-typed grade survives closing the row', async () => {
  const view = await mountGrades(false);
  try {
    const { host } = view;
    assert.equal(host.querySelectorAll('[data-summary-course]').length, syllabusGradebook().courses.length);
    assert.equal(host.querySelector('.grade-course') === null, true, 'no details before a row is opened');
    const toggle = host.querySelector('.grades-summary-toggle');
    const body = host.querySelector(`[id="${toggle.getAttribute('aria-controls')}"]`);
    assert.equal(body.hidden, true);
    await view.click(toggle);
    assert.equal(body.hidden, false);
    assert.ok(body.querySelector('.grade-course'));
    assert.equal(host.querySelectorAll('.grade-course').length, 1);
    await view.click([...body.querySelectorAll('button')].find((b) => /Not ekle/.test(b.textContent)));
    const input = body.querySelector('form input');
    await setValue(view, input, 'Yarım');
    await view.click(toggle);
    assert.equal(body.hidden, true);
    await view.click(toggle);
    assert.ok(body.querySelector('form input') === input, 'the form was not remounted');
    assert.equal(input.value, 'Yarım');
  } finally {
    await view.cleanup();
  }
  const phone = await mountGrades(true);
  try {
    assert.equal(phone.host.querySelector('[data-testid="grades-summary"]') === null, true);
    assert.equal(phone.host.querySelectorAll('.grade-course').length, syllabusGradebook().courses.length);
  } finally {
    await phone.cleanup();
  }
});

test('Grades: deleting a grade offers undo after a successful save only', async () => {
  const book = syllabusGradebook();
  const first = book.courses[0];
  first.items = [{ id: 'g1', componentId: first.components[0].id, label: 'Silinecek not', score: 70, max: 100 }];
  for (const ok of [true, false]) {
    const view = await mountGrades(false, structuredClone(book), ok);
    try {
      await view.click(view.host.querySelector('.grades-summary-toggle'));
      const row = [...view.host.querySelectorAll('.grade-course li')].find((r) => /Silinecek not/.test(r.textContent));
      await view.click(row.querySelector('button[aria-label="Notu sil"]'));
      await tick(view);
      assert.equal(view.undo.length, ok ? 1 : 0);
      if (!ok) continue;
      assert.deepEqual(view.box.state.gradebook.courses[0].items, []);
      assert.deepEqual(view.undo[0].restore(view.box.state).gradebook, book);
    } finally {
      await view.cleanup();
    }
  }
});

test('Syllabus: table rows, Save stays in view only while changed, opens at the current week', async () => {
  const base = demoState();
  const state = { ...base, gradebook: syllabusGradebook(), syllabi: { courses: [structuredClone(base.syllabi.courses[0])] } };
  const props = { state, onSave: async () => true, currentDate: '2026-10-14' };
  const scrolled = [];
  const mount = async (phone, wide) => {
    scrolled.length = 0;
    const View = load('../src/grades/SyllabusPanel.tsx', phone, wide);
    const view = await mountInDom(function Host() {
      window.HTMLElement.prototype.scrollIntoView = function () { scrolled.push(this.dataset.week); };
      return createElement(View, props);
    });
    await tick(view);
    return view;
  };
  const view = await mount(false, true);
  try {
    const { host } = view;
    assert.deepEqual(scrolled, ['3']);
    assert.ok(host.querySelector('.syl-weeks.is-rows'));
    assert.equal(host.querySelector('.syl-status-btn') === null, true);
    assert.equal(host.querySelector('[data-week="2"] select').value, 'different');
    const bar = host.querySelector('[data-testid="syllabus-save-bar"]');
    assert.equal(bar.classList.contains('is-sticky'), false);
    assert.equal(host.querySelector('[data-testid="syllabus-discard"]') === null, true);
    const planned = host.querySelector('[data-week="4"] input[type="text"]');
    const original = planned.value;
    await setValue(view, planned, 'Taslak konu');
    assert.equal(bar.classList.contains('is-sticky'), true);
    assert.equal(bar.querySelectorAll('.button.primary').length, 1);
    await view.click(bar.querySelector('[data-testid="syllabus-discard"]'));
    assert.equal(planned.value, original);
    assert.equal(bar.classList.contains('is-sticky'), false);
    assert.deepEqual(scrolled, ['3'], 'editing does not scroll the page');
  } finally {
    await view.cleanup();
  }
  const phone = await mount(true, false);
  try {
    assert.deepEqual(scrolled, []);
    assert.equal(phone.host.querySelector('[data-testid="syllabus-save-bar"]') === null, true);
    assert.equal(phone.host.querySelector('.is-rows') === null, true);
    assert.ok(phone.host.querySelectorAll('.syl-status-btn').length > 0);
  } finally {
    await phone.cleanup();
  }
});

/** The real courses page; the lazy timetable parts load through the same mocks. */
async function mountCourses({ phone = false, wide = false, slots, exams = [] }) {
  const { useState } = await import('react');
  const mocks = { '../lib/device': device(phone, wide) };
  const View = loadComponent('../src/components/CoursesView.tsx', import.meta.url, mocks).default;
  const Card = loadComponent('../src/academic/AcademicCalendarCard.tsx', import.meta.url, mocks).default;
  const undo = [];
  const box = {};
  const view = await mountInDom(function Host() {
    const [state, setState] = useState({
      ...initialState(),
      scheduleSlots: slots,
      academicCalendar: { source: 'AGU', events: [
        { id: 'ev-1', kind: 'holiday', label: 'Birinci', start: '2099-10-28', end: '2099-10-28' },
        { id: 'ev-2', kind: 'holiday', label: 'İkinci', start: '2099-10-29', end: '2099-10-29' },
      ] },
    });
    box.state = state;
    const onUndoable = (message, restore) => undo.push({ message, restore });
    return createElement(View, {
      state, exams, examCard: () => null, onAddExam() {}, onStudyCourse() {}, onUndoable,
      onSaveState: async (next) => { setState(next); return true; },
      calendarSection: (termEditor) => createElement(Card, {
        state, termEditor, onUndoable,
        onSave: async (patch) => { setState((s) => ({ ...s, ...patch })); return true; },
      }),
    });
  });
  await tick(view);
  return { ...view, undo, box };
}
const SLOTS = [
  { id: 'slot-1', courseId: 'ss', weekday: 1, start: '09:30', end: '11:20', room: 'B104', kind: 'Ders', skippedTerm: false },
  { id: 'slot-2', courseId: 'de', weekday: 3, start: '14:00', end: '15:30', room: 'A101', kind: 'Ders', skippedTerm: false },
];

test('Courses: the week is on the page from 1100px; a class opens the dialog with it selected, delete can be undone', async () => {
  const view = await mountCourses({ wide: true, slots: SLOTS });
  try {
    const { host, win } = view;
    const card = host.querySelector('[data-testid="weekly-schedule-card"]');
    assert.equal(card.querySelectorAll('[data-slot-id]').length, 2);
    assert.equal(host.querySelector('.schedule-launch-btn') === null, true);
    const cell = card.querySelector('[data-slot-id="slot-1"]');
    assert.equal(cell.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(cell.getAttribute('aria-pressed'), null);

    // The dialog opens at the week that is shown on the page.
    const range = card.querySelector('.date-nav strong').textContent;
    await view.click(card.querySelector('button[aria-label*="Sonraki"]'));
    const nextRange = card.querySelector('.date-nav strong').textContent;
    assert.notEqual(nextRange, range);
    await view.click(host.querySelector('[data-testid="weekly-schedule-card"] [data-slot-id="slot-1"]'));
    await tick(view);
    const modal = host.querySelector('[data-testid="weekly-schedule-modal"]');
    assert.equal(modal.querySelector('.sched-modal-weekbar strong').textContent, nextRange);
    assert.equal(modal.querySelector('[data-slot-id="slot-1"]').getAttribute('aria-pressed'), 'true');
    const inspector = modal.querySelector('[data-testid="schedule-slot-inspector"]');
    assert.match(inspector.textContent, /Signals and Systems/);

    await view.click(inspector.querySelector('button[aria-label="Oturumu sil"]'));
    await tick(view);
    assert.deepEqual(view.box.state.scheduleSlots.map((s) => s.id), ['slot-2']);
    assert.equal(view.undo.length, 1);
    assert.deepEqual(view.undo[0].restore(view.box.state), { scheduleSlots: SLOTS });

    await view.key(win.document, 'Escape');
    await view.click(host.querySelector('[data-testid="open-weekly-schedule-btn"]'));
    await tick(view);
    assert.equal(host.querySelector('.sched-inspector-text') === null, true, 'Edit opens without a selection');
  } finally {
    await view.cleanup();
  }
});

test('Courses: phones, narrower screens and an empty timetable keep the short schedule card', async () => {
  for (const options of [{ phone: true, wide: true, slots: SLOTS }, { wide: false, slots: SLOTS }, { wide: true, slots: [] }]) {
    const view = await mountCourses(options);
    try {
      assert.ok(view.host.querySelector('button.schedule-launch-btn'));
      assert.equal(view.host.querySelector('[data-testid="weekly-schedule-card"] .sched-grid') === null, true);
    } finally {
      await view.cleanup();
    }
  }
});

test('Courses: the term editor is in the calendar card (phones: exam card); deleting an event can be undone', async () => {
  for (const phone of [false, true]) {
    const view = await mountCourses({ phone, slots: SLOTS });
    try {
      const { host } = view;
      const [home, other] = phone ? ['exam-calendar-card', 'academic-calendar'] : ['academic-calendar', 'exam-calendar-card'];
      const buttons = (id) => [...host.querySelectorAll(`[data-testid="${id}"] button`)].filter((b) => /Dönemi düzenle/.test(b.textContent));
      assert.equal(buttons(home).length, 1);
      assert.equal(buttons(other).length, 0);
      await view.click(buttons(home)[0]);
      assert.ok(host.querySelector(`[data-testid="${home}"] input[name="weekOneStart"]`));
      assert.equal(/Syllabus dosyalarından/.test(host.textContent), phone, 'import note only on phones');

      const row = [...host.querySelectorAll('.calendar-events li')].find((li) => /Birinci/.test(li.textContent));
      const before = view.box.state.academicCalendar;
      await view.click([...row.querySelectorAll('button')].at(-1));
      await tick(view);
      assert.deepEqual(view.box.state.academicCalendar.events.map((e) => e.id), ['ev-2']);
      assert.deepEqual(view.undo[0].restore(view.box.state), { academicCalendar: before });
    } finally {
      await view.cleanup();
    }
  }
});
