import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { plannedAt, remindNow, retryReminder } from '../src/lib/event-reminders.ts';
import { istanbulMs } from '../src/lib/istanbul.ts';
import { initialState } from '../src/lib/model.ts';
import { buildMorningDigest } from '../src/lib/morning-digest.ts';
import { forgetPushDevice, renewPushSubscription } from '../src/lib/push-subscription.ts';
import { runCanvasAnnouncementScan } from '../worker/canvas-sync.ts';
import { runCanvasGradesSync } from '../worker/canvas-grades.ts';
import { runMorningDigest } from '../worker/digest-job.ts';
import { runEventReminders } from '../worker/event-reminders.ts';
import worker from '../worker/index.ts';
import { ingestSuggestionItems, sendMissedUrgentPushes } from '../worker/mail-ingest.ts';
import { sendPushToAll, ttlToday } from '../worker/push.ts';
import { toBase64Url } from '../worker/web-push-crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';

const MIN = 60_000;
const DAY = '2026-12-21';
const at = (hhmm, day = DAY) => istanbulMs(day, hhmm);

async function p256Pair() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { publicKey: toBase64Url(raw), privateKey: (await crypto.subtle.exportKey('jwk', pair.privateKey)).d };
}

/** Local D1, `devices` subscriptions and a push service whose answers the test sets (`push.status` or per device). */
async function setup({ exams = [], devices = 1, canvas } = {}) {
  const d1 = sqliteD1();
  const vapid = await p256Pair();
  const ua = await p256Pair();
  const env = {
    DB: d1.DB,
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_KEY: vapid.privateKey,
    VAPID_SUBJECT: 'mailto:test@ritim.local',
    ...(canvas ? { CANVAS_TOKEN: 'canvas-token-1234567890', CANVAS_BASE_URL: 'https://canvas.example.edu' } : {}),
  };
  const writeConfig = (revision, list) => {
    const { entries: _e, days: _d, habitDays: _h, ...config } = { ...initialState(), exams: list };
    d1.sqlite.prepare("INSERT OR REPLACE INTO tracker_meta(id,revision,config) VALUES('owner',?,?)").run(revision, JSON.stringify(config));
  };
  writeConfig(1, exams);
  const auth = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  for (let i = 0; i < devices; i++) {
    d1.sqlite
      .prepare('INSERT INTO push_subscriptions(id,endpoint,p256dh,auth,user_agent,created_at,updated_at) VALUES(?,?,?,?,?,1,1)')
      .run(`s${i}`, `https://fcm.googleapis.com/fcm/send/secret-${i}`, ua.publicKey, auth, '');
  }
  const push = { status: 201, byDevice: {}, calls: [] };
  const fetchImpl = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.hostname !== 'fcm.googleapis.com') return canvas(url);
    push.calls.push({ device: url.pathname.split('-').at(-1), headers: init.headers });
    return new Response(null, { status: push.byDevice[url.pathname.split('-').at(-1)] ?? push.status });
  };
  const log = () => d1.sqlite.prepare('SELECT dedupe_key FROM notification_sent_log ORDER BY dedupe_key').all().map((r) => r.dedupe_key);
  return { ...d1, env, push, fetchImpl, writeConfig, log };
}

async function quietly(fn) {
  const original = console.error;
  const lines = [];
  console.error = (...args) => lines.push(args);
  try {
    return { value: await fn(), lines };
  } finally {
    console.error = original;
  }
}

const quiz = { id: 'q3', course: 'la', label: 'Quiz 3', start: DAY, end: '', note: '', source: 'x', time: '14:00' };

// O5: lifetime and urgency; O4: failures reach the log

test('push: TTL and urgency are set, a failure is logged without the device address', async () => {
  const t = await setup({ devices: 2 });
  try {
    t.push.byDevice = { 1: 500 };
    const { value, lines } = await quietly(() =>
      sendPushToAll(t.env, { title: 'a', body: 'b' }, t.fetchImpl, { ttl: 900, urgent: true }),
    );
    assert.deepEqual(value, { sent: 1, removed: 0, failed: 1 });
    assert.deepEqual([t.push.calls[0].headers.TTL, t.push.calls[0].headers.Urgency], ['900', 'high']);
    assert.deepEqual(lines, [['push: not delivered', { service: 'fcm.googleapis.com', status: 500 }]]);
    assert.doesNotMatch(JSON.stringify(lines), /secret/);
    await sendPushToAll(t.env, { title: 'a', body: 'b' }, async () => new Response(null, { status: 201 }));
    assert.equal(ttlToday(at('07:00')), 12 * 3600);
    assert.equal(ttlToday(at('21:00')), 3 * 3600, '"today" does not arrive tomorrow');
  } finally {
    t.close();
  }
});

// O4: a reminder that reached no device

test('retry timing: 1, 2, 4, 8, then every 15 minutes, never at or after the start', () => {
  let item = { at: at('13:00'), key: `remind:exam:q:${at('13:00')}`, title: 't', body: '1 saat sonra · 14:00', until: at('14:00') };
  const gaps = [];
  for (let next; (next = retryReminder(item, item.at)); item = next) gaps.push((next.at - item.at) / MIN);
  assert.deepEqual(gaps, [1, 2, 4, 8, 15, 15]);
  assert.equal(plannedAt(item), at('13:00'));
  assert.equal(remindNow(item, at('13:00')).body, '1 saat sonra · 14:00');
  assert.equal(remindNow(item, at('13:15')).body, '45 dk sonra · 14:00');
});

test('reminder: retried until a device takes it, with the time that is left; then never again', async () => {
  const t = await setup({ exams: [quiz] });
  try {
    const run = (hhmm) => runEventReminders(t.env, { scheduledTime: at(hhmm), fetchImpl: t.fetchImpl });
    await run('12:50');
    t.push.status = 503;
    await quietly(async () => {
      assert.deepEqual([(await run('12:59')).sent, t.log()], [0, []], 'the claim is given back');
      assert.equal((await run('13:00')).due, 1);
    });
    assert.equal((await run('13:01')).due, 0, 'waits two minutes now');
    // A saved change rebuilds the queue in between: the waiting reminder survives it.
    t.writeConfig(2, [quiz, { ...quiz, id: 'later', time: '18:00' }]);
    const rebuilt = await run('13:01');
    assert.deepEqual([rebuilt.rebuilt, rebuilt.due], [true, 0]);
    t.push.status = 201;
    assert.equal((await run('13:02')).sent, 1);
    assert.equal(t.push.calls.length, 3);
    assert.ok(Number(t.push.calls[2].headers.TTL) <= 58 * 60, 'gone once the quiz starts');
    assert.equal((await run('13:03')).due, 0);
    assert.equal((await run('13:30')).due, 0);
    assert.equal(t.push.calls.length, 3);
    assert.equal(JSON.parse(t.sqlite.prepare('SELECT queue FROM reminder_cache').get().queue).length, 1, 'only the 18:00 quiz is left');
  } finally {
    t.close();
  }
});

test('reminder: not repeated when one device got it; dropped when its exam is deleted', async () => {
  const t = await setup({ exams: [quiz], devices: 2 });
  try {
    const run = (hhmm) => runEventReminders(t.env, { scheduledTime: at(hhmm), fetchImpl: t.fetchImpl });
    await run('12:50');
    t.push.byDevice = { 1: 500 };
    await quietly(() => run('12:59'));
    assert.equal((await run('13:00')).due, 0);
    assert.equal(t.push.calls.length, 2);
  } finally {
    t.close();
  }
  const u = await setup({ exams: [quiz] });
  try {
    const run = (hhmm) => runEventReminders(u.env, { scheduledTime: at(hhmm), fetchImpl: u.fetchImpl });
    await run('12:50');
    u.push.status = 500;
    await quietly(() => run('12:59'));
    u.writeConfig(2, []);
    assert.equal((await run('13:00')).due, 0);
    assert.equal(u.push.calls.length, 1);
  } finally {
    u.close();
  }
});

test('reminder: a tick that dies on a database error is made up by the next one', async () => {
  const t = await setup({ exams: [quiz] });
  try {
    const run = (hhmm, env = t.env) => runEventReminders(env, { scheduledTime: at(hhmm), fetchImpl: t.fetchImpl });
    await run('12:50');
    const flaky = {
      ...t.env,
      DB: { prepare: (sql) => t.DB.prepare(sql), batch: async () => { throw new Error('D1_ERROR: internal error'); } },
    };
    await assert.rejects(run('12:59', flaky));
    assert.equal((await run('13:00')).sent, 1);
    assert.equal(t.push.calls.length, 1);
  } finally {
    t.close();
  }
});

// D5: only a missing table means "not migrated"

test('reminder gate: any other database error is reported, not taken for a missing migration', async () => {
  const t = await setup();
  try {
    const failing = (message) => ({ ...t.env, DB: { prepare: () => { throw new Error(message); } } });
    await assert.rejects(runEventReminders(failing('D1_ERROR: internal error'), { scheduledTime: at('12:59') }), /internal error/);
    const old = await runEventReminders(failing('D1_ERROR: no such table: reminder_cache'), { scheduledTime: at('12:59') });
    assert.equal(old.reason, 'not_migrated');
  } finally {
    t.close();
  }
});

// O10: digest

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const COURSES = [
  { id: 1, name: 'LINEAR ALGEBRA-S1', course_code: 'MATH103-S1' },
  { id: 2, name: 'SIGNALS AND SYSTEMS-S1', course_code: 'EE204-S1' },
];
/** `status`: answer of the assignment list per Canvas course; `all` fails every request. */
const canvasWith = (state) => (url) => {
  if (state.all) return json({}, state.all);
  if (url.pathname === '/api/v1/courses') return json(COURSES);
  const id = /courses\/(\d+)\/assignments/.exec(url.pathname)?.[1];
  return state.status?.[id] ? json({}, state.status[id]) : json([]);
};

test('digest: a failed push is tried once more an hour later, a delivered or empty one is not', async () => {
  const t = await setup({ exams: [quiz] });
  try {
    const run = (hhmm, day = '2026-12-19') => runMorningDigest(t.env, { now: new Date(at(hhmm, day)), fetchImpl: t.fetchImpl });
    t.push.status = 503;
    await quietly(() => run('07:00'));
    t.push.status = 201;
    assert.equal((await run('08:00')).sent, 1);
    assert.equal((await run('08:00')).reason, 'already_sent');
    assert.equal((await run('09:00')).reason, 'not_due');

    assert.equal((await run('07:00', '2026-12-20')).sent, 1);
    assert.equal((await run('08:00', '2026-12-20')).reason, 'already_sent');
    assert.equal((await run('07:00', '2026-12-28')).reason, 'empty');
    assert.equal((await run('08:00', '2026-12-28')).reason, 'not_due');
    // The 07:00 cron never ran at all.
    t.writeConfig(2, [{ ...quiz, start: '2026-12-31' }]);
    assert.equal((await run('08:00', '2026-12-29')).sent, 1);
  } finally {
    t.close();
  }
});

test('digest: a course Canvas did not return is mentioned; a course without assignments is not', async () => {
  const state = { status: { 2: 500 } };
  const t = await setup({ exams: [quiz], canvas: canvasWith(state) });
  try {
    const run = (hhmm, day) => runMorningDigest(t.env, { now: new Date(at(hhmm, day)), fetchImpl: t.fetchImpl });
    assert.match((await run('07:00', '2026-12-18')).body, /^⚠ Canvas'tan bazı ödevler okunamadı; liste eksik olabilir\.\n/);
    state.status = { 2: 403 };
    assert.doesNotMatch((await run('07:00', '2026-12-19')).body, /⚠/);
    // Nothing to report because Canvas was down: look again an hour later, without a push of its own.
    state.all = 502;
    t.writeConfig(2, []);
    assert.deepEqual([(await run('07:00', '2026-12-20')).reason, t.push.calls.length], ['empty', 2]);
    state.all = 0;
    t.writeConfig(3, [quiz]);
    assert.equal((await run('08:00', '2026-12-20')).sent, 1);
  } finally {
    t.close();
  }
});

test('digest text: the gap note never makes a push on its own and gives way to a lasting failure', () => {
  const base = { today: '2026-12-20', days: 7, courses: [], exams: [], assignments: [], suggestions: [], incomplete: true };
  assert.equal(buildMorningDigest({ ...base, health: { canvas: null, mail: false } }), null);
  assert.equal(buildMorningDigest({ ...base, health: { canvas: 'stale', mail: false } }).body.split('\n').length, 1);
});

// D4: the push of an urgent card outlives its request

const urgentMail = (id) => ({
  messageId: id, sender: 'Hoca <hoca@agu.edu.tr>', subject: `MATH 207 quiz ${id}`, body: `Quiz ${id} on December 23 at 14:00.`, receivedAt: at('10:00'),
});
const mailOptions = (pushEnabled = async () => true) => ({
  source: 'mail', subBudget: { key: () => 'x', limit: 0 }, pushEnabled, pushLabel: 'AGÜ', maxIndividualPushes: 3,
});

test('urgent card: a cut request or an unreachable push service is made up by the cron, once', async () => {
  const t = await setup();
  try {
    const now = at('10:00');
    const cut = mailOptions(async () => { throw new Error('request cut'); });
    await assert.rejects(ingestSuggestionItems(t.env, [urgentMail('a')], cut, now, t.fetchImpl));
    assert.equal(t.push.calls.length, 0);
    t.push.status = 500;
    await quietly(() => ingestSuggestionItems(t.env, [urgentMail('b')], mailOptions(), now, t.fetchImpl));
    assert.equal(t.log().length, 2);

    t.push.status = 201;
    t.push.calls.length = 0;
    assert.equal(await sendMissedUrgentPushes(t.env, now + 2 * MIN, t.fetchImpl), 0, 'the request may still be running');
    assert.equal(await sendMissedUrgentPushes(t.env, now + 6 * MIN, t.fetchImpl), 2);
    assert.equal(t.push.calls[0].headers.Urgency, 'high');
    assert.deepEqual(t.log(), []);
    assert.equal(await sendMissedUrgentPushes(t.env, now + 21 * MIN, t.fetchImpl), 0);

    await ingestSuggestionItems(t.env, [urgentMail('c')], mailOptions(), now, t.fetchImpl);
    assert.deepEqual([t.push.calls.length, t.log()], [3, []], 'a normal request leaves nothing behind');
  } finally {
    t.close();
  }
});

test('urgent card: no late push when it was handled, is too old, or mail pushes are off', async () => {
  const t = await setup();
  try {
    const now = at('10:00');
    const cut = mailOptions(async () => { throw new Error('request cut'); });
    const add = (id) => assert.rejects(ingestSuggestionItems(t.env, [urgentMail(id)], cut, now, t.fetchImpl));
    await add('a');
    t.sqlite.exec("UPDATE mail_suggestions SET status='dismissed'");
    assert.equal(await sendMissedUrgentPushes(t.env, now + 6 * MIN, t.fetchImpl), 0);
    await add('b');
    assert.equal(await sendMissedUrgentPushes(t.env, now + 13 * 60 * MIN, t.fetchImpl), 0);
    await add('c');
    t.sqlite.exec("INSERT INTO notification_prefs(id,mail_enabled,updated_at) VALUES('owner',0,0)");
    assert.equal(await sendMissedUrgentPushes(t.env, now + 6 * MIN, t.fetchImpl), 0);
    assert.deepEqual([t.push.calls.length, t.log()], [0, []]);
  } finally {
    t.close();
  }
});

// D6: idle minutes and the query budget

test('Canvas jobs read nothing between their minutes', async () => {
  const t = await setup({ canvas: canvasWith({}) });
  try {
    t.resetQueries();
    const now = new Date(at('10:07'));
    assert.equal((await runCanvasAnnouncementScan(t.env, { now, fetchImpl: t.fetchImpl })).reason, 'not_due');
    assert.equal((await runCanvasGradesSync(t.env, { now, fetchImpl: t.fetchImpl })).reason, 'not_due');
    assert.equal(t.metrics.queries, 0);
  } finally {
    t.close();
  }
});

test('the fullest minute (reminder, five urgent announcements, grades) stays within 50 queries', async () => {
  const anns = Array.from({ length: 5 }, (_, i) => ({
    id: i + 1, title: `Quiz ${i + 1}`, message: `<p>Quiz ${i + 1} on December ${23 + i} at 14:00.</p>`,
    posted_at: '2026-12-21T06:00:00Z', context_code: 'course_1', html_url: null, author: { display_name: 'Hoca' },
  }));
  const canvas = (url) => (url.pathname === '/api/v1/announcements' ? json(anns) : canvasWith({})(url));
  const t = await setup({ exams: [{ ...quiz, time: '11:31' }], canvas });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = t.fetchImpl;
  try {
    const ai = { run: async () => ({ response: '{}' }) };
    t.resetQueries();
    const pending = [];
    await worker.scheduled({ cron: '* * * * *', scheduledTime: at('10:30') }, { ...t.env, AI: ai }, { waitUntil: (p) => pending.push(p) });
    await Promise.all(pending);
    assert.equal(t.sqlite.prepare("SELECT COUNT(*) c FROM mail_suggestions WHERE urgency='high'").get().c, 5);
    assert.equal(t.push.calls.length, 2, 'reminder and one summary');
    // Single statements, in case D1 counts each one inside a batch.
    assert.ok(t.metrics.statements <= 50, `statements ${t.metrics.statements}`);
  } finally {
    globalThis.fetch = originalFetch;
    t.close();
  }
});

// O7: the subscription of this device

function browser({ permission = 'granted', endpoint = null, ok = true } = {}) {
  const store = new Map();
  const calls = [];
  const sub = (e) => ({ endpoint: e, toJSON: () => ({ endpoint: e, keys: {} }) });
  const state = { current: endpoint && sub(endpoint), ok };
  const manager = {
    getSubscription: async () => state.current,
    subscribe: async () => (state.current = sub('https://push/new')),
  };
  const saved = {};
  const globals = {
    window: { PushManager: class {}, Notification: class {} },
    navigator: { serviceWorker: { ready: Promise.resolve({ pushManager: manager }) } },
    Notification: { permission },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    fetch: async (path, init) => {
      calls.push([path, init?.body ? JSON.parse(init.body).endpoint : undefined]);
      return new Response(JSON.stringify({ publicKey: 'AAAA' }), { status: state.ok ? 200 : 401 });
    },
  };
  for (const [name, value] of Object.entries(globals)) {
    saved[name] = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  const restore = () => {
    for (const [name, d] of Object.entries(saved)) d ? Object.defineProperty(globalThis, name, d) : delete globalThis[name];
  };
  return { state, calls, sub, restore };
}

test('app start: reports a new subscription, stays quiet for a day, restores a lost one', async () => {
  const b = browser({ endpoint: 'https://push/old' });
  try {
    assert.equal(await renewPushSubscription({ now: 1000 }), 'synced');
    assert.equal(await renewPushSubscription({ now: 2000 }), 'fresh');
    assert.equal(b.calls.length, 1);
    b.state.current = null;
    assert.equal(await renewPushSubscription({ now: 3000 }), 'renewed');
    assert.deepEqual(b.calls.slice(1), [
      ['/api/push/config', undefined],
      ['/api/push/subscribe', 'https://push/new'],
      ['/api/push/unsubscribe', 'https://push/old'],
    ]);
    assert.equal(await renewPushSubscription({ now: 3000 + 25 * 3_600_000 }), 'synced');
  } finally {
    b.restore();
  }
});

test('app start: never subscribes when push was off, turned off here, or not permitted', async () => {
  const b = browser();
  try {
    assert.equal(await renewPushSubscription(), 'off');
    b.state.current = b.sub('https://push/old');
    b.state.ok = false;
    assert.equal(await renewPushSubscription(), 'failed');
    b.state.ok = true;
    assert.equal(await renewPushSubscription(), 'synced', 'a failed report is repeated at the next start');
    forgetPushDevice();
    b.state.current = null;
    b.calls.length = 0;
    assert.equal(await renewPushSubscription(), 'off');
    globalThis.Notification.permission = 'denied';
    assert.equal(await renewPushSubscription({ force: true }), 'off');
    assert.deepEqual(b.calls, []);
  } finally {
    b.restore();
  }
});

test('service worker: a changed subscription is reported to the server at once', async () => {
  const listeners = {};
  const calls = [];
  const sub = (endpoint) => ({ endpoint, options: { applicationServerKey: 'key' }, toJSON: () => ({ endpoint }) });
  let subscribed = 0;
  const context = vm.createContext({
    self: {
      location: new URL('https://ritim.example'),
      addEventListener: (type, fn) => (listeners[type] = fn),
      registration: { pushManager: { getSubscription: async () => null, subscribe: async () => (subscribed++, sub('new')) } },
    },
    fetch: async (path, init) => (calls.push([path, JSON.parse(init.body).endpoint]), new Response('{}')),
    URL, Promise, Set, Response,
  });
  vm.runInContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), context);
  const fire = async (event) => {
    let done;
    listeners.pushsubscriptionchange({ ...event, waitUntil: (p) => (done = p) });
    await done;
  };
  await fire({ oldSubscription: sub('old') });
  assert.deepEqual([subscribed, calls], [1, [['/api/push/subscribe', 'new'], ['/api/push/unsubscribe', 'old']]]);
  calls.length = 0;
  await fire({ newSubscription: sub('given') });
  assert.deepEqual([subscribed, calls], [1, [['/api/push/subscribe', 'given']]]);
});
