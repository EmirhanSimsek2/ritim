import type { CanvasGradeCourse, CanvasGradeItem, CanvasGradesPayload, NewCanvasGrade } from '../src/lib/grades.ts';
import { computeGradebook, diffNewCanvasGrades } from '../src/lib/grades.ts';
import { CanvasError, createCanvasClient, localTime, type CanvasEnv } from './canvas-client.ts';
import { isScanHour, istanbulHour } from './canvas-sync.ts';
import { loadMeta, registerMcpTool } from './mcp.ts';
import { readPrefs, sendPushToAll, type PushEnv } from './push.ts';

// Canvas grade items for the Grades tab (GET /api/canvas/grades, session cookie only) and the MCP `get_grades` tool.
// Read-only: one assignment_groups GET per active course (max 15) through the shared Canvas client.

const MAX_COURSES = 15;
const CACHE_ROW_ID = 'owner';
const GRADE_PUSH_PREFIX = 'canvas-grade:';

export interface CanvasGradesEnv extends CanvasEnv, PushEnv {}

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
  if (items.length === 1) {
    const g = items[0];
    const course = g.courseCode || g.courseName;
    const score = g.max ? `${fmtScore(g.score)} / ${fmtScore(g.max)}` : fmtScore(g.score);
    return {
      title: course ? `Yeni Canvas notu · ${course}` : 'Yeni Canvas notu',
      body: `${g.itemName}: ${score}`,
    };
  }
  const preview = items
    .slice(0, 3)
    .map((g) => {
      const course = g.courseCode || g.courseName;
      const score = g.max ? `${fmtScore(g.score)}/${fmtScore(g.max)}` : fmtScore(g.score);
      return `${course ? `${course} · ` : ''}${g.itemName} (${score})`;
    })
    .join(', ');
  const more = items.length > 3 ? ` +${items.length - 3}` : '';
  return {
    title: `Canvas’ta ${items.length} yeni not açıklandı`,
    body: `${preview}${more}`,
  };
}

type RawSubmission = {
  score?: number | null;
  submitted_at?: string | null;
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
    listed = await client.list<RawCourse>('/api/v1/courses?enrollment_state=active&per_page=50', 2);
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
          2,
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
  await writeServerCanvasGrades(env.DB, fresh, nowMs);
  return Response.json({ ...fresh, fetchedAt: nowMs }, { headers });
}

export type GradesSyncResult = {
  ran: boolean;
  reason?: 'disabled' | 'not_configured' | 'not_due' | 'error';
  newGrades: number;
  pushed: number;
  error?: string;
};

const vapidReady = (env: CanvasGradesEnv) =>
  Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_PUBLIC_KEY.length > 40 && env.VAPID_PRIVATE_KEY.length > 20);

/**
 * Periodic Canvas grades sync (piggybacks on the Canvas scan cron):
 * caches the latest snapshot in D1 for instant cross-device loads and sends a Web Push when a new grade drops.
 */
export async function runCanvasGradesSync(
  env: CanvasGradesEnv,
  { now = new Date(), fetchImpl = fetch, force = false }: { now?: Date; fetchImpl?: typeof fetch; force?: boolean } = {},
): Promise<GradesSyncResult> {
  if (!env.CANVAS_TOKEN?.trim()) return { ran: false, reason: 'not_configured', newGrades: 0, pushed: 0 };
  const prefs = await readPrefs(env);
  if (!force && !prefs.canvasEnabled) return { ran: false, reason: 'disabled', newGrades: 0, pushed: 0 };
  if (!force && !isScanHour(istanbulHour(now), prefs.digestHour)) {
    return { ran: false, reason: 'not_due', newGrades: 0, pushed: 0 };
  }

  const nowMs = now.valueOf();
  const previous = await readServerCanvasGrades(env.DB);
  const fresh = await fetchCanvasGrades(env, fetchImpl);
  if (!fresh.configured || fresh.error) {
    return { ran: true, reason: 'error', newGrades: 0, pushed: 0, error: fresh.error };
  }
  await writeServerCanvasGrades(env.DB, fresh, nowMs);

  if (!previous) return { ran: true, newGrades: 0, pushed: 0 };
  const diff = diffNewCanvasGrades(previous.payload.courses, fresh.courses);
  if (diff.length === 0) return { ran: true, newGrades: 0, pushed: 0 };

  const keys = diff.slice(0, 90).map((g) => `${GRADE_PUSH_PREFIX}${g.courseId}:${g.itemId}`);
  const { results } = await env.DB.prepare(
    `SELECT dedupe_key FROM notification_sent_log WHERE dedupe_key IN (${keys.map(() => '?').join(',')})`,
  )
    .bind(...keys)
    .all<{ dedupe_key: string }>();
  const seen = new Set(results.map((r) => r.dedupe_key));
  const unseen = diff.slice(0, 90).filter((g) => !seen.has(`${GRADE_PUSH_PREFIX}${g.courseId}:${g.itemId}`));
  if (unseen.length === 0) return { ran: true, newGrades: 0, pushed: 0 };

  let pushed = 0;
  if (vapidReady(env)) {
    const msg = formatNewGradesPush(unseen);
    const res = await sendPushToAll(
      env,
      { ...msg, url: '/?bolum=not-durumu', tag: `canvas-grades-${nowMs}` },
      fetchImpl,
    );
    pushed = res.sent;
  }
  await env.DB.batch(
    unseen.map((g) =>
      env.DB.prepare('INSERT OR IGNORE INTO notification_sent_log(dedupe_key,sent_at) VALUES(?,?)').bind(
        `${GRADE_PUSH_PREFIX}${g.courseId}:${g.itemId}`,
        nowMs,
      ),
    ),
  );
  return { ran: true, newGrades: unseen.length, pushed };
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
