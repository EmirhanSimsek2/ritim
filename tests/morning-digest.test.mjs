import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_COURSES } from '../src/lib/academics.ts';
import {
  buildMorningDigest,
  courseShortLabel,
  digestDateLabel,
  digestHealth,
  isOfflineSubmission,
} from '../src/lib/morning-digest.ts';

const TODAY = '2026-12-14';
const base = {
  today: TODAY,
  days: 7,
  courses: DEFAULT_COURSES,
  exams: [],
  assignments: [],
  suggestions: [],
  health: { canvas: null, mail: false },
};
const exam = (over) => ({ id: 'x', course: 'la', label: 'Quiz 3', start: '2026-12-17', end: '', note: '', source: '', ...over });

test('empty day without health problems sends nothing', () => {
  assert.equal(buildMorningDigest(base), null);
  // Outside the window (8 days) and past exams do not count either.
  assert.equal(buildMorningDigest({ ...base, exams: [exam({ start: '2026-12-22' }), exam({ start: '2026-12-01' })] }), null);
  assert.equal(buildMorningDigest({ ...base, exams: [exam({ start: '' })] }), null);
});

test('groups by day in order with Bugün / Yarın / weekday labels', () => {
  const out = buildMorningDigest({
    ...base,
    exams: [exam({}), exam({ id: 'y', course: 'de', label: 'Midterm', start: TODAY })],
    assignments: [{ courseId: 'prog', canvasCourse: 'INTRODUCTION TO PROGRAMMING-S1', name: 'Make-up LAB-1', due: '2026-12-15 23:59' }],
  });
  assert.equal(out.title, 'Ritim · Bugün 1, 7 günde 3 iş');
  assert.deepEqual(out.body.split('\n'), [
    'Bugün: MATH 207 Midterm',
    'Yarın: EE 101 Make-up LAB-1 (23:59)',
    'Per 17 Ara: MATH 103 Quiz 3',
  ]);
});

test('an exam range that already started stays visible until it ends', () => {
  const out = buildMorningDigest({ ...base, exams: [exam({ label: 'Final haftası', start: '2026-12-10', end: '2026-12-16' })] });
  assert.match(out.body, /^Bugün: MATH 103 Final haftası$/);
});

test('a Canvas assignment equal to a listed exam is shown once; unmapped courses use the Canvas name', () => {
  const out = buildMorningDigest({
    ...base,
    exams: [exam({ label: 'Quiz 3' })],
    assignments: [
      { courseId: 'la', canvasCourse: 'LINEAR ALGEBRA', name: 'Quiz 3', due: '2026-12-17 10:00' },
      { courseId: null, canvasCourse: 'ENGLISH I-S9', name: 'Essay', due: '2026-12-18 23:59' },
    ],
  });
  assert.deepEqual(out.body.split('\n'), ['Per 17 Ara: MATH 103 Quiz 3', 'Cum 18 Ara: ENGLISH I Essay (23:59)']);
});

test('pending urgent suggestions are listed, unless already in the list', () => {
  const out = buildMorningDigest({
    ...base,
    exams: [exam({})],
    suggestions: [
      { courseId: 'la', title: 'Quiz 3', startDate: '2026-12-17' },
      { courseId: 'na', title: 'Quiz 4', startDate: '2026-12-16' },
      { courseId: null, title: 'Derslik değişti', startDate: null },
      { courseId: 'ss', title: 'Too far', startDate: '2027-01-30' },
    ],
  });
  assert.equal(out.body.split('\n').at(-1), 'Onay bekliyor: MATH 261 Quiz 4 (Çar 16 Ara); Derslik değişti');
});

test('a health problem alone is sent, and stays first when the body is cut', () => {
  const alone = buildMorningDigest({ ...base, health: { canvas: 'auth', mail: true } });
  assert.equal(alone.title, 'Ritim · Sabah özeti');
  assert.equal(alone.body.split('\n').length, 2);
  assert.match(alone.body, /^⚠ Canvas token'ı geçersiz/);

  const many = Array.from({ length: 7 }, (_, i) =>
    exam({ id: `e${i}`, label: `Uzun bir sınav adı numara ${i} ve açıklaması`, start: `2026-12-${15 + i}` }),
  );
  const cut = buildMorningDigest({ ...base, exams: many, health: { canvas: 'stale', mail: false } });
  assert.ok(cut.body.length <= 300, `body ${cut.body.length}`);
  assert.match(cut.body, /^⚠ Canvas'a 1 gündür/);
  assert.match(cut.body, /\+\d satır daha$/);
});

test('date and course labels', () => {
  assert.equal(digestDateLabel('2026-12-14', TODAY), 'Bugün');
  assert.equal(digestDateLabel('2026-12-15', TODAY), 'Yarın');
  assert.equal(digestDateLabel('2027-01-04', TODAY), 'Pzt 4 Oca');
  assert.equal(courseShortLabel('la', DEFAULT_COURSES), 'MATH 103');
  assert.equal(courseShortLabel('nope', DEFAULT_COURSES, 'SIGNALS AND SYSTEMS-S1'), 'SIGNALS AND SYSTEMS');
});

test('digestHealth: 401 → auth, a day of failures → stale, recovered → none; mail silent after 48 h', () => {
  const now = Date.parse('2026-12-14T04:00:00Z');
  const h = (canvasStatus, extra = {}) =>
    digestHealth({ canvasEnabled: true, canvasConfigured: true, canvasStatus, mailDevices: [], now, ...extra });
  assert.equal(h(null).canvas, null);
  assert.equal(h({ lastOkAt: now - 3_600_000, lastErrorAt: now - 60_000, lastError: 'Canvas 401: token geçersiz' }).canvas, 'auth');
  assert.equal(h({ lastOkAt: now - 3_600_000, lastErrorAt: now - 60_000, lastError: 'Canvas sunucusuna ulaşılamadı.' }).canvas, null);
  assert.equal(h({ lastOkAt: now - 30 * 3_600_000, lastErrorAt: now - 60_000, lastError: 'Canvas 503' }).canvas, 'stale');
  assert.equal(h({ lastOkAt: now - 60_000, lastErrorAt: now - 3_600_000, lastError: 'Canvas 401' }).canvas, null);
  assert.equal(h({ lastOkAt: null, lastErrorAt: now, lastError: 'Canvas 401' }, { canvasEnabled: false }).canvas, null);
  const silent = { lastUsedAt: now - 49 * 3_600_000, createdAt: now - 100 * 3_600_000 };
  assert.equal(h(null, { mailDevices: [silent] }).mail, true);
  assert.equal(h(null, { mailDevices: [silent, { lastUsedAt: now - 3_600_000, createdAt: 0 }] }).mail, false);
  assert.equal(h(null).mail, false);
});

test('a first line longer than the body limit is cut, never replaced by only "+N satır daha"', () => {
  const many = Array.from({ length: 8 }, (_, i) => ({
    courseId: 'prog',
    canvasCourse: 'INTRODUCTION TO PROGRAMMING-S1',
    name: `Very long laboratory assignment title number ${i + 1}`,
    due: '2026-12-15 23:59',
  }));
  const out = buildMorningDigest({ ...base, assignments: many, exams: [exam({})] });
  const lines = out.body.split('\n');
  assert.ok(lines[0].startsWith('Yarın: EE 101 Very long laboratory'), lines[0]);
  assert.ok(lines[0].endsWith('…'));
  assert.equal(lines[1], '+1 satır daha');
  assert.ok(out.body.length <= 300);

  const single = buildMorningDigest({ ...base, assignments: many });
  assert.equal(single.body.split('\n').length, 1);
  assert.ok(single.body.endsWith('…'));
});

test('isOfflineSubmission: on paper / none / external tool only; mixed or unknown types stay to-submit', () => {
  assert.equal(isOfflineSubmission(['on_paper']), true);
  assert.equal(isOfflineSubmission(['none']), true);
  assert.equal(isOfflineSubmission(['external_tool']), true);
  assert.equal(isOfflineSubmission(['on_paper', 'none']), true);
  assert.equal(isOfflineSubmission(['online_upload']), false);
  assert.equal(isOfflineSubmission(['on_paper', 'online_upload']), false);
  assert.equal(isOfflineSubmission([]), false);
  assert.equal(isOfflineSubmission(undefined), false);
});

test('offline Canvas work reads as upcoming ("yaklaşan"), online work keeps its due time', () => {
  const out = buildMorningDigest({
    ...base,
    assignments: [
      { courseId: 'prog', canvasCourse: '', name: 'Lab report', due: '2026-12-15 23:59' },
      { courseId: 'na', canvasCourse: '', name: 'In-class quiz', due: '2026-12-16 10:00', offline: true },
      { courseId: 'ss', canvasCourse: '', name: 'Tool quiz', due: '2026-12-16', offline: true },
    ],
  });
  assert.deepEqual(out.body.split('\n'), [
    'Yarın: EE 101 Lab report (23:59)',
    'Çar 16 Ara: MATH 261 In-class quiz (yaklaşan · 10:00); EE 204 Tool quiz (yaklaşan)',
  ]);
});
