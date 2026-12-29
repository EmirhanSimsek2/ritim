import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../worker/index.ts';
import * as workerEntry from '../worker/index.ts';
import {
  isScanHour,
  MAX_ANNOUNCEMENTS_PER_RUN,
  runCanvasAnnouncementScan,
} from '../worker/canvas-sync.ts';
import { REMINDER_CRON } from '../worker/event-reminders.ts';
import { runMorningDigest } from '../worker/digest-job.ts';
import { toBase64Url } from '../worker/web-push-crypto.ts';
import { digest } from '../worker/crypto.ts';
import { istanbulDate } from '../src/lib/istanbul.ts';
import { initialState } from '../src/lib/model.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';

const ORIGIN = 'https://ritim.test';
const CANVAS = 'https://canvas.example.edu';
const TOKEN = 'canvas-secret-token-1234567890';
// 2026-12-12 07:30 Istanbul = 04:30 UTC (scan); 07:00 Istanbul = 04:00 UTC (digest).
const SCAN_AT = new Date('2026-12-12T04:30:00Z');
const DIGEST_AT = new Date('2026-12-12T04:00:00Z');

const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

async function p256Pair() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { publicKey: toBase64Url(raw), privateKey: (await crypto.subtle.exportKey('jwk', pair.privateKey)).d };
}

const COURSES = [
  { id: 406, name: 'LINEAR ALGEBRA FOR ELECTRICAL-ELECTRONICS ENGINEERING-S1', course_code: 'EE206-S1' },
  { id: 341, name: 'INTRODUCTION TO PROGRAMMING-S1', course_code: 'EE101-S1' },
];
const ann = (id, course, title, message, posted) => ({
  id,
  title,
  message: `<p>${message}</p>`,
  posted_at: posted,
  context_code: `course_${course}`,
  html_url: `${CANVAS}/courses/${course}/discussion_topics/${id}`,
  author: { display_name: 'Hoca' },
});
const DEFAULT_ANNS = [
  ann(5282, 406, 'Quiz 3', 'We will have a quiz on December 17 during the first hour of class.', '2026-12-10T08:16:00Z'),
  ann(6025, 406, 'Quiz 2 review', 'You can review your Quiz 2 papers on Friday, December 11.', '2026-12-09T19:22:00Z'),
  ann(6058, 341, 'Coma Capsule Project', 'Capsule project is available under files.', '2026-12-10T08:42:00Z'),
];

/** AI stub: an exam for "Quiz 3", otherwise irrelevant. */
function fakeAi() {
  const calls = [];
  return {
    calls,
    AI: {
      async run(_model, { messages }) {
        const user = messages[1].content;
        calls.push(user);
        if (/Subject: Quiz 3\b/.test(user))
          return {
            response: JSON.stringify({
              relevant: true,
              kind: 'exam',
              urgency: 'high',
              courseId: 'prog', // a wrong AI guess: the known Canvas course must win
              title: 'Linear Algebra Quiz 3',
              facts: [{ quote: 'We will have a quiz on December 17 during the first hour of class', tr: '17 Aralık, dersin ilk saatinde quiz.' }],
              startDate: '2026-12-17',
              endDate: null,
            }),
          };
        return { response: JSON.stringify({ relevant: false }) };
      },
    },
  };
}

async function setup({ anns = DEFAULT_ANNS, assignments = {}, canvasStatus = 200, exams = [], maxQueries } = {}) {
  const d1 = sqliteD1({ maxQueries });
  const vapid = await p256Pair();
  const ua = await p256Pair();
  const ai = fakeAi();
  const key = 'k'.repeat(40);
  const env = {
    DB: d1.DB,
    AI: ai.AI,
    LOGIN_KEY_HASH: await digest(key),
    ASSETS: { fetch: async () => new Response('ok') },
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_KEY: vapid.privateKey,
    VAPID_SUBJECT: 'mailto:test@ritim.local',
    CANVAS_TOKEN: TOKEN,
    CANVAS_BASE_URL: CANVAS,
  };
  const st = initialState();
  st.exams = exams;
  const { entries: _e, days: _d, habitDays: _h, ...cfg } = st;
  await d1.DB.prepare("INSERT INTO tracker_meta(id,revision,config) VALUES('owner',1,?)").bind(JSON.stringify(cfg)).run();
  await d1.DB.prepare(
    'INSERT INTO push_subscriptions(id,endpoint,p256dh,auth,user_agent,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',
  )
    .bind('s1', 'https://fcm.googleapis.com/fcm/send/dev', ua.publicKey, toBase64Url(crypto.getRandomValues(new Uint8Array(16))), '', 0, 0)
    .run();

  const canvasCalls = [];
  const pushes = [];
  const state = { anns, assignments, canvasStatus };
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.hostname === 'fcm.googleapis.com') {
      pushes.push(init);
      return new Response(null, { status: 201 });
    }
    canvasCalls.push(url);
    assert.equal(url.origin, CANVAS);
    assert.equal(init.method, 'GET');
    assert.equal(init.headers.Authorization, `Bearer ${TOKEN}`);
    if (state.canvasStatus !== 200) return new Response('no', { status: state.canvasStatus });
    if (url.pathname === '/api/v1/courses') return json(COURSES);
    if (url.pathname === '/api/v1/announcements') return json(state.anns);
    const m = url.pathname.match(/^\/api\/v1\/courses\/(\d+)\/assignments$/);
    if (m) return json(state.assignments[m[1]] ?? []);
    return new Response('not found', { status: 404 });
  };
  return { ...d1, env, ai, key, fetchImpl, canvasCalls, pushes, state };
}

const pendingRows = (DB) =>
  DB.prepare("SELECT kind,urgency,course_id,title,start_date,source,link,status FROM mail_suggestions ORDER BY created_at").all();

test('scan hours: every hour from 07:30 to 22:30 plus the half hour before the digest', () => {
  assert.deepEqual(
    Array.from({ length: 24 }, (_, h) => h).filter((h) => isScanHour(h, 7)),
    [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22],
  );
  assert.equal(isScanHour(23, 7), false, 'no scan at night');
  assert.equal(isScanHour(23, 0), true);
});

test('the scan cron in wrangler config matches the dispatch constant', () => {
  const config = readFileSync(new URL('../wrangler.example.jsonc', import.meta.url), 'utf8');
  assert.match(config, /"crons": \["0 \* \* \* \*", "\* \* \* \* \*"\]/);
  assert.equal(REMINDER_CRON, '* * * * *');
  // The scan has no cron of its own; a second schedule would run the Canvas work twice.
  assert.equal(config.split('"crons"').length, 2);
});

test('wildcard cron routes to Canvas work; grade sync is gated to quarter-hours and :30 event is not duplicated', async () => {
  const ctx = await setup();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ctx.fetchImpl;
  const tick = async (cron, scheduledAt) => {
    const pending = [];
    await worker.scheduled(
      { cron, scheduledTime: scheduledAt.valueOf() },
      ctx.env,
      { waitUntil: (promise) => pending.push(promise) },
    );
    await Promise.all(pending);
  };
  try {
    await tick('* * * * *', new Date('2026-12-12T04:01:00Z'));
    assert.equal(ctx.canvasCalls.length, 0, 'non-quarter-hour wildcard ticks must not query Canvas');

    await tick('* * * * *', new Date('2026-12-12T04:15:00Z'));
    assert.ok(
      ctx.canvasCalls.some((url) => url.pathname === '/api/v1/courses'),
      'quarter-hour wildcard tick must run the Canvas grade check',
    );
    const callsAfterCanvasTick = ctx.canvasCalls.length;

    await tick('30 * * * *', new Date('2026-12-12T04:30:00Z'));
    assert.equal(ctx.canvasCalls.length, callsAfterCanvasTick, 'legacy :30 trigger must not duplicate wildcard work');
  } finally {
    globalThis.fetch = originalFetch;
    ctx.close();
  }
});

test('one quarter-hour minute tick runs both the event reminders and the Canvas grade check', async () => {
  const ctx = await setup();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ctx.fetchImpl;
  try {
    const pending = [];
    await worker.scheduled(
      { cron: REMINDER_CRON, scheduledTime: Date.parse('2026-12-12T04:15:00Z') },
      ctx.env,
      { waitUntil: (promise) => pending.push(promise) },
    );
    await Promise.all(pending);
    assert.ok(await ctx.env.DB.prepare("SELECT 1 FROM reminder_cache WHERE id='owner'").first(), 'reminder queue built');
    assert.ok(ctx.canvasCalls.some((url) => url.pathname === '/api/v1/courses'), 'Canvas grade check ran');
  } finally {
    globalThis.fetch = originalFetch;
    ctx.close();
  }
});

test('worker entry exports only the default handler (workerd rejects other named exports in wrangler dev)', () => {
  assert.deepEqual(Object.keys(workerEntry), ['default']);
});

test('scan: new announcement → one pending Canvas card with the known course, one push; nothing is paid for twice', async () => {
  const ctx = await setup({ maxQueries: 50 });
  try {
    const quarterHour = await runCanvasAnnouncementScan(ctx.env, {
      now: new Date('2026-12-12T04:00:00Z'),
      fetchImpl: ctx.fetchImpl,
    });
    assert.deepEqual([quarterHour.ran, quarterHour.reason, ctx.canvasCalls.length], [false, 'not_due', 0]);
    const notDue = await runCanvasAnnouncementScan(ctx.env, { now: new Date('2026-12-12T02:30:00Z'), fetchImpl: ctx.fetchImpl });
    assert.deepEqual([notDue.ran, notDue.reason, ctx.canvasCalls.length], [false, 'not_due', 0]);

    // The digest's assignment fetch already marked Canvas healthy; the scan must still backfill 7 days.
    await ctx.DB.prepare("INSERT INTO job_status(name,last_ok_at) VALUES('canvas',?)").bind(SCAN_AT.valueOf() - 3_600_000).run();
    ctx.resetQueries();
    const first = await runCanvasAnnouncementScan(ctx.env, { now: SCAN_AT, fetchImpl: ctx.fetchImpl });
    assert.ok(ctx.metrics.queries <= 50);
    assert.deepEqual([first.ran, first.found, first.processed, first.created, first.pushed], [true, 3, 3, 1, 1]);
    // "Quiz 2 review" and "Capsule project" pass the rule filter (exam / project words) but the AI drops them.
    assert.equal(ctx.ai.calls.length, 3);
    // First run looks back 7 days.
    assert.equal(ctx.canvasCalls.find((u) => u.pathname === '/api/v1/announcements').searchParams.get('start_date'), '2026-12-05');

    const { results } = await pendingRows(ctx.DB);
    assert.deepEqual(results, [
      {
        kind: 'exam',
        urgency: 'high',
        course_id: 'la',
        title: 'Linear Algebra Quiz 3',
        start_date: '2026-12-17',
        source: 'canvas',
        link: `${CANVAS}/courses/406/discussion_topics/5282`,
        status: 'pending',
      },
    ]);
    const job = await ctx.DB.prepare("SELECT last_ok_at,last_error FROM job_status WHERE name='canvas'").first();
    assert.deepEqual(job, { last_ok_at: SCAN_AT.valueOf(), last_error: null });

    const again = await runCanvasAnnouncementScan(ctx.env, { now: new Date('2026-12-12T07:30:00Z'), fetchImpl: ctx.fetchImpl });
    assert.deepEqual([again.processed, again.created, ctx.ai.calls.length, ctx.pushes.length], [0, 0, 3, 1]);
    // Later runs look back 3 days.
    assert.equal(
      ctx.canvasCalls.filter((u) => u.pathname === '/api/v1/announcements').at(-1).searchParams.get('start_date'),
      '2026-12-09',
    );
  } finally {
    ctx.close();
  }
});

test('scan: an exam already in the list that day gives no card (past dates: canvas-announcements test)', async () => {
  const ctx = await setup({
    exams: [{ id: 'q3', course: 'la', label: 'Quiz 3', start: '2026-12-17', end: '', note: '', source: 'Duet' }],
  });
  try {
    const res = await runCanvasAnnouncementScan(ctx.env, { now: SCAN_AT, fetchImpl: ctx.fetchImpl });
    assert.deepEqual([res.processed, res.created, ctx.pushes.length], [3, 0, 0]);
  } finally {
    ctx.close();
  }
});

test('scan: an exam post that names no day opens a card without a date; exam results do not', async () => {
  const ctx = await setup({
    anns: [
      ann(7001, 406, 'Quiz', 'We will have a quiz next week.', '2026-12-11T08:00:00Z'),
      ann(7002, 406, 'Quiz 2', 'Quiz 2 grades have been posted.', '2026-12-11T08:01:00Z'),
      ann(7003, 341, 'Quizzes', 'There will be in-class quizzes.', '2026-12-09T08:00:00Z'),
    ],
  });
  try {
    // Every post reads as an exam and the AI gives a day for "next week": the guess must not reach the card.
    const AI = {
      run: async () => ({ response: JSON.stringify({ relevant: true, kind: 'exam', urgency: 'high', courseId: 'la', title: 'Quiz', facts: [], startDate: '2026-12-14' }) }),
    };
    const res = await runCanvasAnnouncementScan({ ...ctx.env, AI }, { now: SCAN_AT, fetchImpl: ctx.fetchImpl });
    assert.deepEqual([res.processed, res.created, res.pushed], [3, 1, 1]);
    const { results } = await pendingRows(ctx.DB);
    assert.deepEqual(results.map((r) => [r.kind, r.course_id, r.start_date, r.source]), [['exam', 'la', null, 'canvas']]);
    assert.match(results[0].link, /7001$/);
  } finally {
    ctx.close();
  }
});

test(`scan: at most ${MAX_ANNOUNCEMENTS_PER_RUN} new announcements per run, the backlog continues next run`, async () => {
  const anns = Array.from({ length: 7 }, (_, i) =>
    ann(100 + i, 341, `Quiz ${i}`, `There will be a quiz on December ${20 + i}.`, `2026-12-1${i % 2}T0${i}:00:00Z`),
  );
  const ctx = await setup({ anns });
  try {
    const a = await runCanvasAnnouncementScan(ctx.env, { now: SCAN_AT, fetchImpl: ctx.fetchImpl, force: true });
    const b = await runCanvasAnnouncementScan(ctx.env, { now: SCAN_AT, fetchImpl: ctx.fetchImpl, force: true });
    const c = await runCanvasAnnouncementScan(ctx.env, { now: SCAN_AT, fetchImpl: ctx.fetchImpl, force: true });
    assert.deepEqual([a.processed, b.processed, c.processed], [MAX_ANNOUNCEMENTS_PER_RUN, 2, 0]);
    assert.equal(ctx.ai.calls.length, 7);
  } finally {
    ctx.close();
  }
});

test('scan: Canvas 401 is recorded (not thrown); disabled or unconfigured scans do nothing', async () => {
  const ctx = await setup({ canvasStatus: 401 });
  try {
    const res = await runCanvasAnnouncementScan(ctx.env, { now: SCAN_AT, fetchImpl: ctx.fetchImpl });
    assert.equal(res.ran, true);
    assert.match(res.error, /401/);
    const job = await ctx.DB.prepare("SELECT last_ok_at,last_error_at,last_error FROM job_status WHERE name='canvas'").first();
    assert.equal(job.last_ok_at, null);
    assert.equal(job.last_error_at, SCAN_AT.valueOf());
    assert.ok(!job.last_error.includes(TOKEN));

    const noToken = await runCanvasAnnouncementScan({ ...ctx.env, CANVAS_TOKEN: '' }, { now: SCAN_AT, fetchImpl: ctx.fetchImpl });
    assert.equal(noToken.reason, 'not_configured');
    await ctx.DB.prepare("INSERT INTO notification_prefs(id,canvas_enabled,updated_at) VALUES('owner',0,0)").run();
    const off = await runCanvasAnnouncementScan(ctx.env, { now: SCAN_AT, fetchImpl: ctx.fetchImpl });
    assert.equal(off.reason, 'disabled');
  } finally {
    ctx.close();
  }
});

test('digest: 07:00 once a day with listed exams, unsubmitted Canvas work and pending urgent cards', async () => {
  const ctx = await setup({
    maxQueries: 50,
    exams: [{ id: 'q3', course: 'la', label: 'Quiz 3', start: '2026-12-17', end: '', note: '', source: '' }],
    assignments: {
      341: [
        { id: 1, name: 'Make-up LAB-1', due_at: '2026-12-14T20:59:00Z', submission: { submitted_at: null } },
        { id: 2, name: 'Already done', due_at: '2026-12-13T20:59:00Z', submission: { submitted_at: '2026-12-11T10:00:00Z' } },
        { id: 3, name: 'Too far', due_at: '2027-01-30T20:59:00Z', submission: null },
        // On paper: Canvas never records a submission, so it is listed as upcoming, not as to-submit.
        { id: 4, name: 'In-class quiz', due_at: '2026-12-15T07:00:00Z', submission_types: ['on_paper'], submission: { submitted_at: null } },
      ],
    },
  });
  try {
    await ctx.DB.prepare(
      `INSERT INTO mail_suggestions(id,message_id,kind,urgency,course_id,title,summary,start_date,end_date,sender,subject,received_at,status,created_at,source)
       VALUES('m1','h1','exam','high','na','Quiz 4','','2026-12-16',NULL,'','',0,'pending',0,'canvas')`,
    ).run();

    const early = await runMorningDigest(ctx.env, { now: new Date('2026-12-12T03:00:00Z'), fetchImpl: ctx.fetchImpl });
    assert.equal(early.reason, 'not_due');

    ctx.resetQueries();
    const res = await runMorningDigest(ctx.env, { now: DIGEST_AT, fetchImpl: ctx.fetchImpl });
    assert.ok(ctx.metrics.queries <= 50, `queries ${ctx.metrics.queries}`);
    assert.equal(res.sent, 1);
    assert.equal(res.title, 'Ritim · 7 günde 3 iş');
    assert.deepEqual(res.body.split('\n'), [
      'Pzt 14 Ara: EE 101 Make-up LAB-1 (23:59)',
      'Sal 15 Ara: EE 101 In-class quiz (yaklaşan · 10:00)',
      'Per 17 Ara: MATH 103 Quiz 3',
      'Onay bekliyor: MATH 261 Quiz 4 (Çar 16 Ara)',
    ]);

    const dup = await runMorningDigest(ctx.env, { now: new Date('2026-12-12T04:20:00Z'), fetchImpl: ctx.fetchImpl });
    assert.equal(dup.reason, 'already_sent');
    assert.equal(ctx.pushes.length, 1);
    const job = await ctx.DB.prepare("SELECT last_ok_at FROM job_status WHERE name='digest'").first();
    assert.equal(job.last_ok_at, DIGEST_AT.valueOf());
  } finally {
    ctx.close();
  }
});

test('digest: an empty day sends nothing; a broken Canvas token alone is reported', async () => {
  const ctx = await setup();
  try {
    const empty = await runMorningDigest(ctx.env, { now: DIGEST_AT, fetchImpl: ctx.fetchImpl });
    assert.deepEqual([empty.reason, empty.sent, ctx.pushes.length], ['empty', 0, 0]);

    ctx.state.canvasStatus = 401;
    const broken = await runMorningDigest(ctx.env, { now: new Date('2026-12-13T04:00:00Z'), fetchImpl: ctx.fetchImpl });
    assert.equal(broken.sent, 1);
    assert.match(broken.body, /^⚠ Canvas token'ı geçersiz/);
  } finally {
    ctx.close();
  }
});

test('digest: disabled → nothing; POST /api/push/digest-test sends now regardless of hour (session only)', async () => {
  // The endpoint uses the real clock, so the exam must stay inside the digest window whenever the suite runs.
  const examDay = istanbulDate(Date.now() + 2 * 86_400_000);
  const ctx = await setup({
    exams: [{ id: 'q3', course: 'la', label: 'Quiz 3', start: examDay, end: '', note: '', source: '' }],
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ctx.fetchImpl;
  try {
    await ctx.DB.prepare("INSERT INTO notification_prefs(id,digest_enabled,updated_at) VALUES('owner',0,0)").run();
    const off = await runMorningDigest(ctx.env, { now: DIGEST_AT, fetchImpl: ctx.fetchImpl });
    assert.equal(off.reason, 'disabled');

    const anonymous = await worker.fetch(
      new Request(`${ORIGIN}/api/push/digest-test`, { method: 'POST', headers: { origin: ORIGIN } }),
      ctx.env,
    );
    assert.equal(anonymous.status, 401);

    const login = await worker.fetch(
      new Request(`${ORIGIN}/api/login`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ key: ctx.key }),
      }),
      ctx.env,
    );
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const res = await worker.fetch(
      new Request(`${ORIGIN}/api/push/digest-test`, { method: 'POST', headers: { origin: ORIGIN, cookie } }),
      ctx.env,
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.sent, 1);
    assert.match(body.body, /MATH 103 Quiz 3/);
    // The test push does not consume today's real digest.
    const log = await ctx.DB.prepare("SELECT COUNT(*) AS c FROM notification_sent_log WHERE dedupe_key LIKE 'digest:%'").first();
    assert.equal(log.c, 0);

    const cfg = await (await worker.fetch(new Request(`${ORIGIN}/api/push/config`, { headers: { cookie } }), ctx.env)).json();
    assert.equal(cfg.canvasConfigured, true);
    assert.equal(cfg.prefs.digestEnabled, false);
    assert.equal(typeof cfg.jobs.canvas.lastOkAt, 'number');
  } finally {
    globalThis.fetch = originalFetch;
    ctx.close();
  }
});

test('prefs: digest and Canvas notification toggles are validated and saved', async () => {
  const ctx = await setup();
  try {
    const login = await worker.fetch(
      new Request(`${ORIGIN}/api/login`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ key: ctx.key }),
      }),
      ctx.env,
    );
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const config = await worker.fetch(
      new Request(`${ORIGIN}/api/push/config`, { headers: { origin: ORIGIN, cookie } }),
      ctx.env,
    );
    assert.equal((await config.json()).prefs.gradeNotificationsEnabled, true);
    const put = (body) =>
      worker.fetch(
        new Request(`${ORIGIN}/api/push/prefs`, {
          method: 'PUT',
          headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
        ctx.env,
      );
    assert.equal((await put({ digestHour: 24 })).status, 400);
    assert.equal((await put({ digestDays: 5 })).status, 400);
    const ok = await put({
      digestHour: 6,
      digestDays: 14,
      canvasEnabled: false,
      gradeNotificationsEnabled: false,
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(
      (({ digestEnabled, digestHour, digestDays, canvasEnabled, gradeNotificationsEnabled }) => ({
        digestEnabled, digestHour, digestDays, canvasEnabled, gradeNotificationsEnabled,
      }))(
        (await ok.json()).prefs,
      ),
      { digestEnabled: true, digestHour: 6, digestDays: 14, canvasEnabled: false, gradeNotificationsEnabled: false },
    );
  } finally {
    ctx.close();
  }
});

test('scan: a weekday the AI computed wrong is recomputed from the date before the card is stored', async () => {
  const ctx = await setup({ anns: [DEFAULT_ANNS[0]] });
  const prompts = [];
  ctx.env.AI = {
    async run(_model, { messages }) {
      prompts.push(messages[0].content);
      return {
        response: JSON.stringify({
          relevant: true,
          kind: 'exam',
          urgency: 'high',
          courseId: null,
          // 2026-12-17 is a Thursday (Perşembe); the model claims Friday.
          title: 'Quiz 3 — 17 Aralık Cuma',
          facts: [
            {
              quote: 'We will have a quiz on December 17 during the first hour of class.',
              tr: '17 Aralık 2026 Cuma günü dersin ilk saatinde quiz yapılacak.',
            },
          ],
          startDate: '2026-12-17',
          endDate: null,
        }),
      };
    },
  };
  try {
    const res = await runCanvasAnnouncementScan(ctx.env, { now: SCAN_AT, fetchImpl: ctx.fetchImpl });
    assert.deepEqual([res.created, res.pushed], [1, 1]);
    assert.match(prompts[0], /Never write weekday names/);
    const row = await ctx.DB.prepare('SELECT title,summary,start_date FROM mail_suggestions').first();
    assert.deepEqual(row, {
      title: 'Quiz 3 — 17 Aralık Perşembe',
      summary: '17 Aralık 2026 Perşembe günü dersin ilk saatinde quiz yapılacak.',
      start_date: '2026-12-17',
    });
  } finally {
    ctx.close();
  }
});
