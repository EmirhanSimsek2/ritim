import test from 'node:test';
import assert from 'node:assert/strict';
import { toBase64Url } from '../worker/web-push-crypto.ts';
import { runEventReminders } from '../worker/event-reminders.ts';
import { runScheduledNotifications } from '../worker/push.ts';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { initialState } from '../src/lib/model.ts';
import { DEFAULT_EVENT_REMINDERS } from '../src/lib/event-reminders.ts';
import { istanbulMs } from '../src/lib/istanbul.ts';

const ORIGIN = 'https://ritim.test';

async function p256Pair() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKey: toBase64Url(pubRaw), privateKey: jwk.d };
}

async function setup(exams) {
  const db = sqliteD1();
  const vapid = await p256Pair();
  const ua = await p256Pair();
  const key = 'r'.repeat(40);
  const env = {
    DB: db.DB,
    LOGIN_KEY_HASH: await digest(key),
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_KEY: vapid.privateKey,
    VAPID_SUBJECT: 'mailto:test@ritim.local',
    ASSETS: { fetch: async () => new Response('ok') },
  };
  await writeConfig(db.DB, 1, exams);
  await db.DB.prepare(
    'INSERT INTO push_subscriptions(id,endpoint,p256dh,auth,user_agent,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',
  )
    .bind('s1', 'https://fcm.googleapis.com/fcm/send/ok', ua.publicKey, toBase64Url(crypto.getRandomValues(new Uint8Array(16))), '', 1, 1)
    .run();
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    return new Response(null, { status: 201 });
  };
  return { ...db, env, key, calls, fetchImpl };
}

async function writeConfig(DB, revision, exams) {
  const st = initialState();
  st.exams = exams;
  const { entries: _e, days: _d, habitDays: _h, ...cfg } = st;
  await DB.prepare("INSERT OR REPLACE INTO tracker_meta(id,revision,config) VALUES('owner',?,?)")
    .bind(revision, JSON.stringify(cfg))
    .run();
}

const quiz = { id: 'q3', course: 'la', label: 'Quiz 3', start: '2026-12-21', end: '', note: '', source: 'x', time: '14:00' };
const at = (hhmm) => istanbulMs('2026-12-21', hhmm);

async function login(env, key) {
  const res = await worker.fetch(
    new Request(`${ORIGIN}/api/login`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    }),
    env,
  );
  return res.headers.get('set-cookie').split(';')[0];
}

test('per-minute run: one D1 query on idle ticks, sends at most 1 minute early, never late, never twice', async () => {
  const t = await setup([quiz]);
  try {
    const run = async (hhmm) => {
      t.resetQueries();
      const res = await runEventReminders(t.env, { scheduledTime: at(hhmm) + 4_000, fetchImpl: t.fetchImpl });
      return { ...res, queries: t.metrics.queries };
    };
    // First tick builds the cache (gate + prefs + config + Canvas cache + write).
    const first = await run('12:57');
    assert.equal(first.rebuilt, true);
    assert.equal(first.due, 0);
    assert.ok(first.queries <= 5, `rebuild used ${first.queries} queries`);
    const cache = await t.DB.prepare("SELECT next_at FROM reminder_cache WHERE id='owner'").first();
    assert.equal(cache.next_at, at('13:00'), 'the 1 h reminder is next (the evening one is in the past)');

    // Idle tick: a single statement, no queue JSON read.
    assert.deepEqual(await run('12:58'), { rebuilt: false, due: 0, sent: 0, queries: 1 });

    // 12:59 tick covers (12:59, 13:00]: the 13:00 reminder leaves 1 minute early.
    const due = await run('12:59');
    assert.equal(due.due, 1);
    assert.equal(due.sent, 1);
    assert.deepEqual(t.calls, ['https://fcm.googleapis.com/fcm/send/ok']);
    const logged = await t.DB.prepare('SELECT dedupe_key FROM notification_sent_log').all();
    assert.deepEqual(logged.results.map((r) => r.dedupe_key), [`remind:exam:q3:${at('13:00')}`]);

    // Retried tick and the 13:00 tick: nothing more (not late, not twice) and back to one query.
    assert.equal((await run('12:59')).sent, 0);
    assert.deepEqual(await run('13:00'), { rebuilt: false, due: 0, sent: 0, queries: 1 });
    assert.equal(t.calls.length, 1);

    // Even if the gate is forced open again, the claim in notification_sent_log blocks a duplicate push.
    await t.DB.prepare("UPDATE reminder_cache SET next_at=? WHERE id='owner'").bind(at('13:00')).run();
    assert.equal((await run('12:59')).sent, 0);
    assert.equal(t.calls.length, 1);

    // A config change (new revision) rebuilds the queue on the next tick.
    await writeConfig(t.DB, 2, [quiz, { ...quiz, id: 'hw', label: 'Ödev 5', time: '15:00' }]);
    const rebuilt = await run('13:01');
    assert.equal(rebuilt.rebuilt, true);
    assert.equal((await t.DB.prepare("SELECT next_at FROM reminder_cache WHERE id='owner'").first()).next_at, at('14:00'));
    const second = await run('13:59');
    assert.equal(second.sent, 1);
    assert.equal(t.calls.length, 2);
  } finally {
    t.close();
  }
});

test('several reminders in the same minute go out as one push per device', async () => {
  const t = await setup([quiz, { ...quiz, id: 'q4', course: 'ss', label: 'Quiz 4' }]);
  try {
    await runEventReminders(t.env, { scheduledTime: at('12:50'), fetchImpl: t.fetchImpl });
    const res = await runEventReminders(t.env, { scheduledTime: at('12:59'), fetchImpl: t.fetchImpl });
    assert.equal(res.due, 2);
    assert.equal(t.calls.length, 1);
  } finally {
    t.close();
  }
});

test('prefs API stores event reminders, rejects bad input and the change triggers a rebuild', async () => {
  const t = await setup([quiz]);
  try {
    const cookie = await login(t.env, t.key);
    const put = (body) =>
      worker.fetch(
        new Request(`${ORIGIN}/api/push/prefs`, {
          method: 'PUT',
          headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
        t.env,
      );
    const config = async () =>
      (await (await worker.fetch(new Request(`${ORIGIN}/api/push/config`, { headers: { origin: ORIGIN, cookie } }), t.env)).json()).prefs;

    assert.deepEqual((await config()).eventReminders, DEFAULT_EVENT_REMINDERS);
    await runEventReminders(t.env, { scheduledTime: at('12:00'), fetchImpl: t.fetchImpl });

    const next = { ...DEFAULT_EVENT_REMINDERS, exam: { enabled: true, offsets: ['15m'] } };
    const ok = await put({ eventReminders: next });
    assert.equal(ok.status, 200);
    assert.deepEqual((await ok.json()).prefs.eventReminders, next);
    assert.deepEqual((await config()).eventReminders, next);
    // Other prefs are untouched by a reminders-only save.
    assert.equal((await config()).readingHour, 21);

    const bad = await put({ eventReminders: { ...next, eveningHour: 3 } });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).code, 'invalid_reminders');

    const res = await runEventReminders(t.env, { scheduledTime: at('12:01'), fetchImpl: t.fetchImpl });
    assert.equal(res.rebuilt, true);
    assert.equal((await t.DB.prepare("SELECT next_at FROM reminder_cache WHERE id='owner'").first()).next_at, at('13:45'));
  } finally {
    t.close();
  }
});

test('master switch off: empty queue without reading the config', async () => {
  const t = await setup([quiz]);
  try {
    await t.DB.prepare("INSERT INTO notification_prefs(id,updated_at,event_reminders) VALUES('owner',1,?)")
      .bind(JSON.stringify({ ...DEFAULT_EVENT_REMINDERS, enabled: false }))
      .run();
    t.resetQueries();
    const res = await runEventReminders(t.env, { scheduledTime: at('12:59'), fetchImpl: t.fetchImpl });
    assert.deepEqual(res, { rebuilt: true, due: 0, sent: 0 });
    assert.equal(t.metrics.queries, 3, 'gate + prefs + cache write');
    assert.equal((await t.DB.prepare("SELECT queue FROM reminder_cache WHERE id='owner'").first()).queue, '[]');
  } finally {
    t.close();
  }
});

test('before migration 0015: reminders stay silent and the other pushes and prefs keep working', async () => {
  const t = await setup([quiz]);
  try {
    t.sqlite.exec('DROP TABLE reminder_cache; ALTER TABLE notification_prefs DROP COLUMN event_reminders;');
    const res = await runEventReminders(t.env, { scheduledTime: at('12:59'), fetchImpl: t.fetchImpl });
    assert.equal(res.reason, 'not_migrated');
    await runScheduledNotifications(t.env, { now: new Date(at('12:00')), fetchImpl: t.fetchImpl });

    const cookie = await login(t.env, t.key);
    const cfg = await worker.fetch(new Request(`${ORIGIN}/api/push/config`, { headers: { origin: ORIGIN, cookie } }), t.env);
    assert.equal(cfg.status, 200);
    assert.deepEqual((await cfg.json()).prefs.eventReminders, DEFAULT_EVENT_REMINDERS);
    const put = (body) =>
      worker.fetch(
        new Request(`${ORIGIN}/api/push/prefs`, {
          method: 'PUT',
          headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
        t.env,
      );
    assert.equal((await put({ readingHour: 22 })).status, 200);
    const blocked = await put({ eventReminders: DEFAULT_EVENT_REMINDERS });
    assert.equal(blocked.status, 503);
    assert.equal((await blocked.json()).code, 'not_migrated');
  } finally {
    t.close();
  }
});

test('scheduled(): the per-minute cron runs only reminders; the hourly cron does not touch them', async () => {
  const t = await setup([quiz]);
  try {
    const waits = [];
    const ctx = { waitUntil: (p) => waits.push(p) };
    await worker.scheduled({ cron: '0 * * * *', scheduledTime: at('12:00') }, t.env, ctx);
    await Promise.all(waits);
    assert.equal(await t.DB.prepare('SELECT 1 FROM reminder_cache').first(), null);

    await worker.scheduled({ cron: '* * * * *', scheduledTime: at('12:01') }, t.env, ctx);
    await Promise.all(waits);
    assert.ok(await t.DB.prepare("SELECT 1 FROM reminder_cache WHERE id='owner'").first());
  } finally {
    t.close();
  }
});
