import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { syllabusGradebook } from '../src/lib/grades-seed.ts';
import { toBase64Url } from '../worker/web-push-crypto.ts';

const ORIGIN = 'https://ritim.test';
const CANVAS = 'https://canvas.example.edu';
const TOKEN = 'canvas-secret-token-abcdef123456';

const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

function fakeCanvas(routes) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    calls.push({ url, init });
    return (await routes(url, init)) ?? new Response('nope', { status: 404 });
  };
  return { calls, restore: () => (globalThis.fetch = original) };
}

async function p256Pair() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { publicKey: toBase64Url(raw), privateKey: (await crypto.subtle.exportKey('jwk', pair.privateKey)).d };
}

const canvasRoutes = (url) => {
  if (url.pathname === '/api/v1/courses')
    return json([
      { id: 11, name: 'Linear Algebra', course_code: 'MATH165-1' },
      { id: 12, name: 'Signals and Systems', course_code: 'EE204' },
    ]);
  if (url.pathname === '/api/v1/courses/11/assignment_groups')
    return json([
      {
        name: 'Quizzes',
        assignments: [
          { id: 1, name: 'Quiz 1', points_possible: 10, submission: { score: 9, workflow_state: 'graded', submitted_at: '2026-10-01T10:00:00Z' } },
          { id: 2, name: 'Quiz 2', points_possible: 10, submission: { score: 7, workflow_state: 'graded' } },
          { id: 3, name: 'Quiz 3', points_possible: 10, submission: { score: null, workflow_state: 'unsubmitted', missing: true } },
          { id: 4, name: 'Quiz 4', points_possible: 10, submission: { score: 5, workflow_state: 'pending_review' } },
          { id: 5, name: 'Practice', points_possible: 10, omit_from_final_grade: true, submission: { score: 0, workflow_state: 'graded' } },
        ],
      },
    ]);
  if (url.pathname === '/api/v1/courses/12/assignment_groups') return new Response('x', { status: 403 });
  return undefined;
};

async function setup(extra = { CANVAS_TOKEN: TOKEN, CANVAS_BASE_URL: CANVAS, CANVAS_IGNORED_COURSES: 'EE101, INTRODUCTION TO PROGRAMMING' }) {
  const d1 = sqliteD1();
  const key = 'g'.repeat(40);
  const env = { DB: d1.DB, LOGIN_KEY_HASH: await digest(key), ASSETS: { fetch: async () => new Response('ok') }, ...extra };
  const login = await worker.fetch(
    new Request(`${ORIGIN}/api/login`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    }),
    env,
  );
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const get = (path, withCookie = true) =>
    worker.fetch(new Request(`${ORIGIN}${path}`, { headers: { origin: ORIGIN, ...(withCookie ? { cookie } : {}) } }), env);
  const getState = async () => (await get('/api/state')).json();
  const putState = (revision, patch) =>
    worker.fetch(
      new Request(`${ORIGIN}/api/state`, {
        method: 'PUT',
        headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ revision, patch }),
      }),
      env,
    );
  const mcp = async (name, args = {}) => {
    const dev = await worker.fetch(
      new Request(`${ORIGIN}/api/devices`, {
        method: 'POST',
        headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Claude', scopes: ['mcp-read'] }),
      }),
      env,
    );
    const { token } = await dev.json();
    const res = await worker.fetch(
      new Request(`${ORIGIN}/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      }),
      env,
    );
    const body = await res.json();
    return { isError: body.result.isError, raw: body.result.content[0].text };
  };
  return { env, get, getState, putState, mcp, close: d1.close };
}

async function saveGradebook(ctx, gradebook) {
  const state = await ctx.getState();
  const { entries: _e, days: _d, habitDays: _h, ...config } = state.data;
  const res = await ctx.putState(state.revision, { config: { ...config, gradebook } });
  assert.equal(res.status, 200, await res.clone().text());
}

test('/api/canvas/grades oturum çerezi ister; Canvas yapılandırılmamışsa configured:false döner', async () => {
  const ctx = await setup({});
  try {
    assert.equal((await ctx.get('/api/canvas/grades', false)).status, 401);
    const res = await ctx.get('/api/canvas/grades');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { configured: false, courses: [], partial: false, errors: [] });
  } finally {
    ctx.close();
  }
});

test('/api/canvas/grades: notlanmamış ve incelemede olan ögeler boş, nottan sayılmayanlar dışarıda; token yanıtta yok', async () => {
  const fake = fakeCanvas(canvasRoutes);
  const ctx = await setup();
  try {
    const res = await ctx.get('/api/canvas/grades');
    const raw = await res.text();
    assert.ok(!raw.includes(TOKEN));
    const data = JSON.parse(raw);
    assert.equal(data.configured, true);
    const la = data.courses.find((c) => c.id === 11);
    assert.deepEqual(
      la.items.map((i) => [i.name, i.score, i.max, i.missing, i.group]),
      [
        ['Quiz 1', 9, 10, false, 'Quizzes'],
        ['Quiz 2', 7, 10, false, 'Quizzes'],
        ['Quiz 3', null, 10, true, 'Quizzes'],
        ['Quiz 4', null, 10, false, 'Quizzes'],
      ],
    );
    assert.equal(data.errors[0].courseId, 12);
    assert.match(data.errors[0].error, /403/);
    for (const { url, init } of fake.calls) {
      assert.equal(url.origin, CANVAS);
      assert.equal(init.method, 'GET');
    }
  } finally {
    fake.restore();
    ctx.close();
  }
});

test('MCP get_grades: kayıtlı ağırlıklar + Canvas quizleri + elle girilen ara sınav ile ağırlıklı ortalama', async () => {
  const fake = fakeCanvas(canvasRoutes);
  const ctx = await setup();
  try {
    const book = syllabusGradebook();
    const la = book.courses.find((c) => c.code === 'MATH 165');
    la.items = [{ id: 'mid', componentId: 'math-165-midterm', label: 'Midterm', score: 70, max: 100 }];
    await saveGradebook(ctx, book);

    const res = await ctx.mcp('get_grades', { includeItems: true });
    assert.equal(res.isError, false);
    assert.ok(!res.raw.includes(TOKEN));
    const data = JSON.parse(res.raw);
    const math = data.courses.find((c) => c.code === 'MATH 165');
    assert.equal(math.canvasCourseId, 11);
    const quiz = math.components.find((c) => c.label === 'Quiz');
    assert.equal(quiz.graded, 2);
    assert.equal(quiz.pct, 80);
    assert.equal(quiz.gradedWeight, 12.5);
    assert.equal(math.gradedWeight, 37.5);
    assert.equal(math.average, 73.33); // (12.5*80 + 25*70) / 37.5
    assert.equal(math.items.find((i) => i.label === 'Quiz 3').pct, null);

    const ee = data.courses.find((c) => c.code === 'EE 204');
    assert.deepEqual(ee.rules.map((r) => [r.rule, r.status]), [
      ['Final >= 40', 'pending'],
      ['overall >= 50', 'pending'],
    ]);
    assert.equal(data.courses.find((c) => c.code === 'MATH 207').unconfirmedWeights, true);
  } finally {
    fake.restore();
    ctx.close();
  }
});

test('MCP get_grades: Canvas bağlı değilken yalnız elle girilen notlarla çalışır', async () => {
  const ctx = await setup({});
  try {
    const res = await ctx.mcp('get_grades');
    const data = JSON.parse(res.raw);
    assert.equal(data.canvas.configured, false);
    assert.deepEqual(data.courses, []);
  } finally {
    ctx.close();
  }
});

test('PUT /api/state: gradebook alanını bilmeyen eski istemci kayıtlı not defterini silmez', async () => {
  const ctx = await setup({});
  try {
    await saveGradebook(ctx, syllabusGradebook());
    const state = await ctx.getState();
    const { entries: _e, days: _d, habitDays: _h, gradebook: _g, ...oldClientConfig } = state.data;
    const res = await ctx.putState(state.revision, { config: { ...oldClientConfig, activities: ['Spor'] } });
    assert.equal(res.status, 200);
    const after = await ctx.getState();
    assert.deepEqual(after.data.activities, ['Spor']);
    assert.equal(after.data.gradebook.courses.length, 6);
  } finally {
    ctx.close();
  }
});

test('/api/canvas/grades D1 önbelleği kullanır; cron graded_at değişikliğini bildirir ve ilk durumu sessizce kaydeder', async () => {
  const { runCanvasGradesSync, formatNewGradesPush } = await import('../worker/canvas-grades.ts');
  let quiz3Score = null;
  let quiz3GradedAt = null;
  let quiz4Score = null;
  let quiz4GradedAt = null;
  let ee101GradedAt = '2026-12-01T10:00:00Z';
  const pushes = [];
  const fake = fakeCanvas((url, init) => {
    if (url.hostname === 'fcm.googleapis.com') {
      pushes.push(init);
      return new Response(null, { status: 201 });
    }
    if (url.pathname === '/api/v1/courses') {
      return json([
        { id: 11, name: 'Linear Algebra', course_code: 'MATH165-1' },
        { id: 12, name: 'INTRODUCTION TO PROGRAMMING-S1', course_code: 'EE101-S1' },
      ]);
    }
    if (url.pathname === '/api/v1/courses/11/assignment_groups') {
      return json([
        {
          name: 'Quizzes',
          assignments: [
            { id: 1, name: 'Quiz 1', points_possible: 10, submission: { score: 9, graded_at: '2026-12-01T10:00:00Z', workflow_state: 'graded' } },
            {
              id: 3,
              name: 'Quiz 3',
              points_possible: 10,
              submission: quiz3Score === null
                ? { score: null, workflow_state: 'unsubmitted' }
                : { score: quiz3Score, graded_at: quiz3GradedAt, workflow_state: 'graded' },
            },
            {
                id: 4,
                name: 'Quiz 4',
                points_possible: 10,
                submission: quiz4Score === null
                  ? { score: null, workflow_state: 'unsubmitted' }
                  : { score: quiz4Score, graded_at: quiz4GradedAt, workflow_state: 'graded' },
            },
          ],
        },
      ]);
    }
    if (url.pathname === '/api/v1/courses/12/assignment_groups') {
      return json([{
        name: 'Assignments',
        assignments: [
          { id: 5, name: 'Intro quiz', points_possible: 10, submission: { score: 8, graded_at: ee101GradedAt, workflow_state: 'graded' } },
        ],
      }]);
    }
    return undefined;
  });
  const ctx = await setup();
  try {
    const vapid = await p256Pair();
    const subscriber = await p256Pair();
    ctx.env.VAPID_PUBLIC_KEY = vapid.publicKey;
    ctx.env.VAPID_PRIVATE_KEY = vapid.privateKey;
    ctx.env.VAPID_SUBJECT = 'mailto:test@ritim.local';
    await ctx.env.DB.prepare(
      'INSERT INTO push_subscriptions(id,endpoint,p256dh,auth,user_agent,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',
    )
      .bind(
        'test-device',
        'https://fcm.googleapis.com/fcm/send/test',
        subscriber.publicKey,
        toBase64Url(crypto.getRandomValues(new Uint8Array(16))),
        'test',
        0,
        0,
      )
      .run();

    // 1. Live fetch populates D1 cache and returns fetchedAt
    const liveRes = await ctx.get('/api/canvas/grades');
    assert.equal(liveRes.status, 200);
    const liveData = await liveRes.json();
    assert.ok(typeof liveData.fetchedAt === 'number' && liveData.fetchedAt > 0);
    const callsAfterLive = fake.calls.length;

    // 2. ?cached=1 returns snapshot immediately with 0 Canvas calls
    const cachedRes = await ctx.get('/api/canvas/grades?cached=1');
    assert.equal(cachedRes.status, 200);
    const cachedData = await cachedRes.json();
    assert.equal(cachedData.cached, true);
    assert.equal(cachedData.courses.length, 2);
    assert.equal(fake.calls.length, callsAfterLive, '?cached=1 must not call Canvas');

    // 3. First grade-notification run stores the current graded_at values without notifying.
    const baseline = await runCanvasGradesSync(ctx.env, { force: true, fetchImpl: globalThis.fetch });
    assert.deepEqual([baseline.ran, baseline.newGrades, baseline.pushed], [true, 0, 0]);
    const baselineRows = await ctx.env.DB.prepare(
      'SELECT state_key, graded_at FROM canvas_grade_notification_state ORDER BY state_key',
    ).all();
    assert.deepEqual(
      baselineRows.results,
      [
        { state_key: '11:1', graded_at: '2026-12-01T10:00:00Z' },
        { state_key: '__initialized__', graded_at: '' },
      ],
    );
    const notDue = await runCanvasGradesSync(ctx.env, {
      now: new Date('2026-12-15T10:08:00Z'),
      fetchImpl: async () => {
        throw Error('off-schedule check must not contact Canvas');
      },
    });
    assert.deepEqual([notDue.ran, notDue.reason], [false, 'not_due']);

    // 4. A new graded_at triggers one notification; a new grade in dropped EE101 is ignored.
    quiz3Score = 8.5;
    quiz3GradedAt = '2026-12-15T10:00:00Z';
    quiz4Score = 7;
    quiz4GradedAt = '2026-12-15T10:05:00Z';
    ee101GradedAt = '2026-12-15T10:00:00Z';
    const beforeSync = fake.calls.length;
    const sync1 = await runCanvasGradesSync(ctx.env, { force: true, fetchImpl: globalThis.fetch });
    assert.equal(sync1.ran, true);
    const syncRows = await ctx.env.DB.prepare(
      'SELECT state_key, graded_at FROM canvas_grade_notification_state ORDER BY state_key',
    ).all();
    assert.equal(sync1.newGrades, 2, JSON.stringify(syncRows.results));
    assert.equal(sync1.pushed, 1);
    assert.equal(pushes.length, 1, 'both grades should use one aggregated Web Push');
    assert.deepEqual(
      fake.calls
        .slice(beforeSync)
        .filter(({ url }) => /\/courses\/\d+\/assignment_groups$/.test(url.pathname))
        .map(({ url }) => url.pathname)
        .sort(),
      ['/api/v1/courses/11/assignment_groups', '/api/v1/courses/12/assignment_groups'],
    );

    const sync2 = await runCanvasGradesSync(ctx.env, { force: true, fetchImpl: globalThis.fetch });
    assert.equal(sync2.ran, true);
    assert.equal(sync2.newGrades, 0, 'already-notified grade must not trigger again');
    assert.equal(pushes.length, 1);

    const formatted = formatNewGradesPush([
      { courseId: 11, courseCode: 'MATH165-1', courseName: 'Linear Algebra', itemId: '3', itemName: 'Quiz 3', score: 8.5, max: 10 },
    ]);
    assert.equal(formatted.body, 'MATH165-1: Quiz 3 - 8.5/10');
    const grouped = formatNewGradesPush([
      { courseId: 11, courseCode: 'MATH165-1', courseName: 'Linear Algebra', itemId: '3', itemName: 'Quiz 3', score: 8.5, max: 10 },
      { courseId: 11, courseCode: 'MATH165-1', courseName: 'Linear Algebra', itemId: '4', itemName: 'Quiz 4', score: 7, max: 10 },
    ]);
    assert.equal(grouped.body, 'MATH165-1: Quiz 3 - 8.5/10\nMATH165-1: Quiz 4 - 7/10');

    // A changed graded_at on the same assignment is a new grade event, even when the score is unchanged.
    quiz3GradedAt = '2026-12-16T10:00:00Z';
    const regraded = await runCanvasGradesSync(ctx.env, { force: true, fetchImpl: globalThis.fetch });
    assert.equal(regraded.newGrades, 1);
    assert.equal(regraded.pushed, 1);
    assert.equal(pushes.length, 2);

    await ctx.env.DB.prepare(
      "INSERT INTO notification_prefs(id,grade_notifications_enabled,updated_at) VALUES('owner',0,?) ON CONFLICT(id) DO UPDATE SET grade_notifications_enabled=0",
    )
      .bind(Date.now())
      .run();
    quiz4GradedAt = '2026-12-17T10:00:00Z';
    const disabled = await runCanvasGradesSync(ctx.env, { force: true, fetchImpl: globalThis.fetch });
    assert.deepEqual([disabled.newGrades, disabled.pushed, pushes.length], [1, 0, 2]);
  } finally {
    fake.restore();
    ctx.close();
  }
});

test('an undelivered grade push is tried again; a course Canvas fails to return keeps its cached grades', async () => {
  const { runCanvasGradesSync } = await import('../worker/canvas-grades.ts');
  let gradedAt = '2026-12-15T09:00:00Z', failCourse = false, pushStatus = 500;
  const course = (id) => ({ id, name: `Ders ${id}`, course_code: `C${id}` });
  const fetchImpl = async (input) => {
    const url = new URL(String(input));
    if (url.hostname === 'fcm.googleapis.com') return new Response(null, { status: pushStatus });
    if (url.pathname === '/api/v1/courses') return Response.json([course(1), course(2)]);
    if (failCourse && url.pathname.includes('/courses/2/')) return new Response('{}', { status: 500 });
    return Response.json([{ name: 'Quiz', assignments: [{ id: 5, name: 'Q', points_possible: 10, submission: { score: 8, graded_at: gradedAt, workflow_state: 'graded' } }] }]);
  };
  const vapid = await p256Pair(), subscriber = await p256Pair();
  const ctx = await setup({ CANVAS_TOKEN: TOKEN, CANVAS_BASE_URL: CANVAS, VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey });
  await ctx.env.DB.prepare('INSERT INTO push_subscriptions(id,endpoint,p256dh,auth,user_agent,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
    .bind('s1', 'https://fcm.googleapis.com/x', subscriber.publicKey, toBase64Url(crypto.getRandomValues(new Uint8Array(16))), 'test', 0, 0).run();
  const run = (now) => runCanvasGradesSync(ctx.env, { force: true, fetchImpl, now: new Date(now) });
  await run('2026-12-15T10:00:00Z');
  gradedAt = '2026-12-15T10:05:00Z';
  assert.deepEqual([(await run('2026-12-15T10:15:00Z')).pushed, (await run('2026-12-15T10:30:00Z')).newGrades], [0, 2]);
  pushStatus = 201;
  assert.equal((await run('2026-12-15T10:45:00Z')).pushed, 1);
  assert.equal((await run('2026-12-15T11:00:00Z')).newGrades, 0);
  // After a day the grade is given up instead of being tried forever.
  gradedAt = '2026-12-15T11:05:00Z';
  pushStatus = 500;
  assert.equal((await run('2026-12-17T10:00:00Z')).newGrades, 2);
  assert.equal((await run('2026-12-17T10:15:00Z')).newGrades, 0);

  failCourse = true;
  await run('2026-12-17T10:30:00Z');
  const cached = await (await ctx.get('/api/canvas/grades?cached=1')).json();
  assert.deepEqual(cached.courses.map((c) => c.id), [1, 2]);
  assert.deepEqual(cached.errors.map((e) => e.courseId), [2]);
  const status = await ctx.env.DB.prepare("SELECT last_ok_at FROM job_status WHERE name='grades'").first();
  assert.equal(status.last_ok_at, Date.parse('2026-12-17T10:30:00Z'));
});

test('a course marked as dropped sends no grade push; undoing the drop does not send the old grades', async () => {
  const { runCanvasGradesSync } = await import('../worker/canvas-grades.ts');
  const { curriculumAcademic } = await import('../src/lib/academic-seed.ts');
  const { dropCourse, undoDrop } = await import('../src/lib/academic.ts');
  let gradedAt = '2026-12-15T09:00:00Z';
  const fetchImpl = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/v1/courses') return Response.json([
      { id: 1, name: 'INTRODUCTION TO PROGRAMMING-S1', course_code: 'EE101-S1' },
      { id: 2, name: 'SIGNALS-S1', course_code: 'EE204-S1' },
    ]);
    return Response.json([{ name: 'Quiz', assignments: [{ id: 5, name: 'Q', points_possible: 10, submission: { score: 8, graded_at: gradedAt, workflow_state: 'graded' } }] }]);
  };
  const ctx = await setup({ CANVAS_TOKEN: TOKEN, CANVAS_BASE_URL: CANVAS });
  const { entries: _e, days: _d, habitDays: _h, ...config } = (await ctx.getState()).data;
  const academic = curriculumAcademic();
  academic.courses.find((c) => c.code === 'EE101').attempts = [{ term: '26-27 Güz', grade: null }];
  const id = academic.courses.find((c) => c.code === 'EE101').id;
  const save = async (next) => {
    const { revision } = await ctx.getState();
    assert.equal((await ctx.putState(revision, { config: { ...config, academic: next } })).status, 200);
  };
  const run = async (now) => (await runCanvasGradesSync(ctx.env, { force: true, fetchImpl, now: new Date(now) })).newGrades;
  await save(academic);
  await run('2026-12-15T10:00:00Z');
  gradedAt = '2026-12-15T10:05:00Z';
  assert.equal(await run('2026-12-15T10:15:00Z'), 2);

  await save(dropCourse(academic, id));
  const stored = (await ctx.getState()).data.academic.courses.find((c) => c.id === id);
  assert.deepEqual(stored.attempts, [{ term: '26-27 Güz', grade: 'F', dropped: true }]);
  gradedAt = '2026-12-15T10:20:00Z';
  assert.equal(await run('2026-12-15T10:30:00Z'), 1);
  await save(undoDrop(dropCourse(academic, id), id));
  assert.equal(await run('2026-12-15T10:45:00Z'), 0);
  gradedAt = '2026-12-15T10:50:00Z';
  assert.equal(await run('2026-12-15T11:00:00Z'), 2);
});
