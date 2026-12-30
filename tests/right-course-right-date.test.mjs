import test from 'node:test';
import assert from 'node:assert/strict';
import { keepCanvasSuggestion } from '../src/lib/canvas-announcements.ts';
import { canvasPostKey, isMailCopy, parseCanvasMail } from '../src/lib/canvas-mail.ts';
import { droppedCourseFilter, ignoredCourseFilter } from '../src/lib/course-filter.ts';
import { buildReminderQueue, collectReminderEvents, DEFAULT_EVENT_REMINDERS } from '../src/lib/event-reminders.ts';
import { istanbulMs } from '../src/lib/istanbul.ts';
import { extractDatesFromText } from '../src/lib/text-dates.ts';
import { matchCourseFromText, preFilterEmail } from '../src/lib/mail-prefilter.ts';
import { parseAiSuggestionJson } from '../src/lib/mail-ai.ts';
import { initialState } from '../src/lib/model.ts';
import { buildMorningDigest } from '../src/lib/morning-digest.ts';
import { loadDigestAssignments, readCanvasConfig, runCanvasAnnouncementScan } from '../worker/canvas-sync.ts';
import { runEventReminders } from '../worker/event-reminders.ts';
import { ingestSuggestionItems } from '../worker/mail-ingest.ts';
import { FIXTURE_COURSES } from './fixtures/announcements.mjs';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';

const IGNORED = 'EE101, INTRODUCTION TO PROGRAMMING';
const LA = 'LINEAR ALGEBRA FOR ELECTRICAL-ELECTRONICS ENGINEERING-S1';
const PROG = 'INTRODUCTION TO PROGRAMMING-S1';
const NOW = new Date('2026-12-12T04:30:00Z');
const MIN = 60_000;

// O1: one course filter

test('course filter: ignored codes and names, dropped courses, spaces and sections', () => {
  const ignored = ignoredCourseFilter(IGNORED);
  assert.equal(ignored({ code: 'EE101-S1', name: '' }), true);
  assert.equal(ignored({ code: 'EE 101', name: '' }), true);
  assert.equal(ignored({ code: '', name: 'Introduction to Programming-S1' }), true);
  assert.equal(ignored({ code: 'EE1010', name: 'Other' }), false);
  assert.equal(ignoredCourseFilter(undefined)({ code: 'EE101', name: 'x' }), false);
  const dropped = droppedCourseFilter([
    { id: 'a', code: 'EE101', attempts: [{ term: 't', grade: '', dropped: true }] },
    { id: 'b', code: 'EE204', attempts: [{ term: 't', grade: '' }] },
  ]);
  assert.equal(dropped({ code: 'EE 101-S1', name: '' }), true);
  assert.equal(dropped({ code: 'EE204-S1', name: '' }), false);
  assert.equal(droppedCourseFilter(undefined)({ code: 'EE101', name: '' }), false);
});

/** Local D1 with two Canvas courses (EE101 and Linear Algebra), rules only (no AI), no push. */
async function setup({ ignored = IGNORED, anns = [], exams = [] } = {}) {
  const d1 = sqliteD1({ maxQueries: 50 });
  const env = { DB: d1.DB, CANVAS_TOKEN: 'canvas-token-1234567890', CANVAS_BASE_URL: 'https://canvas.example.edu', CANVAS_IGNORED_COURSES: ignored };
  const { entries: _e, days: _d, habitDays: _h, ...config } = { ...initialState(), exams };
  await d1.DB.prepare("INSERT INTO tracker_meta(id,revision,config) VALUES('owner',1,?)").bind(JSON.stringify(config)).run();
  const urls = [];
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const fetchImpl = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    urls.push(url);
    if (url.pathname === '/api/v1/courses')
      return json([{ id: 406, name: LA, course_code: 'EE206-S1' }, { id: 341, name: PROG, course_code: 'EE101-S1' }]);
    if (url.pathname === '/api/v1/announcements') {
      const asked = url.searchParams.getAll('context_codes[]');
      return json(anns.filter((a) => asked.includes(a.context_code)));
    }
    return json([{ id: 1, name: 'HW', due_at: '2026-12-14T20:59:00Z', submission_types: ['online_upload'], submission: {} }]);
  };
  const rows = () => d1.sqlite.prepare('SELECT source,course_id,subject,start_date FROM mail_suggestions ORDER BY rowid').all().map((r) => ({ ...r }));
  return { ...d1, env, urls, fetchImpl, rows };
}
const ann = (id, course, title, message, posted) => ({
  id, title, message: `<p>${message}</p>`, posted_at: posted, context_code: `course_${course}`, html_url: null, author: { display_name: 'Hoca' },
});
const mailOptions = {
  source: 'mail', subBudget: { key: () => 'x', limit: 0 }, pushEnabled: async () => false, pushLabel: 'AGÜ', maxIndividualPushes: 1,
};
const mail = (id, sender, subject, body, receivedAt) => ({ messageId: id, sender, subject, body, receivedAt });
const QUIZ = 'We will have a quiz on December 17 during the first hour of class.';
const POSTED = '2026-12-12T03:00:00Z';

test('an ignored course reaches neither the scan nor the digest nor the mail cards', async () => {
  const anns = [ann(1, 341, 'Quiz', QUIZ, POSTED), ann(2, 406, 'Quiz 3', QUIZ, POSTED)];
  const ctx = await setup({ anns });
  try {
    const res = await runCanvasAnnouncementScan(ctx.env, { now: NOW, fetchImpl: ctx.fetchImpl });
    assert.deepEqual([res.found, res.created], [1, 1]);
    assert.deepEqual(ctx.rows().map((r) => r.course_id), ['la']);

    const config = await readCanvasConfig(ctx.env);
    const digest = await loadDigestAssignments(ctx.env, config, 7, NOW.valueOf(), ctx.fetchImpl);
    assert.deepEqual(digest.assignments.map((a) => a.canvasCourse), [LA]);

    const at = NOW.valueOf();
    const res2 = await ingestSuggestionItems(ctx.env, [
      mail('m1', `${PROG} <canvas@agu.edu.tr>`, `Last Quiz : ${PROG}`, QUIZ, at),
      mail('m2', 'Hoca <hoca@agu.edu.tr>', 'EE 101 quiz', QUIZ, at),
    ], mailOptions, at);
    // Only the Canvas notification is filtered; a lecturer's own mail is still shown.
    assert.deepEqual([res2.created, res2.skipped], [1, 1]);
  } finally {
    ctx.close();
  }
});

test('reminders skip Canvas assignments of an ignored course', async () => {
  const ctx = await setup();
  try {
    const item = { id: 'i', name: 'Make-up LAB-1', group: 'g', score: null, max: 10, excused: false, missing: false, submitted: false, due: '2026-12-13 23:59' };
    const payload = { courses: [{ id: 341, code: 'EE101-S1', name: PROG, items: [item] }, { id: 406, code: 'EE206-S1', name: LA, items: [{ ...item, name: 'HW 5' }] }] };
    await ctx.DB.prepare("INSERT INTO canvas_grades_cache(id,payload,fetched_at) VALUES('owner',?,1)").bind(JSON.stringify(payload)).run();
    const env = { ...ctx.env, VAPID_PUBLIC_KEY: 'p'.repeat(60), VAPID_PRIVATE_KEY: 'k'.repeat(43), VAPID_SUBJECT: 'mailto:test@ritim.local' };
    await runEventReminders(env, { scheduledTime: NOW.valueOf(), fetchImpl: ctx.fetchImpl });
    const { queue } = ctx.sqlite.prepare("SELECT queue FROM reminder_cache WHERE id='owner'").get();
    assert.match(queue, /HW 5/);
    assert.doesNotMatch(queue, /LAB-1/);
  } finally {
    ctx.close();
  }
});

// O2: a range is not its first day

const exam = (over) => ({ id: 'x', course: 'de', label: 'Final', start: '2027-01-04', end: '2027-01-08', note: '', source: '', ...over });
const reminders = (exams) => {
  const source = { courses: FIXTURE_COURSES, exams, term: { id: 't', name: 't', start: '2026-09-21', end: '2027-01-10', breakWeeks: [], holidays: [] }, canvasCourses: [] };
  const events = collectReminderEvents(source, DEFAULT_EVENT_REMINDERS, '2026-12-25', '2027-01-20');
  return buildReminderQueue(events, DEFAULT_EVENT_REMINDERS, istanbulMs('2026-12-25'), istanbulMs('2027-01-20'));
};

test('reminders: an open exam range says that it begins; the exact day silences it', () => {
  const open = reminders([exam({ time: '09:00' })]);
  assert.deepEqual(open.map((i) => [i.at, i.body]), [[istanbulMs('2027-01-03', '20:00'), 'Yarın başlıyor · 4–8 Oca, kesin gün belli değil']]);
  const settled = reminders([exam(), exam({ id: 'y', label: 'MATH207 Final', start: '2027-01-06', end: '', time: '09:15' })]);
  assert.deepEqual(settled.map((i) => i.body), ['Yarın · 09:15', '1 saat sonra · 09:15']);
  // A quiz in that week, or another course's final, does not settle it.
  assert.equal(reminders([exam(), exam({ id: 'q', label: 'Quiz 5', start: '2027-01-05', end: '' })]).length, 2);
  assert.equal(reminders([exam(), exam({ id: 'o', course: 'la', start: '2027-01-05', end: '' })]).length, 2);
});

test('reminders: a project span is due on its last day', () => {
  const items = reminders([exam({ label: 'Lab projesi', start: '2026-12-28', end: '2027-01-01', time: '23:59' })]);
  assert.deepEqual(items.map((i) => i.at), [istanbulMs('2026-12-31', '20:00'), istanbulMs('2027-01-01', '22:59')]);
});

test('digest: ranges show their days, a settled range is silent, a project counts on its last day', () => {
  const body = (exams, today = '2027-01-02') =>
    buildMorningDigest({ today, days: 7, courses: FIXTURE_COURSES, exams, assignments: [], suggestions: [], health: { canvas: null, mail: false } })?.body;
  assert.equal(body([exam()]), 'Pzt 4 Oca: MATH 207 Final (4–8 Oca arası)');
  assert.equal(body([exam(), exam({ id: 'y', start: '2027-01-06', end: '' })]), 'Çar 6 Oca: MATH 207 Final');
  assert.equal(body([exam({ label: 'Lab projesi', start: '2026-12-28', end: '2027-01-03' })]), 'Yarın: MATH 207 Lab projesi');
});

test('Canvas card: a listed range that begins that day does not hide the exact exam', () => {
  const s = { kind: 'exam', courseId: 'de', startDate: '2027-01-04' };
  assert.equal(keepCanvasSuggestion(s, '2026-12-28', [exam()]), true);
  assert.equal(keepCanvasSuggestion(s, '2026-12-28', [exam({ end: '' })]), false);
  assert.equal(keepCanvasSuggestion(s, '2026-12-28', [exam({ end: '2027-01-04' })]), false);
});

// O3: one card per Canvas post

test('canvas mail: course and title from sender and subject', () => {
  assert.deepEqual(parseCanvasMail(`${LA} <canvas@agu.edu.tr>`, `Quiz 3 review: ${LA}`), { course: LA, title: 'Quiz 3 review' });
  assert.deepEqual(parseCanvasMail(`"${LA}" <canvas@agu.edu.tr>`, `Last Quiz : ${LA}`), { course: LA, title: 'Last Quiz' });
  assert.deepEqual(parseCanvasMail(`${LA} <canvas@agu.edu.tr>`, `Assignment Graded: Quiz 3, ${LA}`), { course: LA, title: null });
  assert.equal(parseCanvasMail('AGU Canvas <canvas@agu.edu.tr>', 'Recent Canvas Notifications'), null);
  assert.equal(parseCanvasMail(`${LA} <hoca@agu.edu.tr>`, `Quiz: ${LA}`), null);
  assert.equal(canvasPostKey('mail', `${LA} <canvas@agu.edu.tr>`, `Quiz 3 review: ${LA}`), canvasPostKey('canvas', `${LA} · Hoca`, 'Quiz 3 review'));
});

test('a Canvas grade mail opens no card, with or without the score; other Canvas mails still do', async () => {
  const ctx = await setup({ ignored: '' });
  try {
    const at = Date.parse('2026-12-29T17:24:28Z');
    const from = `${LA} <canvas@agu.edu.tr>`;
    const graded = 'Your assignment Quiz 3 has been graded.\n\ngraded: Dec 29 at 7:24pm\n';
    const res = await ingestSuggestionItems(ctx.env, [
      mail('g1', from, `Assignment Graded: Quiz 3, ${LA}`, graded, at),
      mail('g2', from, `Assignment Graded: Homework 2, ${LA}`, `${graded}score: 8.5 out of 10\n`, at),
      mail('g3', from, `Grade Changed: Quiz 3, ${LA}`, graded, at),
      // An announcement that only starts like the notice, and a lecturer's own mail.
      mail('a1', from, `Assignment Graded: ${LA}`, 'We will have Quiz 4 on December 31.', at),
      mail('a2', 'Hoca <hoca@agu.edu.tr>', 'Assignment Graded: Quiz 3', 'We will have Quiz 4 on December 31.', at),
    ], mailOptions, at);
    assert.deepEqual([res.skipped, res.created, res.aiUsed], [3, 2, 0]);
    assert.deepEqual(ctx.rows().map((r) => r.start_date), ['2026-12-31', '2026-12-31']);
  } finally {
    ctx.close();
  }
});

test('a mail copy comes up to 24 h after the post, never before it', () => {
  assert.deepEqual([-10, -1, 1, 752, 1441].map((m) => isMailCopy(0, m * MIN)), [false, true, true, true, false]);
});

test('the same Canvas post by mail and by scan is one card, whichever comes first; a later correction is a new one', async () => {
  const posted = Date.parse(POSTED);
  const copy = mail('m1', `${LA} <canvas@agu.edu.tr>`, `Quiz 3: ${LA}`, `${QUIZ}\nView announcement | Update your notification settings`, posted + MIN);

  const mailFirst = await setup({ anns: [ann(2, 406, 'Quiz 3', QUIZ, POSTED)] });
  try {
    assert.equal((await ingestSuggestionItems(mailFirst.env, [copy], mailOptions, NOW.valueOf())).created, 1);
    assert.equal((await runCanvasAnnouncementScan(mailFirst.env, { now: NOW, fetchImpl: mailFirst.fetchImpl })).created, 0);
    assert.deepEqual(mailFirst.rows().map((r) => [r.source, r.course_id]), [['mail', 'la']]);
    // Posted again after that mail, with another day: news, although the old mail has the same title.
    const corrected = [ann(3, 406, 'Quiz 3', 'The quiz is on December 18.', '2026-12-12T06:00:00Z')];
    const next = await setup({ anns: corrected });
    try {
      await ingestSuggestionItems(next.env, [copy], mailOptions, NOW.valueOf());
      await runCanvasAnnouncementScan(next.env, { now: new Date('2026-12-12T07:30:00Z'), fetchImpl: next.fetchImpl });
      assert.deepEqual(next.rows().map((r) => [r.source, r.start_date]), [['mail', '2026-12-17'], ['canvas', '2026-12-18']]);
    } finally {
      next.close();
    }
  } finally {
    mailFirst.close();
  }

  const scanFirst = await setup({ anns: [ann(2, 406, 'Quiz 3', QUIZ, POSTED)] });
  try {
    assert.equal((await runCanvasAnnouncementScan(scanFirst.env, { now: NOW, fetchImpl: scanFirst.fetchImpl })).created, 1);
    // The school's mail server can be hours late.
    const late = { ...copy, receivedAt: posted + 752 * MIN };
    const later = { ...copy, messageId: 'm2', body: 'The quiz is on December 18.', receivedAt: posted + 1500 * MIN };
    const res = await ingestSuggestionItems(scanFirst.env, [late, later], mailOptions, posted + 1500 * MIN);
    assert.deepEqual([res.duplicates, res.created], [1, 1]);
    assert.deepEqual(scanFirst.rows().map((r) => [r.source, r.start_date]), [['canvas', '2026-12-17'], ['mail', '2026-12-18']]);
  } finally {
    scanFirst.close();
  }
});

// D1: whole-word course names

test('matchCourseFromText: whole words, the longest name, and a code before any name', () => {
  const courses = [
    { id: 'phys-one', code: 'PHYS 101', name: 'Physics I' },
    { id: 'phys-two', code: 'PHYS 102', name: 'Physics II' },
    { id: 'circuits', code: 'EE 201', name: 'Devre Analizi' },
  ];
  assert.equal(matchCourseFromText('Physics II midterm', courses), 'phys-two');
  assert.equal(matchCourseFromText('Physics I midterm', courses), 'phys-one');
  assert.equal(matchCourseFromText('Physics III midterm', courses), null);
  assert.equal(matchCourseFromText('Devre Analizinde quiz var', courses), 'circuits');
  assert.equal(matchCourseFromText('Physics I ile aynı gün EE 201 vizesi', courses), 'circuits');
  assert.equal(matchCourseFromText('Physics II midterm', [courses[0], { ...courses[1], archived: true }]), 'phys-two');
});

// D2: both ends of a day range

test('extractDatesFromText: ranges give both days; numbers and times before a date do not', () => {
  const REF = '2026-12-28';
  for (const text of ['4-8 Ocak', '4 – 8 Ocak 2027', 'January 4-8, 2027', 'Jan 4 – 8', '04-08.01.2027', '04.01-08.01.2027', '4 Ocak - 8 Ocak']) {
    assert.deepEqual(extractDatesFromText(text, REF), ['2027-01-04', '2027-01-08'], text);
  }
  assert.deepEqual(extractDatesFromText('28.12-03.01.2027', REF), ['2026-12-28', '2027-01-03']);
  for (const text of ['Quiz 3 - 8 Ocak', 'Quiz-3 - 8 Ocak', 'Lab 4 - 8 Ocak', 'Week 3 - 8 January', '14.00 - 8 Ocak', '09:15 - 8 Ocak', '8 Ocak', 'January 8 - 14:00', '12 - 8 Ocak']) {
    assert.deepEqual(extractDatesFromText(text, REF), ['2027-01-08'], text);
  }
});

// D3: an empty answer is an answer

const ids = new Set(FIXTURE_COURSES.map((c) => c.id));
function card(subject, body, answer) {
  const pre = preFilterEmail({ sender: 'x', subject, body }, FIXTURE_COURSES, '2026-12-28', null, true);
  const message = { text: `${subject}\n${body}`, referenceDate: '2026-12-28', courses: FIXTURE_COURSES };
  return parseAiSuggestionJson(JSON.stringify({ relevant: true, ...answer }), pre.heuristic, ids, message);
}

test('AI null for date or course is kept; a missing field still falls back', () => {
  const mailText = ['MATH 207 notlar', 'MATH 207 vize notları 30 Aralık günü sisteme girilecek.'];
  const empty = card(...mailText, { kind: 'announcement', startDate: null, endDate: null, courseId: null });
  assert.deepEqual([empty.startDate, empty.endDate, empty.startTime, empty.courseId], [null, null, null, null]);
  const missing = card(...mailText, { kind: 'announcement' });
  assert.deepEqual([missing.startDate, missing.courseId], ['2026-12-30', 'de']);
});

test('AI null: an exam with one single upcoming date keeps it; two dates are not guessed; one day is no range', () => {
  assert.equal(card('Quiz', 'Quiz on December 31.', { kind: 'exam', startDate: null }).startDate, '2026-12-31');
  assert.equal(card('Quiz', 'Quiz on December 31 or January 7.', { kind: 'exam', startDate: null }).startDate, null);
  const day = card('Final', 'Final on January 6, results on January 12.', { kind: 'exam', startDate: '2027-01-06', endDate: '2027-01-06' });
  assert.deepEqual([day.startDate, day.endDate], ['2027-01-06', null]);
  assert.equal(card('Final', 'Final on January 6, results on January 12.', { kind: 'exam', startDate: '2027-01-06', endDate: null }).endDate, null);
});
