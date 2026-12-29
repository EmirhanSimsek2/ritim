import { resolveCourses } from '../src/lib/academics.ts';
import { currentIstanbulHour, goalsAt } from '../src/lib/goals.ts';
import { blankDay, initialState, shiftDate, today, type Day, type TrackerState } from '../src/lib/model.ts';
import {
  eventReminderPrefsSchema,
  istanbulDateOf,
  istanbulMs,
  parseEventReminderPrefs,
  type EventReminderPrefs,
} from '../src/lib/event-reminders.ts';
import { DEFAULT_DIGEST_DAYS, DEFAULT_DIGEST_HOUR, DIGEST_DAY_OPTIONS } from '../src/lib/morning-digest.ts';
import { errorDetails, isMissingSchema } from './diagnostics.ts';
import { fail, readJsonObject, reply } from './http.ts';
import { readJobStatuses } from './job-status.ts';
import { createVapidHeaders, encryptPushPayload, fromBase64Url } from './web-push-crypto.ts';

// Tarayıcıların push servisleri (FCM/Chrome-Edge-Android, Apple, Mozilla, Windows WNS). Worker abonelikteki
// adrese POST attığı için keyfi bir https adresi kabul edilmez; servis yanıt vermezse Cron askıda kalmaz.
const PUSH_HOST_SUFFIXES = ['fcm.googleapis.com', 'push.apple.com', 'push.services.mozilla.com', 'notify.windows.com'];
const PUSH_TIMEOUT_MS = 10_000;

export function isPushServiceUrl(url: URL): boolean {
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

function base64UrlBytes(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(value) || value.length > 200) return null;
  try {
    return fromBase64Url(value.replace(/=+$/, ''));
  } catch {
    return null;
  }
}

/** RFC 8291: p256dh sıkıştırılmamış P-256 noktası (65 bayt, 0x04 ile başlar), auth 16 bayt. */
export function validPushKeys(p256dh: string, auth: string): boolean {
  const key = base64UrlBytes(p256dh);
  const secret = base64UrlBytes(auth);
  return !!key && key.length === 65 && key[0] === 0x04 && !!secret && secret.length === 16;
}

export interface PushEnv {
  DB: D1Database;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  CANVAS_TOKEN?: string;
}

export type NotificationPrefs = {
  readingEnabled: boolean;
  readingHour: number;
  examEnabled: boolean;
  examDaysBefore: number[];
  mailEnabled: boolean;
  /** Morning digest (0013); while on, it replaces the separate "N days before" exam push. */
  digestEnabled: boolean;
  digestHour: number;
  digestDays: number;
  /** Canvas announcement scan into the suggestion queue (0013). */
  canvasEnabled: boolean;
  gradeNotificationsEnabled: boolean;
};

type SubscriptionRow = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

type PrefsRow = {
  reading_enabled: number;
  reading_hour: number;
  exam_enabled: number;
  exam_days_before: string;
  // 0012 migrasyonu gerektirir: Worker yayınından ÖNCE uzak D1'e uygulanmalı (aksi halde SELECT hata verir).
  mail_enabled: number;
  // 0013 migrasyonu gerektirir (aynı kural: Worker yayınından ÖNCE uzak D1'e).
  digest_enabled: number;
  digest_hour: number;
  digest_days: number;
  canvas_enabled: number;
  grade_notifications_enabled: number;
};

const MAX_SUBSCRIPTIONS = 10;
const MAX_BODY_BYTES = 16_000;
const DEFAULT_PREFS: NotificationPrefs = {
  readingEnabled: true,
  readingHour: 21,
  examEnabled: true,
  examDaysBefore: [3, 1],
  mailEnabled: true,
  digestEnabled: true,
  digestHour: DEFAULT_DIGEST_HOUR,
  digestDays: DEFAULT_DIGEST_DAYS,
  canvasEnabled: true,
  gradeNotificationsEnabled: true,
};

export function isVapidConfigured(env: PushEnv): boolean {
  return Boolean(
    env.VAPID_PUBLIC_KEY &&
      env.VAPID_PRIVATE_KEY &&
      env.VAPID_PUBLIC_KEY.length > 40 &&
      env.VAPID_PRIVATE_KEY.length > 20,
  );
}

function parseDaysBefore(raw: string): number[] {
  const list = raw
    .split(/[,\s]+/)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 30);
  return list.length ? Array.from(new Set(list)).sort((a, b) => b - a) : [3, 1];
}

const validDigestDays = (n: number) => (DIGEST_DAY_OPTIONS as readonly number[]).includes(n);

export async function readPrefs(env: PushEnv): Promise<NotificationPrefs> {
  const row = await env.DB.prepare(
    "SELECT reading_enabled,reading_hour,exam_enabled,exam_days_before,mail_enabled,digest_enabled,digest_hour,digest_days,canvas_enabled,grade_notifications_enabled FROM notification_prefs WHERE id='owner'",
  ).first<PrefsRow>();
  if (!row) return { ...DEFAULT_PREFS };
  return {
    readingEnabled: Boolean(row.reading_enabled),
    readingHour: Math.max(0, Math.min(23, row.reading_hour)),
    examEnabled: Boolean(row.exam_enabled),
    examDaysBefore: parseDaysBefore(row.exam_days_before),
    mailEnabled: Boolean(row.mail_enabled),
    digestEnabled: Boolean(row.digest_enabled),
    digestHour: Math.max(0, Math.min(23, row.digest_hour)),
    digestDays: validDigestDays(row.digest_days) ? row.digest_days : DEFAULT_DIGEST_DAYS,
    canvasEnabled: Boolean(row.canvas_enabled),
    gradeNotificationsEnabled: Boolean(row.grade_notifications_enabled),
  };
}

/** Timed event reminder prefs (0015); read separately so a missing column never breaks the other pushes. */
export async function readEventReminderPrefs(db: D1Database): Promise<EventReminderPrefs> {
  try {
    const row = await db
      .prepare("SELECT event_reminders FROM notification_prefs WHERE id='owner'")
      .first<{ event_reminders: string }>();
    return parseEventReminderPrefs(row?.event_reminders);
  } catch (cause) {
    // Only the missing column means defaults; on any other error they would undo the user's choices.
    if (!isMissingSchema(cause)) throw cause;
    return parseEventReminderPrefs('');
  }
}

export async function isMailPushEnabled(env: PushEnv): Promise<boolean> {
  const prefs = await readPrefs(env);
  return prefs.mailEnabled;
}

const DEFAULT_TTL_S = 12 * 3600;
const MIN_TTL_S = 60;

export type PushDelivery = {
  /** How long the push service may hold the message for a device that is offline (seconds). */
  ttl?: number;
  /** Wakes a sleeping phone; for time-critical messages only. */
  urgent?: boolean;
};

/** Seconds until `untilMs`, at most 12 h: a message that says "today" must not arrive tomorrow. */
export const ttlUntil = (untilMs: number, nowMs: number): number =>
  Math.max(MIN_TTL_S, Math.min(DEFAULT_TTL_S, Math.floor((untilMs - nowMs) / 1000)));

export const ttlToday = (nowMs: number): number =>
  ttlUntil(istanbulMs(shiftDate(istanbulDateOf(nowMs), 1), '00:00'), nowMs);

export async function sendPushToAll(
  env: PushEnv,
  payload: { title: string; body: string; url?: string; tag?: string },
  fetchImpl: typeof fetch = fetch,
  { ttl = DEFAULT_TTL_S, urgent = false }: PushDelivery = {},
): Promise<{ sent: number; removed: number; failed: number }> {
  if (!isVapidConfigured(env)) return { sent: 0, removed: 0, failed: 0 };
  const { results } = await env.DB.prepare(
    'SELECT id,endpoint,p256dh,auth FROM push_subscriptions',
  ).all<SubscriptionRow>();
  if (results.length === 0) return { sent: 0, removed: 0, failed: 0 };

  const bodyText = JSON.stringify(payload);
  const subject = env.VAPID_SUBJECT?.trim() || 'mailto:noreply@pid.local';
  let sent = 0;
  let removed = 0;
  let failed = 0;

  // In parallel: one slow push service must not hold up the other devices.
  // The log names the push service only: the endpoint is a secret address of the device.
  const logFailure = (sub: SubscriptionRow, details: { status: number } | { error: string }) => {
    failed++;
    console.error('push: not delivered', { service: URL.parse(sub.endpoint)?.hostname ?? 'invalid', ...details });
  };
  const deliver = async (sub: SubscriptionRow) => {
    try {
      const encrypted = await encryptPushPayload({
        payload: bodyText,
        userPublicKey: sub.p256dh,
        userAuthSecret: sub.auth,
      });
      const vapid = await createVapidHeaders({
        endpoint: sub.endpoint,
        subject,
        vapidPublicKey: env.VAPID_PUBLIC_KEY!,
        vapidPrivateKey: env.VAPID_PRIVATE_KEY!,
      });
      const res = await fetchImpl(sub.endpoint, {
        method: 'POST',
        headers: {
          ...vapid,
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: String(ttl),
          Urgency: urgent ? 'high' : 'normal',
        },
        body: encrypted as unknown as BodyInit,
        signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      });
      if (res.status === 404 || res.status === 410) {
        await env.DB.prepare('DELETE FROM push_subscriptions WHERE id=?').bind(sub.id).run();
        removed++;
      } else if (res.ok) {
        sent++;
      } else {
        logFailure(sub, { status: res.status });
      }
    } catch (cause) {
      logFailure(sub, { error: errorDetails(cause).error });
    }
  };
  await Promise.all(results.map(deliver));
  return { sent, removed, failed };
}

/**
 * Saatlik Cloudflare Cron tetikleyicisi (`0 * * * *` UTC).
 * Tüm tarih ve saat hesapları `Europe/Istanbul` (UTC+3) saat dilimine göre yapılır.
 */
export async function runScheduledNotifications(
  env: PushEnv,
  {
    now = new Date(),
    fetchImpl = fetch,
  }: { now?: Date; fetchImpl?: typeof fetch } = {},
): Promise<{ readingSent: number; examSent: number; removed: number }> {
  if (!isVapidConfigured(env)) return { readingSent: 0, examSent: 0, removed: 0 };
  const prefs = await readPrefs(env);
  const nowDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const nowHour = currentIstanbulHour(now);

  const meta = await env.DB.prepare("SELECT config FROM tracker_meta WHERE id='owner'").first<{
    config: string;
  }>();
  if (!meta) return { readingSent: 0, examSent: 0, removed: 0 };
  const defaults = initialState();
  const config = { ...defaults, ...JSON.parse(meta.config) } as TrackerState;

  let readingSent = 0;
  let examSent = 0;
  let removed = 0;

  // 1) Günlük okuma hatırlatıcısı
  if (prefs.readingEnabled && nowHour === prefs.readingHour) {
    const goal = goalsAt(config, nowDate);
    if (goal?.pages && goal.pages > 0) {
      const dedupeKey = `reading:${nowDate}`;
      const already = await env.DB.prepare('SELECT 1 FROM notification_sent_log WHERE dedupe_key=?')
        .bind(dedupeKey)
        .first();
      if (!already) {
        const dayRow = await env.DB.prepare('SELECT payload FROM tracker_days WHERE day=?')
          .bind(nowDate)
          .first<{ payload: string }>();
        const day: Day = dayRow ? { ...blankDay(), ...JSON.parse(dayRow.payload) } : blankDay();
        const done = day.pages ?? 0;
        if (done < goal.pages) {
          const res = await sendPushToAll(
            env,
            {
              title: 'Ritim · Okuma hatırlatması',
              body:
                done === 0
                  ? `Bugün henüz kitap okumadın (hedef: ${goal.pages} sayfa).`
                  : `Bugünkü okuma hedefin sürüyor (${done} / ${goal.pages} sayfa).`,
              url: '/',
              tag: dedupeKey,
            },
            fetchImpl,
            { ttl: ttlToday(now.valueOf()) },
          );
          readingSent += res.sent;
          removed += res.removed;
          if (res.sent > 0) {
            await env.DB.prepare(
              'INSERT OR IGNORE INTO notification_sent_log(dedupe_key,sent_at) VALUES(?,?)',
            )
              .bind(dedupeKey, now.valueOf())
              .run();
          }
        }
      }
    }
  }

  // 2) Yaklaşan sınav uyarısı (sabah 09:00 İstanbul). Sabah özeti açıkken sınavlar oradadır; ikinci bildirim gitmez.
  if (prefs.examEnabled && !prefs.digestEnabled && nowHour === 9 && config.exams.length > 0) {
    const courses = resolveCourses(config);
    for (const daysBefore of prefs.examDaysBefore) {
      const targetDate = shiftDate(nowDate, daysBefore);
      for (const exam of config.exams) {
        if (exam.start !== targetDate) continue;
        const dedupeKey = `exam:${exam.id}:${daysBefore}:${nowDate}`;
        const already = await env.DB.prepare('SELECT 1 FROM notification_sent_log WHERE dedupe_key=?')
          .bind(dedupeKey)
          .first();
        if (already) continue;
        const courseName = courses.find((c) => c.id === exam.course)?.name ?? exam.course;
        const whenText = daysBefore === 0 ? 'Bugün' : daysBefore === 1 ? 'Yarın' : `${daysBefore} gün kaldı`;
        const res = await sendPushToAll(
          env,
          {
            title: `Ritim · ${courseName}`,
            body: `${exam.label} (${whenText} · ${targetDate})`,
            url: '/?bolum=dersler',
            tag: dedupeKey,
          },
          fetchImpl,
        );
        examSent += res.sent;
        removed += res.removed;
        if (res.sent > 0) {
          await env.DB.prepare(
            'INSERT OR IGNORE INTO notification_sent_log(dedupe_key,sent_at) VALUES(?,?)',
          )
            .bind(dedupeKey, now.valueOf())
            .run();
        }
      }
    }
  }

  // 60 günden eski dedupe kayıtlarını temizle
  await env.DB.prepare('DELETE FROM notification_sent_log WHERE sent_at<?')
    .bind(now.valueOf() - 60 * 86400_000)
    .run();

  return { readingSent, examSent, removed };
}

export async function pushRequest(
  request: Request,
  path: string,
  env: PushEnv,
): Promise<Response | null> {
  if (path === '/api/push/config' && request.method === 'GET') {
    const prefs = await readPrefs(env);
    const countRow = await env.DB.prepare('SELECT COUNT(*) AS c FROM push_subscriptions').first<{
      c: number;
    }>();
    return reply({
      configured: isVapidConfigured(env),
      publicKey: isVapidConfigured(env) ? env.VAPID_PUBLIC_KEY! : null,
      prefs: { ...prefs, eventReminders: await readEventReminderPrefs(env.DB) },
      subscriptionCount: countRow?.c ?? 0,
      today: today(),
      canvasConfigured: Boolean(env.CANVAS_TOKEN?.trim()),
      jobs: await readJobStatuses(env.DB),
    });
  }

  if (path === '/api/push/prefs' && request.method === 'PUT') {
    const data = await readJsonObject(request, MAX_BODY_BYTES);
    if (!data) return fail(400, 'invalid_request', 'İstek biçimini kontrol et.');
    const current = await readPrefs(env);
    const readingEnabled =
      data.readingEnabled === undefined ? current.readingEnabled : Boolean(data.readingEnabled);
    const readingHour =
      data.readingHour === undefined ? current.readingHour : Number(data.readingHour);
    const examEnabled =
      data.examEnabled === undefined ? current.examEnabled : Boolean(data.examEnabled);
    const mailEnabled =
      data.mailEnabled === undefined ? current.mailEnabled : Boolean(data.mailEnabled);
    const digestEnabled =
      data.digestEnabled === undefined ? current.digestEnabled : Boolean(data.digestEnabled);
    const digestHour = data.digestHour === undefined ? current.digestHour : Number(data.digestHour);
    const digestDays = data.digestDays === undefined ? current.digestDays : Number(data.digestDays);
    const canvasEnabled =
      data.canvasEnabled === undefined ? current.canvasEnabled : Boolean(data.canvasEnabled);
    const gradeNotificationsEnabled =
      data.gradeNotificationsEnabled === undefined
        ? current.gradeNotificationsEnabled
        : Boolean(data.gradeNotificationsEnabled);
    if (!Number.isInteger(readingHour) || readingHour < 0 || readingHour > 23) {
      return fail(400, 'invalid_hour', 'Hatırlatma saati 0 ile 23 arasında olmalı.');
    }
    if (!Number.isInteger(digestHour) || digestHour < 0 || digestHour > 23) {
      return fail(400, 'invalid_hour', 'Özet saati 0 ile 23 arasında olmalı.');
    }
    if (!validDigestDays(digestDays)) {
      return fail(400, 'invalid_days', 'Özet 3, 7 ya da 14 gün ileriye bakabilir.');
    }
    const rawDays = Array.isArray(data.examDaysBefore)
      ? data.examDaysBefore.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 30)
      : current.examDaysBefore;
    const examDaysBefore = rawDays.length ? Array.from(new Set(rawDays)).sort((a, b) => b - a) : [3, 1];
    const reminderInput =
      data.eventReminders === undefined ? null : eventReminderPrefsSchema.safeParse(data.eventReminders);
    if (reminderInput && !reminderInput.success) {
      return fail(400, 'invalid_reminders', 'Hatırlatma ayarlarını kontrol et.');
    }
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO notification_prefs(id,reading_enabled,reading_hour,exam_enabled,exam_days_before,mail_enabled,
         digest_enabled,digest_hour,digest_days,canvas_enabled,grade_notifications_enabled,updated_at)
       VALUES('owner',?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         reading_enabled=excluded.reading_enabled,
         reading_hour=excluded.reading_hour,
         exam_enabled=excluded.exam_enabled,
         exam_days_before=excluded.exam_days_before,
         mail_enabled=excluded.mail_enabled,
         digest_enabled=excluded.digest_enabled,
         digest_hour=excluded.digest_hour,
         digest_days=excluded.digest_days,
         canvas_enabled=excluded.canvas_enabled,
         grade_notifications_enabled=excluded.grade_notifications_enabled,
         updated_at=excluded.updated_at`,
    )
      .bind(
        readingEnabled ? 1 : 0,
        readingHour,
        examEnabled ? 1 : 0,
        examDaysBefore.join(','),
        mailEnabled ? 1 : 0,
        digestEnabled ? 1 : 0,
        digestHour,
        digestDays,
        canvasEnabled ? 1 : 0,
        gradeNotificationsEnabled ? 1 : 0,
        now,
      )
      .run();
    // Separate statement: before migration 0015 the column is missing and only this part fails.
    let eventReminders: EventReminderPrefs;
    if (reminderInput?.success) {
      try {
        await env.DB.prepare("UPDATE notification_prefs SET event_reminders=? WHERE id='owner'")
          .bind(JSON.stringify(reminderInput.data))
          .run();
      } catch {
        return fail(503, 'not_migrated', 'Hatırlatma ayarları için veritabanı güncellemesi (0015) henüz uygulanmadı.');
      }
      eventReminders = reminderInput.data;
    } else {
      eventReminders = await readEventReminderPrefs(env.DB);
    }
    return reply({
      ok: true,
      prefs: {
        readingEnabled,
        readingHour,
        examEnabled,
        examDaysBefore,
        mailEnabled,
        digestEnabled,
        digestHour,
        digestDays,
        canvasEnabled,
        gradeNotificationsEnabled,
        eventReminders,
      },
    });
  }

  if (path === '/api/push/subscribe' && request.method === 'POST') {
    const data = await readJsonObject(request, MAX_BODY_BYTES);
    if (!data) return fail(400, 'invalid_request', 'İstek biçimini kontrol et.');
    const endpoint = typeof data.endpoint === 'string' ? data.endpoint.trim() : '';
    const keys =
      data.keys && typeof data.keys === 'object' ? (data.keys as Record<string, unknown>) : null;
    const p256dh = typeof keys?.p256dh === 'string' ? keys.p256dh.trim() : '';
    const auth = typeof keys?.auth === 'string' ? keys.auth.trim() : '';
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(endpoint);
    } catch {
      return fail(400, 'invalid_subscription', 'Geçersiz bildirim uç noktası.');
    }
    if (!isPushServiceUrl(parsedUrl) || endpoint.length > 2000 || !validPushKeys(p256dh, auth)) {
      return fail(400, 'invalid_subscription', 'Geçersiz bildirim aboneliği.');
    }
    const ua = (request.headers.get('user-agent') ?? '').slice(0, 200);
    const now = Date.now();
    const existing = await env.DB.prepare('SELECT id FROM push_subscriptions WHERE endpoint=?')
      .bind(endpoint)
      .first<{ id: string }>();
    if (existing) {
      await env.DB.prepare(
        'UPDATE push_subscriptions SET p256dh=?,auth=?,user_agent=?,updated_at=? WHERE id=?',
      )
        .bind(p256dh, auth, ua, now, existing.id)
        .run();
      return reply({ ok: true, id: existing.id });
    }
    const id = crypto.randomUUID();
    const insert = await env.DB.prepare(
      'INSERT INTO push_subscriptions(id,endpoint,p256dh,auth,user_agent,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM push_subscriptions)<?',
    )
      .bind(id, endpoint, p256dh, auth, ua, now, now, MAX_SUBSCRIPTIONS)
      .run();
    if (!insert.meta.changes) {
      return fail(409, 'push_limit', 'En fazla 10 cihaz bildirim aboneliği eklenebilir.');
    }
    return reply({ ok: true, id });
  }

  if (path === '/api/push/unsubscribe' && request.method === 'POST') {
    const data = await readJsonObject(request, MAX_BODY_BYTES);
    const endpoint = typeof data?.endpoint === 'string' ? data.endpoint.trim() : '';
    if (endpoint) {
      await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint=?').bind(endpoint).run();
    }
    return reply({ ok: true });
  }

  if (path === '/api/push/test' && request.method === 'POST') {
    if (!isVapidConfigured(env)) {
      return fail(503, 'push_not_configured', 'Bildirim anahtarları (VAPID) sunucuda henüz yapılandırılmadı.');
    }
    const res = await sendPushToAll(env, {
      title: 'Ritim · Test bildirimi',
      body: 'Bildirim bağlantın çalışıyor.',
      url: '/',
      tag: 'ritim-test',
    });
    return reply({ ok: true, ...res });
  }

  return null;
}
