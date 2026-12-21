import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.ts';
import { loadMeta } from '../worker/mcp.ts';
import { digest } from '../worker/crypto.ts';
import { academicWeekForDate, resolveCourses } from '../src/lib/academics.ts';
import { today } from '../src/lib/model.ts';
import { termForCourse } from '../src/lib/syllabus.ts';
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
      courseId: 'de',
      weeks: [
        { week: 1, planned: 'First-order ODEs', status: 'asPlanned', actual: '', note: '' },
        { week: 2, planned: 'Second-order ODEs', status: 'open', actual: '', note: '' },
      ],
      resources: ['Boyce & DiPrima'],
      note: 'Attendance is mandatory.',
      source: 'MATH207.pdf',
    },
  ],
};

const savedCourse = async (ctx, id) => (await ctx.getState()).data.syllabi?.courses.find((c) => c.courseId === id);

test('MCP syllabus write tools: listed only with mcp-append; delete requires mcp-delete and asks for consent', async () => {
  const ctx = await setup();
  try {
    const readOnly = await ctx.token(['mcp-read']);
    const readNames = (await ctx.rpc(readOnly, 'tools/list')).body.result.tools.map((t) => t.name);
    assert.ok(!readNames.includes('update_syllabus_week'));
    assert.ok(!readNames.includes('delete_syllabus_item'));
    const denied = await ctx.call(readOnly, 'update_syllabus_week', { course: 'de', week: 1, status: 'noClass' });
    assert.equal(denied.rpcError.code, -32003);

    const append = await ctx.token(['mcp-append']);
    const tools = (await ctx.rpc(append, 'tools/list')).body.result.tools;
    assert.ok(tools.some((t) => t.name === 'update_syllabus_week'));
    assert.ok(tools.some((t) => t.name === 'update_syllabus_course'));
    assert.ok(!tools.some((t) => t.name === 'delete_syllabus_item'), 'mcp-append must not list delete_syllabus_item');
    const delDenied = await ctx.call(append, 'delete_syllabus_item', { course: 'de', target: 'course', userConfirmed: true });
    assert.equal(delDenied.rpcError.code, -32003);
    // Other tools keep their old shape (no annotations key).
    assert.equal(tools.find((t) => t.name === 'add_exam').annotations, undefined);

    const delToken = await ctx.token(['mcp-delete']);
    const delTools = (await ctx.rpc(delToken, 'tools/list')).body.result.tools;
    const del = delTools.find((t) => t.name === 'delete_syllabus_item');
    assert.equal(del.annotations.destructiveHint, true);
    assert.match(del.description, /MUST ask the user/);
    assert.deepEqual(del.inputSchema.required, ['course', 'target', 'userConfirmed']);
  } finally {
    ctx.close();
  }
});

test('MCP update_syllabus_week: partial update by course name/code, creates week and syllabus, validates', async () => {
  const ctx = await setup();
  try {
    await seed(ctx, { syllabi: sampleSyllabi });
    const token = await ctx.token(['mcp-append']);

    const r1 = await ctx.call(token, 'update_syllabus_week', {
      course: 'Differential Equations',
      week: 2,
      status: 'different',
      actual: 'Fourier series',
    });
    assert.equal(r1.isError, false);
    assert.equal(r1.data.course.id, 'de');
    assert.equal(r1.data.created, false);
    assert.deepEqual(r1.data.week, { week: 2, planned: 'Second-order ODEs', status: 'different', actual: 'Fourier series', note: '' });
    assert.deepEqual(r1.data.dates, { start: '2026-10-05', end: '2026-10-09' });

    // Only the note changes; other fields are kept.
    await ctx.call(token, 'update_syllabus_week', { course: 'MATH207', week: 2, note: 'Quiz next week' });
    let de = await savedCourse(ctx, 'de');
    assert.deepEqual(de.weeks[1], { week: 2, planned: 'Second-order ODEs', status: 'different', actual: 'Fourier series', note: 'Quiz next week' });
    assert.equal(de.note, 'Attendance is mandatory.');
    assert.deepEqual(de.resources, ['Boyce & DiPrima']);

    // New week inserted in order.
    const r3 = await ctx.call(token, 'update_syllabus_week', { course: 'de', week: 3, status: 'noClass' });
    assert.equal(r3.data.created, true);
    de = await savedCourse(ctx, 'de');
    assert.deepEqual(de.weeks.map((w) => w.week), [1, 2, 3]);

    // Course without a syllabus gets one.
    await ctx.call(token, 'update_syllabus_week', { course: 'EE 204', week: 1, status: 'asPlanned', planned: 'Signals' });
    const ss = await savedCourse(ctx, 'ss');
    assert.deepEqual(ss.weeks, [{ week: 1, planned: 'Signals', status: 'asPlanned', actual: '', note: '' }]);

    // Validation errors write nothing.
    const before = (await ctx.getState()).revision;
    const bad = [
      await ctx.call(token, 'update_syllabus_week', { course: 'de', week: 4, status: 'different' }),
      await ctx.call(token, 'update_syllabus_week', { course: 'de', week: 4, status: 'done' }),
      await ctx.call(token, 'update_syllabus_week', { course: 'de', week: 4 }),
      await ctx.call(token, 'update_syllabus_week', { course: 'de', week: 31, status: 'noClass' }),
      await ctx.call(token, 'update_syllabus_week', { course: 'PHY 101', week: 1, status: 'noClass' }),
      await ctx.call(token, 'update_syllabus_week', { course: 'al', week: 1, status: 'noClass' }),
    ];
    for (const r of bad) assert.equal(r.isError, true, String(r.data));
    assert.match(bad[0].data, /gerçekte ne işlendiğini/);
    assert.match(bad[4].data, /bulunamadı/);
    assert.match(bad[5].data, /birden fazla/);
    assert.equal((await ctx.getState()).revision, before);
  } finally {
    ctx.close();
  }
});

test('MCP update_syllabus_week: week defaults to the current academic week', async () => {
  const ctx = await setup();
  try {
    const token = await ctx.token(['mcp-append']);
    const { config } = await loadMeta(ctx.env);
    const current = academicWeekForDate(termForCourse(resolveCourses(config).find((c) => c.id === 'de'), config), today()).week;
    const r = await ctx.call(token, 'update_syllabus_week', { course: 'de', status: 'noClass' });
    if (current === null) {
      assert.equal(r.isError, true);
      assert.match(r.data, /week/);
    } else {
      assert.equal(r.isError, false);
      assert.equal(r.data.week.week, current);
    }
  } finally {
    ctx.close();
  }
});

test('MCP update_syllabus_course: note, additive resources and planned weeks keep recorded status', async () => {
  const ctx = await setup();
  try {
    await seed(ctx, { syllabi: sampleSyllabi });
    const token = await ctx.token(['mcp-append']);
    await ctx.call(token, 'update_syllabus_week', { course: 'de', week: 2, status: 'different', actual: 'Fourier series' });

    const r = await ctx.call(token, 'update_syllabus_course', {
      course: 'de',
      note: 'Open-book final.',
      addResources: ['boyce & diprima', 'Paul\'s Online Notes'],
      plannedWeeks: [
        { week: 2, planned: 'Linear ODEs' },
        { week: 3, planned: 'Laplace transform' },
      ],
    });
    assert.equal(r.isError, false);
    const de = await savedCourse(ctx, 'de');
    assert.equal(de.note, 'Open-book final.');
    assert.deepEqual(de.resources, ['Boyce & DiPrima', "Paul's Online Notes"]);
    assert.deepEqual(de.weeks[1], { week: 2, planned: 'Linear ODEs', status: 'different', actual: 'Fourier series', note: '' });
    assert.deepEqual(de.weeks[2], { week: 3, planned: 'Laplace transform', status: 'open', actual: '', note: '' });
    assert.equal(de.source, 'MATH207.pdf');

    const empty = await ctx.call(token, 'update_syllabus_course', { course: 'de' });
    assert.equal(empty.isError, true);
    const badWeek = await ctx.call(token, 'update_syllabus_course', { course: 'de', plannedWeeks: [{ week: 0, planned: 'x' }] });
    assert.equal(badWeek.isError, true);
    const tooMany = await ctx.call(token, 'update_syllabus_course', {
      course: 'de',
      addResources: Array.from({ length: 10 }, (_, i) => `Book ${i}`),
    });
    assert.equal(tooMany.isError, true);
    assert.equal((await savedCourse(ctx, 'de')).resources.length, 2);
  } finally {
    ctx.close();
  }
});

test('MCP delete_syllabus_item: requires userConfirmed, deletes week / resource / course', async () => {
  const ctx = await setup();
  try {
    await seed(ctx, { syllabi: sampleSyllabi });
    const token = await ctx.token(['mcp-delete']);

    const noConsent = await ctx.call(token, 'delete_syllabus_item', { course: 'de', target: 'course' });
    assert.equal(noConsent.isError, true);
    assert.match(noConsent.data, /onay/);
    const stringConsent = await ctx.call(token, 'delete_syllabus_item', { course: 'de', target: 'course', userConfirmed: 'true' });
    assert.equal(stringConsent.isError, true);
    assert.ok(await savedCourse(ctx, 'de'));

    const missingWeek = await ctx.call(token, 'delete_syllabus_item', { course: 'de', target: 'week', week: 9, userConfirmed: true });
    assert.equal(missingWeek.isError, true);
    assert.match(missingWeek.data, /1, 2/);

    const w = await ctx.call(token, 'delete_syllabus_item', { course: 'de', target: 'week', week: 2, userConfirmed: true });
    assert.equal(w.data.deleted.week.planned, 'Second-order ODEs');
    assert.deepEqual((await savedCourse(ctx, 'de')).weeks.map((x) => x.week), [1]);

    const missingRes = await ctx.call(token, 'delete_syllabus_item', { course: 'de', target: 'resource', resource: 'Stewart', userConfirmed: true });
    assert.equal(missingRes.isError, true);
    assert.match(missingRes.data, /Boyce & DiPrima/);
    await ctx.call(token, 'delete_syllabus_item', { course: 'de', target: 'resource', resource: 'boyce & diprima', userConfirmed: true });
    assert.deepEqual((await savedCourse(ctx, 'de')).resources, []);

    const c = await ctx.call(token, 'delete_syllabus_item', { course: 'MATH 207', target: 'course', userConfirmed: true });
    assert.equal(c.isError, false);
    assert.equal(await savedCourse(ctx, 'de'), undefined);
    const again = await ctx.call(token, 'delete_syllabus_item', { course: 'de', target: 'course', userConfirmed: true });
    assert.equal(again.isError, true);
  } finally {
    ctx.close();
  }
});

test('MCP syllabus write: a stale revision is refused (revision lock) and the app keeps its 409', async () => {
  const ctx = await setup();
  try {
    await seed(ctx, { syllabi: sampleSyllabi });
    const token = await ctx.token(['mcp-append']);
    const appState = await ctx.getState();
    await ctx.call(token, 'update_syllabus_week', { course: 'de', week: 2, status: 'noClass' });
    // The app's old revision now conflicts instead of overwriting the MCP write.
    const { entries: _e, days: _d, habitDays: _h, ...appConfig } = appState.data;
    const res = await ctx.putState(appState.revision, { config: { ...appConfig, syllabi: sampleSyllabi } });
    assert.equal(res.status, 409);
    assert.equal((await savedCourse(ctx, 'de')).weeks[1].status, 'noClass');
  } finally {
    ctx.close();
  }
});
