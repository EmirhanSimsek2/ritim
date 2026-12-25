// GET/PUT /api/state internals: cheap polling, fields kept for older clients, and diagnosable errors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker from '../worker/index.ts';
import { ADDITIVE_CONFIG_KEYS, ADDITIVE_DAY_KEYS } from '../worker/state.ts';
import { errorDetails, stackFrames } from '../worker/diagnostics.ts';
import { registerMcpTool } from '../worker/mcp.ts';
import { sendPushToAll } from '../worker/push.ts';
import { blankDay, initialState, shiftDate, today } from '../src/lib/model.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';

const ORIGIN = 'https://ritim.test';
const TOKEN = 'c'.repeat(64);
const sha = (text) => createHash('sha256').update(text).digest('hex');
function setup() {
  const db = sqliteD1();
  db.sqlite.prepare('INSERT INTO sessions(token_hash,expires_at) VALUES(?,?)').run(sha(TOKEN), Date.now() + 60000);
  const call = async (path, init = {}) => {
    db.resetQueries?.();
    const response = await worker.fetch(new Request(ORIGIN + path, {
      ...init,
      headers: { Origin: ORIGIN, Cookie: 'ritim_session=' + TOKEN, 'Content-Type': 'application/json' },
    }), { DB: db.DB });
    return { status: response.status, data: await response.json() };
  };
  const put = (revision, patch) => call('/api/state', { method: 'PUT', body: JSON.stringify({ revision, patch }) });
  return { ...db, call, put };
}
const entry = (id, date) => ({ id, date, kind: 'study', subject: 'de', topic: 'Ünite "1"', method: '', seconds: 1800, attempted: null, correct: null, focus: null, note: 'satır\nsonu' });

test('poll with the current revision reads one row; any change returns the full state', async () => {
  const db = setup();
  try {
    const first = await db.call('/api/state');
    assert.equal(first.data.revision, 0);
    assert.deepEqual(await db.call('/api/state?revision=0'), { status: 200, data: { revision: 0, unchanged: true } });
    const day = { ...blankDay(), notes: 'Tırnak " ve \\ işareti' };
    const saved = await db.put(0, { days: { upsert: { [today()]: day }, remove: [] }, habitDays: { upsert: { [today()]: { logs: {} } }, remove: [] } });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const full = await db.call('/api/state?revision=0');
    assert.equal(full.data.revision, 1);
    assert.deepEqual(full.data.data.days, { [today()]: day });
    assert.deepEqual(full.data.data.habitDays, { [today()]: { logs: {} } });
    assert.deepEqual(full.data.data.entries, []);
    assert.deepEqual(Object.keys(full.data.data).sort(), Object.keys(initialState()).sort());
    assert.equal((await db.call('/api/state?revision=abc')).data.data.schema, 1);
  } finally { db.close(); }
});

test('fields unknown to an older client are kept; the list follows the schema', async () => {
  for (const key of ['habits', 'jars', 'projectSpaces', 'projects', 'projectWipLimit', 'milestoneGoals', 'appearance', 'gradebook',
    'syllabi', 'academic', 'academicCalendar', 'courses', 'terms', 'scheduleSlots', 'scheduleWeekSkips', 'planTemplates'])
    assert.ok(ADDITIVE_CONFIG_KEYS.includes(key), key);
  assert.ok(!ADDITIVE_CONFIG_KEYS.includes('goalHistory'));
  for (const key of ['blocks', 'progressSessions', 'planMoves', 'learnings']) assert.ok(ADDITIVE_DAY_KEYS.includes(key), key);

  const db = setup();
  try {
    await db.call('/api/state');
    const stored = JSON.parse(db.sqlite.prepare("SELECT config FROM tracker_meta WHERE id='owner'").get().config);
    stored.habits = [{ keep: 'as stored' }];
    db.sqlite.prepare("UPDATE tracker_meta SET config=? WHERE id='owner'").run(JSON.stringify(stored));
    const { entries: _e, days: _d, habitDays: _h, habits: _omitted, ...config } = initialState();
    const saved = await db.put(0, { config: { ...config, activities: ['Yeni'] } });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const after = JSON.parse(db.sqlite.prepare("SELECT config FROM tracker_meta WHERE id='owner'").get().config);
    assert.deepEqual(after.habits, [{ keep: 'as stored' }]);
    assert.deepEqual(after.activities, ['Yeni']);
  } finally { db.close(); }
});

test('a cleared sleep rating stays cleared; plan blocks saved without an id get the same id on every read', async () => {
  const db = setup();
  try {
    assert.ok(!ADDITIVE_DAY_KEYS.some((key) => key.startsWith('sleep')), ADDITIVE_DAY_KEYS.join());
    const upsert = (day) => ({ days: { upsert: { [today()]: day }, remove: [] } });
    await db.call('/api/state');
    assert.equal((await db.put(0, upsert({ ...blankDay(), sleepQuality: 3, sleepTrouble: true }))).status, 200);
    assert.equal((await db.call('/api/state')).data.data.days[today()].sleepQuality, 3);
    assert.equal((await db.put(1, upsert(blankDay()))).status, 200);
    const cleared = (await db.call('/api/state')).data.data.days[today()];
    assert.deepEqual([cleared.sleepQuality, cleared.sleepTrouble], [undefined, undefined]);

    const block = { lane: 'plan', title: 'Tekrar', start: 600, end: 660, status: 'planned' };
    const other = shiftDate(today(), -1);
    const store = db.sqlite.prepare('INSERT INTO tracker_days(day,payload) VALUES(?,?)');
    store.run(other, JSON.stringify({ ...blankDay(), blocks: [block, { ...block, id: 'kept' }] }));
    const ids = async () => (await db.call('/api/state')).data.data.days[other].blocks.map((item) => item.id);
    assert.deepEqual(await ids(), [`legacy-${other}-0`, 'kept']);
    assert.deepEqual(await ids(), [`legacy-${other}-0`, 'kept']);
  } finally {
    db.close();
  }
});

test('logs name the place and the database error, never the message', () => {
  const error = new Error('D1_ERROR: no such column: foo.bar near "gizli not metni": SQLITE_ERROR');
  const details = errorDetails(error);
  assert.equal(details.db, 'no such column: foo.bar');
  assert.ok(details.stack.length > 0 && details.stack[0].includes('worker-state.test.mjs'));
  assert.doesNotMatch(JSON.stringify(details), /gizli/);
  assert.deepEqual(stackFrames('Error: gizli\n satır iki\n    at f (https://x.test/a.js?token=abc:1:2)'), ['at f (https://x.test/a.js:1:2)']);
});

test('client error reports need a session, are limited per hour and drop free text', async () => {
  const db = setup();
  const original = console.error, logged = [];
  console.error = (...args) => logged.push(args);
  try {
    const anonymous = await worker.fetch(new Request(ORIGIN + '/api/client-errors', { method: 'POST', headers: { Origin: ORIGIN }, body: '{}' }), { DB: db.DB });
    assert.equal(anonymous.status, 401);
    const body = JSON.stringify({ name: 'TypeError', where: 'Notlar', message: 'gizli', stack: 'TypeError: gizli\n    at a (https://x.test/b.js:1:2)' });
    for (let i = 0; i < 25; i++) assert.equal((await db.call('/api/client-errors', { method: 'POST', body })).status, 200);
    assert.equal(logged.length, 20);
    assert.doesNotMatch(JSON.stringify(logged), /gizli/);
    assert.deepEqual(logged[0][1].stack, ['at a (https://x.test/b.js:1:2)']);
    assert.equal((await db.call('/api/client-errors', { method: 'POST', body: 'x' })).status, 400);
  } finally { console.error = original; db.close(); }
});

test('MCP: a tool fault is logged and hidden, a tool message reaches the caller; overview reads recent days only', async () => {
  const db = setup();
  const original = console.error, logged = [];
  console.error = (...args) => logged.push(args);
  try {
    const { mcpRequest } = await import('../worker/mcp.ts');
    const rpc = async (name, args = {}) => {
      const response = await mcpRequest(new Request(ORIGIN + '/mcp', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + 'd'.repeat(64), 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      }), { DB: db.DB }, async () => ({ clientId: 'c', scopes: ['mcp-read'] }));
      return (await response.json()).result;
    };
    const tool = (name, handler) => registerMcpTool({ name, description: name, scope: 'mcp-read', inputSchema: { type: 'object', properties: {} }, handler });
    tool('test_fault', async () => { throw new TypeError('gizli ayrıntı'); });
    tool('test_message', async () => { throw Error('Tarihi kontrol et.'); });
    const fault = await rpc('test_fault');
    assert.equal(fault.isError, true);
    assert.doesNotMatch(JSON.stringify([fault, logged]), /gizli/);
    assert.equal(logged[0][1].tool, 'test_fault');
    assert.equal((await rpc('test_message')).content[0].text, 'Tarihi kontrol et.');

    const insert = db.sqlite.prepare('INSERT INTO tracker_entries(id,payload) VALUES(?,?)');
    insert.run('new', JSON.stringify(entry('new', today())));
    insert.run('old', JSON.stringify(entry('old', shiftDate(today(), -30))));
    const overview = JSON.parse((await rpc('get_overview')).content[0].text);
    assert.equal(overview.last7DaysStudyMinutes, 30);
  } finally { console.error = original; db.close(); }
});

test('client registration refuses a large body', async () => {
  const db = setup();
  try {
    const response = await worker.fetch(new Request(ORIGIN + '/oauth/register', {
      method: 'POST', body: JSON.stringify({ redirect_uris: ['https://a.test/cb'], client_name: 'x'.repeat(20000) }),
    }), { DB: db.DB });
    assert.equal(response.status, 400);
  } finally { db.close(); }
});
