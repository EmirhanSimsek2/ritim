// Grades tab: syllabus weights per course, manual grade items, Canvas items mapped to components,
// and the weighted average over the graded part. Shared by the client, the Worker and the MCP `get_grades` tool.
// Ungraded / unsubmitted / excused items count as empty (excluded), never as 0.

export * from './grades-schema.ts';
import { normalizeCourseCode, type Course } from './academics.ts';
import { IGNORE, type GradeComponent, type GradeCourse, type GradeKind, type Gradebook, type PassRule } from './grades-schema.ts';

/** One graded-or-not Canvas assignment, as returned by GET /api/canvas/grades and used by MCP. */
export type CanvasGradeItem = {
  id: string;
  name: string;
  group: string;
  score: number | null;
  max: number | null;
  gradedAt?: string | null;
  excused: boolean;
  missing: boolean;
  submitted: boolean;
  due: string | null;
};
export type CanvasGradeCourse = {
  id: number;
  code: string;
  name: string;
  items: CanvasGradeItem[];
  /** Listed in CANVAS_IGNORED_COURSES (only the Worker knows it): not shown among the deadlines. */
  ignored?: true;
};
/** Response of GET /api/canvas/grades. */
export type CanvasGradesPayload = {
  configured: boolean;
  courses: CanvasGradeCourse[];
  partial: boolean;
  errors: { courseId: number; error: string }[];
  error?: string;
  fetchedAt?: number;
  cached?: boolean;
};

export type NewCanvasGrade = {
  courseId: number;
  courseCode: string;
  courseName: string;
  itemId: string;
  itemName: string;
  score: number;
  max: number | null;
};

/**
 * Finds items that became graded (score !== null, not excused) compared to a previous Canvas snapshot.
 * Returns empty on the initial baseline snapshot (`previous.length === 0`) so first sync never spams pushes.
 */
export function diffNewCanvasGrades(
  previous: readonly CanvasGradeCourse[],
  current: readonly CanvasGradeCourse[],
): NewCanvasGrade[] {
  if (previous.length === 0) return [];
  const wasGraded = new Set<string>();
  for (const course of previous) {
    for (const item of course.items) {
      if (item.score !== null && !item.excused) {
        wasGraded.add(`${course.id}:${item.id}`);
      }
    }
  }
  const newlyGraded: NewCanvasGrade[] = [];
  for (const course of current) {
    for (const item of course.items) {
      if (item.score === null || item.excused) continue;
      if (wasGraded.has(`${course.id}:${item.id}`)) continue;
      newlyGraded.push({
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
  return newlyGraded;
}

export const newGradeId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 18)
    : `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

// Order matters: "Final Project" is a project, "Lab Quiz" a quiz.
const KIND_PATTERNS: [GradeKind, RegExp][] = [
  ['project', /project|proje/i],
  ['presentation', /presentation|sunum/i],
  ['midterm', /midterm|ara\s*s[ıi]nav|vize/i],
  ['final', /\bfinal/i],
  ['quiz', /quiz|k[ıi]sa\s*s[ıi]nav/i],
  ['lab', /\blab/i],
  ['participation', /particip|kat[ıi]l[ıi]m|attendance/i],
  ['homework', /homework|assignment|[öo]dev|\bhw\s*\d*/i],
];

export function guessKind(text: string): GradeKind | null {
  for (const [kind, re] of KIND_PATTERNS) if (re.test(text)) return kind;
  return null;
}

/** Component for a Canvas item: explicit mapping first, then the item name, then its assignment group. */
export function canvasComponentFor(course: GradeCourse, item: CanvasGradeItem): string | null {
  const mapped = course.canvasMap[item.id];
  if (mapped) return mapped === IGNORE ? null : course.components.some((c) => c.id === mapped) ? mapped : null;
  for (const text of [item.name, item.group]) {
    const kind = guessKind(text);
    const comp = kind && course.components.find((c) => c.kind === kind);
    if (comp) return comp.id;
  }
  return null;
}

const normCode = normalizeCourseCode;

/** Linked Canvas course: the saved id, else the first Canvas course whose code/name contains the Ritim course code. */
export function matchCanvasCourse(course: GradeCourse, canvas: readonly CanvasGradeCourse[]): CanvasGradeCourse | null {
  if (course.canvasCourseId !== null) return canvas.find((c) => c.id === course.canvasCourseId) ?? null;
  const code = normCode(course.code);
  if (!code) return null;
  return canvas.find((c) => normCode(c.code).includes(code) || normCode(c.name).includes(code)) ?? null;
}

export type ScoredEntry = {
  source: 'manual' | 'canvas';
  id: string;
  label: string;
  componentId: string | null;
  score: number | null;
  max: number | null;
  /** Percentage 0-100 when the entry is graded, else null (empty, not 0). */
  pct: number | null;
  missing?: boolean;
  submitted?: boolean;
};

export type ComponentResult = GradeComponent & {
  graded: number;
  /** Mean of graded item percentages (equal weight per item), null when nothing is graded. */
  pct: number | null;
  /** Share of this component's weight that is graded (0..weight). */
  gradedWeight: number;
};

export type RuleResult = { rule: PassRule; status: 'ok' | 'fail' | 'pending'; value: number | null };

export type CourseResult = {
  courseId: string;
  canvasCourseId: number | null;
  components: ComponentResult[];
  entries: ScoredEntry[];
  totalWeight: number;
  gradedWeight: number;
  /** Weighted average over the graded part (0-100), null when nothing is graded. */
  average: number | null;
  rules: RuleResult[];
  /** Average needed on the ungraded weight to reach the overallMin rule (may be <0 or >100). */
  neededOnRest: number | null;
};

const round = (n: number) => Math.round(n * 100) / 100;

function pctOf(score: number | null, max: number | null, excused = false): number | null {
  if (excused || score === null || max === null || !(max > 0)) return null;
  return (score / max) * 100;
}

export function computeCourse(course: GradeCourse, canvas?: CanvasGradeCourse | null): CourseResult {
  const entries: ScoredEntry[] = [
    ...course.items.map<ScoredEntry>((i) => ({
      source: 'manual',
      id: i.id,
      label: i.label,
      componentId: i.componentId,
      score: i.score,
      max: i.max,
      pct: pctOf(i.score, i.max),
    })),
    ...(canvas?.items ?? []).map<ScoredEntry>((i) => ({
      source: 'canvas',
      id: i.id,
      label: i.name,
      componentId: canvasComponentFor(course, i),
      score: i.score,
      max: i.max,
      pct: pctOf(i.score, i.max, i.excused),
      missing: i.missing,
      submitted: i.submitted,
    })),
  ];
  const components = course.components.map<ComponentResult>((c) => {
    const pcts = entries.filter((e) => e.componentId === c.id && e.pct !== null).map((e) => e.pct as number);
    const graded = pcts.length;
    const fraction = graded === 0 ? 0 : c.count === null ? 1 : Math.min(1, graded / c.count);
    return {
      ...c,
      graded,
      pct: graded ? round(pcts.reduce((s, p) => s + p, 0) / graded) : null,
      gradedWeight: round(c.weight * fraction),
    };
  });
  const totalWeight = round(components.reduce((s, c) => s + c.weight, 0));
  const gradedWeight = round(components.reduce((s, c) => s + c.gradedWeight, 0));
  const weighted = components.reduce((s, c) => s + (c.pct === null ? 0 : c.gradedWeight * c.pct), 0);
  const average = gradedWeight > 0 ? round(weighted / gradedWeight) : null;
  const complete = gradedWeight >= totalWeight - 0.01;

  const rules = course.rules.map<RuleResult>((rule) => {
    if (rule.kind === 'overallMin') {
      if (average === null) return { rule, status: 'pending', value: null };
      return { rule, status: complete ? (average >= rule.min ? 'ok' : 'fail') : 'pending', value: average };
    }
    const comp = components.find((c) => c.id === rule.componentId);
    if (!comp || comp.pct === null) return { rule, status: 'pending', value: null };
    const done = comp.gradedWeight >= comp.weight - 0.01;
    return { rule, status: done ? (comp.pct >= rule.min ? 'ok' : 'fail') : 'pending', value: comp.pct };
  });

  const overall = course.rules.find((r) => r.kind === 'overallMin');
  const rest = totalWeight - gradedWeight;
  const neededOnRest =
    overall && rest > 0.01 ? round((overall.min * totalWeight - (average ?? 0) * gradedWeight) / rest) : null;

  return {
    courseId: course.id,
    canvasCourseId: canvas?.id ?? null,
    components,
    entries,
    totalWeight,
    gradedWeight,
    average,
    rules,
    neededOnRest,
  };
}

export function computeGradebook(book: Gradebook | undefined, canvas: readonly CanvasGradeCourse[] = []) {
  return (book?.courses ?? []).map((course) => ({
    course,
    result: computeCourse(course, matchCanvasCourse(course, canvas)),
  }));
}

export function blankGradeCourse(id: string): GradeCourse {
  return {
    id,
    code: 'NEW',
    name: '',
    canvasCourseId: null,
    components: [],
    items: [],
    canvasMap: {},
    rules: [],
    note: '',
    unconfirmed: false,
    source: '',
  };
}

/** Active Ritim courses that do not yet have a matching entry in the gradebook. */
export function missingGradeCourses(courses: readonly Course[], book: Gradebook): GradeCourse[] {
  const existingCodes = new Set(book.courses.map((c) => normCode(c.code)).filter(Boolean));
  const existingIds = new Set(book.courses.map((c) => c.id));
  const out: GradeCourse[] = [];
  for (const c of courses) {
    if (c.archived) continue;
    const codeNorm = normCode(c.code || c.name);
    if (existingIds.has(c.id) || (codeNorm && existingCodes.has(codeNorm))) continue;
    out.push({
      ...blankGradeCourse(c.id),
      code: (c.code || c.name).slice(0, 20),
      name: c.name.slice(0, 100),
      canvasCourseId: c.canvasCourseId ?? null,
    });
  }
  return out;
}

/** Mirrors Canvas course links from the gradebook back onto matching active courses. */
export function syncCanvasIdsToCourses(courses: readonly Course[], book: Gradebook): Course[] | null {
  let changed = false;
  const next = courses.map((course) => {
    if (course.archived) return course;
    const codeNorm = normCode(course.code || '');
    const match = book.courses.find(
      (g) => g.canvasCourseId !== null && (g.id === course.id || (codeNorm && normCode(g.code) === codeNorm)),
    );
    if (!match || course.canvasCourseId === match.canvasCourseId) return course;
    changed = true;
    return { ...course, canvasCourseId: match.canvasCourseId };
  });
  return changed ? next : null;
}
