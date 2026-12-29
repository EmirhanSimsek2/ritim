import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_COURSES } from '../src/lib/academics.ts';
import {
  announcementMessageId,
  announcementToIngestItem,
  keepCanvasSuggestion,
  matchRitimCourse,
} from '../src/lib/canvas-announcements.ts';
import { istanbulDate } from '../src/lib/istanbul.ts';
import { preFilterEmail } from '../src/lib/mail-prefilter.ts';

const canvas = (id, name, code = '') => ({ id, name, code });

test('matchRitimCourse: name containment for real AGÜ Canvas names; unsure → null', () => {
  assert.equal(matchRitimCourse(canvas(406, 'LINEAR ALGEBRA FOR ELECTRICAL-ELECTRONICS ENGINEERING-S1'), DEFAULT_COURSES), 'la');
  assert.equal(matchRitimCourse(canvas(362, 'DIFFERENTIAL EQUATIONS FOR ELECTRICAL-ELECTRONICS ENGINEERS-S1'), DEFAULT_COURSES), 'de');
  assert.equal(matchRitimCourse(canvas(341, 'INTRODUCTION TO PROGRAMMING-S1'), DEFAULT_COURSES), 'prog');
  assert.equal(matchRitimCourse(canvas(340, 'NUMERICAL ANALYSIS-S1'), DEFAULT_COURSES), 'na');
  assert.equal(matchRitimCourse(canvas(364, 'SIGNALS AND SYSTEMS-S1'), DEFAULT_COURSES), 'ss');
  assert.equal(matchRitimCourse(canvas(57, 'ENGLISH I-S9'), DEFAULT_COURSES), null);
});

test('matchRitimCourse: Canvas code wins; a bare number from "MATH 103/165" never matches alone', () => {
  assert.equal(matchRitimCourse(canvas(1, 'Some title', 'EE204-S1'), DEFAULT_COURSES), 'ss');
  assert.equal(matchRitimCourse(canvas(2, 'Room 165 orientation', ''), DEFAULT_COURSES), null);
  assert.equal(matchRitimCourse(canvas(3, 'x', 'MATH103'), DEFAULT_COURSES), 'la');
  const archived = DEFAULT_COURSES.map((c) => (c.id === 'ss' ? { ...c, archived: true } : c));
  assert.equal(matchRitimCourse(canvas(364, 'SIGNALS AND SYSTEMS-S1'), archived), null);
});

test('matchRitimCourse: codes and names match as whole tokens, not substrings', () => {
  const courses = [
    { id: 'phy1', name: 'Physics I', code: '' },
    { id: 'ee204', name: 'Circuits', code: 'EE 204' },
  ];
  assert.equal(matchRitimCourse(canvas(1, 'PHYSICS II-S1'), courses), null);
  assert.equal(matchRitimCourse(canvas(2, 'PHYSICS I-S1'), courses), 'phy1');
  assert.equal(matchRitimCourse(canvas(3, 'Electronics', 'EEE 204'), courses), null);
  assert.equal(matchRitimCourse(canvas(4, 'Electronics', 'EE 204-S2'), courses), 'ee204');
  assert.equal(matchRitimCourse(canvas(5, 'Lab', 'EE2045'), courses), null);
});

test('matchRitimCourse: a gradebook course linked by canvasCourseId maps through its code', () => {
  const gradebook = { courses: [{ id: 'eng-101', code: 'ENG 101', canvasCourseId: 57 }] };
  assert.equal(matchRitimCourse(canvas(57, 'ENGLISH I-S9'), DEFAULT_COURSES, gradebook), 'eng');
});

test('announcementToIngestItem + istanbulDate: posted time is the reference day (late UTC evening → next day)', () => {
  const item = announcementToIngestItem(
    { id: 5282, canvasCourseId: 406, title: 'Quiz 3', text: 'We will have a quiz on December 17.', postedAt: '2026-12-04T08:16:00Z', url: null, author: 'Altan Ünlü' },
    'LINEAR ALGEBRA FOR ELECTRICAL-ELECTRONICS ENGINEERING-S1',
  );
  assert.equal(item.messageId, announcementMessageId(5282));
  assert.equal(item.sender, 'LINEAR ALGEBRA FOR ELECTRICAL-ELECTRONICS ENGINEERING-S1 · Altan Ünlü');
  assert.equal(item.subject, 'Quiz 3');
  assert.equal(item.receivedAt, Date.parse('2026-12-04T08:16:00Z'));
  assert.equal(istanbulDate('2026-12-10T21:30:00Z'), '2026-12-11');
  assert.equal(istanbulDate('nope'), null);
});

test('the rule-based fallback alone already catches "Quiz 3 on December 17" with the course hint', () => {
  const item = announcementToIngestItem(
    { id: 1, canvasCourseId: 406, title: 'Quiz 3', text: 'Dear Students,\nWe will have a quiz on December 17 during the first hour of class.', postedAt: '2026-12-04T08:16:00Z', url: null, author: null },
    'Linear Algebra',
  );
  const pre = preFilterEmail(item, DEFAULT_COURSES, '2026-12-04', 'la');
  assert.equal(preFilterEmail(item, DEFAULT_COURSES, '2026-12-04').heuristic.courseId, null, 'text alone has no course');
  assert.equal(pre.relevant, true);
  assert.equal(pre.heuristic.kind, 'exam');
  assert.equal(pre.heuristic.courseId, 'la');
  assert.equal(pre.heuristic.startDate, '2026-12-17');
  assert.equal(pre.heuristic.urgency, 'high');
});

test('keepCanvasSuggestion: dated upcoming exam/deadline/cancellation only; same-day exam already listed is skipped', () => {
  const s = (over) => ({ kind: 'exam', courseId: 'la', startDate: '2026-12-17', ...over });
  const today = '2026-12-12';
  assert.equal(keepCanvasSuggestion(s({}), today, []), true);
  assert.equal(keepCanvasSuggestion(s({ kind: 'announcement' }), today, []), false);
  assert.equal(keepCanvasSuggestion(s({ startDate: null }), today, []), false);
  assert.equal(keepCanvasSuggestion(s({ startDate: '2026-12-08' }), today, []), false);
  assert.equal(keepCanvasSuggestion(s({ kind: 'deadline', courseId: null }), today, []), true);
  assert.equal(keepCanvasSuggestion(s({}), today, [{ course: 'la', start: '2026-12-17' }]), false);
  assert.equal(keepCanvasSuggestion(s({}), today, [{ course: 'de', start: '2026-12-17' }]), true);
  // A syllabus range is a placeholder: the exact day inside it is still suggested.
  assert.equal(keepCanvasSuggestion(s({ courseId: 'de', startDate: '2027-01-06' }), today, [{ course: 'de', start: '2027-01-04', end: '2027-01-08' }]), true);
});
