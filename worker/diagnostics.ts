import { digest } from './crypto.ts';
import { fail, readJsonObject, reply } from './http.ts';

// Production logs that say where something failed without copying user data: messages and request bodies can hold
// notes, mail or tokens, so only the error class, code locations and known database error texts are logged.

const DB_ERROR =
  /(no such (?:table|column): [\w.]+|(?:UNIQUE|NOT NULL|CHECK) constraint failed: [\w., ]+|too many SQL variables|database is locked|SQLITE_[A-Z_]+|string or blob too big)/;
const MAX_FRAMES = 6;

/** Keeps only `at name (file:line:col)` lines; addresses lose their query, which may hold a token. */
export function stackFrames(stack: unknown, max = MAX_FRAMES): string[] {
  if (typeof stack !== 'string') return [];
  return stack
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^at \S.*:\d+(?::\d+)?\)?$/.test(line) || /^[\w$.<>/]*@\S+:\d+:\d+$/.test(line))
    .slice(0, max)
    .map((line) => line.replace(/[?#][^:)\s]*/g, '').slice(0, 200));
}

export function errorDetails(error: unknown): { error: string; db?: string; stack: string[] } {
  if (!(error instanceof Error)) return { error: 'UnknownError', stack: [] };
  const db = DB_ERROR.exec(error.message)?.[1];
  return { error: error.name || 'Error', ...(db ? { db } : {}), stack: stackFrames(error.stack) };
}

/** A migration is not applied yet; any other database error is a real failure. */
export const isMissingSchema = (error: unknown): boolean =>
  error instanceof Error && /no such (?:table|column)/.test(error.message);

export function logRequestError(requestId: string, method: string, path: string, error: unknown): void {
  console.error('worker: unhandled error', { requestId, method, path, ...errorDetails(error) });
}

export function logCronFailure(job: string, error: unknown): void {
  console.error('cron: job failed', { job, ...errorDetails(error) });
}

const HOUR = 3_600_000;
const MAX_REPORTS_PER_HOUR = 20;
const word = (value: unknown, max: number) =>
  typeof value === 'string' ? value.replace(/[^\w .:/()-]/g, '').slice(0, max) : '';

/** `POST /api/client-errors` (signed-in only): a crash in the browser, written to the Worker log. */
export async function clientErrorRequest(request: Request, env: { DB: D1Database }): Promise<Response> {
  const data = await readJsonObject(request, 8000);
  if (!data) return fail(400, 'invalid_request', 'İstek biçimini kontrol et.');
  const now = Date.now();
  const row = await env.DB.prepare(
    'INSERT INTO login_attempts(bucket,attempts,expires_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts',
  )
    .bind(await digest(`client-errors:${Math.floor(now / HOUR)}`), now + 2 * HOUR)
    .first<{ attempts: number }>();
  if ((row?.attempts ?? 99) <= MAX_REPORTS_PER_HOUR)
    console.error('client: error', {
      error: word(data.name, 60) || 'Error',
      where: word(data.where, 60),
      stack: stackFrames(data.stack),
    });
  return reply({ ok: true });
}
