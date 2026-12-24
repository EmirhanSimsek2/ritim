import { sampleExams } from './helpers/sample-exams.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { syllabusGradebook } from '../src/lib/grades-seed.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';

const ORIGIN = 'https://ritim.test';

async function setup() {
  const d1 = sqliteD1();
  const key = 's'.repeat(40);
  const env = { DB: d1.DB, LOGIN_KEY_HASH: await digest(key), ASSETS: { fetch: async () => new Response('ok') } };
  const login = await worker.fetch(
    new Request(`${ORIGIN}/api/login`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    }),
    env,
  );
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const ctx = { env, close: d1.close };
  ctx.getState = async () =>
    (await worker.fetch(new Request(`${ORIGIN}/api/state`, { headers: { origin: ORIGIN, cookie } }), env)).json();
  ctx.putState = (revision, patch) =>
    worker.fetch(
      new Request(`${ORIGIN}/api/state`, {
        method: 'PUT',
        headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ revision, patch }),
      }),
      env,
    );
  ctx.token = async (scopes) => {
    const res = await worker.fetch(
      new Request(`${ORIGIN}/api/devices`, {
        method: 'POST',
        headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Claude', scopes }),
      }),
      env,
    );
    return (await res.json()).token;
  };
  let id = 0;
  ctx.rpc = async (token, method, params) => {
    const res = await worker.fetch(
      new Request(`${ORIGIN}/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
      }),
      env,
    );
    return { status: res.status, body: await res.json() };
  };
  ctx.call = async (token, name, args = {}) => {
    const { status, body } = await ctx.rpc(token, 'tools/call', { name, arguments: args });
    if (body.error) return { status, rpcError: body.error };
    return {
      status,
      isError: !!body.result.isError,
      data: body.result.isError ? body.result.content[0].text : JSON.parse(body.result.content[0].text),
    };
  };
  return ctx;
}

async function seed(ctx, extra) {
  const state = await ctx.getState();
  const { entries: _e, days: _d, habitDays: _h, ...config } = state.data;
  const res = await ctx.putState(state.revision, { config: { ...config, ...extra } });
  assert.equal(res.status, 200);
}

const sampleSyllabi = {
  courses: [
    {
      courseId: 'ss',
      weeks: [
        { week: 1, planned: 'Signals & transformations', status: 'asPlanned', actual: '', note: '' },
        { week: 2, planned: 'LTI systems', status: 'different', actual: 'Spent extra time on impulse response', note: 'Quiz 1 moved' },
        { week: 3, planned: 'Convolution', status: 'open', actual: '', note: '' },
      ],
      resources: ['Oppenheim & Willsky - Signals and Systems'],
      note: 'Attendance is mandatory.',
      source: 'EE 204 sylabi_AB.pdf',
    },
    {
      courseId: 'de',
      weeks: [
        { week: 1, planned: 'First-order ODEs', status: 'asPlanned', actual: '', note: '' },
      ],
      resources: ['Boyce & DiPrima'],
      note: '',
      source: 'MATH207.pdf',
    },
  ],
};

test('MCP get_syllabus: listed with mcp-read, empty state guides user, refused without mcp-read', async () => {
  const ctx = await setup();
  try {
    const readToken = await ctx.token(['mcp-read']);
    const listed = (await ctx.rpc(readToken, 'tools/list')).body.result.tools;
    const tool = listed.find((t) => t.name === 'get_syllabus');
    assert.ok(tool, 'get_syllabus should be in tools/list');
    assert.match(tool.description, /read-only/i);
    assert.match(tool.description, /planned/i);
    assert.match(tool.description, /actually covered/i);
    assert.match(tool.description, /weights/i);
    assert.match(tool.description, /exam/i);

    const empty = await ctx.call(readToken, 'get_syllabus');
    assert.equal(empty.data.empty, true);
    assert.match(empty.data.note, /İzlence/);

    // Token without mcp-read is refused.
    const appendOnly = await ctx.token(['mcp-append']);
    const denied = await ctx.call(appendOnly, 'get_syllabus');
    assert.ok(denied.rpcError || denied.status === 403 || denied.isError, 'token without mcp-read must be refused');

    const quickOnly = await ctx.token(['quick-note']);
    const deniedQuick = await ctx.rpc(quickOnly, 'tools/call', { name: 'get_syllabus', arguments: {} });
    assert.equal(deniedQuick.status, 403);
  } finally {
    ctx.close();
  }
});

test('MCP get_syllabus: returns all courses with joined gradeWeights, exams, dates, progress and guidance', async () => {
  const ctx = await setup();
  try {
    await seed(ctx, { syllabi: sampleSyllabi, gradebook: syllabusGradebook(), exams: sampleExams() });
    const token = await ctx.token(['mcp-read']);
    const { data } = await ctx.call(token, 'get_syllabus');

    assert.match(data.guidance, /planned/);
    assert.match(data.guidance, /actual/);
    assert.match(data.guidance, /get_academic_status/);
    assert.match(data.guidance, /get_ai_notes/);
    assert.equal(data.courses.length, 2);

    const ss = data.courses.find((c) => c.course.id === 'ss');
    assert.equal(ss.course.code, 'EE 204');
    assert.equal(ss.term.totalWeeks, 15);
    assert.equal(ss.weeks.length, 3);
    assert.deepEqual(ss.weeks[0].dates, { start: '2026-09-28', end: '2026-10-02' });
    assert.equal(ss.progress.counts.asPlanned, 1);
    assert.equal(ss.progress.counts.different, 1);
    assert.deepEqual(ss.progress.differentWeeks, [2]);
    assert.equal(ss.gradeWeights.code, 'EE 204');
    assert.ok(ss.gradeWeights.components.some((c) => c.kind === 'final' && c.weight === 40));
    assert.ok(ss.exams.some((e) => e.id === 'ss-mid'));
    assert.deepEqual(ss.resources, ['Oppenheim & Willsky - Signals and Systems']);
  } finally {
    ctx.close();
  }
});

test('MCP get_syllabus: filters by id, code (with/without spaces), name, and reports unknown course cleanly', async () => {
  const ctx = await setup();
  try {
    await seed(ctx, { syllabi: sampleSyllabi });
    const token = await ctx.token(['mcp-read']);

    const byId = await ctx.call(token, 'get_syllabus', { course: 'de' });
    assert.equal(byId.data.courses.length, 1);
    assert.equal(byId.data.courses[0].course.id, 'de');
    // Without gradebook seeded, gradeWeights is null with a hint.
    assert.equal(byId.data.courses[0].gradeWeights, null);
    assert.match(byId.data.courses[0].gradeWeightsHint, /Not durumu/);

    const byCodeNoSpace = await ctx.call(token, 'get_syllabus', { course: 'ee204' });
    assert.equal(byCodeNoSpace.data.courses.length, 1);
    assert.equal(byCodeNoSpace.data.courses[0].course.id, 'ss');

    const byCodeSpaced = await ctx.call(token, 'get_syllabus', { course: 'MATH 207' });
    assert.equal(byCodeSpaced.data.courses.length, 1);
    assert.equal(byCodeSpaced.data.courses[0].course.id, 'de');

    const byName = await ctx.call(token, 'get_syllabus', { course: 'signals' });
    assert.equal(byName.data.courses.length, 1);
    assert.equal(byName.data.courses[0].course.id, 'ss');

    const unknown = await ctx.call(token, 'get_syllabus', { course: 'PHY 101' });
    assert.equal(unknown.data.found, false);
    assert.match(unknown.data.message, /EE 204/);
    assert.match(unknown.data.message, /MATH 207/);
    assert.equal(unknown.data.availableCourses.length, 2);
  } finally {
    ctx.close();
  }
});
