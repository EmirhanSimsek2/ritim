import type { Course } from './academics.ts';
import type { CanvasGradeCourse } from './grades.ts';
import type { Project } from './projects.ts';

export type ExtraDeadline =
  | {
      kind: 'project';
      id: string;
      projectId: string;
      title: string;
      subtitle: string;
      date: string;
      time: string;
    }
  | {
      kind: 'canvas';
      id: string;
      title: string;
      subtitle: string;
      date: string;
      time: string;
    };

/**
 * Collects upcoming non-exam deadlines (open projects with dueDate + cached unsubmitted Canvas assignments)
 * sorted chronologically from `todayDate` onwards.
 */
export function collectExtraDeadlines({
  projects = [],
  canvasCourses = [],
  courses = [],
  todayDate,
}: {
  projects?: readonly Project[];
  canvasCourses?: readonly CanvasGradeCourse[];
  courses?: readonly Course[];
  todayDate: string;
}): ExtraDeadline[] {
  const courseById = new Map(courses.map((c) => [c.id, c]));
  const items: ExtraDeadline[] = [];

  for (const p of projects) {
    if (p.status === 'done' || p.status === 'archived') continue;
    if (!p.dueDate || p.dueDate < todayDate) continue;
    const linked = p.courseId ? courseById.get(p.courseId) : undefined;
    items.push({
      kind: 'project',
      id: `project:${p.id}`,
      projectId: p.id,
      title: p.name,
      subtitle: linked ? linked.name : '',
      date: p.dueDate,
      time: '',
    });
  }

  for (const c of canvasCourses) {
    const courseLabel = c.code || c.name;
    for (const a of c.items) {
      if (a.submitted || a.excused || a.score !== null) continue;
      if (!a.due || a.due.length < 10) continue;
      const date = a.due.slice(0, 10);
      if (date < todayDate) continue;
      const time = a.due.length >= 16 ? a.due.slice(11, 16) : '';
      items.push({
        kind: 'canvas',
        id: `canvas:${c.id}:${a.id}`,
        title: a.name,
        subtitle: courseLabel,
        date,
        time,
      });
    }
  }

  return items.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.time || '99:99').localeCompare(b.time || '99:99') ||
      a.title.localeCompare(b.title, 'tr'),
  );
}
