// Last success / failure of scheduled jobs ('canvas', 'digest', 'grades'), stored in job_status (0013) for the health line
// in the morning digest and the settings card. 'mail' is the last ingest that carried a real mail (0016), not a heartbeat.

export type JobName = 'canvas' | 'digest' | 'grades' | 'mail';

export type JobStatus = { lastOkAt: number | null; lastErrorAt: number | null; lastError: string | null };

type JobRow = { name: string; last_ok_at: number | null; last_error_at: number | null; last_error: string | null };

export async function readJobStatuses(db: D1Database): Promise<Partial<Record<JobName, JobStatus>>> {
  const { results } = await db
    .prepare("SELECT name,last_ok_at,last_error_at,last_error FROM job_status WHERE name IN ('canvas','digest','grades','mail')")
    .all<JobRow>();
  const out: Partial<Record<JobName, JobStatus>> = {};
  for (const row of results) {
    out[row.name as JobName] = { lastOkAt: row.last_ok_at, lastErrorAt: row.last_error_at, lastError: row.last_error };
  }
  return out;
}

/** Statement recording a success, for callers that batch it with their own writes. */
export const jobOkStatement = (db: D1Database, name: JobName, now: number): D1PreparedStatement =>
  db
    .prepare(
      'INSERT INTO job_status(name,last_ok_at) VALUES(?1,?2) ON CONFLICT(name) DO UPDATE SET last_ok_at=excluded.last_ok_at',
    )
    .bind(name, now);

/** Records a run; a failure keeps the last success time so "stale since" stays measurable. */
export async function recordJob(db: D1Database, name: JobName, now: number, error?: string): Promise<void> {
  if (error === undefined) {
    await jobOkStatement(db, name, now).run();
    return;
  }
  await db
    .prepare(
      `INSERT INTO job_status(name,last_error_at,last_error) VALUES(?1,?2,?3)
       ON CONFLICT(name) DO UPDATE SET last_error_at=excluded.last_error_at, last_error=excluded.last_error`,
    )
    .bind(name, now, error.slice(0, 200))
    .run();
}
