import { courseStatus, type Semester } from '../lib/academic.ts';

export const semesterKey = (semester: Pick<Semester, 'year' | 'season'>) => `${semester.year}-${semester.season}`;

/**
 * The semester to open first: the one with the most courses being taken (the later one on a tie, so retakes from
 * earlier years do not win), else the first one with unfinished courses, else the last one.
 */
export function currentSemesterKey(semesters: readonly Semester[]): string | null {
  let best: Semester | null = null;
  let bestCount = 0;
  for (const semester of semesters) {
    const taking = semester.courses.filter((course) => courseStatus(course) === 'taking').length;
    if (taking > 0 && taking >= bestCount && (semester.year !== null || !best)) {
      best = semester;
      bestCount = taking;
    }
  }
  const target =
    best ??
    semesters.find((semester) => semester.courses.some((course) => courseStatus(course) !== 'passed')) ??
    semesters[semesters.length - 1];
  return target ? semesterKey(target) : null;
}
