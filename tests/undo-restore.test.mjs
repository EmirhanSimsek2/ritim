import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState } from '../src/lib/model.ts';
import {
  reinsert,
  restoreCalendarEvent,
  restoreGradeCourse,
  restoreGradeItem,
  restoreScheduleSlot,
} from '../src/lib/undo-restore.ts';

const ids = (list) => list.map((x) => x.id);
const slot = (id) => ({ id, courseId: 'ss', weekday: 1, start: '09:00', end: '10:00', room: '', kind: 'Ders', skippedTerm: false });
const event = (id) => ({ id, kind: 'holiday', label: id, start: '2026-10-29', end: '2026-10-29' });
const course = (id, items = []) => ({
  id, code: id, name: '', canvasCourseIds: [], canvasMap: {}, rules: [], note: '',
  components: [{ id: 'mid', label: 'Vize', weight: 40 }, { id: 'fin', label: 'Final', weight: 60 }],
  items,
});
const item = (id, componentId = 'mid') => ({ id, componentId, label: id, score: 80, max: 100 });

test('reinsert keeps the old place, clamps to a shorter list and never duplicates', () => {
  const list = [{ id: 'a' }, { id: 'c' }];
  assert.deepEqual(ids(reinsert(list, { id: 'b' }, 1)), ['a', 'b', 'c']);
  assert.deepEqual(ids(reinsert(list, { id: 'b' }, 9)), ['a', 'c', 'b']);
  assert.deepEqual(ids(reinsert(list, { id: 'b' }, -1)), ['b', 'a', 'c']);
  assert.equal(reinsert(list, { id: 'a' }, 0), null);
  assert.deepEqual(ids(list), ['a', 'c'], 'the input is not changed');
});

test('slot, event and course undo use the latest state and return only their own field', () => {
  const latest = {
    ...initialState(),
    scheduleSlots: [slot('s1'), slot('new')],
    academicCalendar: { source: 'AGU', events: [event('e1'), event('new')] },
    gradebook: { courses: [course('c1'), course('new')] },
  };
  const slots = restoreScheduleSlot(latest, slot('s0'), 0);
  assert.deepEqual(Object.keys(slots), ['scheduleSlots']);
  assert.deepEqual(ids(slots.scheduleSlots), ['s0', 's1', 'new']);
  const calendar = restoreCalendarEvent(latest, event('e0'), 1, 'old source');
  assert.deepEqual(Object.keys(calendar), ['academicCalendar']);
  assert.deepEqual(ids(calendar.academicCalendar.events), ['e1', 'e0', 'new']);
  assert.equal(calendar.academicCalendar.source, 'AGU');
  const book = restoreGradeCourse(latest, course('c0'), 0);
  assert.deepEqual(Object.keys(book), ['gradebook']);
  assert.deepEqual(ids(book.gradebook.courses), ['c0', 'c1', 'new']);

  assert.deepEqual(restoreScheduleSlot(latest, slot('s1'), 0), {});
  assert.deepEqual(restoreCalendarEvent(latest, event('e1'), 0), {});
  assert.deepEqual(restoreGradeCourse(latest, course('c1'), 0), {});
});

test('grade undo keeps later edits, and a grade never comes back without its course or component', () => {
  const before = course('c1', [item('a'), item('b'), item('c')]);
  const edited = { ...course('c1', [item('a'), item('c')]), note: 'edited later' };
  const back = restoreGradeItem({ ...initialState(), gradebook: { courses: [edited] } }, before, item('b'));
  assert.deepEqual(ids(back.gradebook.courses[0].items), ['a', 'b', 'c']);
  assert.equal(back.gradebook.courses[0].note, 'edited later');

  const gone = restoreGradeItem({ ...initialState(), gradebook: { courses: [] } }, before, item('b'));
  assert.deepEqual(gone.gradebook.courses, [before]);

  const noMid = { ...edited, components: [{ id: 'fin', label: 'Final', weight: 100 }] };
  const component = restoreGradeItem({ ...initialState(), gradebook: { courses: [noMid] } }, before, item('b'));
  assert.deepEqual(component.gradebook.courses[0].components, [
    { id: 'fin', label: 'Final', weight: 100 },
    { id: 'mid', label: 'Vize', weight: 0 },
  ]);

  assert.deepEqual(restoreGradeItem({ ...initialState(), gradebook: { courses: [before] } }, before, item('b')), {});
});
