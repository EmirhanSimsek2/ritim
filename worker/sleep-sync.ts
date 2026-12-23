import {
  blankDay,
  dateSchema,
  daySchema,
  getSleepError,
  inferSleepDate,
  isAutoSleep,
  sleepFingerprint,
  today,
  type Day,
  type SleepStages,
} from '../src/lib/model.ts';
import { guardedDayWrite } from './day-write.ts';
import { authenticateDeviceToken } from './devices.ts';

export interface SleepSyncEnv {
  DB: D1Database;
}

const MAX_BODY_BYTES = 32_000;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_NIGHT_GAP_MS = 90 * 60_000; // Gece içinde ≤ 90 dk uyanıklık aynı uyku bloğu sayılır.
const BEDTIME_TOLERANCE_MS = 15 * 60_000;
const MIN_MAIN_SLEEP_MS = 60 * 60_000; // 1 saatten kısa tekil kestirmeler ana uyku sayılmaz.

const json = (data: unknown, status = 200, extra: HeadersInit = {}) =>
  Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff', ...extra },
  });

const fail = (status: number, code: string, error: string, extra: HeadersInit = {}) =>
  json({ error, code }, status, extra);

function toIstanbulDateTime(ms: number): { date: string; time: string } {
  const d = new Date(ms);
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Istanbul',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
  return { date, time };
}

export type SleepSegmentInput = { start: string; end: string };

// The date must carry an offset: a bare local time would be read as UTC in the Worker (3 h off).
const SAMPLE_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;
// Shortcuts sends the sample value as localized text or as the HealthKit number (0 = in bed, 2 = awake).
const AWAKE_RE = /^(2|awake|uyanık)$/i;
const IN_BED_RE = /^(0|in\s?bed|yatakta)$/i;
const STAGE_RES = [
  ['light', /^3$|core|light|temel|çekirdek|hafif/i],
  ['deep', /^4$|deep|derin/i],
  ['rem', /^5$|\brem\b/i],
] as const;

type SampleKind = 'deep' | 'light' | 'rem' | 'asleep' | 'awake' | 'inBed';
type SleepSample = SleepSegmentInput & { kind: SampleKind };

function sampleKind(value: string): SampleKind {
  if (AWAKE_RE.test(value)) return 'awake';
  if (IN_BED_RE.test(value)) return 'inBed';
  return STAGE_RES.find(([, re]) => re.test(value))?.[0] ?? 'asleep';
}

/** Every readable `start|end|value` line; null when there are lines but none is readable. */
function readSamples(text: string): SleepSample[] | null {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const samples: SleepSample[] = [];
  for (const line of lines) {
    const [start = '', end = '', value = ''] = line.split('|').map((part) => part.trim());
    if (!SAMPLE_DATE_RE.test(start) || !SAMPLE_DATE_RE.test(end)) continue;
    samples.push({ start, end, kind: sampleKind(value) });
  }
  return lines.length > 0 && samples.length === 0 ? null : samples;
}

function sleepSegments(samples: readonly SleepSample[]): SleepSegmentInput[] {
  const pick = (match: (kind: SampleKind) => boolean) =>
    samples.filter((s) => match(s.kind)).map(({ start, end }) => ({ start, end }));
  const asleep = pick((kind) => kind !== 'awake' && kind !== 'inBed');
  return asleep.length ? asleep : pick((kind) => kind === 'inBed');
}

/**
 * Parses the plain-text body an iOS Shortcut can build easily: one `start|end|value` line per sample.
 * Awake samples are dropped; "in bed" samples count only when there is no real sleep sample.
 * Returns null when there are lines but none is readable (wrong date format in the Shortcut).
 */
export function parseSleepSamples(text: string): SleepSegmentInput[] | null {
  const samples = readSamples(text);
  return samples && sleepSegments(samples);
}

export type ResolvedSleep = {
  sleepDate: string;
  bedtime: string;
  wakeDate: string;
  wake: string;
};

type SleepSpan = { startMs: number; endMs: number };

/**
 * Apple Sağlık uyku segmentlerini (gece içi kısa uyanıklıkları birleştirip kısa gündüz
 * kestirmelerini eleyerek) tek bir ana uyku kaydına indirger.
 */
export function resolveMainSleepFromSegments(
  segments: readonly SleepSegmentInput[],
): ResolvedSleep | null {
  const main = findMainSleep(segments);
  return main && toResolvedSleep(main);
}

function findMainSleep(segments: readonly SleepSegmentInput[]): SleepSpan | null {
  const parsed = segments
    .map((s) => ({
      startMs: Date.parse(s.start),
      endMs: Date.parse(s.end),
    }))
    .filter((s) => Number.isFinite(s.startMs) && Number.isFinite(s.endMs) && s.endMs > s.startMs)
    .sort((a, b) => a.startMs - b.startMs);

  if (parsed.length === 0) return null;

  // ≤ 90 dk aralıklı ardışık segmentleri birleştir (gece uyanıp tekrar uyuma).
  const merged: { startMs: number; endMs: number; asleepMs: number }[] = [];
  for (const seg of parsed) {
    const prev = merged[merged.length - 1];
    if (prev && seg.startMs - prev.endMs <= MAX_NIGHT_GAP_MS) {
      // Count overlapping samples (two sources) once.
      prev.asleepMs += Math.max(0, seg.endMs - Math.max(seg.startMs, prev.endMs));
      prev.endMs = Math.max(prev.endMs, seg.endMs);
    } else {
      merged.push({ startMs: seg.startMs, endMs: seg.endMs, asleepMs: seg.endMs - seg.startMs });
    }
  }

  // En uzun uyku bloğunu ana gece uykusu seç (kısa gündüz kestirmelerini ele).
  const main = merged
    .filter((m) => m.asleepMs >= MIN_MAIN_SLEEP_MS && m.endMs - m.startMs <= 24 * 3600_000)
    .sort((a, b) => b.asleepMs - a.asleepMs || b.endMs - a.endMs)[0];

  return main ?? null;
}

function toResolvedSleep(main: SleepSpan): ResolvedSleep {
  const startLocal = toIstanbulDateTime(main.startMs);
  const endLocal = toIstanbulDateTime(main.endMs);
  return {
    sleepDate: startLocal.date,
    bedtime: startLocal.time,
    wakeDate: endLocal.date,
    wake: endLocal.time,
  };
}

/**
 * Minutes per stage inside the main sleep. Overlapping samples are counted once. When the night has staged samples,
 * unstaged ones (a second source) are ignored. Returns undefined for in-bed-only nights: nothing was measured.
 */
export function measureSleep(text: string): SleepStages | undefined {
  const samples = readSamples(text) ?? [];
  const main = findMainSleep(sleepSegments(samples));
  if (!main) return undefined;
  const clipped = samples
    .map((s) => ({
      kind: s.kind,
      startMs: Math.max(Date.parse(s.start), main.startMs),
      endMs: Math.min(Date.parse(s.end), main.endMs),
    }))
    .filter((s) => s.endMs > s.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  const ms: Record<SampleKind, number> = { deep: 0, light: 0, rem: 0, asleep: 0, awake: 0, inBed: 0 };
  const add = (spans: typeof clipped) => {
    let covered = -Infinity;
    let blocks = 0;
    for (const span of spans) {
      if (span.startMs > covered) blocks += 1;
      ms[span.kind] += Math.max(0, span.endMs - Math.max(span.startMs, covered));
      covered = Math.max(covered, span.endMs);
    }
    return blocks;
  };
  const staged = clipped.filter((s) => s.kind === 'deep' || s.kind === 'light' || s.kind === 'rem');
  add(staged.length ? staged : clipped.filter((s) => s.kind === 'asleep'));
  const wakeups = add(clipped.filter((s) => s.kind === 'awake'));
  const minutes = (value: number) => Math.round(value / 60_000);
  const [deep, light, rem] = [minutes(ms.deep), minutes(ms.light), minutes(ms.rem)];
  const asleep = staged.length ? deep + light + rem : minutes(ms.asleep);
  return asleep > 0 ? { asleep, deep, light, rem, awake: minutes(ms.awake), wakeups } : undefined;
}

const localMs = (date: string, time: string) => Date.parse(`${date}T${time}:00+03:00`);

/** Both sleeps share the wake date. The band may refine the bedtime by a few minutes, hence the tolerance. */
function completesNight(existing: Day, next: ResolvedSleep): boolean {
  const oldStart = localMs(existing.sleepDate, existing.bedtime);
  const newStart = localMs(next.sleepDate, next.bedtime);
  const oldEnd = localMs(next.wakeDate, existing.wake);
  const newEnd = localMs(next.wakeDate, next.wake);
  return (
    newStart <= oldStart + BEDTIME_TOLERANCE_MS &&
    newEnd >= oldEnd &&
    newEnd - newStart > oldEnd - oldStart
  );
}

const hasStages = (s: SleepStages | undefined) => !!s && s.deep + s.light + s.rem > 0;
const STAGE_KEYS = ['asleep', 'deep', 'light', 'rem', 'awake', 'wakeups'] as const;
const sameStages = (a: SleepStages, b: SleepStages | undefined) => !!b && STAGE_KEYS.every((key) => a[key] === b[key]);

export async function sleepSyncRequest(request: Request, env: SleepSyncEnv): Promise<Response> {
  if (request.method !== 'POST') {
    return fail(405, 'method_not_allowed', 'Yalnızca POST desteklenir.');
  }

  const auth = await authenticateDeviceToken(request, env, 'sleep-sync', 'sleep');
  if (!auth.ok) {
    return fail(
      auth.status,
      auth.code,
      auth.error,
      auth.status === 429 ? { 'Retry-After': '900' } : {},
    );
  }

  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
    return fail(413, 'too_large', 'İstek çok büyük.');
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
    return fail(413, 'too_large', 'İstek çok büyük.');
  }

  let data: Record<string, unknown>;
  try {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return fail(400, 'invalid_request', 'İstek biçimini kontrol et.');
    }
    data = raw as Record<string, unknown>;
  } catch {
    return fail(400, 'invalid_request', 'İstek biçimini kontrol et.');
  }

  let resolved: ResolvedSleep | null = null;
  let stages: SleepStages | undefined;

  if (typeof data.samples === 'string') {
    const samples = parseSleepSamples(data.samples);
    if (!samples) {
      return fail(
        400,
        'invalid_samples',
        'Uyku satırları okunamadı. Kestirmede tarih biçimini ISO 8601 yap ve saati dahil et.',
      );
    }
    resolved = resolveMainSleepFromSegments(samples);
    if (!resolved) return json({ ok: true, skipped: 'empty' });
    stages = measureSleep(data.samples);
  } else if (Array.isArray(data.segments)) {
    const segs = data.segments
      .filter((item): item is { start: string; end: string } => {
        return (
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as { start?: unknown }).start === 'string' &&
          typeof (item as { end?: unknown }).end === 'string'
        );
      })
      .slice(0, 200);
    resolved = resolveMainSleepFromSegments(segs);
    if (!resolved) {
      // Bileklik takılmayan gece boş kayıt yazılmaz.
      return json({ ok: true, skipped: 'empty' });
    }
  } else {
    const bedtime = typeof data.bedtime === 'string' ? data.bedtime.trim() : '';
    const wake = typeof data.wake === 'string' ? data.wake.trim() : '';
    const wakeDate = typeof data.wakeDate === 'string' ? data.wakeDate.trim() : today();
    if (!bedtime && !wake) {
      return json({ ok: true, skipped: 'empty' });
    }
    if (!TIME_RE.test(bedtime) || !TIME_RE.test(wake) || !dateSchema.safeParse(wakeDate).success) {
      return fail(400, 'invalid_sleep', 'Yatış/kalkış saatleri veya tarih geçersiz.');
    }
    const rawSleepDate = typeof data.sleepDate === 'string' ? data.sleepDate.trim() : '';
    const sleepDate =
      rawSleepDate && dateSchema.safeParse(rawSleepDate).success
        ? rawSleepDate
        : inferSleepDate(bedtime, wake, wakeDate);
    resolved = { sleepDate, bedtime, wakeDate, wake };
  }

  if (resolved.wakeDate > today()) {
    return fail(400, 'future_date', 'Gelecek tarihe uyku kaydı yazılamaz.');
  }

  const sleep = resolved;
  type Outcome =
    | { kind: 'unchanged' }
    | { kind: 'manual_exists' }
    | { kind: 'invalid'; error: string }
    | { kind: 'saved' };
  // Sürüm kilitli oku-değiştir-yaz: aynı anda telefondan girilen okuma/not/uyku değişikliği eski kopyayla ezilmez.
  const written = await guardedDayWrite<Outcome>(
    env.DB,
    sleep.wakeDate,
    (existing) => {
      const existingDay: Day = existing ?? blankDay();
      // Aynı kayıt zaten varsa idempotent 200.
      if (
        existingDay.bedtime === sleep.bedtime &&
        existingDay.wake === sleep.wake &&
        existingDay.sleepDate === sleep.sleepDate
      ) {
        // Same night, but the band details are new (first sync after an update, or refined by the band app).
        if (
          stages &&
          isAutoSleep(existingDay) &&
          (hasStages(stages) || !hasStages(existingDay.sleepStages)) &&
          !sameStages(stages, existingDay.sleepStages)
        ) {
          return { write: { ...existingDay, sleepStages: stages }, result: { kind: 'saved' } };
        }
        return { write: null, result: { kind: 'unchanged' } };
      }
      // Elle girilmiş veya mevcut dolu bir uyku kaydı sessizce ezilmez.
      if (existingDay.bedtime && existingDay.wake && existingDay.sleepDate && data.overwrite !== true) {
        // An earlier sync may have caught half the night: only our own untouched record is replaced, and only by
        // a sleep that covers it. A nap, a shifted interval or a manual record never replaces it.
        if (!isAutoSleep(existingDay) || !completesNight(existingDay, sleep)) {
          return { write: null, result: { kind: 'manual_exists' } };
        }
      }
      const nextDay: Day = {
        ...existingDay,
        bedtime: sleep.bedtime,
        wake: sleep.wake,
        sleepDate: sleep.sleepDate,
        sleepAuto: sleepFingerprint(sleep),
        sleepStages: stages,
      };
      const sleepErr = getSleepError(nextDay, sleep.wakeDate);
      if (sleepErr) return { write: null, result: { kind: 'invalid', error: sleepErr } };
      const parsedDay = daySchema.safeParse(nextDay);
      if (!parsedDay.success) {
        return {
          write: null,
          result: { kind: 'invalid', error: parsedDay.error.issues[0]?.message ?? 'Uyku kaydı geçersiz.' },
        };
      }
      return { write: parsedDay.data, result: { kind: 'saved' } };
    },
  );
  if (!written.ok) {
    return fail(409, 'revision_conflict', 'Kayıtlar aynı anda değişti; birazdan yeniden dene.');
  }
  const outcome = written.result;
  if (outcome.kind === 'invalid') return fail(400, 'invalid_sleep', outcome.error);
  if (outcome.kind !== 'manual_exists') {
    await env.DB.prepare('UPDATE device_tokens SET last_used_at=? WHERE id=?')
      .bind(Date.now(), auth.deviceId)
      .run();
  }
  if (outcome.kind === 'unchanged') return json({ ok: true, unchanged: true, sleep, stages });
  if (outcome.kind === 'manual_exists') return json({ ok: true, skipped: 'manual_exists', sleep });
  return json({ ok: true, saved: true, sleep, stages });
}
