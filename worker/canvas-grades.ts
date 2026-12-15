import type { CanvasGradeCourse, CanvasGradeItem, CanvasGradesPayload } from '../src/lib/grades.ts';
import { computeGradebook } from '../src/lib/grades.ts';
import { CanvasError, createCanvasClient, localTime, type CanvasEnv } from './canvas-client.ts';
import { loadMeta, registerMcpTool } from './mcp.ts';

// Canvas grade items for the Grades tab (GET /api/canvas/grades, session cookie only) and the MCP `get_grades` tool.
// Read-only: one assignment_groups GET per active course (max 15) through the shared Canvas client.

const MAX_COURSES = 15;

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
export async function canvasGradesRequest(request: Request, env: CanvasEnv): Promise<Response | null> {
  if (request.method !== 'GET') return null;
  return Response.json(await fetchCanvasGrades(env), {
    headers: { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff' },
  });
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
