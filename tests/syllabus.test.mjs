import test from 'node:test';
import assert from 'node:assert/strict';
import { academicWeekForDate, DEFAULT_COURSES, DEFAULT_TERM } from '../src/lib/academics.ts';
import { syllabusGradebook } from '../src/lib/grades-seed.ts';
import { stateWithExams } from './helpers/sample-exams.mjs';
import {
  SYLLABI_MAX_CHARS,
  courseSyllabusSchema,
  emptyCourseSyllabus,
  examsFor,
  gradeWeightsFor,
  mergeParsedWeeks,
  removeCourseSyllabus,
  syllabiSchema,
  syllabusProgress,
  syllabusWeekSchema,
  upsertCourseSyllabus,
  weekDates,
} from '../src/lib/syllabus.ts';

test('syllabusWeekSchema: status=different requires non-empty actual; other statuses allow empty actual', () => {
  const open = syllabusWeekSchema.safeParse({ week: 1, planned: 'Intro', status: 'open', actual: '', note: '' });
  assert.equal(open.success, true);

  const asPlanned = syllabusWeekSchema.safeParse({ week: 2, planned: 'ODEs', status: 'asPlanned', actual: '', note: '' });
  assert.equal(asPlanned.success, true);

  const noClass = syllabusWeekSchema.safeParse({ week: 7, planned: 'Midterm', status: 'noClass', actual: '', note: 'Holiday' });
  assert.equal(noClass.success, true);

  const badDiff = syllabusWeekSchema.safeParse({ week: 3, planned: 'Laplace', status: 'different', actual: '   ', note: '' });
  assert.equal(badDiff.success, false);
  assert.match(badDiff.error.issues[0].message, /gerçekte ne işlendiğini/);

  const goodDiff = syllabusWeekSchema.safeParse({
    week: 3,
    planned: 'Laplace',
    status: 'different',
    actual: 'Finished 2nd-order ODEs; Laplace moved to week 4',
    note: '',
  });
  assert.equal(goodDiff.success, true);
});

test('courseSyllabusSchema & syllabiSchema: unique weeks, unique courseIds, max lengths, 60k cap', () => {
  const dupWeeks = courseSyllabusSchema.safeParse({
    courseId: 'ss',
    weeks: [
      { week: 1, planned: 'A', status: 'open', actual: '', note: '' },
      { week: 1, planned: 'B', status: 'open', actual: '', note: '' },
    ],
    resources: [],
    note: '',
    source: '',
  });
  assert.equal(dupWeeks.success, false);
  assert.match(dupWeeks.error.issues[0].message, /Hafta numaraları/);

  const dupCourses = syllabiSchema.safeParse({
    courses: [emptyCourseSyllabus('ss'), emptyCourseSyllabus('ss')],
  });
  assert.equal(dupCourses.success, false);
  assert.match(dupCourses.error.issues[0].message, /Ders kimlikleri/);

  const badCourseId = courseSyllabusSchema.safeParse({
    ...emptyCourseSyllabus('bad id!'),
  });
  assert.equal(badCourseId.success, false);

  const emptyRes = courseSyllabusSchema.safeParse({
    ...emptyCourseSyllabus('ss'),
    resources: ['   '],
  });
  assert.equal(emptyRes.success, false);

  // Exceeding 60 000 chars fails refinement.
  const hugeCourses = Array.from({ length: 12 }, (_, ci) => ({
    courseId: `c-${ci}`,
    weeks: Array.from({ length: 10 }, (__, wi) => ({
      week: wi + 1,
      planned: 'x'.repeat(350),
      status: 'different',
      actual: 'y'.repeat(350),
      note: 'z'.repeat(100),
    })),
    resources: ['Book'],
    note: '',
    source: '',
  }));
  assert.ok(JSON.stringify({ courses: hugeCourses }).length > SYLLABI_MAX_CHARS);
  const tooBig = syllabiSchema.safeParse({ courses: hugeCourses });
  assert.equal(tooBig.success, false);
  assert.match(tooBig.error.issues[0].message, /çok büyük/);
});

test('upsertCourseSyllabus and removeCourseSyllabus sort weeks and keep immutability', () => {
  const c1 = {
    ...emptyCourseSyllabus('ss'),
    weeks: [
      { week: 3, planned: 'C', status: 'open', actual: '', note: '' },
      { week: 1, planned: 'A', status: 'asPlanned', actual: '', note: '' },
    ],
  };
  const s1 = upsertCourseSyllabus(undefined, c1);
  assert.deepEqual(
    s1.courses[0].weeks.map((w) => w.week),
    [1, 3],
  );
  const s2 = upsertCourseSyllabus(s1, { ...c1, note: 'Updated' });
  assert.equal(s2.courses.length, 1);
  assert.equal(s2.courses[0].note, 'Updated');
  assert.equal(s1.courses[0].note, '');
  const s3 = removeCourseSyllabus(s2, 'ss');
  assert.deepEqual(s3.courses, []);
});

test('weekDates: Mon–Fri range and exact inverse of academicWeekForDate with break weeks', () => {
  const term = { ...DEFAULT_TERM, weekOneStart: '2026-09-28', totalWeeks: 15, breakWeeks: [5, 10] };
  assert.deepEqual(weekDates(term, 1), { start: '2026-09-28', end: '2026-10-02' });
  assert.deepEqual(weekDates(term, 4), { start: '2026-10-19', end: '2026-10-23' });
  // rawWeek 5 (2026-10-26) is a break week, so teaching week 5 starts on rawWeek 6 (2026-11-02).
  assert.deepEqual(weekDates(term, 5), { start: '2026-11-02', end: '2026-11-06' });
  // rawWeek 10 (2026-11-30) is also a break week, so teaching week 9 starts on rawWeek 11 (2026-12-07).
  assert.deepEqual(weekDates(term, 9), { start: '2026-12-07', end: '2026-12-11' });

  for (let w = 1; w <= term.totalWeeks; w++) {
    const range = weekDates(term, w);
    assert.ok(range, `week ${w}`);
    assert.equal(academicWeekForDate(term, range.start).week, w);
    assert.equal(academicWeekForDate(term, range.end).week, w);
  }
  assert.equal(weekDates(term, 0), null);
  assert.equal(weekDates(term, 16), null);
});

test('syllabusProgress: counts by status, lastRecordedWeek, openPastWeeks, differentWeeks', () => {
  const course = {
    ...emptyCourseSyllabus('ss'),
    weeks: [
      { week: 1, planned: 'Signals', status: 'asPlanned', actual: '', note: '' },
      { week: 2, planned: 'LTI', status: 'open', actual: '', note: '' },
      { week: 3, planned: 'Convolution', status: 'different', actual: 'Still on LTI', note: '' },
      { week: 4, planned: 'Fourier series', status: 'noClass', actual: '', note: 'Holiday' },
      { week: 5, planned: 'Fourier transform', status: 'open', actual: '', note: '' },
      { week: 6, planned: 'Sampling', status: 'open', actual: '', note: '' },
    ],
  };
  const p = syllabusProgress(course, 5);
  assert.equal(p.currentWeek, 5);
  assert.equal(p.lastRecordedWeek, 4);
  assert.deepEqual(p.counts, { open: 3, asPlanned: 1, different: 1, noClass: 1 });
  assert.deepEqual(p.openPastWeeks, [2]);
  assert.deepEqual(p.differentWeeks, [3]);

  const noCurrent = syllabusProgress(course, null);
  assert.deepEqual(noCurrent.openPastWeeks, []);
});

test('gradeWeightsFor: matches all 6 default Ritim courses to syllabusGradebook (including MATH 103/165 ↔ MATH 165)', () => {
  const gb = syllabusGradebook();
  for (const c of DEFAULT_COURSES) {
    const w = gradeWeightsFor(c.id, DEFAULT_COURSES, gb);
    assert.ok(w, `expected grade weights for ${c.id} (${c.code})`);
    assert.ok(w.components.length >= 4);
  }
  const ss = gradeWeightsFor('ss', DEFAULT_COURSES, gb);
  assert.equal(ss?.code, 'EE 204');
  assert.equal(ss?.rules.length, 2);
  assert.equal(ss?.rules[0].kind, 'componentMin');
  assert.equal(ss?.rules[0].kind === 'componentMin' && ss.rules[0].componentLabel, 'Final');

  const la = gradeWeightsFor('la', DEFAULT_COURSES, gb);
  assert.equal(la?.code, 'MATH 165');

  assert.equal(gradeWeightsFor('unknown', DEFAULT_COURSES, gb), null);
  assert.equal(gradeWeightsFor('ss', DEFAULT_COURSES, undefined), null);
});

test('examsFor: filters by courseId and sorts via sortExams', () => {
  const state = stateWithExams();
  const deExams = examsFor('de', state.exams, DEFAULT_COURSES, DEFAULT_TERM.weekOneStart);
  assert.equal(deExams.length, 2);
  assert.equal(deExams[0].id, 'de-mid');
  assert.equal(deExams[1].id, 'de-final');
  assert.deepEqual(examsFor('none', state.exams), []);
});

test('mergeParsedWeeks: updates planned only, preserves status/actual/note of existing weeks', () => {
  const existing = [
    { week: 1, planned: 'Old W1', status: 'asPlanned', actual: '', note: 'Keep note' },
    { week: 2, planned: 'Old W2', status: 'different', actual: 'Covered review', note: 'Slow pace' },
    { week: 4, planned: 'Existing W4', status: 'noClass', actual: '', note: 'Holiday' },
  ];
  const merged = mergeParsedWeeks(existing, [
    { week: 1, planned: 'New W1' },
    { week: 2, planned: 'New W2' },
    { week: 3, planned: 'Brand New W3' },
  ]);
  assert.deepEqual(merged, [
    { week: 1, planned: 'New W1', status: 'asPlanned', actual: '', note: 'Keep note' },
    { week: 2, planned: 'New W2', status: 'different', actual: 'Covered review', note: 'Slow pace' },
    { week: 3, planned: 'Brand New W3', status: 'open', actual: '', note: '' },
    { week: 4, planned: 'Existing W4', status: 'noClass', actual: '', note: 'Holiday' },
  ]);
});
