import { importRequest } from './import.ts';
import { notesRequest } from './notes.ts';
import { mediaRequest } from './media.ts';
import { MEDIA_MANIFEST_PATH, mediaManifestRequest } from './media-manifest.ts';
import { inventoryRequest } from './inventory.ts';
import { calendarFeedRequest, isCalendarFeedPath } from './calendar-feed.ts';
import { devicesRequest, quickNoteRequest, quickNoteSpacesRequest } from './devices.ts';
import { mcpRequest } from './mcp.ts';
import { IMPORT_BODY_MAX_BYTES, NOTE_BODY_MAX_BYTES } from '../src/lib/limits.ts';
import './mcp-habits.ts'; // registers habit / daily-record MCP tools
import './mcp-plan.ts'; // registers plan block list/update/delete MCP tools
import './mcp-school.ts'; // registers exam, class session, course and manual grade edit MCP tools
import './mcp-projects.ts'; // registers project and goal MCP tools
import './mcp-records.ts'; // registers note, inventory, daily entry, day and habit edit MCP tools
import './mcp-delete.ts'; // registers MCP delete_record
import './mcp-canvas.ts'; // registers read-only Canvas LMS MCP tools
import './mcp-canvas-files.ts'; // registers read-only Canvas LMS file listing & reading MCP tools
import { CANVAS_FILE_ROUTE, canvasFileRequest } from './canvas-file-link.ts'; // also registers MCP get_canvas_file_link
import './mcp-academic.ts'; // registers read-only academic status / calendar MCP tools
import './mcp-syllabus.ts'; // registers read-only course syllabus MCP tool
import './mcp-syllabus-write.ts'; // registers syllabus update/delete MCP tools
import { canvasGradesRequest, runCanvasGradesSync } from './canvas-grades.ts'; // also registers MCP get_grades
import { authenticateOAuthToken, mcpOAuthRequest } from './mcp-oauth.ts';
import { coursePhotosRequest } from './course-photos.ts';
import { pushRequest, runScheduledNotifications } from './push.ts';
import { runCanvasAnnouncementScan } from './canvas-sync.ts';
import { digestRequest, runMorningDigest } from './digest-job.ts';
import { REMINDER_CRON, runEventReminders } from './event-reminders.ts';
import { sleepSyncRequest } from './sleep-sync.ts';
import { mailIngestRequest, mailSuggestionsRequest, sendMissedUrgentPushes } from './mail-ingest.ts';
import { linkPageRequest } from './link-page.ts';
import { digest } from './crypto.ts';
import { getState, putState } from './state.ts';
import { readBody, reply } from './http.ts';
import { clientErrorRequest, logCronFailure, logRequestError } from './diagnostics.ts';

export interface Env {
  DB: D1Database;
  MEDIA?: R2Bucket;
  AI?: Ai;
  ASSETS: Fetcher;
  LOGIN_KEY_HASH: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  CANVAS_TOKEN?: string;
  CANVAS_BASE_URL?: string;
  /** Comma-separated course codes or names whose grades and notifications are skipped (e.g. a dropped course). */
  CANVAS_IGNORED_COURSES?: string;
}
const COOKIE = 'ritim_session';
const HOURLY_CRON = '0 * * * *';
const LEGACY_CANVAS_CRON = '30 * * * *';

/** Canvas cron (every 15 minutes): grade checks every tick; announcements stay on :30; failures are isolated. */
async function runCanvasCronJobs(env: Env, scheduledAt: Date): Promise<void> {
  try {
    await runCanvasAnnouncementScan(env, { now: scheduledAt });
  } catch (error) {
    logCronFailure('canvas scan', error);
  }
  try {
    await runCanvasGradesSync(env, { now: scheduledAt });
  } catch (error) {
    logCronFailure('grades', error);
  }
}

/**
 * Per-minute cron: event reminders, then the Canvas jobs (self-gated to quarter-hours / :30). They share one
 * invocation budget, so the time-critical reminders finish first and a failure there never skips Canvas.
 */
async function runMinuteJobs(env: Env, scheduledAt: Date): Promise<void> {
  try {
    await runEventReminders(env, { scheduledTime: scheduledAt.valueOf() });
  } catch (error) {
    logCronFailure('event reminders', error);
  }
  // Between the Canvas quarter-hours, so the two never share one invocation's query budget.
  if (scheduledAt.getUTCMinutes() % 15 === 5) {
    try {
      await sendMissedUrgentPushes(env, scheduledAt.valueOf());
    } catch (error) {
      logCronFailure('urgent pushes', error);
    }
  }
  await runCanvasCronJobs(env, scheduledAt);
}

/** Hourly cron (`0 * * * *`): reading / exam pushes, then the morning digest; one failing does not skip the other. */
async function runHourlyJobs(env: Env): Promise<void> {
  try {
    await runScheduledNotifications(env);
  } catch (error) {
    logCronFailure('notifications', error);
  }
  try {
    await runMorningDigest(env);
  } catch (error) {
    logCronFailure('digest', error);
  }
}
const DAY = 86400000;
function equal(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function cookie(request: Request) {
  return (
    request.headers
      .get('cookie')
      ?.split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith(COOKIE + '='))
      ?.slice(COOKIE.length + 1) ?? ''
  );
}
function cookieHeader(request: Request, token: string, age: number) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}`;
}
async function signedIn(request: Request, env: Env) {
  const token = cookie(request);
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  const row = await env.DB.prepare(
    'SELECT expires_at FROM sessions WHERE token_hash=?',
  )
    .bind(await digest(token))
    .first<{ expires_at: number }>();
  return !!row && row.expires_at > Date.now();
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    let path = '';
    try {
      const url = new URL(request.url);
      path = url.pathname;
      if (path === '/mcp') {
        return await mcpRequest(request, env, authenticateOAuthToken);
      }
      if (path.startsWith('/.well-known/oauth-') || path.startsWith('/oauth/')) {
        const oauthRes = await mcpOAuthRequest(request, path, env, () => signedIn(request, env));
        if (oauthRes) return oauthRes;
      }
      if (path === '/api/sleep-sync') {
        return await sleepSyncRequest(request, env);
      }
      if (path === '/api/mail-ingest') {
        return await mailIngestRequest(request, env);
      }
      if (isCalendarFeedPath(path)) {
        const feedPath = path;
        path = '/api/calendar'; // the address holds the key, so an error log must not repeat it
        return await calendarFeedRequest(request, feedPath, env);
      }
      if (path.startsWith(CANVAS_FILE_ROUTE)) {
        const linkPath = path;
        path = '/api/canvas-file'; // the address holds the signature, so an error log must not repeat it
        return await canvasFileRequest(request, linkPath, env);
      }
      if (!path.startsWith('/api/')) return await env.ASSETS.fetch(request);
      if (
        request.method !== 'GET' &&
        request.headers.get('origin') !== url.origin
      )
        return reply({ error: 'İsteğin kaynağı doğrulanamadı.', code: 'origin_mismatch' }, 403);
      if (path === '/api/login' && request.method === 'POST') {
        if (!/^[a-f0-9]{64}$/.test(env.LOGIN_KEY_HASH ?? ''))
          return reply({ error: 'Giriş henüz yapılandırılmadı.', code: 'login_not_configured' }, 503);
        const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
        const bucket = await digest(
          ip + ':' + Math.floor(Date.now() / (15 * 60000)),
        );
        const attempt = await env.DB.prepare(
          'INSERT INTO login_attempts(bucket,attempts,expires_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts',
        )
          .bind(bucket, Date.now() + 30 * 60000)
          .first<{ attempts: number }>();
        if ((attempt?.attempts ?? 99) > 10)
          return reply(
            {
              error: 'Çok sayıda deneme yapıldı. 15 dakika sonra tekrar dene.',
              code: 'too_many_attempts',
            },
            429,
            {
              'Retry-After': '900',
            },
          );
        const raw = await readBody(request, 1000);
        if (!raw || typeof raw !== 'object' || Array.isArray(raw))
          return reply({ error: 'İstek biçimini kontrol et.', code: 'invalid_request' }, 400);
        const data = raw as { key?: unknown };
        const key = typeof data.key === 'string' ? data.key.trim() : '';
        if (
          key.length < 32 ||
          key.length > 200 ||
          !equal(await digest(key), env.LOGIN_KEY_HASH)
        )
          return reply({ error: 'Giriş anahtarını kontrol et.', code: 'invalid_key' }, 401);
        const token = Array.from(crypto.getRandomValues(new Uint8Array(32)))
          .map((v) => v.toString(16).padStart(2, '0'))
          .join('');
        await env.DB.batch([
          env.DB.prepare('DELETE FROM sessions WHERE expires_at<?').bind(
            Date.now(),
          ),
          env.DB.prepare(
            'DELETE FROM login_attempts WHERE expires_at<? OR bucket=?',
          ).bind(Date.now(), bucket),
          env.DB.prepare(
            'INSERT INTO sessions(token_hash,expires_at) VALUES(?,?)',
          ).bind(await digest(token), Date.now() + 30 * DAY),
        ]);
        return reply({ ok: true }, 200, {
          'Set-Cookie': cookieHeader(request, token, 30 * 86400),
        });
      }
      if (path === '/api/logout' && request.method === 'POST') {
        const token = cookie(request);
        if (token)
          await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?')
            .bind(await digest(token))
            .run();
        return reply({ ok: true }, 200, {
          'Set-Cookie': cookieHeader(request, '', 0),
          'Clear-Site-Data': '"cache"',
        });
      }
      // §10: Masaüstü yardımcısı oturum çerezi değil, yalnızca hızlı not cihaz anahtarıyla gelir.
      if (path === '/api/quick-notes/spaces' && request.method === 'GET') {
        const { status, ...data } = await quickNoteSpacesRequest(request, env);
        return reply(
          data,
          status,
          status === 429 && data.code === 'too_many_attempts' ? { 'Retry-After': '900' } : {},
        );
      }
      if (path === '/api/quick-notes' && request.method === 'POST') {
        const { status, ...data } = await quickNoteRequest(request, env);
        return reply(
          data,
          status,
          status === 429 && data.code === 'too_many_attempts' ? { 'Retry-After': '900' } : {},
        );
      }
      if (!(await signedIn(request, env)))
        return reply(
          {
            error: 'Oturumun sona erdi. Giriş anahtarınla tekrar giriş yap.',
            code: 'session_expired',
          },
          401,
        );
      if (path === '/api/session' && request.method === 'GET')
        return reply({ ok: true });
      if (path.startsWith('/api/import/') && request.method === 'POST') {
        const result = await importRequest(
          path,
          await readBody(request, path.endsWith('/notes') ? NOTE_BODY_MAX_BYTES : IMPORT_BODY_MAX_BYTES),
          env.DB,
          env.MEDIA,
        );
        const { status, ...data } = result;
        return reply(data, status);
      }
      // Yalnız oturum çereziyle (cihaz anahtarı kabul edilmez): kişisel medya listesinin tamamını döndürür.
      if (path === MEDIA_MANIFEST_PATH) {
        const response = await mediaManifestRequest(request, env);
        if (response) return response;
      }
      if (path.startsWith('/api/media/')) {
        const response = await mediaRequest(request, path, env);
        if (response) return response;
      }
      if (path === '/api/course-photos' || path.startsWith('/api/course-photos/')) {
        const response = await coursePhotosRequest(request, path, env);
        if (response) return response;
      }
      // Grades tab: live, read-only Canvas grade items (session cookie only; the token never leaves the Worker).
      if (path === '/api/canvas/grades') {
        const response = await canvasGradesRequest(request, env);
        if (response) return response;
      }
      if (path.startsWith('/api/push/')) {
        const response = (await digestRequest(request, path, env)) ?? (await pushRequest(request, path, env));
        if (response) return response;
      }
      if (path === '/api/mail-suggestions' || path.startsWith('/api/mail-suggestions/')) {
        const response = await mailSuggestionsRequest(request, path, env);
        if (response) return response;
      }
      if (path === '/api/notes' || path.startsWith('/api/notes/')) {
        const result = await notesRequest(request, path, env);
        if (result) {
          const { status, ...data } = result;
          return reply(data, status);
        }
      }
      if (path === '/api/devices' || path.startsWith('/api/devices/')) {
        const result = await devicesRequest(request, path, env);
        if (result) {
          const { status, ...data } = result;
          return reply(data, status);
        }
      }
      if (path === '/api/inventory' || path.startsWith('/api/inventory/')) {
        const result = await inventoryRequest(request, path, env);
        if (result) {
          const { status, ...data } = result;
          return reply(data, status);
        }
      }
      if (path === '/api/link-page') {
        const result = await linkPageRequest(request);
        if (result instanceof Response) return result;
        const { status, ...data } = result;
        return reply(data, status);
      }
      if (path === '/api/state' && request.method === 'GET') return await getState(request, env);
      if (path === '/api/state' && request.method === 'PUT') return await putState(request, env);
      if (path === '/api/client-errors' && request.method === 'POST') return await clientErrorRequest(request, env);
      return reply({ error: 'Bu işlem bulunamadı.', code: 'not_found' }, 404);
    } catch (error) {
      if (error instanceof SyntaxError)
        return reply({ error: 'İstek biçimini kontrol et.', code: 'invalid_request' }, 400);
      if (error instanceof Error && error.message === 'İstek çok büyük.')
        return reply({ error: error.message, code: 'too_large' }, 413);
      const requestId = crypto.randomUUID();
      logRequestError(requestId, request.method, path, error);
      return reply(
        {
          error: 'İşlem tamamlanamadı. Bağlantını kontrol edip yeniden dene.',
          code: 'server_unavailable',
          requestId,
        },
        503,
      );
    }
  },
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const scheduledAt = new Date(controller.scheduledTime);
    if (controller.cron === REMINDER_CRON) {
      ctx.waitUntil(runMinuteJobs(env, scheduledAt));
    } else if (controller.cron === HOURLY_CRON) {
      ctx.waitUntil(runHourlyJobs(env));
    } else if (controller.cron !== LEGACY_CANVAS_CRON) {
      console.warn('cron: unrecognized schedule', controller.cron);
    }
  },
};
