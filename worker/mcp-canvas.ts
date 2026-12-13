import { CanvasError, createCanvasClient, htmlToText, localTime, type CanvasClient } from './canvas-client.ts';
import {
  activeCourses,
  courseLabel,
  perCourse,
  recentAnnouncements,
  upcomingAssignments,
  type CanvasAssignment,
  type CanvasSubmission,
} from './canvas-queries.ts';
import { registerMcpTool, type McpEnv } from './mcp.ts';

// Read-only MCP tools over the user's Canvas LMS account (courses, grades, upcoming work, announcements).
// See canvas-client.ts for the token / origin / subrequest safety rules.

const text = (data: unknown) => [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }];

function courseIdArg(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const s = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{1,12}$/.test(s)) throw new CanvasError('courseId sayısal bir Canvas ders kimliği olmalı.');
  return Number(s);
}

function daysArg(raw: unknown, fallback: number, max: number): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : fallback;
  return Math.max(1, Math.min(max, n));
}

function submissionView(s: CanvasSubmission | undefined) {
  if (!s) return null;
  return {
    score: s.score ?? null,
    grade: s.grade ?? null,
    state: s.workflow_state ?? null,
    submittedAt: localTime(s.submitted_at),
    gradedAt: localTime(s.graded_at),
    late: Boolean(s.late),
    missing: Boolean(s.missing),
    excused: Boolean(s.excused),
  };
}

function client(env: McpEnv): CanvasClient {
  return createCanvasClient(env);
}

registerMcpTool({
  name: 'list_canvas_courses',
  description: 'List active Canvas LMS courses with term and current/final score and grade (read-only).',
  scope: 'mcp-read',
  inputSchema: { type: 'object', properties: {} },
  handler: async (_args, env) => {
    const canvas = client(env);
    const { courses, partial } = await activeCourses(canvas);
    return text({
      partial,
      courses: courses.map((c) => {
        const e = c.enrollments?.find((x) => x.type === 'student') ?? c.enrollments?.[0];
        return {
          ...courseLabel(c),
          code: c.course_code ?? null,
          term: c.term?.name ?? null,
          currentScore: e?.computed_current_score ?? null,
          currentGrade: e?.computed_current_grade ?? null,
          finalScore: e?.computed_final_score ?? null,
          finalGrade: e?.computed_final_grade ?? null,
        };
      }),
    });
  },
});

registerMcpTool({
  name: 'get_canvas_grades',
  description:
    'Get per-assignment Canvas scores (score, points possible, submission state, late/missing) for one course (courseId) or all active courses (read-only).',
  scope: 'mcp-read',
  inputSchema: {
    type: 'object',
    properties: { courseId: { type: 'number', description: 'Canvas course id from list_canvas_courses (optional)' } },
  },
  handler: async (args, env) => {
    const canvas = client(env);
    const only = courseIdArg(args.courseId);
    const listed = only === null ? await activeCourses(canvas) : { courses: [{ id: only }], partial: false };
    const { results, errors } = await perCourse(listed.courses, (c) =>
      canvas.list<CanvasAssignment>(
        `/api/v1/courses/${c.id}/assignments?include[]=submission&order_by=due_at&per_page=100`,
      ),
    );
    return text({
      partial: listed.partial || canvas.partial || results.some((r) => r.value.partial),
      courses: results.map(({ course, value }) => ({
        ...courseLabel(course),
        assignments: value.items.map((a) => ({
          name: a.name ?? null,
          due: localTime(a.due_at),
          pointsPossible: a.points_possible ?? null,
          countsTowardGrade: !a.omit_from_final_grade,
          submission: submissionView(a.submission),
          url: a.html_url ?? null,
        })),
      })),
      errors,
    });
  },
});

registerMcpTool({
  name: 'list_canvas_upcoming',
  description:
    'List Canvas assignments due in the next N days (1-60, default 14) across active courses, with submission state. Times are Europe/Istanbul (read-only).',
  scope: 'mcp-read',
  inputSchema: { type: 'object', properties: { days: { type: 'number' } } },
  handler: async (args, env) => {
    const canvas = client(env);
    const days = daysArg(args.days, 14, 60);
    const listed = await activeCourses(canvas);
    const { items, errors, partial } = await upcomingAssignments(canvas, listed.courses, days);
    const upcoming = items.map(({ course, assignment: a }) => ({
      ...courseLabel(course),
      name: a.name ?? null,
      due: localTime(a.due_at),
      pointsPossible: a.points_possible ?? null,
      submitted: Boolean(a.submission?.submitted_at),
      submission: submissionView(a.submission),
      url: a.html_url ?? null,
    }));
    return text({
      days,
      partial: listed.partial || canvas.partial || partial,
      upcoming,
      errors,
    });
  },
});

registerMcpTool({
  name: 'list_canvas_announcements',
  description:
    'List Canvas announcements from the last N days (1-60, default 14) for one course (courseId) or all active courses, as plain text (read-only).',
  scope: 'mcp-read',
  inputSchema: {
    type: 'object',
    properties: {
      courseId: { type: 'number', description: 'Canvas course id (optional)' },
      days: { type: 'number' },
    },
  },
  handler: async (args, env) => {
    const canvas = client(env);
    const only = courseIdArg(args.courseId);
    const days = daysArg(args.days, 14, 60);
    const listed = only === null ? await activeCourses(canvas) : { courses: [{ id: only }], partial: false };
    if (listed.courses.length === 0) return text({ days, partial: listed.partial, announcements: [] });
    const names = new Map(listed.courses.map((c) => [`course_${c.id}`, courseLabel(c)]));
    const { items, partial } = await recentAnnouncements(canvas, listed.courses, days);
    return text({
      days,
      partial: listed.partial || partial,
      announcements: items.map((a) => ({
        ...(names.get(a.context_code ?? '') ?? { courseId: null, course: a.context_code ?? null }),
        title: a.title ?? '',
        posted: localTime(a.posted_at),
        author: a.author?.display_name ?? null,
        text: htmlToText(a.message),
        url: a.html_url ?? null,
      })),
    });
  },
});
