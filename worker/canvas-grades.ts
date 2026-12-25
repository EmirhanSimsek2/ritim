import type { CanvasGradeCourse, CanvasGradeItem, CanvasGradesPayload, NewCanvasGrade } from '../src/lib/grades.ts';
import { computeGradebook } from '../src/lib/grades.ts';
import { CanvasError, createCanvasClient, localTime, type CanvasEnv } from './canvas-client.ts';
import { isDropped } from '../src/lib/academic.ts';
import type { AcademicCourse } from '../src/lib/academic-schema.ts';
import { loadMeta, registerMcpTool } from './mcp.ts';
import { isVapidConfigured, readPrefs, sendPushToAll, type PushEnv } from './push.ts';
import { recordJob } from './job-status.ts';
import { errorDetails } from './diagnostics.ts';

// Canvas grade items for the Grades tab (GET /api/canvas/grades, session cookie only) and the MCP `get_grades` tool.
// Read-only: one assignment_groups GET per active course (max 15) through the shared Canvas client.

const MAX_COURSES = 15;
const CACHE_ROW_ID = 'owner';
const GRADE_NOTIFICATION_INITIALIZED = '__initialized__';

export interface CanvasGradesEnv extends CanvasEnv, PushEnv {
  CANVAS_IGNORED_COURSES?: string;
}
/** A notification that could not be delivered is tried again on later runs until the grade is this old. */
const PUSH_RETRY_MS = 24 * 3_600_000;

type ServerGradesCache = {
  payload: CanvasGradesPayload;
  fetchedAt: number;
};

export async function readServerCanvasGrades(db: D1Database): Promise<ServerGradesCache | null> {
  try {
    const row = await db
      .prepare('SELECT payload, fetched_at FROM canvas_grades_cache WHERE id=?')
      .bind(CACHE_ROW_ID)
      .first<{ payload: string; fetched_at: number }>();
    if (!row || !row.payload || typeof row.fetched_at !== 'number') return null;
    const parsed = JSON.parse(row.payload) as CanvasGradesPayload;
    if (!parsed || !Array.isArray(parsed.courses)) return null;
    return { payload: parsed, fetchedAt: row.fetched_at };
  } catch {
    return null;
  }
}

export async function writeServerCanvasGrades(
  db: D1Database,
  payload: CanvasGradesPayload,
  fetchedAt: number,
): Promise<void> {
  try {
    await db
      .prepare(
        'INSERT INTO canvas_grades_cache(id, payload, fetched_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, fetched_at=excluded.fetched_at',
      )
      .bind(CACHE_ROW_ID, JSON.stringify(payload), fetchedAt)
      .run();
  } catch {
    // Cache writes never break live grade fetching (e.g. before migration 0014 is applied).
  }
}

const fmtScore = (n: number) => String(Math.round(n * 10) / 10);

export function formatNewGradesPush(items: readonly NewCanvasGrade[]): { title: string; body: string } {
  const lines = items.map((g) => {
    const course = g.courseCode || g.courseName;
    const max = g.max === null ? '?' : fmtScore(g.max);
    return `${course}: ${g.itemName} - ${fmtScore(g.score)}/${max}`;
  });
  return {
    title: items.length === 1 ? 'Yeni Canvas notu' : `Canvas’ta ${items.length} yeni not`,
    body: lines.join('\n'),
  };
}

type RawSubmission = {
  score?: number | null;
  submitted_at?: string | null;
  graded_at?: string | null;
  workflow_state?: string;
  missing?: boolean;
  excused?: boolean | null;
};
type RawAssignment = {
  id: number;
  name?: string;
  due_at?: string | null;
  points_possible?: number | null;
  omit_from_final_grade?: boolean;
  submission?: RawSubmission;
};
type RawGroup = { name?: string; assignments?: RawAssignment[] };
type RawCourse = { id: number; name?: string; course_code?: string; access_restricted_by_date?: boolean };

export type CanvasGradesResult = CanvasGradesPayload;

function toItem(group: string, a: RawAssignment): CanvasGradeItem {
  const s = a.submission;
  // Canvas returns a score only once graded; an ungraded/unsubmitted item stays null (empty, not 0).
  const graded = typeof s?.score === 'number' && s.workflow_state !== 'pending_review';
  return {
    id: String(a.id),
    name: a.name ?? '',
    group,
    score: graded && typeof s?.score === 'number' ? s.score : null,
    max: typeof a.points_possible === 'number' && a.points_possible > 0 ? a.points_possible : null,
    gradedAt: s?.graded_at ?? null,
    excused: Boolean(s?.excused),
    missing: Boolean(s?.missing),
    submitted: Boolean(s?.submitted_at),
    due: localTime(a.due_at),
  };
}

export async function fetchCanvasGrades(env: CanvasEnv, fetcher?: typeof fetch): Promise<CanvasGradesResult> {
  if (!env.CANVAS_TOKEN?.trim()) return { configured: false, courses: [], partial: false, errors: [] };
  let client;
  try {
    client = createCanvasClient(env, fetcher);
  } catch (cause) {
    return { configured: false, courses: [], partial: false, errors: [], error: (cause as Error).message };
  }
  let listed;
  try {
    listed = await client.list<RawCourse>('/api/v1/courses?enrollment_state=active&per_page=50', 1);
  } catch (cause) {
    if (!(cause instanceof CanvasError)) throw cause;
    return { configured: true, courses: [], partial: false, errors: [], error: cause.message };
  }
  const usable = listed.items.filter((c) => typeof c.id === 'number' && !c.access_restricted_by_date);
  const courses: CanvasGradeCourse[] = [];
  const errors: { courseId: number; error: string }[] = [];
  let partial = listed.partial || usable.length > MAX_COURSES;
  // Fetch course assignment groups in parallel so the Grades refresh finishes quickly within Workers limits.
  const settled = await Promise.all(
    usable.slice(0, MAX_COURSES).map(async (c) => {
      try {
        const groups = await client.list<RawGroup>(
          `/api/v1/courses/${c.id}/assignment_groups?include[]=assignments&include[]=submission&per_page=50`,
          1,
        );
        return {
          ok: true as const,
          partial: groups.partial,
          course: {
            id: c.id,
            code: c.course_code ?? '',
            name: c.name ?? '',
            items: groups.items.flatMap((g) =>
              (g.assignments ?? []).filter((a) => !a.omit_from_final_grade).map((a) => toItem(g.name ?? '', a)),
            ),
          },
        };
      } catch (cause) {
        if (!(cause instanceof CanvasError)) throw cause;
        return { ok: false as const, courseId: c.id, error: cause.message };
      }
    }),
  );
  for (const item of settled) {
    if (item.ok) {
      partial ||= item.partial;
      courses.push(item.course);
    } else {
      errors.push({ courseId: item.courseId, error: item.error });
    }
  }
  return { configured: true, courses, partial: partial || client.partial, errors };
}

/** GET /api/canvas/grades (already behind the session-cookie check in worker/index.ts). */
export async function canvasGradesRequest(request: Request, env: CanvasGradesEnv): Promise<Response | null> {
  if (request.method !== 'GET') return null;
  const headers = { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff' };
  const url = new URL(request.url);
  if (url.searchParams.get('cached') === '1') {
    const cached = await readServerCanvasGrades(env.DB);
    if (cached) {
      return Response.json(
        { ...cached.payload, fetchedAt: cached.fetchedAt, cached: true },
        { headers },
      );
    }
    return Response.json(
      { configured: Boolean(env.CANVAS_TOKEN?.trim()), courses: [], partial: false, errors: [], cached: true, fetchedAt: 0 },
      { headers },
    );
  }
  const fresh = await fetchCanvasGrades(env);
  if (!fresh.configured) {
    return Response.json(fresh, { headers });
  }
  if (fresh.error) {
    const cached = await readServerCanvasGrades(env.DB);
    if (cached && cached.payload.courses.length > 0) {
      return Response.json(
        { ...cached.payload, fetchedAt: cached.fetchedAt, cached: true, error: fresh.error },
        { headers },
      );
    }
    return Response.json(fresh, { headers });
  }
  const nowMs = Date.now();
  const merged = fresh.errors.length ? keepFailedCourses(fresh, await readServerCanvasGrades(env.DB)) : fresh;
  await writeServerCanvasGrades(env.DB, merged, nowMs);
  return Response.json({ ...merged, fetchedAt: nowMs }, { headers });
}

export type GradesSyncResult = {
  ran: boolean;
  reason?: 'not_configured' | 'not_due' | 'error';
  newGrades: number;
  pushed: number;
  error?: string;
};

/** `CANVAS_IGNORED_COURSES` entries match the start of a course code or any part of its name. */
function ignoredCourses(env: CanvasGradesEnv): (course: CanvasGradeCourse) => boolean {
  const terms = (env.CANVAS_IGNORED_COURSES ?? '').split(',').map((term) => term.trim().toUpperCase()).filter(Boolean);
  return ({ code, name }) => {
    const upperCode = code.trim().toUpperCase();
    return terms.some(
      (term) =>
        (upperCode.startsWith(term) && !/^[A-Z0-9]/.test(upperCode.slice(term.length))) ||
        name.toUpperCase().includes(term),
    );
  };
}

/** Courses marked "I dropped this course" in the Academic tab; Canvas codes carry a section ("EE101-S1"). */
async function droppedCourses(env: CanvasGradesEnv): Promise<(course: CanvasGradeCourse) => boolean> {
  const row = await env.DB.prepare("SELECT json_extract(config,'$.academic.courses') AS courses FROM tracker_meta WHERE id='owner'").first<{
    courses: string | null;
  }>();
  const courses = JSON.parse(row?.courses ?? '[]') as AcademicCourse[];
  const patterns = courses
    .filter(isDropped)
    .flatMap((course) => [course.code, course.takenAs].filter(Boolean))
    .map((code) => new RegExp(`^${[...code].join('\\s*')}(?![A-Z0-9])`, 'i'));
  return ({ code }) => patterns.some((pattern) => pattern.test(code.trim()));
}

/** A course Canvas failed to return keeps its last known grades instead of vanishing from the page. */
function keepFailedCourses(fresh: CanvasGradesResult, cached: ServerGradesCache | null): CanvasGradesResult {
  const failed = new Set(fresh.errors.map((item) => item.courseId));
  const kept = cached?.payload.courses.filter((course) => failed.has(course.id)) ?? [];
  return kept.length ? { ...fresh, courses: [...fresh.courses, ...kept] } : fresh;
}

/**
 * Periodic Canvas grades sync (piggybacks on the Canvas scan cron):
 * caches the latest snapshot and tracks each assignment's graded_at independently of the Grades page cache.
 */
export async function runCanvasGradesSync(
  env: CanvasGradesEnv,
  options: { now?: Date; fetchImpl?: typeof fetch; force?: boolean } = {},
): Promise<GradesSyncResult> {
  const now = (options.now ?? new Date()).valueOf();
  // Status rows are informative only: a failed write must not hide the result of the run.
  const record = (error?: string) => recordJob(env.DB, 'grades', now, error).catch(() => {});
  try {
    const result = await syncCanvasGrades(env, options);
    if (result.ran) await record(result.reason === 'error' ? (result.error ?? 'Canvas error') : undefined);
    return result;
  } catch (cause) {
    const { error, db } = errorDetails(cause);
    await record(db ?? error);
    throw cause;
  }
}

async function syncCanvasGrades(
  env: CanvasGradesEnv,
  { now = new Date(), fetchImpl = fetch, force = false }: { now?: Date; fetchImpl?: typeof fetch; force?: boolean } = {},
): Promise<GradesSyncResult> {
  if (!env.CANVAS_TOKEN?.trim()) return { ran: false, reason: 'not_configured', newGrades: 0, pushed: 0 };
  const prefs = await readPrefs(env);
  if (!force && now.getUTCMinutes() % 15 !== 0) {
    return { ran: false, reason: 'not_due', newGrades: 0, pushed: 0 };
  }

  const nowMs = now.valueOf();
  const fresh = await fetchCanvasGrades(env, fetchImpl);
  if (!fresh.configured || fresh.error) {
    return { ran: true, reason: 'error', newGrades: 0, pushed: 0, error: fresh.error };
  }
  await writeServerCanvasGrades(
    env.DB,
    fresh.errors.length ? keepFailedCourses(fresh, await readServerCanvasGrades(env.DB)) : fresh,
    nowMs,
  );
  const isIgnored = ignoredCourses(env);
  const isLeft = await droppedCourses(env);

  const { results: storedRows } = await env.DB.prepare(
    'SELECT state_key, graded_at FROM canvas_grade_notification_state',
  ).all<{ state_key: string; graded_at: string }>();
  const stored = new Map(storedRows.map((row) => [row.state_key, row.graded_at]));
  const firstRun = !stored.has(GRADE_NOTIFICATION_INITIALIZED);
  const current: { key: string; gradedAt: string }[] = [];
  const changed: NewCanvasGrade[] = [];
  /** Grades that are too old to be tried again after a failed push. */
  const expired = new Set<string>();

  for (const course of fresh.courses) {
    if (isIgnored(course)) continue;
    // Recorded as seen without a push, so undoing the drop does not send the old grades at once.
    const silent = isLeft(course);
    for (const item of course.items) {
      if (!item.gradedAt) continue;
      const key = `${course.id}:${item.id}`;
      current.push({ key, gradedAt: item.gradedAt });
      if (!firstRun && !silent && stored.get(key) !== item.gradedAt && typeof item.score === 'number') {
        if (nowMs - Date.parse(item.gradedAt) > PUSH_RETRY_MS) expired.add(key);
        changed.push({
          courseId: course.id,
          courseCode: course.code,
          courseName: course.name,
          itemId: item.id,
          itemName: item.name,
          score: item.score,
          max: item.max,
        });
      }
    }
  }

  let pushed = 0;
  let undelivered = false;
  if (!firstRun && changed.length > 0 && prefs.gradeNotificationsEnabled && isVapidConfigured(env)) {
    const res = await sendPushToAll(
      env,
      { ...formatNewGradesPush(changed), url: '/?bolum=not-durumu', tag: `canvas-grades-${nowMs}` },
      fetchImpl,
    );
    pushed = res.sent;
    undelivered = res.sent === 0 && res.failed > 0;
  }

  // Marked as seen only after the push: if no device could be reached, the next run sends these grades again.
  const retry = new Set(
    undelivered ? changed.map((g) => `${g.courseId}:${g.itemId}`).filter((key) => !expired.has(key)) : [],
  );
  const stateWrites = current
    .filter(({ key, gradedAt }) => stored.get(key) !== gradedAt && !retry.has(key))
    .map(({ key, gradedAt }) =>
      env.DB.prepare(
        'INSERT INTO canvas_grade_notification_state(state_key, graded_at) VALUES(?,?) ON CONFLICT(state_key) DO UPDATE SET graded_at=excluded.graded_at',
      ).bind(key, gradedAt),
    );
  if (firstRun) {
    stateWrites.push(
      env.DB.prepare(
        'INSERT OR IGNORE INTO canvas_grade_notification_state(state_key, graded_at) VALUES(?,?)',
      ).bind(GRADE_NOTIFICATION_INITIALIZED, ''),
    );
  }
  if (stateWrites.length) await env.DB.batch(stateWrites);
  return { ran: true, newGrades: changed.length, pushed };
}

registerMcpTool({
  name: 'get_grades',
  description:
    'Get the Ritim Grades tab summary per course: syllabus weights, graded share of the weight, weighted average over the graded part, pass-rule status, and the average needed on the rest. Canvas grades are read live (read-only); ungraded items are empty, not 0.',
  scope: 'mcp-read',
  inputSchema: { type: 'object', properties: { includeItems: { type: 'boolean' } } },
  handler: async (args, env) => {
    const { config } = await loadMeta(env);
    const canvas = await fetchCanvasGrades(env);
    const includeItems = args.includeItems === true;
    const courses = computeGradebook(config.gradebook, canvas.courses).map(({ course, result }) => ({
      code: course.code,
      name: course.name,
      canvasCourseId: result.canvasCourseId,
      average: result.average,
      gradedWeight: result.gradedWeight,
      totalWeight: result.totalWeight,
      neededOnRest: result.neededOnRest,
      unconfirmedWeights: course.unconfirmed,
      note: course.note || null,
      components: result.components.map((c) => ({
        label: c.label,
        weight: c.weight,
        expected: c.count,
        graded: c.graded,
        pct: c.pct,
        gradedWeight: c.gradedWeight,
      })),
      rules: result.rules.map((r) => ({
        rule:
          r.rule.kind === 'overallMin'
            ? `overall >= ${r.rule.min}`
            : `${course.components.find((c) => c.id === (r.rule as { componentId: string }).componentId)?.label ?? '?'} >= ${r.rule.min}`,
        status: r.status,
        value: r.value,
      })),
      ...(includeItems
        ? {
            items: result.entries.map((e) => ({
              source: e.source,
              label: e.label,
              component: course.components.find((c) => c.id === e.componentId)?.label ?? null,
              score: e.score,
              max: e.max,
              pct: e.pct === null ? null : Math.round(e.pct * 100) / 100,
            })),
          }
        : {}),
    }));
    return [
      {
        type: 'text',
        text: JSON.stringify(
          {
            canvas: { configured: canvas.configured, partial: canvas.partial, error: canvas.error ?? null, errors: canvas.errors },
            courses,
            note: courses.length === 0 ? 'Gradebook is empty; set it up in the Ritim Grades tab.' : undefined,
          },
          null,
          2,
        ),
      },
    ];
  },
});
