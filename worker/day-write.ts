import { blankDay, initialState, type Day } from '../src/lib/model.ts';

// Tek bir günü (tracker_days) oku-değiştir-yaz yapan Bearer uçları (MCP `add_plan_block`, `POST /api/sleep-sync`)
// için sürüm kilitli yazma. `PUT /api/state` ile aynı desen: önce revizyon okunur, sonra gün; yazma yalnızca arada
// başka bir kayıt revizyonu artırmadıysa uygulanır (`last_mutation` koşullu INSERT). Aksi hâlde aynı anda
// telefondan girilen uyku/okuma/not değişikliği eski kopyayla ezilirdi.

export type DayDecision<T> = { write: Day | null; result: T };

export type GuardedDayWriteResult<T> = { ok: true; result: T } | { ok: false };

export async function guardedDayWrite<T>(
  db: D1Database,
  date: string,
  decide: (existing: Day | null) => DayDecision<T>,
  extra: D1PreparedStatement[] = [],
  attempts = 3,
): Promise<GuardedDayWriteResult<T>> {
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
      .prepare('SELECT payload FROM tracker_days WHERE day=?')
      .bind(date)
      .first<{ payload: string }>();
    const existing: Day | null = row ? { ...blankDay(), ...JSON.parse(row.payload) } : null;
    const decision = decide(existing);
    if (!decision.write) return { ok: true, result: decision.result };
    const mutation = crypto.randomUUID();
    const [metaRes] = await db.batch([
      db
        .prepare("UPDATE tracker_meta SET revision=revision+1,last_mutation=? WHERE id='owner' AND revision=?")
        .bind(mutation, revision),
      db
        .prepare(
          "INSERT INTO tracker_days(day,payload) SELECT ?,? WHERE EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?) ON CONFLICT(day) DO UPDATE SET payload=excluded.payload",
        )
        .bind(date, JSON.stringify(decision.write), mutation),
      ...extra,
    ]);
    if (metaRes.meta.changes) return { ok: true, result: decision.result };
  }
  return { ok: false };
}
