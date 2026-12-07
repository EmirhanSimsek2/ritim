import { COURSES, shiftDate, type Course, type Exam } from './model.ts';

// Fall 2026 syllabus calendar: week 7 = Nov 9–13, week 15 = Jan 4–8.
// This is the academic term's anchor, never the user's tracking start date.
export const TERM_WEEK_ONE = '2026-09-28';

export function examSortDate(exam: Exam, weekOneStart = TERM_WEEK_ONE): string | null {
  if (exam.start) return exam.start;
  const match = exam.label.match(/\b(\d{1,2})\s*\.\s*hafta/i)
    ?? exam.note.match(/\b(\d{1,2})\s*\.\s*hafta/i);
  const week = Number(match?.[1]);
  return week >= 1 && week <= 20 ? shiftDate(weekOneStart, (week - 1) * 7) : null;
}

export function sortExams(
  exams: readonly Exam[],
  courses: readonly Course[] = COURSES,
  weekOneStart = TERM_WEEK_ONE,
): Exam[] {
  const courseName = (exam: Exam) => courses.find((c) => c.id === exam.course)?.name ?? exam.course;
  return [...exams].sort((a, b) =>
    (examSortDate(a, weekOneStart) ?? '9999-12-31').localeCompare(
      examSortDate(b, weekOneStart) ?? '9999-12-31',
    ) || courseName(a).localeCompare(courseName(b), 'tr'),
  );
}
