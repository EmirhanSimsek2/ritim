import {
  getSleepError,
  initialState,
  today,
  daySchema,
} from '../src/lib/model.ts';
import { patchSchema } from '../src/lib/patch.ts';
import { importRequest } from './import.ts';
import { notesRequest } from './notes.ts';
import { mediaRequest } from './media.ts';
import { MEDIA_MANIFEST_PATH, mediaManifestRequest } from './media-manifest.ts';
import { inventoryRequest } from './inventory.ts';
import { devicesRequest, quickNoteRequest, quickNoteSpacesRequest } from './devices.ts';
import { mcpRequest } from './mcp.ts';
import { ensureBlockIds } from '../src/lib/timeline.ts';
import { IMPORT_BODY_MAX_BYTES, NOTE_BODY_MAX_BYTES, STATE_BODY_MAX_BYTES } from '../src/lib/limits.ts';
import './mcp-habits.ts'; // registers habit / daily-record MCP tools
import './mcp-plan.ts'; // registers plan block list/update/delete MCP tools
import './mcp-canvas.ts'; // registers read-only Canvas LMS MCP tools
import './mcp-canvas-files.ts'; // registers read-only Canvas LMS file listing & reading MCP tools
import './mcp-academic.ts'; // registers read-only academic status / calendar MCP tools
import './mcp-syllabus.ts'; // registers read-only course syllabus MCP tool
import './mcp-syllabus-write.ts'; // registers syllabus update/delete MCP tools
import { canvasGradesRequest, runCanvasGradesSync } from './canvas-grades.ts'; // also registers MCP get_grades
import { authenticateOAuthToken, mcpOAuthRequest } from './mcp-oauth.ts';
import { coursePhotosRequest } from './course-photos.ts';
import { pushRequest, runScheduledNotifications } from './push.ts';
import { CANVAS_SCAN_CRON, runCanvasAnnouncementScan } from './canvas-sync.ts';
import { digestRequest, runMorningDigest } from './digest-job.ts';
import { REMINDER_CRON, runEventReminders } from './event-reminders.ts';
import { sleepSyncRequest } from './sleep-sync.ts';
import { mailIngestRequest, mailSuggestionsRequest } from './mail-ingest.ts';
import { linkPageRequest } from './link-page.ts';
import { digest } from './crypto.ts';
import { protectGoalHistory } from '../src/lib/goals.ts';
import { hasFutureCompletion } from '../src/lib/milestone-goals.ts';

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
}
const COOKIE = 'ritim_session';
const HOURLY_CRON = '0 * * * *';
const LEGACY_CANVAS_CRON = '30 * * * *';

/** Canvas cron (every 15 minutes): grade checks every tick; announcements stay on :30; failures are isolated. */
async function runCanvasCronJobs(env: Env, scheduledAt: Date): Promise<void> {
  try {
    await runCanvasAnnouncementScan(env, { now: scheduledAt });
  } catch (error) {
    console.warn('cron: canvas scan failed', error instanceof Error ? error.message : error);
  }
  try {
    await runCanvasGradesSync(env, { now: scheduledAt });
  } catch (error) {
    console.warn('cron: canvas grades sync failed', error instanceof Error ? error.message : error);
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
    console.warn('cron: event reminders failed', error instanceof Error ? error.message : error);
  }
  await runCanvasCronJobs(env, scheduledAt);
}

/** Hourly cron (`0 * * * *`): reading / exam pushes, then the morning digest; one failing does not skip the other. */
async function runHourlyJobs(env: Env): Promise<void> {
  try {
    await runScheduledNotifications(env);
  } catch (error) {
    console.warn('cron: notifications failed', error instanceof Error ? error.message : error);
  }
  await runMorningDigest(env);
}
const DAY = 86400000;
const reply = (data: unknown, status = 200, extra: HeadersInit = {}) =>
  Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
      ...extra,
    },
  });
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
async function body(request: Request, max = STATE_BODY_MAX_BYTES) {
  if (Number(request.headers.get('content-length') ?? 0) > max)
    throw Error('İstek çok büyük.');
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > max)
    throw Error('İstek çok büyük.');
  return JSON.parse(text);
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
        const raw = await body(request, 1000);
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
          await body(request, path.endsWith('/notes') ? NOTE_BODY_MAX_BYTES : IMPORT_BODY_MAX_BYTES),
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
      if (path === '/api/state' && request.method === 'GET') {
        const { entries, days, habitDays, ...config } = initialState();
        await env.DB.prepare(
          "INSERT OR IGNORE INTO tracker_meta(id,revision,config) VALUES('owner',0,?)",
        )
          .bind(JSON.stringify(config))
          .run();
        const result = await env.DB.batch([
          env.DB.prepare(
            "SELECT revision,config FROM tracker_meta WHERE id='owner'",
          ),
          env.DB.prepare('SELECT payload FROM tracker_entries ORDER BY rowid'),
          env.DB.prepare('SELECT day,payload FROM tracker_days'),
          env.DB.prepare('SELECT day,payload FROM tracker_habit_days'),
        ]);
        const meta = result[0].results[0] as {
          revision: number;
          config: string;
        };
        const entryRows = result[1].results as { payload: string }[],
          dayRows = result[2].results as { day: string; payload: string }[];
        const habitRows = result[3].results as {
          day: string;
          payload: string;
        }[];
        return reply({
          revision: meta.revision,
          data: {
            ...config,
            ...JSON.parse(meta.config),
            entries: entryRows.map((r) => JSON.parse(r.payload)),
            days: Object.fromEntries(
              dayRows.map((r) => {
                const day = JSON.parse(r.payload);
                // Same derived ids as the MCP tools, for blocks saved without one.
                if (day.blocks) day.blocks = ensureBlockIds(r.day, day.blocks);
                return [r.day, day];
              }),
            ),
            habitDays: Object.fromEntries(
              habitRows.map((r) => [r.day, JSON.parse(r.payload)]),
            ),
          },
        });
      }
      if (path === '/api/state' && request.method === 'PUT') {
        const raw = await body(request);
        if (!raw || typeof raw !== 'object' || Array.isArray(raw))
          return reply({ error: 'İstek biçimini kontrol et.', code: 'invalid_request' }, 400);
        const data = raw as {
          revision: number;
          patch: unknown;
        };
        if (!Number.isSafeInteger(data.revision) || data.revision < 0)
          return reply({ error: 'Geçersiz kayıt sürümü.', code: 'invalid_revision' }, 400);
        const parsed = patchSchema.safeParse(data.patch);
        if (!parsed.success)
          return reply(
            {
              error: parsed.error.issues[0]?.message ?? 'Kaydı kontrol et.',
              code: 'validation_failed',
            },
            400,
          );
        const patch = parsed.data,
          mutation = crypto.randomUUID();
        // Preserve additive fields omitted by older, already-open clients.
        const rawPatch = data.patch as {
          config?: Record<string, unknown>;
          days?: { upsert?: Record<string, Record<string, unknown>> };
        };
        if (patch.config && rawPatch.config) {
          const oldMeta = await env.DB.prepare(
            "SELECT config FROM tracker_meta WHERE id='owner'",
          ).first<{ config: string }>();
          if (oldMeta) {
            const oldConfig = JSON.parse(oldMeta.config);
            if (!Object.prototype.hasOwnProperty.call(rawPatch.config, 'jars'))
              patch.config.jars = oldConfig.jars ?? [];
            if (
              !Object.prototype.hasOwnProperty.call(
                rawPatch.config,
                'projectSpaces',
              )
            )
              patch.config.projectSpaces = oldConfig.projectSpaces ?? [];
            if (!Object.prototype.hasOwnProperty.call(rawPatch.config, 'projects'))
              patch.config.projects = oldConfig.projects ?? [];
            if (!Object.prototype.hasOwnProperty.call(rawPatch.config, 'projectWipLimit'))
              patch.config.projectWipLimit = oldConfig.projectWipLimit;
            // v3.1 Paket 3: Paket 3'ten önceki (Cache-First) istemciler çıktı hedeflerini bilmez; silmesin.
            if (!Object.prototype.hasOwnProperty.call(rawPatch.config, 'milestoneGoals'))
              patch.config.milestoneGoals = oldConfig.milestoneGoals;
            // v3.1 Paket 6: görünüm senkronunu bilmeyen istemci hesaptaki görünüm kopyasını silmesin.
            if (!Object.prototype.hasOwnProperty.call(rawPatch.config, 'appearance'))
              patch.config.appearance = oldConfig.appearance;
            // Grades tab: clients from before it existed must not drop the gradebook.
            if (!Object.prototype.hasOwnProperty.call(rawPatch.config, 'gradebook'))
              patch.config.gradebook = oldConfig.gradebook;
            // Syllabus panel: clients from before it existed must not drop syllabi.
            if (!Object.prototype.hasOwnProperty.call(rawPatch.config, 'syllabi'))
              patch.config.syllabi = oldConfig.syllabi;
            // Academic status / calendar: clients from before they existed must not drop them.
            if (!Object.prototype.hasOwnProperty.call(rawPatch.config, 'academic'))
              patch.config.academic = oldConfig.academic;
            if (!Object.prototype.hasOwnProperty.call(rawPatch.config, 'academicCalendar'))
              patch.config.academicCalendar = oldConfig.academicCalendar;
            if (!Object.prototype.hasOwnProperty.call(rawPatch.config, 'courses'))
              patch.config.courses = oldConfig.courses;
            if (!Object.prototype.hasOwnProperty.call(rawPatch.config, 'terms'))
              patch.config.terms = oldConfig.terms;
            if (!Object.prototype.hasOwnProperty.call(rawPatch.config, 'scheduleSlots'))
              patch.config.scheduleSlots = oldConfig.scheduleSlots;
            if (!Object.prototype.hasOwnProperty.call(rawPatch.config, 'scheduleWeekSkips'))
              patch.config.scheduleWeekSkips = oldConfig.scheduleWeekSkips;
            if (
              !Object.prototype.hasOwnProperty.call(
                rawPatch.config,
                'planTemplates',
              )
            )
              patch.config.planTemplates = oldConfig.planTemplates;
            try {
              Object.assign(
                patch.config,
                protectGoalHistory(
                  oldConfig,
                  patch.config,
                  Object.prototype.hasOwnProperty.call(
                    rawPatch.config,
                    'goalHistory',
                  ),
                ),
              );
            } catch (cause) {
              return reply(
                {
                  error:
                    cause instanceof Error
                      ? cause.message
                      : 'Hedef geçmişi korunamadı.',
                code: 'goal_history_protected',
                },
                409,
              );
            }
          }
        }
        const rawDays = rawPatch.days?.upsert;
        for (const [date, day] of Object.entries(patch.days?.upsert ?? {})) {
          if (
            rawDays?.[date] &&
            (!Object.prototype.hasOwnProperty.call(rawDays[date], 'blocks') ||
              !Object.prototype.hasOwnProperty.call(
                rawDays[date],
                'progressSessions',
              ) ||
              !Object.prototype.hasOwnProperty.call(rawDays[date], 'planMoves') ||
              !Object.prototype.hasOwnProperty.call(rawDays[date], 'learnings'))
          ) {
            const row = await env.DB.prepare(
              'SELECT payload FROM tracker_days WHERE day=?',
            )
              .bind(date)
              .first<{ payload: string }>();
            const old = row ? JSON.parse(row.payload) : {};
            if (!Object.prototype.hasOwnProperty.call(rawDays[date], 'blocks'))
              day.blocks = old.blocks ?? [];
            if (
              !Object.prototype.hasOwnProperty.call(
                rawDays[date],
                'progressSessions',
              )
            )
              day.progressSessions = old.progressSessions ?? [];
            if (
              !Object.prototype.hasOwnProperty.call(rawDays[date], 'planMoves')
            )
              day.planMoves = old.planMoves ?? [];
            if (
              !Object.prototype.hasOwnProperty.call(rawDays[date], 'learnings')
            )
              day.learnings = old.learnings ?? [];
          }
          const valid = daySchema.safeParse(day);
          if (!valid.success)
            return reply({ error: valid.error.issues[0].message, code: 'validation_failed' }, 400);
        }
        for (const [date, day] of Object.entries(patch.days?.upsert ?? {})) {
          const error = getSleepError(day, date);
          if (error) return reply({ error, code: 'sleep_invalid' }, 400);
        }
        const currentDay = today();
        if (hasFutureCompletion(patch.config?.milestoneGoals, currentDay))
          return reply(
            { error: 'Gelecek bir güne çıktı kaydı ekleyemezsin.', code: 'future_date' },
            400,
          );
        if ((patch.entries?.upsert ?? []).some((e) => e.date > currentDay))
          return reply(
            { error: 'Gelecek bir güne oturum kaydı ekleyemezsin.', code: 'future_date' },
            400,
          );
        const dayLogValues = (d: Record<string, unknown>) =>
          JSON.stringify([
            d.bedtime ?? '',
            d.wake ?? '',
            d.sleepDate ?? '',
            d.pages ?? null,
            d.book ?? '',
            d.amEnergy ?? null,
            d.amMood ?? null,
            d.pmEnergy ?? null,
            d.pmMood ?? null,
            d.notes ?? '',
            d.sleepStages ?? null,
            d.sleepQuality ?? null,
            d.sleepTrouble ?? false,
          ]);
        for (const [date, day] of Object.entries(patch.days?.upsert ?? {})) {
          if (date <= currentDay) continue;
          if (day.blocks.some((b) => b.status !== 'planned'))
            return reply(
              {
                error: 'Gelecek bir gün için yalnızca plan ekleyebilirsin.',
                code: 'future_plan_only',
              },
              400,
            );
          const hasLog =
            !!day.bedtime ||
            !!day.wake ||
            !!day.sleepDate ||
            day.pages !== null ||
            !!day.book ||
            day.amEnergy !== null ||
            day.amMood !== null ||
            day.pmEnergy !== null ||
            day.pmMood !== null ||
            !!day.notes ||
            !!day.sleepStages ||
            !!day.sleepQuality ||
            !!day.sleepTrouble;
          const row = await env.DB.prepare(
            'SELECT payload FROM tracker_days WHERE day=?',
          )
            .bind(date)
            .first<{ payload: string }>();
          const old = row ? JSON.parse(row.payload) : {};
          if (JSON.stringify(day.learnings) !== JSON.stringify(old.learnings ?? []))
            return reply(
              {
                error: 'Gelecek bir günün öğrenme maddelerini değiştiremezsin.',
                code: 'future_learnings',
              },
              400,
            );
          if (hasLog) {
            if (!row || dayLogValues(day) !== dayLogValues(old))
              return reply(
                {
                  error:
                    'Gelecek bir güne günlük veya okuma kaydı ekleyemezsin.',
                code: 'future_log',
                },
                400,
              );
          }
        }
        for (const date of patch.days?.remove ?? []) {
          if (date <= currentDay) continue;
          const row = await env.DB.prepare(
            'SELECT payload FROM tracker_days WHERE day=?',
          )
            .bind(date)
            .first<{ payload: string }>();
          if (row && JSON.parse(row.payload).learnings?.length)
            return reply(
              {
                error: 'Gelecek bir günün öğrenme maddelerini değiştiremezsin.',
                code: 'future_learnings',
              },
              400,
            );
        }
        if (
          Object.keys(patch.habitDays?.upsert ?? {}).some(
            (d) => d > currentDay,
          )
        )
          return reply(
            {
              error: 'Gelecek bir güne alışkanlık kaydı ekleyemezsin.',
              code: 'future_date',
            },
            400,
          );
        const statements = [
          env.DB.prepare(
            "UPDATE tracker_meta SET revision=revision+1,config=COALESCE(?,config),last_mutation=? WHERE id='owner' AND revision=?",
          ).bind(
            patch.config ? JSON.stringify(patch.config) : null,
            mutation,
            data.revision,
          ),
        ];
        for (const entry of patch.entries?.upsert ?? [])
          statements.push(
            env.DB.prepare(
              "INSERT INTO tracker_entries(id,payload) SELECT ?,? WHERE EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
            ).bind(entry.id, JSON.stringify(entry), mutation),
          );
        for (const id of patch.entries?.remove ?? [])
          statements.push(
            env.DB.prepare(
              "DELETE FROM tracker_entries WHERE id=? AND EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?)",
            ).bind(id, mutation),
          );
        for (const [date, day] of Object.entries(patch.days?.upsert ?? {}))
          statements.push(
            env.DB.prepare(
              "INSERT INTO tracker_days(day,payload) SELECT ?,? WHERE EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?) ON CONFLICT(day) DO UPDATE SET payload=excluded.payload",
            ).bind(date, JSON.stringify(day), mutation),
          );
        for (const date of patch.days?.remove ?? [])
          statements.push(
            env.DB.prepare(
              "DELETE FROM tracker_days WHERE day=? AND EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?)",
            ).bind(date, mutation),
          );
        for (const [date, day] of Object.entries(patch.habitDays?.upsert ?? {}))
          statements.push(
            env.DB.prepare(
              "INSERT INTO tracker_habit_days(day,payload) SELECT ?,? WHERE EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?) ON CONFLICT(day) DO UPDATE SET payload=excluded.payload",
            ).bind(date, JSON.stringify(day), mutation),
          );
        for (const date of patch.habitDays?.remove ?? [])
          statements.push(
            env.DB.prepare(
              "DELETE FROM tracker_habit_days WHERE day=? AND EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?)",
            ).bind(date, mutation),
          );
        const result = await env.DB.batch(statements);
        if (!result[0].meta.changes)
          return reply(
            {
              error:
                'Başka bir cihazda kayıtlar değişti. Güncel kayıtlar yüklendi; formunu kontrol edip yeniden kaydet.',
              code: 'revision_conflict',
            },
            409,
          );
        return reply({ revision: data.revision + 1 });
      }
      return reply({ error: 'Bu işlem bulunamadı.', code: 'not_found' }, 404);
    } catch (error) {
      if (error instanceof SyntaxError)
        return reply({ error: 'İstek biçimini kontrol et.', code: 'invalid_request' }, 400);
      if (error instanceof Error && error.message === 'İstek çok büyük.')
        return reply({ error: error.message, code: 'too_large' }, 413);
      const requestId = crypto.randomUUID();
      const errorName = error instanceof Error && error.name ? error.name : 'UnknownError';
      console.error('worker: unhandled error', {
        requestId,
        method: request.method,
        path,
        error: errorName,
      });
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
    } else if (controller.cron === CANVAS_SCAN_CRON) {
      ctx.waitUntil(runCanvasCronJobs(env, scheduledAt));
    } else if (controller.cron === HOURLY_CRON) {
      ctx.waitUntil(runHourlyJobs(env));
    } else if (controller.cron !== LEGACY_CANVAS_CRON) {
      console.warn('cron: unrecognized schedule', controller.cron);
    }
  },
};
