import { activeTerm, resolveCourses } from '../src/lib/academics.ts';
import {
  buildReminderQueue,
  collectReminderEvents,
  combineReminders,
  plannedAt,
  remindNow,
  retryReminder,
  type ReminderItem,
} from '../src/lib/event-reminders.ts';
import { istanbulDateOf } from '../src/lib/istanbul.ts';
import { leftCourseFilter } from '../src/lib/course-filter.ts';
import type { CanvasGradesPayload } from '../src/lib/grades.ts';
import { shiftDate, type TrackerState } from '../src/lib/model.ts';
import { isMissingSchema, logCronFailure } from './diagnostics.ts';
import { readEventReminderPrefs, sendPushToAll, ttlUntil, type PushEnv } from './push.ts';

// Per-minute cron (`* * * * *`): sends timed event reminders. The normal minute is ONE D1 statement over four
// primary-key rows; the queue is rebuilt (config parsed) only when its inputs change or its horizon runs short.

export interface RemindersEnv extends PushEnv {
  CANVAS_IGNORED_COURSES?: string;
}

export const REMINDER_CRON = '* * * * *';
const MINUTE_MS = 60_000;
const HORIZON_MS = 48 * 3_600_000;
/** Rebuild once less than this much of the horizon is left, so lectures and day-before reminders roll forward. */
const REFRESH_MS = 24 * 3_600_000;

export type ReminderRunResult = {
  rebuilt: boolean;
  due: number;
  sent: number;
  reason?: 'push_not_configured' | 'not_migrated';
};

type GateRow = {
  rev: number | null;
  canvas_at: number | null;
  prefs_at: number | null;
  source: string | null;
  horizon_end: number | null;
  next_at: number | null;
  queue: string | null;
};

const vapidReady = (env: PushEnv) =>
  Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_PUBLIC_KEY.length > 40 && env.VAPID_PRIVATE_KEY.length > 20);

const byTime = (a: ReminderItem, b: ReminderItem) => a.at - b.at || a.key.localeCompare(b.key);

function parseQueue(raw: string | null | undefined): ReminderItem[] {
  try {
    return raw ? (JSON.parse(raw) as ReminderItem[]) : [];
  } catch {
    return [];
  }
}

/** `unsent`: reminders whose time has come but which did not go out yet; kept while their event still exists. */
async function rebuildQueue(
  env: RemindersEnv,
  source: string,
  nowMs: number,
  unsent: readonly ReminderItem[],
): Promise<ReminderItem[]> {
  const prefs = await readEventReminderPrefs(env.DB);
  const horizonEnd = nowMs + HORIZON_MS;
  let queue: ReminderItem[] = [];
  if (prefs.enabled) {
    const meta = await env.DB.prepare("SELECT config FROM tracker_meta WHERE id='owner'").first<{ config: string }>();
    let config: Partial<TrackerState> = {};
    try {
      config = meta ? (JSON.parse(meta.config) as Partial<TrackerState>) : {};
    } catch {
      config = {};
    }
    let canvasCourses: CanvasGradesPayload['courses'] = [];
    if (prefs.assignment.enabled) {
      const cache = await env.DB.prepare("SELECT payload FROM canvas_grades_cache WHERE id='owner'").first<{ payload: string }>();
      try {
        const parsed = cache ? (JSON.parse(cache.payload) as CanvasGradesPayload) : null;
        const isLeft = leftCourseFilter(env.CANVAS_IGNORED_COURSES, config.academic?.courses);
        canvasCourses = (Array.isArray(parsed?.courses) ? parsed.courses : []).filter((c) => !isLeft(c));
      } catch {
        canvasCourses = [];
      }
    }
    // Events up to one day past the horizon: an "evening before" reminder fires the day before its event.
    const from = istanbulDateOf(nowMs);
    const events = collectReminderEvents(
      {
        courses: resolveCourses(config),
        exams: config.exams ?? [],
        scheduleSlots: config.scheduleSlots,
        scheduleWeekSkips: config.scheduleWeekSkips,
        academicCalendar: config.academicCalendar,
        term: activeTerm(config),
        canvasCourses,
      },
      prefs,
      from,
      shiftDate(istanbulDateOf(horizonEnd), 1),
    );
    const waiting = new Map(unsent.map((i) => [i.key, i]));
    const since = Math.min(nowMs, ...unsent.map((i) => plannedAt(i) - 1));
    queue = buildReminderQueue(events, prefs, since, horizonEnd)
      .filter((i) => i.at > nowMs || waiting.has(i.key))
      .map((i) => {
        const old = waiting.get(i.key);
        return old ? { ...i, at: old.at, ...(old.tries ? { tries: old.tries } : {}) } : i;
      })
      .sort(byTime);
  }
  await env.DB.prepare(
    `INSERT INTO reminder_cache(id,source,built_at,horizon_end,next_at,queue) VALUES('owner',?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET source=excluded.source,built_at=excluded.built_at,horizon_end=excluded.horizon_end,
       next_at=excluded.next_at,queue=excluded.queue`,
  )
    .bind(source, nowMs, horizonEnd, queue[0]?.at ?? null, JSON.stringify(queue))
    .run();
  return queue;
}

/**
 * One cron tick. `scheduledTime` is the cron's own minute (not Date.now()), so a slow start never shifts the
 * window: reminders due in (T, T+60 s] go out now, i.e. at most one minute early. One that reached no device, or whose
 * tick failed, is sent late while its text still holds (`until`).
 */
export async function runEventReminders(
  env: RemindersEnv,
  { scheduledTime = Date.now(), fetchImpl = fetch }: { scheduledTime?: number; fetchImpl?: typeof fetch } = {},
): Promise<ReminderRunResult> {
  if (!vapidReady(env)) return { rebuilt: false, due: 0, sent: 0, reason: 'push_not_configured' };
  const tick = Math.floor(scheduledTime / MINUTE_MS) * MINUTE_MS;
  const windowEnd = tick + MINUTE_MS;

  let gate: GateRow | null;
  try {
    gate = await env.DB.prepare(
      `SELECT (SELECT revision FROM tracker_meta WHERE id='owner') AS rev,
              (SELECT fetched_at FROM canvas_grades_cache WHERE id='owner') AS canvas_at,
              (SELECT updated_at FROM notification_prefs WHERE id='owner') AS prefs_at,
              c.source, c.horizon_end, c.next_at,
              CASE WHEN c.next_at <= ? OR c.queue LIKE '%"tries":%' THEN c.queue END AS queue
       FROM (SELECT 1) LEFT JOIN reminder_cache c ON c.id='owner'`,
    )
      .bind(windowEnd)
      .first<GateRow>();
  } catch (cause) {
    // Migration 0015 not applied yet: stay silent, the other crons are unaffected. Anything else must reach the log.
    if (!isMissingSchema(cause)) throw cause;
    return { rebuilt: false, due: 0, sent: 0, reason: 'not_migrated' };
  }

  // The leading number is the queue format: raising it rebuilds the stored queue after a deploy.
  const source = `2:${gate?.rev ?? 0}:${gate?.canvas_at ?? 0}:${gate?.prefs_at ?? 0}`;
  let rebuilt = false;
  let queue: ReminderItem[] | null = null;
  let storedNext = gate?.next_at ?? null;
  if (gate?.source !== source || (gate.horizon_end ?? 0) - tick < REFRESH_MS) {
    const unsent = parseQueue(gate?.queue).filter((i) => i.until !== undefined && i.until > windowEnd && (i.tries || i.at <= tick));
    queue = await rebuildQueue(env, source, tick, unsent);
    storedNext = queue[0]?.at ?? null;
    rebuilt = true;
  } else if (gate.queue) {
    queue = parseQueue(gate.queue);
  }
  if (!queue || storedNext === null || storedNext > windowEnd) return { rebuilt, due: 0, sent: 0 };

  const due = queue.filter((i) => i.at <= windowEnd && (i.until === undefined ? i.at > tick : i.until > windowEnd));
  let sent = 0;
  let retry: ReminderItem[] = [];
  const release: D1PreparedStatement[] = [];
  if (due.length) {
    // Claim before sending: a retried or overlapping tick can never push the same reminder twice.
    const claims = await env.DB.batch(
      due.map((i) =>
        env.DB.prepare('INSERT OR IGNORE INTO notification_sent_log(dedupe_key,sent_at) VALUES(?,?)').bind(i.key, tick),
      ),
    );
    const fresh = due.filter((_, n) => (claims[n]?.meta?.changes ?? 0) > 0);
    const push = combineReminders(fresh.map((i) => remindNow(i, windowEnd)));
    if (push) {
      const until = Math.min(...fresh.map((i) => i.until ?? windowEnd + 60 * MINUTE_MS));
      const res = await sendPushToAll(env, { ...push, url: '/?bolum=dersler', tag: fresh[0].key }, fetchImpl, {
        ttl: ttlUntil(until, tick),
        urgent: true,
      }).catch((cause: unknown) => {
        logCronFailure('reminder push', cause);
        return { sent: 0, failed: 1 };
      });
      sent = res.sent;
      // It reached no device: give the claims back and try again. With one device reached, a retry would repeat it there.
      if (sent === 0 && res.failed > 0) {
        retry = fresh.flatMap((i) => retryReminder(i, windowEnd) ?? []);
        release.push(
          ...retry.map((i) => env.DB.prepare('DELETE FROM notification_sent_log WHERE dedupe_key=?').bind(i.key)),
        );
      }
    }
  }
  // Move the gate past this window so the next ticks skip the queue JSON again; what is done leaves the queue.
  const rest = [...queue.filter((i) => i.at > windowEnd), ...retry].sort(byTime);
  await env.DB.batch([
    ...release,
    env.DB.prepare("UPDATE reminder_cache SET next_at=?,queue=? WHERE id='owner'").bind(rest[0]?.at ?? null, JSON.stringify(rest)),
  ]);
  return { rebuilt, due: due.length, sent };
}
