import { CanvasError, type CanvasClient } from './canvas-client.ts';

// Canvas reads shared by the MCP tools (mcp-canvas.ts) and the cron scan / morning digest (canvas-sync.ts).
// Read-only; see canvas-client.ts for the token / origin / subrequest safety rules.

export const MAX_COURSES = 15;

export type CanvasEnrollment = {
  type?: string;
  computed_current_score?: number | null;
  computed_current_grade?: string | null;
  computed_final_score?: number | null;
  computed_final_grade?: string | null;
};

export type CanvasCourse = {
  id: number;
  name?: string;
  course_code?: string;
  access_restricted_by_date?: boolean;
  term?: { name?: string } | null;
  enrollments?: CanvasEnrollment[];
};

export type CanvasSubmission = {
  score?: number | null;
  grade?: string | null;
  submitted_at?: string | null;
  graded_at?: string | null;
  workflow_state?: string;
  late?: boolean;
  missing?: boolean;
  excused?: boolean | null;
};

export type CanvasAssignment = {
  id: number;
  name?: string;
  due_at?: string | null;
  points_possible?: number | null;
  html_url?: string;
  omit_from_final_grade?: boolean;
  /** e.g. ['online_upload'], ['on_paper'], ['none'], ['external_tool']. */
  submission_types?: string[];
  submission?: CanvasSubmission;
};

export type CanvasAnnouncement = {
  id: number;
  title?: string;
  message?: string | null;
  posted_at?: string | null;
  context_code?: string;
  html_url?: string;
  author?: { display_name?: string } | null;
};

export async function activeCourses(client: CanvasClient): Promise<{ courses: CanvasCourse[]; partial: boolean }> {
  const { items, partial } = await client.list<CanvasCourse>(
    '/api/v1/courses?enrollment_state=active&include[]=total_scores&include[]=term&per_page=50',
    2,
  );
  const usable = items.filter((c) => typeof c.id === 'number' && !c.access_restricted_by_date);
  return { courses: usable.slice(0, MAX_COURSES), partial: partial || usable.length > MAX_COURSES };
}

export function courseLabel(c: CanvasCourse) {
  return { courseId: c.id, course: c.name ?? c.course_code ?? String(c.id) };
}

/** Runs `fn` for each course; a failing course is reported instead of failing the whole call. */
export async function perCourse<T>(
  courses: CanvasCourse[],
  fn: (c: CanvasCourse) => Promise<T>,
): Promise<{ results: { course: CanvasCourse; value: T }[]; errors: { courseId: number; error: string }[] }> {
  const results: { course: CanvasCourse; value: T }[] = [];
  const errors: { courseId: number; error: string }[] = [];
  for (const course of courses) {
    try {
      results.push({ course, value: await fn(course) });
    } catch (cause) {
      if (!(cause instanceof CanvasError)) throw cause;
      errors.push({ courseId: course.id, error: cause.message });
    }
  }
  return { results, errors };
}

/** Assignments due within `days` from `now` across `courses`, sorted by due time. */
export async function upcomingAssignments(
  client: CanvasClient,
  courses: CanvasCourse[],
  days: number,
  now = Date.now(),
): Promise<{
  items: { course: CanvasCourse; assignment: CanvasAssignment }[];
  errors: { courseId: number; error: string }[];
  partial: boolean;
}> {
  const until = now + days * 86_400_000;
  const { results, errors } = await perCourse(courses, (c) =>
    client.list<CanvasAssignment>(
      `/api/v1/courses/${c.id}/assignments?bucket=future&include[]=submission&order_by=due_at&per_page=50`,
      2,
    ),
  );
  const items = results
    .flatMap(({ course, value }) =>
      value.items
        .filter((a) => {
          const due = a.due_at ? Date.parse(a.due_at) : NaN;
          return Number.isFinite(due) && due >= now && due <= until;
        })
        .map((assignment) => ({ course, assignment })),
    )
    .sort((a, b) => a.assignment.due_at!.localeCompare(b.assignment.due_at!));
  return { items, errors, partial: results.some((r) => r.value.partial) };
}

/** Announcements of `courses` posted in the last `days` days (one request for all courses), newest first. */
export async function recentAnnouncements(
  client: CanvasClient,
  courses: CanvasCourse[],
  days: number,
  now = Date.now(),
): Promise<{ items: CanvasAnnouncement[]; partial: boolean }> {
  if (courses.length === 0) return { items: [], partial: false };
  const start = new Date(now - days * 86_400_000).toISOString().slice(0, 10);
  const end = new Date(now + 86_400_000).toISOString().slice(0, 10);
  const contexts = courses.map((c) => `context_codes[]=course_${c.id}`).join('&');
  const { items, partial } = await client.list<CanvasAnnouncement>(
    `/api/v1/announcements?${contexts}&start_date=${start}&end_date=${end}&per_page=50`,
    2,
  );
  return { items: items.sort((a, b) => (b.posted_at ?? '').localeCompare(a.posted_at ?? '')), partial };
}
