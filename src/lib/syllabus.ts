// Pure syllabus logic (loaded lazily with the Syllabus panel, the Worker and MCP; never in the first bundle).
export * from './syllabus-schema.ts';

import { activeTerm, type AcademicTerm, type Course } from './academics.ts';
import { courseCodeTokens } from './canvas-announcements.ts';
import { sortExams } from './exams.ts';
import type { GradeKind, Gradebook } from './grades-schema.ts';
import { shiftDate, type Exam } from './model.ts';
import { foldTr } from './search.ts';
import type { CourseSyllabus, Syllabi, SyllabusWeek, SyllabusWeekStatus } from './syllabus-schema.ts';

export type ParsedSyllabusWeek = { week: number; planned: string };

export function emptyCourseSyllabus(courseId: string): CourseSyllabus {
  return {
    courseId,
    weeks: [],
    resources: [],
    note: '',
    source: '',
  };
}

export function sortSyllabusWeeks(weeks: readonly SyllabusWeek[]): SyllabusWeek[] {
  return [...weeks].sort((a, b) => a.week - b.week);
}

export function upsertCourseSyllabus(
  syllabi: Syllabi | undefined,
  course: CourseSyllabus,
): Syllabi {
  const normalized: CourseSyllabus = {
    ...course,
    weeks: sortSyllabusWeeks(course.weeks),
  };
  const existing = syllabi?.courses ?? [];
  const exists = existing.some((c) => c.courseId === normalized.courseId);
  return {
    courses: exists
      ? existing.map((c) => (c.courseId === normalized.courseId ? normalized : c))
      : [...existing, normalized],
  };
}

export function removeCourseSyllabus(
  syllabi: Syllabi | undefined,
  courseId: string,
): Syllabi {
  return {
    courses: (syllabi?.courses ?? []).filter((c) => c.courseId !== courseId),
  };
}

/** Resolve the academic term for a course (course's termId if found, otherwise the active term). */
export function termForCourse(
  course: Pick<Course, 'termId'> | undefined,
  state?: { terms?: readonly AcademicTerm[] } | null,
): AcademicTerm {
  if (course?.termId && state?.terms?.length) {
    const matched = state.terms.find((t) => t.id === course.termId);
    if (matched) return matched;
  }
  return activeTerm(state);
}

/**
 * Mon–Fri calendar dates for an academic teaching week, skipping term.breakWeeks.
 * Exact inverse of academicWeekForDate().
 */
export function weekDates(
  term: Pick<AcademicTerm, 'weekOneStart' | 'totalWeeks' | 'breakWeeks'>,
  week: number,
): { start: string; end: string } | null {
  if (!Number.isInteger(week) || week < 1 || week > term.totalWeeks) return null;
  const breaks = new Set(term.breakWeeks);
  let rawWeek = 0;
  let teaching = 0;
  while (teaching < week) {
    rawWeek++;
    if (!breaks.has(rawWeek)) teaching++;
  }
  const start = shiftDate(term.weekOneStart, (rawWeek - 1) * 7);
  return { start, end: shiftDate(start, 4) };
}

export type SyllabusProgress = {
  currentWeek: number | null;
  lastRecordedWeek: number | null;
  counts: Record<SyllabusWeekStatus, number>;
  openPastWeeks: number[];
  differentWeeks: number[];
};

/**
 * Summarize planned vs. actually covered progress.
 * A past week still `open` is reported as unrecorded (never assumed covered).
 */
export function syllabusProgress(
  course: Pick<CourseSyllabus, 'weeks'>,
  currentWeek: number | null,
): SyllabusProgress {
  const counts: Record<SyllabusWeekStatus, number> = {
    open: 0,
    asPlanned: 0,
    different: 0,
    noClass: 0,
  };
  let lastRecordedWeek: number | null = null;
  const openPastWeeks: number[] = [];
  const differentWeeks: number[] = [];

  for (const w of sortSyllabusWeeks(course.weeks)) {
    counts[w.status]++;
    if (w.status !== 'open') {
      lastRecordedWeek = lastRecordedWeek === null ? w.week : Math.max(lastRecordedWeek, w.week);
    }
    if (w.status === 'open' && currentWeek !== null && w.week < currentWeek) {
      openPastWeeks.push(w.week);
    }
    if (w.status === 'different') {
      differentWeeks.push(w.week);
    }
  }

  return {
    currentWeek,
    lastRecordedWeek,
    counts,
    openPastWeeks,
    differentWeeks,
  };
}

export type CourseGradeRule =
  | { kind: 'overallMin'; min: number }
  | { kind: 'componentMin'; componentId: string; componentLabel: string; min: number };

export type CourseGradeWeights = {
  gradeCourseId: string;
  code: string;
  components: { label: string; kind: GradeKind; weight: number; count: number | null }[];
  rules: CourseGradeRule[];
  unconfirmed: boolean;
};

/**
 * Look up the matched gradebook course's weights and pass rules for a Ritim course id.
 * Reuses courseCodeTokens() from canvas-announcements.ts so code matching stays consistent.
 */
export function gradeWeightsFor(
  courseId: string,
  courses: readonly Course[],
  gradebook: Gradebook | undefined | null,
): CourseGradeWeights | null {
  if (!gradebook?.courses.length) return null;
  const course = courses.find((c) => c.id === courseId);
  if (!course) return null;

  const ritimTokens = courseCodeTokens(course.code ?? '');
  let matched = ritimTokens.length
    ? gradebook.courses.find((g) => {
        const gTokens = courseCodeTokens(`${g.code} ${g.name}`);
        return gTokens.some((t) => ritimTokens.includes(t));
      })
    : undefined;

  if (!matched) {
    const foldedName = foldTr(course.name).trim();
    matched = gradebook.courses.find(
      (g) => g.id === courseId || (foldedName.length > 0 && foldTr(g.name).trim() === foldedName),
    );
  }
  if (!matched) return null;

  const compLabel = new Map(matched.components.map((c) => [c.id, c.label]));
  return {
    gradeCourseId: matched.id,
    code: matched.code,
    components: matched.components.map(({ label, kind, weight, count }) => ({
      label,
      kind,
      weight,
      count,
    })),
    rules: matched.rules.map((r) =>
      r.kind === 'overallMin'
        ? { kind: 'overallMin', min: r.min }
        : {
            kind: 'componentMin',
            componentId: r.componentId,
            componentLabel: compLabel.get(r.componentId) ?? r.componentId,
            min: r.min,
          },
    ),
    unconfirmed: matched.unconfirmed,
  };
}

/** Return a single course's exams sorted with sortExams(). */
export function examsFor(
  courseId: string,
  exams: readonly Exam[],
  courses?: readonly Course[],
  weekOneStart?: string,
): Exam[] {
  return sortExams(
    exams.filter((e) => e.course === courseId),
    courses,
    weekOneStart,
  );
}

/**
 * Merge parsed planned weeks into existing syllabus weeks:
 * fills `planned` for matched weeks and adds missing weeks as `open`,
 * never touching `status`, `actual`, or `note` of existing weeks.
 */
export function mergeParsedWeeks(
  existing: readonly SyllabusWeek[],
  parsed: readonly ParsedSyllabusWeek[],
): SyllabusWeek[] {
  const byWeek = new Map<number, SyllabusWeek>(existing.map((w) => [w.week, { ...w }]));
  for (const item of parsed) {
    if (!Number.isInteger(item.week) || item.week < 1 || item.week > 20) continue;
    const planned = item.planned.trim().slice(0, 400);
    const current = byWeek.get(item.week);
    if (current) {
      byWeek.set(item.week, { ...current, planned });
    } else if (byWeek.size < 20) {
      byWeek.set(item.week, {
        week: item.week,
        planned,
        status: 'open',
        actual: '',
        note: '',
      });
    }
  }
  return sortSyllabusWeeks([...byWeek.values()]);
}
