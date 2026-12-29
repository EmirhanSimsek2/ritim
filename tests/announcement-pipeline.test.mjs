import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { keepCanvasSuggestion } from '../src/lib/canvas-announcements.ts';
import { isMailQuiet } from '../src/lib/mail-actions.ts';
import { extractDatesFromText, extractTimesFromText } from '../src/lib/text-dates.ts';
import { mailContentKey } from '../src/lib/mail-text.ts';
import { parseAiSuggestionJson } from '../src/lib/mail-ai.ts';
import { isExamResultNews, preFilterEmail } from '../src/lib/mail-prefilter.ts';
import { DEFAULT_COURSES } from '../src/lib/academics.ts';
import { devicesRequest } from '../worker/devices.ts';
import { readJobStatuses } from '../worker/job-status.ts';
import { ingestSuggestionItems, mailIngestRequest, mailSuggestionsRequest } from '../worker/mail-ingest.ts';
import { loadComponent } from './helpers/load-tsx.mjs';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { ANNOUNCEMENTS, FIXTURE_COURSES, NOT_CANCELLED } from './fixtures/announcements.mjs';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

async function mailToken(DB) {
  const res = await devicesRequest(
    new Request('https://pid.example/api/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Gmail AGÜ', scopes: ['mail-ingest'] }),
    }),
    '/api/devices',
    { DB },
  );
  return res.token;
}
async function ingest(db, token, emails, env = {}) {
  const res = await mailIngestRequest(
    new Request('https://pid.example/api/mail-ingest', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ emails }),
    }),
    { DB: db.DB, ...env },
  );
  return { status: res.status, body: await res.json() };
}
const rows = (db) => db.sqlite.prepare('SELECT * FROM mail_suggestions ORDER BY rowid').all();

test('real announcement wordings: kind, date and time from the rules alone', () => {
  for (const a of ANNOUNCEMENTS) {
    const label = `${a.title}: ${a.text.slice(0, 50)}`;
    const mail = { sender: 'x', subject: a.title, body: a.text };
    // As a mail: found without the "posted in a course" shortcut.
    const res = preFilterEmail(mail, FIXTURE_COURSES, a.posted, a.course);
    assert.equal(res.relevant, true, label);
    const { kind, startDate, startTime } = res.heuristic;
    assert.deepEqual({ kind, date: startDate, time: startTime }, a.expect, label);
  }
});

test('text about online notes or attendance is not a class change', () => {
  for (const body of NOT_CANCELLED) {
    const res = preFilterEmail({ sender: 'x', subject: 'Bilgi', body }, FIXTURE_COURSES, '2026-12-07', 'na');
    assert.notEqual(res.relevant && res.heuristic.kind, 'cancellation', body);
  }
});

test('a Canvas post without any keyword still reaches the AI; the same text as a mail is dropped', () => {
  const post = { sender: 'x', subject: "Today's Class", body: 'We continue second hour in the same lab.' };
  assert.equal(preFilterEmail(post, FIXTURE_COURSES, '2026-12-22', 'prog').relevant, false);
  const canvas = preFilterEmail(post, FIXTURE_COURSES, '2026-12-22', 'prog', true);
  assert.equal(canvas.relevant, true);
  assert.deepEqual([canvas.heuristic.kind, canvas.heuristic.urgency], ['announcement', 'normal']);
});

test('keepCanvasSuggestion: only an exam is hidden by a listed exam of that day; undated cancellations and exams need a fresh post', () => {
  const today = '2026-12-29';
  const exams = [{ course: 'de', start: '2027-01-06' }];
  const s = (over) => ({ kind: 'cancellation', courseId: 'de', startDate: '2027-01-06', ...over });
  assert.equal(keepCanvasSuggestion(s({}), today, exams), true);
  assert.equal(keepCanvasSuggestion(s({ kind: 'deadline' }), today, exams), true);
  assert.equal(keepCanvasSuggestion(s({ kind: 'exam' }), today, exams), false);
  const undated = s({ startDate: null });
  assert.equal(keepCanvasSuggestion(undated, today, exams, '2026-12-29'), true);
  assert.equal(keepCanvasSuggestion(undated, today, exams, '2026-12-27'), true);
  assert.equal(keepCanvasSuggestion(undated, today, exams, '2026-12-26'), false);
  assert.equal(keepCanvasSuggestion(undated, today, exams), false);
  const exam = { ...undated, kind: 'exam' };
  assert.equal(keepCanvasSuggestion(exam, today, exams, '2026-12-27'), true);
  assert.equal(keepCanvasSuggestion(exam, today, exams, '2026-12-26'), false);
  assert.equal(keepCanvasSuggestion(exam, today, exams), false);
  assert.equal(keepCanvasSuggestion(exam, today, exams, today, true), false, 'only results of an exam that is over');
  assert.equal(keepCanvasSuggestion({ ...undated, kind: 'deadline' }, today, exams, today), false);
});

test('isExamResultNews: grades, solutions and paper reviews are not an exam to come', () => {
  const undated = ANNOUNCEMENTS.filter((a) => a.expect.kind === 'exam' && !a.expect.date);
  assert.deepEqual(undated.filter((a) => isExamResultNews(a.title, a.text)).map((a) => a.title), ['Midterm', 'About Quiz 2']);
  assert.ok(undated.length >= 6);
  for (const [title, text] of [
    ['Quiz 2', 'Quiz 2 grades are on Canvas.'],
    ['Quiz 2 grades', 'You can find them in the Grades page.'],
    ['Midterm', 'I have uploaded the midterm solutions.'],
    ['Vize', 'Vize sonuçları açıklandı. Vize kağıtlarınızı ofisimde inceleyebilirsiniz.'],
    ['Quiz 2', 'Quiz 2’nin 3. sorusu iptal edilmiştir.'],
  ]) assert.equal(isExamResultNews(title, text), true, text);
  for (const [title, text] of [
    ['Quiz', 'We will have a quiz next week.'],
    ['Quizzes', 'Quiz 3 grades are posted. We will have Quiz 4 next week.'],
    ['Quizzes', 'We will have Quiz 4. Quiz 3 grades are posted.'],
    ['Quiz', 'There will be a quiz next week and it is part of your final grade.'],
    ['Quiz next week', 'Please study chapters 3 and 4.'],
    ['Quiz', 'Haftaya quiz var, ders notları paylaşıldı.'],
    ['Final', 'Final sınavının tarihi daha sonra açıklanacaktır.'],
  ]) assert.equal(isExamResultNews(title, text), false, text);
});

test('a date without a year is the nearest one: December read in January is last month', () => {
  assert.deepEqual(extractDatesFromText('28 Aralık tarihindeki quiz', '2027-01-04'), ['2026-12-28']);
  assert.deepEqual(extractDatesFromText('December 28', '2027-01-04'), ['2026-12-28']);
  assert.deepEqual(extractDatesFromText('10 Ocak', '2026-12-29'), ['2027-01-10']);
  const old = preFilterEmail(
    { sender: 'x', subject: 'MATH 207 quiz sonuçları', body: '28 Aralık tarihindeki quiz sonuçları açıklandı.' },
    FIXTURE_COURSES,
    '2027-01-04',
  );
  assert.deepEqual([old.heuristic.urgency, old.heuristic.startDate], ['normal', '2026-12-28']);
});

test('extractTimesFromText: 12/24-hour forms; dates and durations are not times', () => {
  assert.deepEqual(extractTimesFromText('at 9:15 AM'), ['09:15']);
  assert.deepEqual(extractTimesFromText('12:30 p.m. and 12 am'), ['00:00', '12:30']);
  assert.deepEqual(extractTimesFromText('saat 14.00’te'), ['14:00']);
  assert.deepEqual(extractTimesFromText('Sınav 18.12.2026, 31.12 ve 2-hour class, B204, 25:00'), []);
});

test('parseAiSuggestionJson: startTime is validated, falls back, and is dropped without a date', () => {
  const fallback = { kind: 'exam', urgency: 'high', courseId: null, title: 'T', summary: '', startDate: '2027-01-06', endDate: null, startTime: '09:15' };
  const message = { text: 'Final 6 January 2027, 9:15 AM or 2 PM', referenceDate: '2026-12-28', courses: [] };
  const time = (json, fb = fallback) => parseAiSuggestionJson(JSON.stringify({ relevant: true, ...json }), fb, new Set(), message).startTime;
  assert.equal(time({ startTime: '14:00' }), '14:00');
  assert.equal(time({ startTime: '9:15 AM' }), '09:15');
  assert.equal(time({ startTime: 915 }), '09:15');
  assert.equal(time({}), '09:15');
  assert.equal(time({ startTime: '14:00' }, { ...fallback, startDate: null }), null);
});

test('ingest: time is stored, listed and copies collapse, but a correction under the same subject is a new card', async () => {
  const db = sqliteD1();
  try {
    const token = await mailToken(db.DB);
    const now = Date.now();
    const day = (n) => new Date(now + n * DAY).toISOString().slice(0, 10);
    const mail = (messageId, subject, body, extra = {}) => ({ messageId, sender: 'Hoca <hoca@agu.edu.tr>', subject, body, receivedAt: now, ...extra });
    const first = await ingest(db, token, [
      mail('a', 'DE Quiz', `DE quiz ${day(5)} saat 14:00.`),
      mail('b', 'Re: DE Quiz', `DE quiz   ${day(5)}, saat 14:00`),
      mail('c', 'Re: DE Quiz', `Düzeltme: DE quiz ${day(7)} saat 15:00.`),
    ]);
    assert.deepEqual([first.body.created, first.body.duplicates], [2, 1]);
    // Same text again later, and the same text with a new attachment.
    const second = await ingest(db, token, [
      mail('d', 'DE Quiz', `DE quiz ${day(5)} saat 14:00.`),
      mail('e', 'DE Quiz', `DE quiz ${day(5)} saat 14:00.`, { attachments: ['Yeni_Program.pdf'] }),
    ]);
    assert.deepEqual([second.body.created, second.body.duplicates], [1, 1]);
    // A row written before 0016 has no hash: subject alone decides, as before.
    db.sqlite.prepare('UPDATE mail_suggestions SET content_hash=NULL').run();
    const legacy = await ingest(db, token, [mail('f', 'DE Quiz', `Bambaşka DE quiz metni ${day(9)}.`)]);
    assert.deepEqual([legacy.body.created, legacy.body.duplicates], [0, 1]);

    const list = await (
      await mailSuggestionsRequest(new Request('https://pid.example/api/mail-suggestions'), '/api/mail-suggestions', { DB: db.DB })
    ).json();
    assert.deepEqual(list.suggestions.map((s) => s.startTime).sort(), ['14:00', '14:00', '15:00']);
  } finally {
    db.close();
  }
});

test('mailContentKey ignores spacing, case and punctuation, not words', () => {
  assert.equal(mailContentKey('Sınav  18 Aralık,\n saat 14:00.'), mailContentKey('sınav 18 aralık saat 14:00'));
  assert.notEqual(mailContentKey('Sınav 18 Aralık'), mailContentKey('Sınav 19 Aralık'));
});

test('ingest: "tomorrow" is resolved against the day the mail arrived, not the day it is processed', async () => {
  const db = sqliteD1();
  const seen = [];
  const AI = {
    async run(_model, { messages }) {
      seen.push(/Message date \(Europe\/Istanbul\): (\S+?)\./.exec(messages[0].content)[1]);
      return { response: '{"relevant":false}' };
    },
  };
  try {
    const token = await mailToken(db.DB);
    const istanbul = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(ms));
    // 23:50 Istanbul of the previous day.
    const lateLastNight = Date.parse(`${istanbul(Date.now())}T00:00:00+03:00`) - 10 * 60_000;
    const mail = (messageId, receivedAt) => ({ messageId, sender: 'h@agu.edu.tr', subject: `DE quiz ${messageId}`, body: 'Yarın quiz var.', receivedAt });
    await ingest(db, token, [mail('late', lateLastNight), mail('week', Date.now() - 6 * DAY), mail('future', Date.now() + 3 * DAY)], { AI });
    assert.deepEqual(seen, [istanbul(lateLastNight), istanbul(Date.now() - 6 * DAY), istanbul(Date.now())]);
  } finally {
    db.close();
  }
});

test('Canvas pipeline: an undated "no lecture" post becomes one card without an invented date', async () => {
  const db = sqliteD1();
  try {
    const now = Date.parse('2026-12-21T07:30:00Z');
    const item = { messageId: 'canvas:announcement:1', sender: 'NUMERICAL ANALYSIS-S1', subject: 'No lecture', body: 'As I am sick, no lecture for this week.', receivedAt: now - HOUR, referenceDate: '2026-12-21', courseHint: 'na' };
    const result = await ingestSuggestionItems(
      { DB: db.DB },
      [item],
      {
        source: 'canvas',
        subBudget: { key: () => 'x', limit: 0 },
        keep: (s, it) => keepCanvasSuggestion(s, '2026-12-21', [], new Date(it.receivedAt).toISOString().slice(0, 10)),
        pushEnabled: async () => false,
        pushLabel: 'Canvas',
        maxIndividualPushes: 1,
      },
      now,
    );
    assert.equal(result.created, 1);
    assert.deepEqual(rows(db).map((r) => [r.kind, r.urgency, r.start_date, r.start_time]), [['cancellation', 'high', null, null]]);
  } finally {
    db.close();
  }
});

test('mail health: only a real mail moves the last-mail time; a heartbeat does not', async () => {
  const db = sqliteD1();
  try {
    const token = await mailToken(db.DB);
    await ingest(db, token, []);
    assert.equal((await readJobStatuses(db.DB)).mail, undefined);
    // Counts even when the mail opens no card.
    await ingest(db, token, [{ messageId: 'n', sender: 'x@agu.edu.tr', subject: 'Bülten', body: 'Merhaba' }]);
    assert.ok((await readJobStatuses(db.DB)).mail.lastOkAt > 0);
    db.sqlite.prepare("UPDATE job_status SET last_ok_at=5 WHERE name='mail'").run();
    await ingest(db, token, []);
    assert.equal((await readJobStatuses(db.DB)).mail.lastOkAt, 5);
  } finally {
    db.close();
  }
  const now = 100 * DAY;
  assert.equal(isMailQuiet(null, now), false);
  assert.equal(isMailQuiet(undefined, now), false);
  assert.equal(isMailQuiet(now - 7 * DAY, now), false);
  assert.equal(isMailQuiet(now - 7 * DAY - 1, now), true);
});

test('migration 0016: last mail time starts from the stored mail suggestions, Canvas ones do not count', () => {
  const file = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
  const build = (seed) => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE notification_prefs(id TEXT PRIMARY KEY)');
    db.exec(file('0012_mail_suggestions.sql'));
    db.exec(file('0013_morning_digest_canvas.sql'));
    for (const [id, source, created] of seed) {
      db.prepare(
        "INSERT INTO mail_suggestions(id,message_id,kind,urgency,title,summary,sender,subject,received_at,created_at,source) VALUES(?,?,'exam','high','t','','','',0,?,?)",
      ).run(id, id, created, source);
    }
    db.exec(file('0016_suggestion_time_and_content_hash.sql'));
    const row = db.prepare("SELECT last_ok_at FROM job_status WHERE name='mail'").get();
    db.close();
    return row?.last_ok_at;
  };
  assert.equal(build([['1', 'mail', 10], ['2', 'mail', 20], ['3', 'canvas', 30]]), 20);
  assert.equal(build([['3', 'canvas', 30]]), undefined);
});

test('MailSuggestionsCard shows the time next to the date', async () => {
  const { default: Card } = await loadComponent('../src/components/MailSuggestionsCard.tsx', import.meta.url);
  const item = { id: 's', kind: 'exam', urgency: 'high', courseId: 'de', title: 'Final', summary: '', startDate: '2027-01-06', endDate: null, sender: '', subject: '', receivedAt: 1, status: 'pending', createdAt: 1, resolvedAt: null, source: 'mail', link: null };
  const html = (startTime) =>
    renderToStaticMarkup(createElement(Card, { suggestions: [{ ...item, startTime }], courses: DEFAULT_COURSES, onAddExam() {}, onAddNote() {}, onDismiss() {} }));
  assert.match(html('09:15'), /mail-date-tag">[^<]+ · 09:15</);
  assert.doesNotMatch(html(null), /mail-date-tag">[^<]* · </);
});
