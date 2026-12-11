import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { shiftDate, today } from '../src/lib/model.ts';

const ORIGIN = 'https://ritim.test';

const habit = (id, name) => ({
  id,
  name,
  kind: 'build',
  area: 'Sağlık',
  why: '',
  identity: '',
  cue: 'Kahvaltıdan sonra',
  place: '',
  smallStep: '5 dakika yürü',
  environment: '',
  reward: '',
  schedules: [{ from: '2026-01-01', days: [0, 1, 2, 3, 4, 5, 6] }],
  pauses: [],
});

async function setup({ maxQueries } = {}) {
  const d1 = sqliteD1(maxQueries ? { maxQueries } : {});
  const key = 'h'.repeat(40);
  const env = {
    DB: d1.DB,
    LOGIN_KEY_HASH: await digest(key),
    ASSETS: { fetch: async () => new Response('ok') },
  };
  const login = await worker.fetch(
    new Request(`${ORIGIN}/api/login`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    }),
    env,
  );
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const ctx = { env, cookie, close: d1.close, metrics: d1.metrics, resetQueries: d1.resetQueries };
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
        body: JSON.stringify({ name: `Claude ${scopes.join('+')}`, scopes }),
      }),
      env,
    );
    assert.equal(res.status, 200);
    return (await res.json()).token;
  };
  let rpcId = 0;
  ctx.call = async (token, name, args = {}) => {
    const res = await worker.fetch(
      new Request(`${ORIGIN}/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } }),
      }),
      env,
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    if (body.error) return { rpcError: body.error };
    const textOut = body.result.content[0].text;
    return body.result.isError ? { isError: true, text: textOut } : { isError: false, data: JSON.parse(textOut) };
  };
  return ctx;
}

async function seedHabits(ctx) {
  const state = await ctx.getState();
  const { entries: _e, days: _d, habitDays: _h, ...config } = state.data;
  const res = await ctx.putState(state.revision, {
    config: { ...config, habits: [habit('h-walk', 'Yürüyüş'), habit('h-read', 'Okuma')] },
  });
  assert.equal(res.status, 200);
}

test('MCP alışkanlık/günlük araçları: tools/list kapsama göre görünür; okuma anahtarı ekleme aracı çalıştıramaz', async () => {
  const ctx = await setup();
  try {
    const readToken = await ctx.token(['mcp-read']);
    const res = await worker.fetch(
      new Request(`${ORIGIN}/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${readToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
      ctx.env,
    );
    const names = (await res.json()).result.tools.map((t) => t.name);
    for (const n of ['list_habits', 'get_habit_logs', 'get_daily_records']) assert.ok(names.includes(n), n);
    for (const n of ['log_habit', 'add_daily_entry', 'append_day_note']) assert.ok(!names.includes(n), n);

    const denied = await ctx.call(readToken, 'log_habit', { habitId: 'h-walk', status: 'done' });
    assert.equal(denied.rpcError.code, -32003);
  } finally {
    ctx.close();
  }
});

test('log_habit: bugün/dün yazar, gelecek ve daha eski tarihleri reddeder, mevcut kaydı ezmez; okuma araçları yansıtır', async () => {
  const ctx = await setup();
  try {
    await seedHabits(ctx);
    const token = await ctx.token(['mcp-read', 'mcp-append']);
    const now = today();
    const yesterday = shiftDate(now, -1);

    const ok = await ctx.call(token, 'log_habit', { habitId: 'h-walk', status: 'done', note: 'Parkta' });
    assert.equal(ok.isError, false);
    assert.equal(ok.data.date, now);

    const y = await ctx.call(token, 'log_habit', { habitId: 'h-walk', status: 'minimum', date: yesterday });
    assert.equal(y.isError, false);

    const future = await ctx.call(token, 'log_habit', { habitId: 'h-read', status: 'done', date: shiftDate(now, 1) });
    assert.equal(future.isError, true);
    assert.match(future.text, /Gelecek/);

    const old = await ctx.call(token, 'log_habit', { habitId: 'h-read', status: 'done', date: shiftDate(now, -2) });
    assert.equal(old.isError, true);
    assert.match(old.text, /bugüne veya düne/);

    const dup = await ctx.call(token, 'log_habit', { habitId: 'h-walk', status: 'missed' });
    assert.equal(dup.isError, true);
    assert.match(dup.text, /zaten kayıtlı/);

    const unknown = await ctx.call(token, 'log_habit', { habitId: 'yok', status: 'done' });
    assert.equal(unknown.isError, true);
    const badStatus = await ctx.call(token, 'log_habit', { habitId: 'h-read', status: 'great' });
    assert.equal(badStatus.isError, true);

    // A second habit on the same day keeps the first log intact.
    assert.equal((await ctx.call(token, 'log_habit', { habitId: 'h-read', status: 'skip' })).isError, false);

    const state = await ctx.getState();
    assert.equal(state.data.habitDays[now].logs['h-walk'].status, 'done');
    assert.equal(state.data.habitDays[now].logs['h-walk'].note, 'Parkta');
    assert.equal(state.data.habitDays[now].logs['h-read'].status, 'skip');
    assert.equal(state.data.habitDays[yesterday].logs['h-walk'].status, 'minimum');

    const list = await ctx.call(token, 'list_habits', { days: 7 });
    const walk = list.data.habits.find((h) => h.id === 'h-walk');
    assert.equal(walk.plannedToday, true);
    assert.equal(walk.todayLog.status, 'done');
    assert.equal(walk.summary.done, 1);
    assert.equal(walk.summary.minimum, 1);

    const logs = await ctx.call(token, 'get_habit_logs', {});
    assert.deepEqual(logs.data.days.map((d) => d.date), [yesterday, now]);
    assert.equal(logs.data.days[1].logs.find((l) => l.habitId === 'h-walk').habitName, 'Yürüyüş');

    const tooWide = await ctx.call(token, 'get_habit_logs', { from: shiftDate(now, -120) });
    assert.equal(tooWide.isError, true);
  } finally {
    ctx.close();
  }
});

test('add_daily_entry ve append_day_note: doğrular, ekler, mevcut notu korur; get_daily_records hepsini döndürür', async () => {
  const ctx = await setup();
  try {
    const token = await ctx.token(['mcp-read', 'mcp-append']);
    const now = today();

    const noMinutes = await ctx.call(token, 'add_daily_entry', { kind: 'study', subject: 'Matematik' });
    assert.equal(noMinutes.isError, true);
    const future = await ctx.call(token, 'add_daily_entry', {
      kind: 'activity', subject: 'Koşu', date: shiftDate(now, 1),
    });
    assert.equal(future.isError, true);

    const study = await ctx.call(token, 'add_daily_entry', {
      kind: 'study', subject: 'Matematik', minutes: 45, topic: 'İntegral', focus: 4,
    });
    assert.equal(study.isError, false);
    assert.equal(study.data.entry.seconds, 2700);
    const activity = await ctx.call(token, 'add_daily_entry', {
      kind: 'activity', subject: 'Koşu', date: shiftDate(now, -1),
    });
    assert.equal(activity.isError, false);

    // Existing day note written by the app is kept; MCP appends on a new line.
    const state = await ctx.getState();
    const blank = {
      blocks: [], learnings: [], planMoves: [], progressSessions: [], bedtime: '', wake: '', sleepDate: '',
      pages: null, book: '', amEnergy: null, amMood: 3, pmEnergy: null, pmMood: null, notes: 'Sabah notu',
    };
    assert.equal((await ctx.putState(state.revision, { days: { upsert: { [now]: blank }, remove: [] } })).status, 200);

    const appended = await ctx.call(token, 'append_day_note', { text: 'Akşam: iyi geçti' });
    assert.equal(appended.isError, false);
    const tooLong = await ctx.call(token, 'append_day_note', { text: 'x'.repeat(1995) });
    assert.equal(tooLong.isError, true);
    assert.match(tooLong.text, /2000/);
    assert.equal((await ctx.call(token, 'append_day_note', { text: '   ' })).isError, true);

    const after = await ctx.getState();
    assert.equal(after.data.days[now].notes, 'Sabah notu\nAkşam: iyi geçti');
    assert.equal(after.data.days[now].amMood, 3);
    assert.equal(after.data.entries.length, 2);

    const records = await ctx.call(token, 'get_daily_records', {});
    const todayRec = records.data.records.find((r) => r.date === now);
    assert.equal(todayRec.note, 'Sabah notu\nAkşam: iyi geçti');
    assert.equal(todayRec.mood.am, 3);
    assert.equal(todayRec.entries[0].minutes, 45);
    assert.equal(records.data.records.find((r) => r.date === shiftDate(now, -1)).entries[0].subject, 'Koşu');

    const narrow = await ctx.call(token, 'get_daily_records', { from: now, to: now });
    assert.equal(narrow.data.records.length, 1);
    assert.equal((await ctx.call(token, 'get_daily_records', { from: shiftDate(now, -40) })).isError, true);
  } finally {
    ctx.close();
  }
});

test('MCP yazmaları revizyonu artırır: eski revizyonla gelen PUT 409 alır, uygulamanın kaydı ezilmez', async () => {
  const ctx = await setup();
  try {
    await seedHabits(ctx);
    const token = await ctx.token(['mcp-read', 'mcp-append']);
    const before = await ctx.getState();

    assert.equal((await ctx.call(token, 'log_habit', { habitId: 'h-walk', status: 'done' })).isError, false);
    assert.equal((await ctx.call(token, 'add_daily_entry', { kind: 'activity', subject: 'Koşu' })).isError, false);
    assert.equal((await ctx.call(token, 'append_day_note', { text: 'Not' })).isError, false);

    const after = await ctx.getState();
    assert.equal(after.revision, before.revision + 3);

    const stale = await ctx.putState(before.revision, {
      habitDays: { upsert: { [today()]: { logs: { 'h-walk': { status: 'missed', note: '', obstacle: '' } } } }, remove: [] },
    });
    assert.equal(stale.status, 409);
    const final = await ctx.getState();
    assert.equal(final.data.habitDays[today()].logs['h-walk'].status, 'done');
  } finally {
    ctx.close();
  }
});

test('MCP alışkanlık araçları sorgu bütçesi içinde kalır', async () => {
  const ctx = await setup({ maxQueries: 15 });
  try {
    ctx.resetQueries();
    await seedHabits(ctx);
    ctx.resetQueries();
    const token = await ctx.token(['mcp-read', 'mcp-append']);
    for (const [name, args] of [
      ['list_habits', { days: 90 }],
      ['get_habit_logs', {}],
      ['get_daily_records', {}],
      ['log_habit', { habitId: 'h-walk', status: 'done' }],
      ['add_daily_entry', { kind: 'activity', subject: 'Koşu' }],
      ['append_day_note', { text: 'Not' }],
    ]) {
      ctx.resetQueries();
      const res = await ctx.call(token, name, args);
      assert.equal(res.isError, false, name);
    }
  } finally {
    ctx.close();
  }
});
