import { istanbulDate } from '../src/lib/canvas-announcements.ts';
import { buildMorningDigest, digestHealth } from '../src/lib/morning-digest.ts';
import { istanbulHour, loadDigestAssignments, readCanvasConfig, type CanvasSyncEnv } from './canvas-sync.ts';
import { readJobStatuses, recordJob } from './job-status.ts';
import { isVapidConfigured, readPrefs, sendPushToAll, ttlToday } from './push.ts';

// Morning digest push: once a day at the chosen Istanbul hour (hourly cron), with one more try an hour later when that
// run failed, plus POST /api/push/digest-test.

const HOUR_MS = 3_600_000;

export type DigestRunResult = {
  ran: boolean;
  reason?: 'disabled' | 'not_due' | 'already_sent' | 'empty' | 'push_not_configured';
  sent: number;
  title?: string;
  body?: string;
};

export async function runMorningDigest(
  env: CanvasSyncEnv,
  { now = new Date(), fetchImpl = fetch, force = false }: { now?: Date; fetchImpl?: typeof fetch; force?: boolean } = {},
): Promise<DigestRunResult> {
  if (!isVapidConfigured(env)) return { ran: false, reason: 'push_not_configured', sent: 0 };
  const prefs = await readPrefs(env);
  if (!force && !prefs.digestEnabled) return { ran: false, reason: 'disabled', sent: 0 };
  const nowMs = now.valueOf();
  // The hour after an evening digest at 23:00 is another day: no second try there.
  const secondTry = !force && prefs.digestHour < 23 && istanbulHour(now) === prefs.digestHour + 1;
  if (!force && !secondTry && istanbulHour(now) !== prefs.digestHour) return { ran: false, reason: 'not_due', sent: 0 };
  const today = istanbulDate(nowMs)!;
  const dedupeKey = `digest:${today}`;
  if (!force) {
    const already = await env.DB.prepare('SELECT 1 FROM notification_sent_log WHERE dedupe_key=?').bind(dedupeKey).first();
    if (already) return { ran: false, reason: 'already_sent', sent: 0 };
    if (secondTry) {
      const firstTryAt = Math.floor(nowMs / HOUR_MS) * HOUR_MS - HOUR_MS;
      const { digest: job } = await readJobStatuses(env.DB);
      if ((job?.lastOkAt ?? 0) >= firstTryAt) return { ran: false, reason: 'not_due', sent: 0 };
    }
  }

  const config = await readCanvasConfig(env);
  const canvas = prefs.canvasEnabled
    ? await loadDigestAssignments(env, config, prefs.digestDays, nowMs, fetchImpl)
    : { assignments: [], incomplete: false };
  const [pending, devices, jobs] = await Promise.all([
    env.DB.prepare(
      "SELECT course_id,title,start_date FROM mail_suggestions WHERE status='pending' AND urgency='high' ORDER BY received_at DESC LIMIT 20",
    ).all<{ course_id: string | null; title: string; start_date: string | null }>(),
    env.DB.prepare(
      "SELECT created_at,last_used_at FROM device_tokens WHERE (','||scopes||',') LIKE '%,mail-ingest,%'",
    ).all<{ created_at: number; last_used_at: number | null }>(),
    readJobStatuses(env.DB),
  ]);

  const digest = buildMorningDigest({
    today,
    days: prefs.digestDays,
    courses: config.courses,
    exams: config.exams,
    assignments: canvas.assignments,
    incomplete: canvas.incomplete,
    suggestions: pending.results.map((r) => ({ courseId: r.course_id, title: r.title, startDate: r.start_date })),
    health: digestHealth({
      canvasEnabled: prefs.canvasEnabled,
      canvasConfigured: Boolean(env.CANVAS_TOKEN?.trim()),
      canvasStatus: jobs.canvas ?? null,
      mailDevices: devices.results.map((d) => ({ createdAt: d.created_at, lastUsedAt: d.last_used_at })),
      now: nowMs,
    }),
  });

  if (!digest) {
    // "Nothing to do" from an unreadable Canvas is not an answer yet: leave the second try open.
    if (!force && (secondTry || !canvas.incomplete)) await recordJob(env.DB, 'digest', nowMs);
    return { ran: true, reason: 'empty', sent: 0 };
  }
  const res = await sendPushToAll(
    env,
    { ...digest, url: '/?bolum=dersler', tag: force ? 'digest-test' : dedupeKey },
    fetchImpl,
    { ttl: ttlToday(nowMs) },
  );
  if (!force && res.sent > 0) {
    await env.DB.prepare('INSERT OR IGNORE INTO notification_sent_log(dedupe_key,sent_at) VALUES(?,?)')
      .bind(dedupeKey, nowMs)
      .run();
  }
  if (!force) {
    if (res.sent > 0 || res.failed === 0) await recordJob(env.DB, 'digest', nowMs);
    else await recordJob(env.DB, 'digest', nowMs, `Push gönderilemedi (${res.failed}).`);
  }
  return { ran: true, sent: res.sent, ...digest };
}

/** POST /api/push/digest-test (session only): builds and sends today's digest now, ignoring hour and dedupe. */
export async function digestRequest(request: Request, path: string, env: CanvasSyncEnv): Promise<Response | null> {
  if (path !== '/api/push/digest-test' || request.method !== 'POST') return null;
  const headers = { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff' };
  if (!isVapidConfigured(env)) {
    return Response.json(
      { error: 'Bildirim anahtarları (VAPID) sunucuda henüz yapılandırılmadı.', code: 'push_not_configured' },
      { status: 503, headers },
    );
  }
  const result = await runMorningDigest(env, { force: true });
  return Response.json({ ok: true, ...result }, { headers });
}
