import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { blankDay, shiftDate, today } from '../src/lib/model.ts';

const ORIGIN = 'https://ritim.test';
const ALL = ['mcp-read', 'mcp-append', 'mcp-delete'];

const block = (id, start, end, extra = {}) => ({
  id, lane: 'activity', title: id, start, end, category: 'personal', status: 'planned', approximate: false, notes: '', ...extra,
});

async function setup(days = {}, scopes = ALL) {
  const d1 = sqliteD1();
  const key = 'p'.repeat(40);
  const env = { DB: d1.DB, LOGIN_KEY_HASH: await digest(key), ASSETS: { fetch: async () => new Response('ok') } };
  const api = (path, method, body, headers = {}, useEnv = env) =>
    worker.fetch(
      new Request(ORIGIN + path, {
        method,
        headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      useEnv,
    );
  const login = await api('/api/login', 'POST', { key });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const ctx = { env, close: d1.close };
  ctx.state = async () => (await api('/api/state', 'GET', null, { cookie })).json();
  ctx.put = (revision, patch) => api('/api/state', 'PUT', { revision, patch }, { cookie });
  // Written directly, so tests can also seed payloads the API would refuse (blocks without an id).
  ctx.seed = (date, day) =>
    env.DB.prepare('INSERT INTO tracker_days(day,payload) VALUES(?,?) ON CONFLICT(day) DO UPDATE SET payload=excluded.payload')
      .bind(date, JSON.stringify(day)).run();
  ctx.stored = async (date) =>
    JSON.parse((await env.DB.prepare('SELECT payload FROM tracker_days WHERE day=?').bind(date).first()).payload);
  await ctx.state();
  for (const [date, blocks] of Object.entries(days)) await ctx.seed(date, { ...blankDay(), blocks });
  const { token } = await (await api('/api/devices', 'POST', { name: 'Claude', scopes }, { cookie })).json();
  ctx.rpc = async (method, params, useEnv) =>
    (await api('/mcp', 'POST', { jsonrpc: '2.0', id: 1, method, params }, { authorization: `Bearer ${token}` }, useEnv)).json();
  ctx.call = async (name, args, useEnv) => {
    const body = await ctx.rpc('tools/call', { name, arguments: args }, useEnv);
    if (body.error) return { rpcError: body.error };
    const { text } = body.result.content[0];
    return body.result.isError ? { error: text } : JSON.parse(text);
  };
  return ctx;
}

async function withCtx(days, run, scopes) {
  const ctx = await setup(days, scopes);
  try { await run(ctx); } finally { ctx.close(); }
}

const now = today();
const tomorrow = shiftDate(now, 1);

test('add_plan_block and get_daily_records return the same block id', () =>
  withCtx({}, async (ctx) => {
    const added = await ctx.call('add_plan_block', { date: now, title: 'Lab', start: 600, end: 660 });
    assert.ok(added.block.id);
    const { records } = await ctx.call('get_daily_records', { from: now, to: now });
    assert.equal(records[0].blocks[0].id, added.block.id);
  }));

test('blocks stored without an id get a stable one, shared by the app, and it is persisted on the next write', () => {
  const { id: _a, ...first } = block('A', 540, 600);
  const { id: _b, ...second } = block('B', 600, 660);
  return withCtx({ [now]: [first, block('C', 700, 760), second] }, async (ctx) => {
    const ids = async () =>
      (await ctx.call('list_plan_blocks', { from: now, to: now })).days[0].blocks.map((b) => [b.title, b.id]);
    const before = await ids();
    assert.equal(new Set(before.map(([, id]) => id)).size, 3);
    assert.deepEqual(await ids(), before);
    assert.equal((await ctx.stored(now)).blocks[0].id, undefined, 'reading must not write');
    const app = (await ctx.state()).data.days[now].blocks;
    assert.deepEqual(Object.fromEntries(app.map((b) => [b.title, b.id])), Object.fromEntries(before));
    const idA = Object.fromEntries(before).A;
    assert.equal((await ctx.call('delete_plan_block', { date: now, blockId: idA, userConfirmed: true })).ok, true);
    assert.deepEqual(await ids(), before.filter(([title]) => title !== 'A'));
    assert.ok((await ctx.stored(now)).blocks.every((b) => b.id));
  });
});

test('update_plan_block changes only the sent fields and keeps the rest of the day', () =>
  withCtx({}, async (ctx) => {
    await ctx.seed(now, { ...blankDay(), pages: 12, blocks: [block('a', 540, 600, { notes: 'not', subject: 'X' }), block('b', 700, 760)] });
    const res = await ctx.call('update_plan_block', {
      date: now, blockId: 'a', title: 'Yeni', start: 610, end: 670, category: 'study', subject: 'MATH', status: 'happened',
    });
    assert.equal(res.ok, true, JSON.stringify(res));
    const day = await ctx.stored(now);
    assert.equal(day.pages, 12);
    assert.deepEqual(day.blocks[1], block('b', 700, 760));
    const { title, start, end, category, subject, status, notes, original } = day.blocks[0];
    assert.deepEqual({ title, start, end, category, subject, status, notes }, {
      title: 'Yeni', start: 610, end: 670, category: 'study', subject: 'MATH', status: 'happened', notes: 'not',
    });
    assert.deepEqual(original, { date: now, start: 540, end: 600, flexible: false });
    await ctx.call('update_plan_block', { date: now, blockId: 'a', subject: '' });
    assert.equal((await ctx.stored(now)).blocks[0].subject, undefined);
  }));

test('update_plan_block rejects clashes, bad values, unknown ids and empty updates without writing', () =>
  withCtx({ [now]: [block('a', 540, 600), block('b', 700, 760)] }, async (ctx) => {
    const { revision } = await ctx.state();
    for (const args of [
      { blockId: 'a', start: 710, end: 750 },
      { blockId: 'a', start: 600, end: 540 },
      { blockId: 'a', end: 1441 },
      { blockId: 'a', title: '  ' },
      { blockId: 'a', title: 5 },
      { blockId: 'a', category: 'fun' },
      { blockId: 'a', status: 'done' },
      { blockId: 'a', newDate: '2026-02-31' },
      { blockId: 'yok', title: 'x' },
      { blockId: 'a' },
    ])
      assert.ok((await ctx.call('update_plan_block', { date: now, ...args })).error, JSON.stringify(args));
    assert.equal((await ctx.state()).revision, revision);
  }));

test('status window: today and the past 7 days; other fields only for today and future', () => {
  const day7 = shiftDate(now, -7);
  const day8 = shiftDate(now, -8);
  return withCtx(
    { [day8]: [block('old', 540, 600)], [day7]: [block('w', 540, 600)], [tomorrow]: [block('f', 540, 600)] },
    async (ctx) => {
      const update = (date, blockId, fields) => ctx.call('update_plan_block', { date, blockId, ...fields });
      assert.equal((await update(day7, 'w', { status: 'missed' })).block.status, 'missed');
      assert.ok((await update(day8, 'old', { status: 'happened' })).error);
      assert.ok((await update(tomorrow, 'f', { status: 'cancelled' })).error);
      assert.ok((await update(day7, 'w', { title: 'x' })).error);
      assert.ok((await update(day7, 'w', { status: 'planned', start: 600 })).error);
      assert.ok((await update(day7, 'w', { newDate: tomorrow })).error);
      assert.equal((await update(tomorrow, 'f', { title: 'x' })).block.title, 'x');
      assert.equal((await ctx.stored(day7)).blocks[0].title, 'w');
    },
  );
});

test('newDate moves the block with its id in one revision and keeps the move history like the app', () =>
  withCtx({ [now]: [block('a', 540, 600), block('b', 700, 760)], [tomorrow]: [block('c', 540, 600)] }, async (ctx) => {
    const { revision } = await ctx.state();
    const move = (args) => ctx.call('update_plan_block', { date: now, blockId: 'a', newDate: tomorrow, ...args });
    assert.ok((await move({})).error, 'clashes with c');
    assert.ok((await ctx.call('update_plan_block', { date: tomorrow, blockId: 'c', newDate: shiftDate(now, -1) })).error);
    const res = await move({ start: 600, end: 690, title: 'Taşındı' });
    assert.deepEqual([res.date, res.movedFrom, res.block.id], [tomorrow, now, 'a'], JSON.stringify(res));
    const state = await ctx.state();
    assert.equal(state.revision, revision + 1);
    const source = state.data.days[now];
    assert.deepEqual(source.blocks.map((b) => b.id), ['b']);
    assert.deepEqual(source.planMoves, [{ block: block('a', 540, 600), to: tomorrow }]);
    const moved = state.data.days[tomorrow].blocks.find((b) => b.id === 'a');
    assert.deepEqual([moved.title, moved.start, moved.end], ['Taşındı', 600, 690]);
    assert.deepEqual(moved.original, { date: now, start: 540, end: 600, flexible: false });
    // A day without a row yet, and a block that is no longer planned.
    const later = shiftDate(now, 5);
    assert.equal((await ctx.call('update_plan_block', { date: tomorrow, blockId: 'a', newDate: later })).date, later);
    await ctx.call('update_plan_block', { date: now, blockId: 'b', status: 'happened' });
    assert.ok((await ctx.call('update_plan_block', { date: now, blockId: 'b', newDate: tomorrow })).error);
  }));

test('setting start gives a flexible block a fixed hour', () =>
  withCtx({ [now]: [block('a', 0, 45, { flexible: true })] }, async (ctx) => {
    const kept = await ctx.call('update_plan_block', { date: now, blockId: 'a', title: 'x' });
    assert.equal(kept.block.flexible, true);
    const fixed = await ctx.call('update_plan_block', { date: now, blockId: 'a', start: 600, end: 645 });
    assert.deepEqual([fixed.block.flexible, fixed.block.start], [false, 600]);
  }));

test('delete_plan_block needs userConfirmed: true and the mcp-delete scope', async () => {
  await withCtx({ [now]: [block('a', 540, 600), block('b', 700, 760)] }, async (ctx) => {
    for (const userConfirmed of [undefined, false, 'true', 1])
      assert.ok((await ctx.call('delete_plan_block', { date: now, blockId: 'a', userConfirmed })).error);
    assert.equal((await ctx.stored(now)).blocks.length, 2);
    const res = await ctx.call('delete_plan_block', { date: now, blockId: 'a', userConfirmed: true });
    assert.equal(res.deleted.title, 'a');
    assert.deepEqual((await ctx.stored(now)).blocks.map((b) => b.id), ['b']);
    const { tools } = (await ctx.rpc('tools/list')).result;
    const tool = tools.find((t) => t.name === 'delete_plan_block');
    assert.equal(tool.annotations.destructiveHint, true);
    assert.match(tool.description, /ask the user in the chat, naming the block/);
  });
  await withCtx({ [now]: [block('a', 540, 600)] }, async (ctx) => {
    const names = (await ctx.rpc('tools/list')).result.tools.map((t) => t.name);
    assert.ok(names.includes('update_plan_block') && names.includes('list_plan_blocks'));
    assert.ok(!names.includes('delete_plan_block'));
    assert.ok((await ctx.call('delete_plan_block', { date: now, blockId: 'a', userConfirmed: true })).rpcError);
  }, ['mcp-read', 'mcp-append']);
});

test('a block with a running timer cannot be moved, deleted or get another status', () =>
  withCtx({ [now]: [block('a', 540, 600)] }, async (ctx) => {
    const row = await ctx.env.DB.prepare("SELECT config FROM tracker_meta WHERE id='owner'").first();
    const config = { ...JSON.parse(row.config), timer: { planId: 'a', planDate: now } };
    await ctx.env.DB.prepare("UPDATE tracker_meta SET config=? WHERE id='owner'").bind(JSON.stringify(config)).run();
    assert.ok((await ctx.call('update_plan_block', { date: now, blockId: 'a', status: 'happened' })).error);
    assert.ok((await ctx.call('update_plan_block', { date: now, blockId: 'a', newDate: tomorrow })).error);
    assert.ok((await ctx.call('delete_plan_block', { date: now, blockId: 'a', userConfirmed: true })).error);
    assert.equal((await ctx.call('update_plan_block', { date: now, blockId: 'a', title: 'x' })).block.title, 'x');
  }));

test('list_plan_blocks: up to 31 days, future included', () =>
  withCtx({ [now]: [block('b', 700, 760), block('a', 540, 600)], [tomorrow]: [block('c', 540, 600)] }, async (ctx) => {
    const res = await ctx.call('list_plan_blocks', { from: now, to: shiftDate(now, 30) });
    assert.deepEqual(res.days.map((d) => [d.date, d.blocks.map((b) => b.id)]), [[now, ['a', 'b']], [tomorrow, ['c']]]);
    for (const args of [{ from: now, to: shiftDate(now, 31) }, { from: tomorrow, to: now }, { from: now }, {}])
      assert.ok((await ctx.call('list_plan_blocks', args)).error);
  }));

test('an MCP edit bumps the revision once: a stale app save gets 409 instead of overwriting it', () =>
  withCtx({ [now]: [block('a', 540, 600)] }, async (ctx) => {
    const stale = await ctx.state();
    await ctx.call('update_plan_block', { date: now, blockId: 'a', status: 'happened' });
    const fresh = await ctx.state();
    assert.equal(fresh.revision, stale.revision + 1);
    assert.equal(fresh.data.days[now].blocks[0].status, 'happened');
    const patch = { days: { upsert: { [now]: { ...stale.data.days[now], pages: 5 } }, remove: [] } };
    assert.equal((await ctx.put(stale.revision, patch)).status, 409);
    assert.equal((await ctx.stored(now)).blocks[0].status, 'happened');
  }));

test('a change saved between the MCP read and write is kept', () =>
  withCtx({ [now]: [block('a', 540, 600)] }, async (ctx) => {
    let raced = false;
    const DB = {
      ...ctx.env.DB,
      prepare: (sql) => ctx.env.DB.prepare(sql),
      batch: async (statements) => {
        const result = await ctx.env.DB.batch(statements);
        if (!raced) {
          raced = true; // first batch is the read: save from the phone right after it
          const { revision, data } = await ctx.state();
          const res = await ctx.put(revision, { days: { upsert: { [now]: { ...data.days[now], pages: 42 } }, remove: [] } });
          assert.equal(res.status, 200);
        }
        return result;
      },
    };
    const res = await ctx.call('update_plan_block', { date: now, blockId: 'a', status: 'happened' }, { ...ctx.env, DB });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.ok(raced);
    const day = await ctx.stored(now);
    assert.equal(day.pages, 42);
    assert.equal(day.blocks[0].status, 'happened');
  }));
