import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { curriculumAcademic } from '../src/lib/academic-seed.ts';
import { aguCalendar2026 } from '../src/lib/academic-calendar-seed.ts';

const ORIGIN = 'https://ritim.test';

async function setup() {
  const d1 = sqliteD1();
  const key = 'a'.repeat(40);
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
    return res.json();
  };
  ctx.call = async (token, name, args = {}) => {
    const body = await ctx.rpc(token, 'tools/call', { name, arguments: args });
    if (body.error) return { rpcError: body.error };
    return { isError: !!body.result.isError, data: body.result.isError ? body.result.content[0].text : JSON.parse(body.result.content[0].text) };
  };
  return ctx;
}

// Made-up attempts only.
function fakeAcademic() {
  const a = curriculumAcademic();
  const set = (code, attempts) => (a.courses.find((c) => c.code === code).attempts = attempts);
  set('EE221', [{ term: '25-26 Bahar', grade: 'B' }]);
  set('ENG102', [{ term: '25-26 Bahar', grade: 'NA' }, { term: '25-26 Yaz', grade: 'F' }]);
  set('EE204', [{ term: '26-27 Güz', grade: null }]);
  a.summary = { ...a.summary, gpa: 1.5, gpaEcts: 12, asOf: '2026-12-01', source: 'test' };
  a.simulation = { [a.courses.find((c) => c.code === 'EE204').id]: 'B' };
  a.aiNotes = 'EE222 ENG102 yüzünden alınamadı.';
  return a;
}

async function seed(ctx, extra) {
  const state = await ctx.getState();
  const { entries: _e, days: _d, habitDays: _h, ...config } = state.data;
  const res = await ctx.putState(state.revision, { config: { ...config, ...extra } });
  assert.equal(res.status, 200);
}

test('MCP akademik araçları okuma anahtarıyla listelenir; veri yokken boş/yönlendirici yanıt verir', async () => {
  const ctx = await setup();
  try {
    const token = await ctx.token(['mcp-read']);
    const names = (await ctx.rpc(token, 'tools/list')).result.tools.map((t) => t.name);
    for (const n of ['get_academic_status', 'get_ai_notes', 'get_academic_calendar']) assert.ok(names.includes(n), n);
    assert.equal((await ctx.call(token, 'get_academic_status')).data.empty, true);
    assert.equal((await ctx.call(token, 'get_ai_notes')).data.notes, null);
    const cal = await ctx.call(token, 'get_academic_calendar');
    assert.deepEqual(cal.data.events, []);
    assert.match(cal.data.note, /empty/);
  } finally {
    ctx.close();
  }
});

test('get_academic_status / get_ai_notes: dönemler, ön koşul kilidi, yolu kesen ders, senaryo ve notlar', async () => {
  const ctx = await setup();
  try {
    await seed(ctx, { academic: fakeAcademic() });
    const token = await ctx.token(['mcp-read']);
    const { data } = await ctx.call(token, 'get_academic_status');
    assert.equal(data.summary.official.gpa, 1.5);
    assert.match(data.summary.gpaWeighting, /ECTS/);
    assert.equal(data.semesters.length, 8);
    assert.equal(data.semesters[0].semester, 'year 1 fall');
    const all = data.semesters.flatMap((s) => s.courses);
    const ee222 = all.find((c) => c.code === 'EE222');
    assert.deepEqual(ee222.lockedBy, ['ENG102']);
    assert.equal(all.find((c) => c.code === 'ENG102').status, 'failed');
    assert.equal(all.find((c) => c.code === 'EE204').status, 'taking');
    assert.deepEqual(data.blocking.find((b) => b.course === 'ENG102').blocks, ['EE222']);
    assert.equal(data.simulation.scenario[0].code, 'EE204');
    assert.equal(data.simulation.basis, 'official');
    assert.equal(data.aiNotesAvailable, true);
    assert.equal(all.some((c) => /^PREP/.test(c.code)), false);
    assert.equal((await ctx.call(token, 'get_ai_notes')).data.notes, 'EE222 ENG102 yüzünden alınamadı.');
  } finally {
    ctx.close();
  }
});

test('get_academic_calendar: aralıktaki etkinlikler, yarım gün ve telafi alanları; ters aralık hata verir', async () => {
  const ctx = await setup();
  try {
    await seed(ctx, { academicCalendar: aguCalendar2026() });
    const token = await ctx.token(['mcp-read']);
    const { data } = await ctx.call(token, 'get_academic_calendar', { from: '2026-10-27', to: '2026-11-02' });
    assert.deepEqual(data.range, { from: '2026-10-27', to: '2026-11-02' });
    const labels = data.events.map((e) => e.label);
    assert.ok(labels.includes('Cumhuriyet Bayramı'));
    const eve = data.events.find((e) => e.fromTime);
    assert.equal(eve.fromTime, '13:00');
    assert.equal(eve.unconfirmed, true);
    const makeup = data.events.find((e) => e.kind === 'makeup');
    assert.equal(makeup.makeupFor, null);
    assert.equal(data.events.some((e) => e.kind === 'term' && e.label.includes('Güz')), true);
    assert.equal(typeof data.todayStatus.classesOff, 'boolean');
    const bad = await ctx.call(token, 'get_academic_calendar', { from: '2026-11-02', to: '2026-10-01' });
    assert.equal(bad.isError, true);
  } finally {
    ctx.close();
  }
});

test('eski istemci akademik alanları göndermezse sunucu mevcut verileri korur', async () => {
  const ctx = await setup();
  try {
    await seed(ctx, { academic: fakeAcademic(), academicCalendar: aguCalendar2026() });
    const state = await ctx.getState();
    const { entries: _e, days: _d, habitDays: _h, academic: _a, academicCalendar: _c, ...oldConfig } = state.data;
    const res = await ctx.putState(state.revision, { config: oldConfig });
    assert.equal(res.status, 200);
    const after = (await ctx.getState()).data;
    assert.equal(after.academic.aiNotes, 'EE222 ENG102 yüzünden alınamadı.');
    assert.equal(after.academicCalendar.events.length, aguCalendar2026().events.length);
  } finally {
    ctx.close();
  }
});
