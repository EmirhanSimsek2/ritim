import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_COURSES, DEFAULT_TERM } from '../src/lib/academics.ts';
import {
  DEFAULT_EVENT_REMINDERS,
  buildReminderQueue,
  collectReminderEvents,
  combineReminders,
  eventReminderPrefsSchema,
  examKind,
  parseEventReminderPrefs,
  reminderFireAt,
} from '../src/lib/event-reminders.ts';
import { istanbulDateOf, istanbulMs } from '../src/lib/istanbul.ts';
import { examSchema } from '../src/lib/model.ts';

const exam = (over = {}) => ({ id: 'ex1', course: 'la', label: 'Midterm', start: '2026-12-21', end: '', note: '', source: 'x', ...over });
const source = (over = {}) => ({ courses: DEFAULT_COURSES, exams: [], term: DEFAULT_TERM, canvasCourses: [], ...over });
const prefsWith = (patch) => ({ ...structuredClone(DEFAULT_EVENT_REMINDERS), ...patch });

test('Istanbul time helpers use fixed UTC+3', () => {
  assert.equal(istanbulMs('2026-12-21', '14:00'), Date.UTC(2026, 11, 21, 11, 0));
  assert.equal(istanbulDateOf(Date.UTC(2026, 11, 21, 21, 30)), '2026-12-22'); // 00:30 Istanbul
});

test('prefs: empty or invalid JSON falls back to defaults; offsets are normalised to canonical order', () => {
  assert.deepEqual(parseEventReminderPrefs(''), DEFAULT_EVENT_REMINDERS);
  assert.deepEqual(parseEventReminderPrefs('{not json'), DEFAULT_EVENT_REMINDERS);
  assert.deepEqual(parseEventReminderPrefs(JSON.stringify({ enabled: 'yes' })), DEFAULT_EVENT_REMINDERS);
  assert.equal(DEFAULT_EVENT_REMINDERS.lecture.enabled, false);
  const parsed = eventReminderPrefsSchema.parse({ ...DEFAULT_EVENT_REMINDERS, exam: { enabled: true, offsets: ['eve', '15m'] } });
  assert.deepEqual(parsed.exam.offsets, ['15m', 'eve']);
  assert.equal(eventReminderPrefsSchema.safeParse({ ...DEFAULT_EVENT_REMINDERS, exam: { enabled: true, offsets: ['15m', '30m', '1h', '2h'] } }).success, false);
  assert.equal(eventReminderPrefsSchema.safeParse({ ...DEFAULT_EVENT_REMINDERS, eveningHour: 9 }).success, false);
});

test('exam schema accepts optional time/kind and keeps older records valid', () => {
  assert.equal(examSchema.safeParse(exam()).success, true);
  assert.equal(examSchema.safeParse(exam({ time: '09:30', kind: 'quiz' })).success, true);
  assert.equal(examSchema.safeParse(exam({ time: '9:30' })).success, false);
  assert.equal(examSchema.safeParse(exam({ kind: 'party' })).success, false);
});

test('examKind: stored kind wins, otherwise inferred from Turkish/English labels', () => {
  assert.equal(examKind({ label: 'Final', kind: 'assignment' }), 'assignment');
  assert.equal(examKind({ label: 'Quiz 3' }), 'quiz');
  assert.equal(examKind({ label: 'Kısa Sınav 2' }), 'quiz');
  assert.equal(examKind({ label: 'Ödev 4 teslimi' }), 'assignment');
  assert.equal(examKind({ label: 'Homework 2' }), 'assignment');
  assert.equal(examKind({ label: 'Lab Report' }), 'assignment');
  assert.equal(examKind({ label: 'Vize' }), 'exam');
});

test('reminderFireAt: minute offsets, a day before, the evening before and date-only events', () => {
  const timed = { date: '2026-12-21', time: '14:00' };
  assert.equal(reminderFireAt(timed, '1h', 20), istanbulMs('2026-12-21', '13:00'));
  assert.equal(reminderFireAt(timed, '15m', 20), istanbulMs('2026-12-21', '13:45'));
  assert.equal(reminderFireAt(timed, '1d', 20), istanbulMs('2026-12-20', '14:00'));
  assert.equal(reminderFireAt(timed, 'eve', 21), istanbulMs('2026-12-20', '21:00'));
  const dateOnly = { date: '2026-12-21', time: null };
  assert.equal(reminderFireAt(dateOnly, '1h', 20), null);
  assert.equal(reminderFireAt(dateOnly, 'eve', 20), istanbulMs('2026-12-20', '20:00'));
  assert.equal(reminderFireAt(dateOnly, '1d', 20), istanbulMs('2026-12-20', '20:00'));
});

test('queue: window is (from, to], never after the event starts, same-minute offsets collapse, text is Turkish', () => {
  const events = [{ key: 'exam:a', group: 'exam', title: 'MATH 103 Quiz 3', date: '2026-12-21', time: '14:00', place: 'B-201' }];
  const prefs = prefsWith({ exam: { enabled: true, offsets: ['1h', '1d', 'eve'] }, eveningHour: 14 });
  const all = buildReminderQueue(events, prefs, istanbulMs('2026-12-19'), istanbulMs('2026-12-23'));
  // '1d' and 'eve' both land on 20 Dec 14:00 → one push.
  assert.deepEqual(all.map((i) => i.at), [istanbulMs('2026-12-20', '14:00'), istanbulMs('2026-12-21', '13:00')]);
  assert.equal(all[1].title, 'Ritim · MATH 103 Quiz 3');
  assert.equal(all[1].body, '1 saat sonra · 14:00 · B-201');
  assert.equal(all[0].body, 'Yarın · 14:00 · B-201');
  assert.equal(all[1].key, `remind:exam:a:${istanbulMs('2026-12-21', '13:00')}`);

  const at13 = istanbulMs('2026-12-21', '13:00');
  assert.equal(buildReminderQueue(events, prefs, at13, at13 + 60_000).length, 0, 'from is exclusive');
  assert.equal(buildReminderQueue(events, prefs, at13 - 60_000, at13).length, 1, 'to is inclusive');
  assert.equal(buildReminderQueue(events, prefsWith({ enabled: false }), 0, Infinity).length, 0);
  // Offsets that would fire after the start are dropped (a 3 h reminder for a 01:00 event is fine, it is the day before).
  const early = [{ key: 'e', group: 'exam', title: 'x', date: '2026-12-21', time: '01:00' }];
  const q = buildReminderQueue(early, prefsWith({ exam: { enabled: true, offsets: ['3h'] } }), 0, Infinity);
  assert.equal(q[0].at, istanbulMs('2026-12-20', '22:00'));
  assert.equal(q[0].body, '3 saat sonra · 01:00');
});

test('collect: exam groups by kind, date-only exams get only the evening reminder', () => {
  const s = source({
    exams: [
      exam({ id: 'q', label: 'Quiz 3', time: '10:00' }),
      exam({ id: 'h', label: 'Ödev 2', start: '2026-12-22' }),
      exam({ id: 'old', start: '2026-12-01' }),
      exam({ id: 'none', start: '' }),
    ],
  });
  const events = collectReminderEvents(s, DEFAULT_EVENT_REMINDERS, '2026-12-20', '2026-12-23');
  assert.deepEqual(events.map((e) => [e.key, e.group, e.time]), [['exam:q', 'exam', '10:00'], ['exam:h', 'assignment', null]]);
  assert.equal(events[0].title, 'MATH 103 Quiz 3');
  const queue = buildReminderQueue(events, DEFAULT_EVENT_REMINDERS, istanbulMs('2026-12-19'), istanbulMs('2026-12-24'));
  assert.deepEqual(queue.map((i) => [i.key.split(':')[2], i.body]), [
    ['q', 'Yarın · 10:00'], // 20 Dec 20:00
    ['q', '1 saat sonra · 10:00'], // 21 Dec 09:00
    ['h', 'Yarın'], // 21 Dec 20:00
  ]);
  const noAssign = prefsWith({ assignment: { enabled: false, offsets: ['1h'] } });
  assert.deepEqual(collectReminderEvents(s, noAssign, '2026-12-20', '2026-12-23').map((e) => e.key), ['exam:q']);
});

test('collect: Canvas assignments skip submitted/graded/excused items and ones the Ritim list already has', () => {
  const item = (over) => ({ id: 'i', name: 'HW 5', group: 'g', score: null, max: 10, excused: false, missing: false, submitted: false, due: '2026-12-21 23:59', ...over });
  const s = source({
    exams: [exam({ label: 'Project Report', start: '2026-12-22' })],
    canvasCourses: [
      {
        id: 7,
        code: 'EE 204-S1',
        name: 'Signals',
        items: [
          item({ id: 'a' }),
          item({ id: 'b', submitted: true }),
          item({ id: 'c', score: 8 }),
          item({ id: 'd', excused: true }),
          item({ id: 'e', due: null }),
          item({ id: 'f', name: 'Project Report', due: '2026-12-22 17:00' }),
          item({ id: 'g', due: '2027-02-01 10:00' }),
        ],
      },
    ],
  });
  const events = collectReminderEvents(s, DEFAULT_EVENT_REMINDERS, '2026-12-20', '2026-12-23').filter((e) => e.key.startsWith('canvas'));
  assert.deepEqual(events, [{ key: 'canvas:7:a', group: 'assignment', title: 'EE 204 HW 5', date: '2026-12-21', time: '23:59' }]);
});

test('collect: lectures follow week skips, holidays, archived courses and the term', () => {
  const slot = (over) => ({ id: 's1', courseId: 'la', weekday: 1, start: '09:00', end: '10:50', room: 'B-201', kind: '', skippedTerm: false, ...over });
  const lecturePrefs = prefsWith({ lecture: { enabled: true, offsets: ['15m'] } });
  const base = {
    scheduleSlots: [slot({}), slot({ id: 's2', courseId: 'ss', weekday: 2, start: '13:00', end: '14:00', kind: 'Lab' })],
  };
  // Mon 21 + Tue 22 Dec 2026 are term weeks 13; Mon 18 Jan 2027 is after the 15-week term.
  const keys = (s, from = '2026-12-21', to = '2026-12-22') => collectReminderEvents(source(s), lecturePrefs, from, to).map((e) => e.key);
  assert.deepEqual(keys(base), ['lecture:s1:2026-12-21', 'lecture:s2:2026-12-22']);
  assert.equal(collectReminderEvents(source(base), lecturePrefs, '2026-12-22', '2026-12-22')[0].title, 'EE 204 Lab');
  assert.deepEqual(keys({ ...base, scheduleWeekSkips: { '2026-12-21': { s1: 'skip' } } }), ['lecture:s2:2026-12-22']);
  assert.deepEqual(
    keys({ ...base, academicCalendar: { source: '', events: [{ id: 'h', kind: 'holiday', label: 'Tatil', start: '2026-12-22', end: '2026-12-22' }] } }),
    ['lecture:s1:2026-12-21'],
  );
  assert.deepEqual(keys({ ...base, courses: DEFAULT_COURSES.map((c) => (c.id === 'la' ? { ...c, archived: true } : c)) }), ['lecture:s2:2026-12-22']);
  assert.deepEqual(keys(base, '2027-01-18', '2027-01-19'), []);
  assert.deepEqual(collectReminderEvents(source(base), DEFAULT_EVENT_REMINDERS, '2026-12-21', '2026-12-22'), [], 'lectures are off by default');
});

test('combineReminders: one item as is, several in one push', () => {
  assert.equal(combineReminders([]), null);
  const a = { at: 1, key: 'a', title: 'Ritim · MATH 103 Quiz', body: '1 saat sonra · 14:00' };
  const b = { at: 1, key: 'b', title: 'Ritim · EE 204 Ders', body: '15 dk sonra · 13:15' };
  assert.deepEqual(combineReminders([a]), { title: a.title, body: a.body });
  assert.deepEqual(combineReminders([a, b]), {
    title: 'Ritim · 2 hatırlatma',
    body: 'MATH 103 Quiz: 1 saat sonra · 14:00\nEE 204 Ders: 15 dk sonra · 13:15',
  });
});
