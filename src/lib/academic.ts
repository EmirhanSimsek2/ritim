import type { Academic, AcademicCourse, AcademicSeason, CourseAttempt, LetterGrade } from './academic-schema.ts';

export * from './academic-schema.ts';

// Academic status calculation (lazy Academic tab, Worker MCP). AGÜ weights the GPA (GANO) by ECTS:
// GPA = Σ(points × ECTS) / Σ ECTS over the latest graded attempt of each course (transcript: "TOTAL GR" / "TOTAL ECTS" = CGPA).

/**
 * AGÜ letter → points. `confirmed` = seen on a real AGÜ transcript (2026-12-12); the rest follow the same
 * thirds scale but were not verified and are flagged in the UI and the MCP output.
 */
export const LETTER_SCALE: readonly { letter: LetterGrade; points: number | null; confirmed: boolean; passing: boolean }[] = [
  { letter: 'A', points: 4, confirmed: false, passing: true },
  { letter: 'A-', points: 3.67, confirmed: true, passing: true },
  { letter: 'B+', points: 3.33, confirmed: true, passing: true },
  { letter: 'B', points: 3, confirmed: false, passing: true },
  { letter: 'B-', points: 2.67, confirmed: true, passing: true },
  { letter: 'C+', points: 2.33, confirmed: true, passing: true },
  { letter: 'C', points: 2, confirmed: false, passing: true },
  { letter: 'C-', points: 1.67, confirmed: true, passing: true },
  { letter: 'D+', points: 1.33, confirmed: true, passing: true },
  { letter: 'D', points: 1, confirmed: false, passing: true },
  { letter: 'F', points: 0, confirmed: true, passing: false },
  // NA (devamsız) counts as 0 with its ECTS in the denominator: the 2025-26 spring GPA 2,38 only holds that way.
  { letter: 'NA', points: 0, confirmed: true, passing: false },
  { letter: 'S', points: null, confirmed: true, passing: true },
  { letter: 'U', points: null, confirmed: true, passing: false },
  { letter: 'EX', points: null, confirmed: true, passing: true },
  { letter: 'W', points: null, confirmed: false, passing: false },
  { letter: 'I', points: null, confirmed: false, passing: false },
];

/** Letters a student can expect in a GPA scenario (grade-point letters only). */
export const SIMULATION_LETTERS: readonly LetterGrade[] = LETTER_SCALE.filter((l) => l.points !== null && l.letter !== 'NA').map(
  (l) => l.letter,
);

const SCALE = new Map(LETTER_SCALE.map((l) => [l.letter, l]));

export function letterPoints(letter: LetterGrade): number | null {
  return SCALE.get(letter)?.points ?? null;
}
export function isPassing(letter: LetterGrade): boolean {
  return SCALE.get(letter)?.passing ?? false;
}

export type CourseStatus = 'passed' | 'taking' | 'failed' | 'notTaken';

export const normCode = (code: string) => code.replace(/\s+/g, '').toUpperCase();

export function latestAttempt(course: AcademicCourse): CourseAttempt | null {
  return course.attempts.at(-1) ?? null;
}

/** Left this term ("Dersi bıraktım"). Taking the course again adds a newer attempt, which ends this state. */
export function isDropped(course: AcademicCourse): boolean {
  return latestAttempt(course)?.dropped === true;
}

const withLatest = (academic: Academic, id: string, attempt: (latest: CourseAttempt) => CourseAttempt): Academic => ({
  ...academic,
  courses: academic.courses.map((c) =>
    c.id === id && c.attempts.length ? { ...c, attempts: [...c.attempts.slice(0, -1), attempt(c.attempts.at(-1)!)] } : c,
  ),
});

/** Ends the attempt in progress with F and removes the course from the GPA scenario. */
export function dropCourse(academic: Academic, id: string): Academic {
  const { [id]: _removed, ...simulation } = academic.simulation;
  return withLatest({ ...academic, simulation }, id, (a) => (a.grade === null ? { ...a, grade: 'F', dropped: true } : a));
}

export function undoDrop(academic: Academic, id: string): Academic {
  return withLatest(academic, id, (a) => (a.dropped ? { term: a.term, grade: null } : a));
}

/** Latest attempt with a GPA-relevant letter (graded), ignoring an attempt still in progress. */
export function latestGraded(course: AcademicCourse): CourseAttempt | null {
  for (let i = course.attempts.length - 1; i >= 0; i--) {
    const a = course.attempts[i];
    if (a.grade !== null && a.grade !== 'W' && a.grade !== 'I') return a;
  }
  return null;
}

/** Status follows the attempts: in progress → taking; last result passing → passed; failing → failed. */
export function courseStatus(course: AcademicCourse): CourseStatus {
  const last = latestAttempt(course);
  if (!last) return 'notTaken';
  if (last.grade === null || last.grade === 'I') return 'taking';
  if (last.grade === 'W') {
    const graded = latestGraded(course);
    return graded ? (isPassing(graded.grade!) ? 'passed' : 'failed') : 'notTaken';
  }
  return isPassing(last.grade) ? 'passed' : 'failed';
}

export type GpaTotals = {
  gpa: number | null;
  points: number;
  gpaEcts: number;
  earnedCredits: number;
  totalCredits: number;
  earnedEcts: number;
  totalEcts: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Totals from the course table. `overrides` (course id → letter) replace the result of a course, as a finished
 * attempt: a GPA scenario for the courses being taken. Credit/ECTS totals follow the curriculum form: "total" =
 * every course with an attempt (in progress included), "earned" = passed.
 */
export function computeTotals(courses: readonly AcademicCourse[], overrides: Readonly<Record<string, LetterGrade>> = {}): GpaTotals {
  let points = 0;
  let gpaEcts = 0;
  let earnedCredits = 0;
  let totalCredits = 0;
  let earnedEcts = 0;
  let totalEcts = 0;
  for (const course of courses) {
    const override = overrides[course.id];
    const graded = override ?? latestGraded(course)?.grade ?? null;
    const attempted = course.attempts.length > 0 || override !== undefined;
    const credit = course.credit ?? 0;
    const ects = course.ects ?? 0;
    if (attempted) {
      totalCredits += credit;
      totalEcts += ects;
    }
    const passed = override ? isPassing(override) : courseStatus(course) === 'passed';
    if (passed) {
      earnedCredits += credit;
      earnedEcts += ects;
    }
    const p = graded ? letterPoints(graded) : null;
    if (p !== null && course.ects !== null) {
      // The transcript rounds each course's total points to two decimals (1,33 × 7 = 9,31).
      points += round2(p * ects);
      gpaEcts += ects;
    }
  }
  return {
    gpa: gpaEcts > 0 ? Math.round((points / gpaEcts) * 100) / 100 : null,
    points: round2(points),
    gpaEcts,
    earnedCredits,
    totalCredits,
    earnedEcts,
    totalEcts,
  };
}

export type SummaryCheck = { field: 'gpa' | 'gpaEcts' | 'earnedCredits' | 'totalCredits' | 'earnedEcts' | 'totalEcts'; entered: number; computed: number | null };

/** Entered (official) summary values that the course table does not reproduce → the table may be incomplete. */
export function summaryMismatches(academic: Academic, totals = computeTotals(academic.courses)): SummaryCheck[] {
  if (academic.courses.length === 0) return [];
  const out: SummaryCheck[] = [];
  const s = academic.summary;
  const check = (field: SummaryCheck['field'], entered: number | null, computed: number | null, tolerance: number) => {
    if (entered === null) return;
    if (computed === null || Math.abs(entered - computed) > tolerance) out.push({ field, entered, computed });
  };
  check('gpa', s.gpa, totals.gpa, 0.005);
  check('gpaEcts', s.gpaEcts, totals.gpaEcts, 0.001);
  check('earnedCredits', s.earnedCredits, totals.earnedCredits, 0.001);
  check('totalCredits', s.totalCredits, totals.totalCredits, 0.001);
  check('earnedEcts', s.earnedEcts, totals.earnedEcts, 0.001);
  check('totalEcts', s.totalEcts, totals.totalEcts, 0.001);
  return out;
}

export type Simulation = {
  /** Courses with a scenario letter that changes the GPA. */
  courses: { id: string; code: string; letter: LetterGrade; ects: number; replaces: LetterGrade | null }[];
  base: number | null;
  gpa: number | null;
  gpaEcts: number;
  /** 'official' = anchored on the entered GANO + ECTS; 'table' = computed from the course table only. */
  basis: 'official' | 'table';
};

/**
 * New GPA for scenario letters. When the official GANO and its ECTS are entered, the change computed from the
 * table (new points − replaced points) is applied on top of them, so an incomplete table cannot skew the result.
 */
export function simulateGpa(academic: Academic, overrides: Readonly<Record<string, LetterGrade>> = academic.simulation): Simulation {
  const valid = Object.fromEntries(
    Object.entries(overrides).filter(([id, letter]) => letterPoints(letter) !== null && academic.courses.some((c) => c.id === id)),
  ) as Record<string, LetterGrade>;
  const before = computeTotals(academic.courses);
  const after = computeTotals(academic.courses, valid);
  const courses = academic.courses
    .filter((c) => valid[c.id])
    .map((c) => ({ id: c.id, code: c.code, letter: valid[c.id], ects: c.ects ?? 0, replaces: latestGraded(c)?.grade ?? null }));
  const { gpa: officialGpa, gpaEcts: officialEcts } = academic.summary;
  if (officialGpa !== null && officialEcts !== null && officialEcts > 0) {
    const points = officialGpa * officialEcts + (after.points - before.points);
    const ects = officialEcts + (after.gpaEcts - before.gpaEcts);
    return {
      courses,
      base: officialGpa,
      gpa: ects > 0 ? Math.round((points / ects) * 100) / 100 : null,
      gpaEcts: ects,
      basis: 'official',
    };
  }
  return { courses, base: before.gpa, gpa: after.gpa, gpaEcts: after.gpaEcts, basis: 'table' };
}

export type PrereqInfo = {
  /** Prerequisite codes not passed yet (course is locked while non-empty). */
  missing: string[];
  /** Codes of courses that list this one as a prerequisite. */
  blocks: string[];
};

/** Two-way prerequisite graph keyed by normalized course code. Codes match a course's own code or its `takenAs`. */
export function prereqGraph(courses: readonly AcademicCourse[]): Map<string, PrereqInfo> {
  const byCode = new Map<string, AcademicCourse>();
  for (const c of courses) {
    byCode.set(normCode(c.code), c);
    if (c.takenAs) byCode.set(normCode(c.takenAs), c);
  }
  const graph = new Map<string, PrereqInfo>(courses.map((c) => [normCode(c.code), { missing: [], blocks: [] }]));
  for (const c of courses) {
    const info = graph.get(normCode(c.code))!;
    for (const raw of c.prereqs) {
      const code = normCode(raw);
      const pre = byCode.get(code);
      if (!pre || courseStatus(pre) !== 'passed') info.missing.push(raw);
      if (pre) graph.get(normCode(pre.code))?.blocks.push(c.code);
    }
  }
  return graph;
}

export type Semester = { year: number | null; season: AcademicSeason | null; courses: AcademicCourse[] };

/** Curriculum order: 1st year fall → 4th year spring, then courses outside the plan. */
export function groupBySemester(courses: readonly AcademicCourse[]): Semester[] {
  const out: Semester[] = [];
  for (let year = 1; year <= 4; year++) {
    for (const season of ['fall', 'spring'] as const) {
      const list = courses.filter((c) => c.year === year && c.season === season);
      if (list.length) out.push({ year, season, courses: list });
    }
  }
  const other = courses.filter((c) => c.year === null || c.season === null);
  if (other.length) out.push({ year: null, season: null, courses: other });
  return out;
}

export function courseIdFor(code: string, taken: readonly string[]): string {
  const base = normCode(code).replace(/[^A-Z0-9]/g, '').slice(0, 30) || 'course';
  let id = base;
  for (let i = 2; taken.includes(id); i++) id = `${base}-${i}`;
  return id;
}

export function blankAcademicCourse(id: string): AcademicCourse {
  return {
    id,
    code: '',
    name: '',
    required: true,
    credit: null,
    ects: null,
    year: null,
    season: null,
    takenAs: '',
    attempts: [],
    prereqs: [],
    note: '',
  };
}
