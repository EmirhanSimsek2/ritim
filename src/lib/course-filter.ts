import { isDropped } from './academic.ts';
import type { AcademicCourse } from './academic-schema.ts';

// The one answer to "does this Canvas course still concern the user?" for grades, the announcement scan, Canvas
// notification mails, the morning digest and the reminders.

export type CourseIdentity = { code: string; name: string };
export type CourseFilter = (course: CourseIdentity) => boolean;

/** `CANVAS_IGNORED_COURSES` entries match the start of a course code ("EE101" = "EE 101-S1") or any part of its name. */
export function ignoredCourseFilter(setting: string | undefined): CourseFilter {
  const compact = (s: string) => s.replace(/\s+/g, '');
  const terms = (setting ?? '').split(',').map((term) => term.trim().toUpperCase()).filter(Boolean);
  return ({ code, name }) => {
    const upperCode = compact(code.toUpperCase());
    return terms.some((term) => {
      const start = compact(term);
      return (
        (upperCode.startsWith(start) && !/^[A-Z0-9]/.test(upperCode.slice(start.length))) ||
        name.toUpperCase().includes(term)
      );
    });
  };
}

/** Courses marked "I dropped this course" in the Academic tab; Canvas codes carry a section ("EE101-S1"). */
export function droppedCourseFilter(courses: readonly AcademicCourse[] | null | undefined): CourseFilter {
  const patterns = (Array.isArray(courses) ? courses : [])
    .filter(isDropped)
    .flatMap((course) => [course.code, course.takenAs])
    .flatMap((code) => {
      const chars = [...(code ?? '').replace(/\s+/g, '')].map((ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      return chars.length ? [new RegExp(`^${chars.join('\\s*')}(?![A-Z0-9])`, 'i')] : [];
    });
  return ({ code }) => patterns.some((pattern) => pattern.test(code.trim()));
}

/** Ignored in the settings or dropped this term: no cards, reminders or digest lines. */
export function leftCourseFilter(setting: string | undefined, courses: readonly AcademicCourse[] | null | undefined): CourseFilter {
  const ignored = ignoredCourseFilter(setting);
  const dropped = droppedCourseFilter(courses);
  return (course) => ignored(course) || dropped(course);
}
