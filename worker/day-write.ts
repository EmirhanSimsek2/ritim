import { blankDay, daySchema, initialState, type Day, type TrackerState } from '../src/lib/model.ts';
import { ensureBlockIds } from '../src/lib/timeline.ts';

// Tek bir günü (tracker_days) oku-değiştir-yaz yapan Bearer uçları (MCP `add_plan_block`, `POST /api/sleep-sync`)
// için sürüm kilitli yazma. `PUT /api/state` ile aynı desen: önce revizyon okunur, sonra gün; yazma yalnızca arada
// başka bir kayıt revizyonu artırmadıysa uygulanır (`last_mutation` koşullu INSERT). Aksi hâlde aynı anda
// telefondan girilen uyku/okuma/not değişikliği eski kopyayla ezilirdi.

export type DayDecision<T> = { write: Day | null; result: T };

export type GuardedDayWriteResult<T> = { ok: true; result: T } | { ok: false };

/** Stored day payload → full day; blocks saved without an id get their stable derived one. */
export function hydrateDay(date: string, raw: unknown): Day {
  const day = { ...blankDay(), ...(raw as Partial<Day>) };
  return { ...day, blocks: ensureBlockIds(date, day.blocks) };
}

export async function guardedDayWrite<T>(
  db: D1Database,
  date: string,
  decide: (existing: Day | null) => DayDecision<T>,
  extra: D1PreparedStatement[] = [],
  attempts = 3,
): Promise<GuardedDayWriteResult<T>> {
  return guardedRowWrite(
    db,
    'tracker_days',
    date,
    (raw) => decide(raw ? hydrateDay(date, raw) : null),
    extra,
    attempts,
  );
}

// Same revision-locked pattern for the other per-key tracker tables (used by MCP habit / entry tools).
// Table names come from this fixed map only, never from input.
const ROW_TABLES = {
  tracker_days: 'day',
  tracker_habit_days: 'day',
  tracker_entries: 'id',
} as const;

export type GuardedTable = keyof typeof ROW_TABLES;

export async function guardedRowWrite<P, T>(
  db: D1Database,
  table: GuardedTable,
  key: string,
  decide: (existing: unknown | null) => { write: P | null; result: T },
  extra: D1PreparedStatement[] = [],
  attempts = 3,
): Promise<GuardedDayWriteResult<T>> {
  const column = ROW_TABLES[table];
  const { entries: _e, days: _d, habitDays: _h, ...defaults } = initialState();
  await db
    .prepare("INSERT OR IGNORE INTO tracker_meta(id,revision,config) VALUES('owner',0,?)")
    .bind(JSON.stringify(defaults))
    .run();
  for (let i = 0; i < attempts; i++) {
    const meta = await db
      .prepare("SELECT revision FROM tracker_meta WHERE id='owner'")
      .first<{ revision: number }>();
    const revision = meta?.revision ?? 0;
    const row = await db
      .prepare(`SELECT payload FROM ${table} WHERE ${column}=?`)
      .bind(key)
      .first<{ payload: string }>();
    const decision = decide(row ? JSON.parse(row.payload) : null);
    if (!decision.write) return { ok: true, result: decision.result };
    const mutation = crypto.randomUUID();
    const [metaRes] = await db.batch([
      db
        .prepare("UPDATE tracker_meta SET revision=revision+1,last_mutation=? WHERE id='owner' AND revision=?")
        .bind(mutation, revision),
      db
        .prepare(
          `INSERT INTO ${table}(${column},payload) SELECT ?,? WHERE EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?) ON CONFLICT(${column}) DO UPDATE SET payload=excluded.payload`,
        )
        .bind(key, JSON.stringify(decision.write), mutation),
      ...extra,
    ]);
    if (metaRes.meta.changes) return { ok: true, result: decision.result };
  }
  return { ok: false };
}

/** Deletes one row under the same revision lock; `result` is the deleted payload, or null when there was no such row. */
export async function guardedRowDelete(
  db: D1Database,
  table: GuardedTable,
  key: string,
  attempts = 3,
): Promise<GuardedDayWriteResult<unknown | null>> {
  const column = ROW_TABLES[table];
  for (let i = 0; i < attempts; i++) {
    const meta = await db
      .prepare("SELECT revision FROM tracker_meta WHERE id='owner'")
      .first<{ revision: number }>();
    const row = await db
      .prepare(`SELECT payload FROM ${table} WHERE ${column}=?`)
      .bind(key)
      .first<{ payload: string }>();
    if (!meta || !row) return { ok: true, result: null };
    const mutation = crypto.randomUUID();
    const [metaRes] = await db.batch([
      db
        .prepare("UPDATE tracker_meta SET revision=revision+1,last_mutation=? WHERE id='owner' AND revision=?")
        .bind(mutation, meta.revision),
      db
        .prepare(
          `DELETE FROM ${table} WHERE ${column}=? AND EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?)`,
        )
        .bind(key, mutation),
    ]);
    if (metaRes.meta.changes) return { ok: true, result: JSON.parse(row.payload) };
  }
  return { ok: false };
}

/**
 * Same revision lock for a plan action from `src/lib/plan-actions.ts` that touches one or more days (e.g. moving a
 * block): all changed days are written in one batch under a single revision bump. `action` gets a state holding the
 * current config (running timer included) and only the listed days; it throws to reject.
 */
export async function guardedPlanWrite(
  db: D1Database,
  dates: string[],
  action: (state: TrackerState) => TrackerState,
  attempts = 3,
): Promise<GuardedDayWriteResult<TrackerState>> {
  const { entries: _e, days: _d, habitDays: _h, ...defaults } = initialState();
  const keys = [...new Set(dates)];
  await db
    .prepare("INSERT OR IGNORE INTO tracker_meta(id,revision,config) VALUES('owner',0,?)")
    .bind(JSON.stringify(defaults))
    .run();
  for (let i = 0; i < attempts; i++) {
    // One batch = one transaction, so the days always belong to the revision they are checked against.
    const [metaRes, daysRes] = await db.batch([
      db.prepare("SELECT revision,config FROM tracker_meta WHERE id='owner'"),
      db.prepare(`SELECT day,payload FROM tracker_days WHERE day IN (${keys.map(() => '?').join(',')})`).bind(...keys),
    ]);
    const [meta] = metaRes.results as { revision: number; config: string }[];
    const before: TrackerState = {
      ...defaults,
      ...JSON.parse(meta.config),
      entries: [],
      habitDays: {},
      days: Object.fromEntries(
        (daysRes.results as { day: string; payload: string }[]).map((r) => [r.day, hydrateDay(r.day, JSON.parse(r.payload))]),
      ),
    };
    const after = action(before);
    const changed = keys.filter((date) => after.days[date] && after.days[date] !== before.days[date]);
    if (!changed.length) return { ok: true, result: after };
    const mutation = crypto.randomUUID();
    const [updated] = await db.batch([
      db
        .prepare("UPDATE tracker_meta SET revision=revision+1,last_mutation=? WHERE id='owner' AND revision=?")
        .bind(mutation, meta.revision),
      ...changed.map((date) => {
        const parsed = daySchema.safeParse(after.days[date]);
        if (!parsed.success) throw Error(parsed.error.issues[0]?.message ?? 'Günü kontrol et.');
        return db
          .prepare(
            "INSERT INTO tracker_days(day,payload) SELECT ?,? WHERE EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?) ON CONFLICT(day) DO UPDATE SET payload=excluded.payload",
          )
          .bind(date, JSON.stringify(parsed.data), mutation);
      }),
    ]);
    if (updated.meta.changes) return { ok: true, result: after };
  }
  return { ok: false };
}
