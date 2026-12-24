import { z } from 'zod';
import { ensureBlockIds } from '../src/lib/timeline.ts';
import { getSleepError, initialState, today, daySchema } from '../src/lib/model.ts';
import { configSchema, patchSchema } from '../src/lib/patch.ts';
import { protectGoalHistory } from '../src/lib/goals.ts';
import { hasFutureCompletion } from '../src/lib/milestone-goals.ts';
import { STATE_BODY_MAX_BYTES } from '../src/lib/limits.ts';
import { readBody, reply } from './http.ts';

// `GET/PUT /api/state`: the tracker settings, entries, days and habit days behind one revision lock.
// Every write to these tables must raise `tracker_meta.revision` (see `day-write.ts`): the poll below relies on it.

export interface StateEnv {
  DB: D1Database;
}

/**
 * Fields added after the first release: they may be missing in a request from an older, still open client. The stored
 * value is kept then, so a new optional or defaulted field in the schema is protected without a second list here.
 */
const additiveKeys = (shape: Record<string, { isOptional(): boolean }>) =>
  Object.keys(shape).filter((key) => shape[key].isOptional());
/** `goalHistory` has its own rule (`protectGoalHistory`). */
export const ADDITIVE_CONFIG_KEYS = additiveKeys(configSchema.shape).filter((key) => key !== 'goalHistory');
/**
 * Days: only fields with a default. A plain optional one (sleep rating, band stages) is left out by the client when the
 * user clears it, so keeping the stored value would undo the change.
 */
export const ADDITIVE_DAY_KEYS = Object.entries(daySchema.shape)
  .filter(([, field]) => field instanceof z.ZodDefault)
  .map(([key]) => key);

/**
 * `?revision=N`: the client already shows this revision. Nothing else is read when it is still current (30 s poll).
 * Stored records are joined as text instead of being parsed and written again (Workers Free allows 10 ms of CPU).
 */
export async function getState(request: Request, env: StateEnv): Promise<Response> {
  const known = new URL(request.url).searchParams.get('revision');
  if (known !== null && /^\d{1,15}$/.test(known)) {
    const row = await env.DB.prepare("SELECT revision FROM tracker_meta WHERE id='owner'").first<{ revision: number }>();
    if (row && row.revision === Number(known)) return reply({ revision: row.revision, unchanged: true });
  }
  const { entries: _entries, days: _days, habitDays: _habitDays, ...config } = initialState();
  await env.DB.prepare("INSERT OR IGNORE INTO tracker_meta(id,revision,config) VALUES('owner',0,?)")
    .bind(JSON.stringify(config))
    .run();
  const [metaRes, entryRes, dayRes, habitRes] = await env.DB.batch([
    env.DB.prepare("SELECT revision,config FROM tracker_meta WHERE id='owner'"),
    env.DB.prepare('SELECT payload FROM tracker_entries ORDER BY rowid'),
    // `noId`: the day has a plan block saved without an id; only those days are parsed below.
    env.DB.prepare(
      `SELECT day,payload,EXISTS(SELECT 1 FROM json_each(payload,'$.blocks')
         WHERE COALESCE(json_extract(value,'$.id'),'')='') AS noId FROM tracker_days`,
    ),
    env.DB.prepare('SELECT day,payload FROM tracker_habit_days'),
  ]);
  const meta = metaRes.results[0] as { revision: number; config: string };
  const list = (rows: unknown[]) => '[' + (rows as { payload: string }[]).map((row) => row.payload).join(',') + ']';
  const map = (rows: unknown[]) =>
    '{' + (rows as { day: string; payload: string }[]).map((row) => JSON.stringify(row.day) + ':' + row.payload).join(',') + '}';
  // Same derived ids as the MCP tools, for blocks saved without one.
  const days = (dayRes.results as { day: string; payload: string; noId: number }[]).map((row) => {
    if (!row.noId) return row;
    const day = JSON.parse(row.payload);
    if (day.blocks) day.blocks = ensureBlockIds(row.day, day.blocks);
    return { day: row.day, payload: JSON.stringify(day) };
  });
  const { entries: _e, days: _d, habitDays: _h, ...settings } = { ...config, ...JSON.parse(meta.config) };
  const text =
    `{"revision":${meta.revision},"data":` +
    JSON.stringify(settings).slice(0, -1) +
    `,"entries":${list(entryRes.results)},"days":${map(days)},"habitDays":${map(habitRes.results)}}}`;
  return new Response(text, {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function putState(request: Request, env: StateEnv): Promise<Response> {
  const raw = await readBody(request, STATE_BODY_MAX_BYTES);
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
      const kept = patch.config as Record<string, unknown>;
      for (const key of ADDITIVE_CONFIG_KEYS)
        if (!Object.hasOwn(rawPatch.config, key) && oldConfig[key] !== undefined) kept[key] = oldConfig[key];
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
    const missing = rawDays?.[date] ? ADDITIVE_DAY_KEYS.filter((key) => !Object.hasOwn(rawDays[date], key)) : [];
    if (missing.length) {
      const row = await env.DB.prepare(
        'SELECT payload FROM tracker_days WHERE day=?',
      )
        .bind(date)
        .first<{ payload: string }>();
      const old = row ? JSON.parse(row.payload) : {};
      for (const key of missing) if (old[key] !== undefined) (day as Record<string, unknown>)[key] = old[key];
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
