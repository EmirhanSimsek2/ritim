import type { AcademicCalendar, CalendarEvent } from './academic-calendar';
import type { ScheduleSlot } from './academics';
import type { GradeCourse, GradeItem } from './grades-schema';
import type { TrackerState } from './model';

// Undo of a delete, built from the LATEST state: only the deleted item goes back in, so later edits are kept.
// An empty result means there is nothing to put back (the item already exists).

/** Puts `item` back at its old index (or at the end of a shorter list); null when its id already exists. */
export function reinsert<T extends { id: string }>(list: readonly T[], item: T, index: number): T[] | null {
  if (list.some((other) => other.id === item.id)) return null;
  const next = [...list];
  next.splice(Math.max(0, Math.min(index, next.length)), 0, item);
  return next;
}

export function restoreScheduleSlot(latest: TrackerState, slot: ScheduleSlot, index: number): Partial<TrackerState> {
  const scheduleSlots = reinsert(latest.scheduleSlots ?? [], slot, index);
  return scheduleSlots ? { scheduleSlots } : {};
}

/** `source` is only used when the calendar itself is gone from the latest state. */
export function restoreCalendarEvent(
  latest: TrackerState,
  event: CalendarEvent,
  index: number,
  source = '',
): Partial<TrackerState> {
  const calendar: AcademicCalendar = latest.academicCalendar ?? { events: [], source };
  const events = reinsert(calendar.events, event, index);
  return events ? { academicCalendar: { ...calendar, events } } : {};
}

export function restoreGradeCourse(latest: TrackerState, course: GradeCourse, index: number): Partial<TrackerState> {
  const courses = reinsert(latest.gradebook?.courses ?? [], course, index);
  return courses ? { gradebook: { ...latest.gradebook, courses } } : {};
}

/**
 * `before` is the course as it was before the grade was deleted. When the course was deleted since then, it comes
 * back with the grade. When only the component was removed, it comes back with weight 0: the grade is kept and the
 * average does not change until the user sets a weight.
 */
export function restoreGradeItem(latest: TrackerState, before: GradeCourse, item: GradeItem): Partial<TrackerState> {
  const book = latest.gradebook ?? { courses: [] };
  const current = book.courses.find((course) => course.id === before.id);
  if (!current) return restoreGradeCourse(latest, before, book.courses.length);
  const items = reinsert(current.items, item, before.items.findIndex((other) => other.id === item.id));
  if (!items) return {};
  const removed = current.components.some((component) => component.id === item.componentId)
    ? undefined
    : before.components.find((component) => component.id === item.componentId);
  const components = removed ? [...current.components, { ...removed, weight: 0 }] : current.components;
  return {
    gradebook: {
      ...book,
      courses: book.courses.map((course) => (course.id === current.id ? { ...current, components, items } : course)),
    },
  };
}
