import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { syllabusGradebook } from '../src/lib/grades-seed.ts';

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
    return (await routes(url)) ?? new Response('nope', { status: 404 });
  };
  return { calls, restore: () => (globalThis.fetch = original) };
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

async function setup(extra = { CANVAS_TOKEN: TOKEN, CANVAS_BASE_URL: CANVAS }) {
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

test('/api/canvas/grades D1 önbelleğine yazar, ?cached=1 Canvas çağırmadan döner ve cron yeni notu tespit eder', async () => {
  const { runCanvasGradesSync, formatNewGradesPush } = await import('../worker/canvas-grades.ts');
  const { diffNewCanvasGrades } = await import('../src/lib/grades.ts');
  let quiz3Score = null;
  const fake = fakeCanvas((url) => {
    if (url.pathname === '/api/v1/courses') {
      return json([{ id: 11, name: 'Linear Algebra', course_code: 'MATH165-1' }]);
    }
    if (url.pathname === '/api/v1/courses/11/assignment_groups') {
      return json([
        {
          name: 'Quizzes',
          assignments: [
            { id: 1, name: 'Quiz 1', points_possible: 10, submission: { score: 9, workflow_state: 'graded' } },
            {
              id: 3,
              name: 'Quiz 3',
              points_possible: 10,
              submission: quiz3Score === null
                ? { score: null, workflow_state: 'unsubmitted' }
                : { score: quiz3Score, workflow_state: 'graded' },
            },
          ],
        },
      ]);
    }
    return undefined;
  });
  const ctx = await setup();
  try {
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
    assert.equal(cachedData.courses.length, 1);
    assert.equal(fake.calls.length, callsAfterLive, '?cached=1 must not call Canvas');

    // 3. Cron sync detects newly graded Quiz 3, records dedupe key, and does not duplicate on re-run
    assert.deepEqual(diffNewCanvasGrades([], liveData.courses), [], 'first baseline never diffs');
    quiz3Score = 8.5;
    const sync1 = await runCanvasGradesSync(ctx.env, { force: true, fetchImpl: globalThis.fetch });
    assert.equal(sync1.ran, true);
    assert.equal(sync1.newGrades, 1);

    const sync2 = await runCanvasGradesSync(ctx.env, { force: true, fetchImpl: globalThis.fetch });
    assert.equal(sync2.ran, true);
    assert.equal(sync2.newGrades, 0, 'already-notified grade must not trigger again');

    const formatted = formatNewGradesPush([
      { courseId: 11, courseCode: 'MATH165-1', courseName: 'Linear Algebra', itemId: '3', itemName: 'Quiz 3', score: 8.5, max: 10 },
    ]);
    assert.match(formatted.title, /MATH165-1/);
    assert.match(formatted.body, /Quiz 3: 8\.5 \/ 10/);
  } finally {
    fake.restore();
    ctx.close();
  }
});
