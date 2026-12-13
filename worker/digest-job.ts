import { istanbulDate } from '../src/lib/canvas-announcements.ts';
import { buildMorningDigest, digestHealth } from '../src/lib/morning-digest.ts';
import { istanbulHour, loadDigestAssignments, readCanvasConfig, type CanvasSyncEnv } from './canvas-sync.ts';
import { readJobStatuses, recordJob } from './job-status.ts';
import { readPrefs, sendPushToAll } from './push.ts';

// Morning digest push: once a day at the chosen Istanbul hour (hourly cron), plus POST /api/push/digest-test.

export type DigestRunResult = {
  ran: boolean;
  reason?: 'disabled' | 'not_due' | 'already_sent' | 'empty' | 'push_not_configured';
  sent: number;
  title?: string;
  body?: string;
};

const vapidReady = (env: CanvasSyncEnv) =>
  Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_PUBLIC_KEY.length > 40 && env.VAPID_PRIVATE_KEY.length > 20);

export async function runMorningDigest(
  env: CanvasSyncEnv,
  { now = new Date(), fetchImpl = fetch, force = false }: { now?: Date; fetchImpl?: typeof fetch; force?: boolean } = {},
): Promise<DigestRunResult> {
  if (!vapidReady(env)) return { ran: false, reason: 'push_not_configured', sent: 0 };
  const prefs = await readPrefs(env);
  if (!force && !prefs.digestEnabled) return { ran: false, reason: 'disabled', sent: 0 };
  if (!force && istanbulHour(now) !== prefs.digestHour) return { ran: false, reason: 'not_due', sent: 0 };

  const nowMs = now.valueOf();
  const today = istanbulDate(nowMs)!;
  const dedupeKey = `digest:${today}`;
  if (!force) {
    const already = await env.DB.prepare('SELECT 1 FROM notification_sent_log WHERE dedupe_key=?').bind(dedupeKey).first();
    if (already) return { ran: false, reason: 'already_sent', sent: 0 };
  }

  const config = await readCanvasConfig(env.DB);
  const canvas = prefs.canvasEnabled
    ? await loadDigestAssignments(env, config, prefs.digestDays, nowMs, fetchImpl)
    : { assignments: [] };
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
    if (!force) await recordJob(env.DB, 'digest', nowMs);
    return { ran: true, reason: 'empty', sent: 0 };
  }
  const res = await sendPushToAll(
    env,
    { ...digest, url: '/?bolum=dersler', tag: force ? 'digest-test' : dedupeKey },
    fetchImpl,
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
  if (!vapidReady(env)) {
    return Response.json(
      { error: 'Bildirim anahtarları (VAPID) sunucuda henüz yapılandırılmadı.', code: 'push_not_configured' },
      { status: 503, headers },
    );
  }
  const result = await runMorningDigest(env, { force: true });
  return Response.json({ ok: true, ...result }, { headers });
}
