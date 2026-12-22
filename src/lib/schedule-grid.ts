import {
  academicWeekForDate,
  type AcademicTerm,
  type Course,
  type ScheduleSlot,
  type ScheduleWeekSkips,
} from './academics.ts';
import {
  calendarDay,
  slotCalendarStatus,
  weekdayOf,
  type AcademicCalendar,
} from './academic-calendar.ts';
import { weekStart } from './model.ts';

/** Converts "HH:MM" or "H:MM" into minutes since midnight. */
export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export type TimeBounds = {
  startMin: number;
  endMin: number;
  hours: number[];
};

const MIN_BLOCK_MINUTES = 20;

/**
 * Computes clean whole-hour grid boundaries covering all schedule slots or laid-out blocks.
 * Respects the 20-minute visual minimum height so short late slots are never clipped.
 */
export function computeTimeBounds(
  items: readonly (Pick<ScheduleSlot, 'start' | 'end'> | { startMin: number; endMin: number })[],
): TimeBounds {
  if (items.length === 0) {
    const startHour = 8;
    const endHour = 17;
    return {
      startMin: startHour * 60,
      endMin: endHour * 60,
      hours: Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i),
    };
  }
  let minStart = Infinity;
  let maxEnd = -Infinity;
  for (const item of items) {
    const start = 'startMin' in item ? item.startMin : timeToMinutes(item.start);
    const rawEnd = 'endMin' in item ? item.endMin : timeToMinutes(item.end);
    const end = Math.max(rawEnd, start + MIN_BLOCK_MINUTES);
    if (start < minStart) minStart = start;
    if (end > maxEnd) maxEnd = end;
  }
  const startHour = Math.max(0, Math.min(8, Math.floor(minStart / 60)));
  const rawEndHour = Math.min(24, Math.max(startHour + 6, Math.ceil(maxEnd / 60)));
  const endHour = Math.max(rawEndHour, Math.min(24, Math.max(17, Math.ceil(maxEnd / 60))));
  return {
    startMin: startHour * 60,
    endMin: endHour * 60,
    hours: Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i),
  };
}

export type LaidOutBlock<T> = T & {
  startMin: number;
  endMin: number;
  col: number;
  cols: number;
};

/**
 * Assigns side-by-side column indices for overlapping blocks inside a single day column
 * so concurrent slots remain clickable and visible instead of covering each other.
 */
export function layoutDayBlocks<T extends { start: string; end: string }>(
  items: readonly T[],
): LaidOutBlock<T>[] {
  if (items.length === 0) return [];
  const sorted = items
    .map((item) => {
      const startMin = timeToMinutes(item.start);
      return {
        item,
        startMin,
        endMin: Math.max(timeToMinutes(item.end), startMin + MIN_BLOCK_MINUTES),
      };
    })
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);

  const result: LaidOutBlock<T>[] = [];
  let cluster: typeof sorted = [];
  let clusterEnd = -1;

  const flushCluster = () => {
    if (cluster.length === 0) return;
    const colEnds: number[] = [];
    const placed: Array<{ entry: (typeof sorted)[number]; col: number }> = [];
    for (const entry of cluster) {
      let col = colEnds.findIndex((end) => end <= entry.startMin);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(entry.endMin);
      } else {
        colEnds[col] = entry.endMin;
      }
      placed.push({ entry, col });
    }
    const cols = Math.max(1, colEnds.length);
    for (const p of placed) {
      result.push({
        ...p.entry.item,
        startMin: p.entry.startMin,
        endMin: p.entry.endMin,
        col: p.col,
        cols,
      });
    }
    cluster = [];
    clusterEnd = -1;
  };

  for (const entry of sorted) {
    if (cluster.length > 0 && entry.startMin >= clusterEnd) {
      flushCluster();
    }
    cluster.push(entry);
    if (entry.endMin > clusterEnd) clusterEnd = entry.endMin;
  }
  flushCluster();
  return result;
}

/** Compact label for narrow timetable cells: prefers course code, otherwise short name. */
export function shortCourseLabel(
  course: Pick<Course, 'code' | 'name'> | undefined,
  fallbackId: string,
): string {
  if (!course) return fallbackId;
  const code = course.code.trim();
  if (code) return code;
  const words = course.name.trim().split(/\s+/);
  if (words.length === 1) return words[0].slice(0, 10);
  return words.slice(0, 2).join(' ').slice(0, 14);
}

export type TodayScheduleSummary = {
  totalActive: number;
  remainingCount: number;
  nextSlot: ScheduleSlot | null;
  ongoing: boolean;
  holidayLabel: string | null;
  isMakeup: boolean;
};

/**
 * Classes that actually take place on `date`: that weekday's slots minus week skips / holidays, plus the slots of
 * the weekday a make-up day stands in for. Sorted by start time.
 */
export function activeSlotsOn(
  slots: readonly ScheduleSlot[],
  skips: ScheduleWeekSkips | undefined,
  calendar: AcademicCalendar | undefined,
  date: string,
): ScheduleSlot[] {
  const wk = weekStart(date);
  const wd = weekdayOf(date);
  const cal = calendarDay(calendar, date);
  const makeupFor = cal.makeup?.makeupFor ?? null;
  const makeupSlots = makeupFor
    ? slots.filter((s) => s.weekday === weekdayOf(makeupFor) && !s.skippedTerm)
    : [];
  const regularActive = slots
    .filter((s) => s.weekday === wd)
    .filter((s) => !slotCalendarStatus(s, wk, skips, cal).skipped);
  return [...makeupSlots, ...regularActive].sort(
    (a, b) =>
      timeToMinutes(a.start) - timeToMinutes(b.start) ||
      timeToMinutes(a.end) - timeToMinutes(b.end),
  );
}

/** Summarizes today's active/remaining classes for the compact Weekly Schedule launch card. */
export function summarizeTodaySchedule(
  slots: readonly ScheduleSlot[],
  skips: ScheduleWeekSkips | undefined,
  calendar: AcademicCalendar | undefined,
  term: AcademicTerm,
  todayDate: string,
  nowHhmm: string,
): TodayScheduleSummary {
  const dayInfo = academicWeekForDate(term, todayDate);
  const cal = calendarDay(calendar, todayDate);
  const nowMin = timeToMinutes(nowHhmm);
  const makeupFor = cal.makeup?.makeupFor ?? null;
  const makeupCount = makeupFor
    ? slots.filter((s) => s.weekday === weekdayOf(makeupFor) && !s.skippedTerm).length
    : 0;

  const active = activeSlotsOn(slots, skips, calendar, todayDate);
  const remaining = active.filter((s) => timeToMinutes(s.end) > nowMin);
  const nextSlot = remaining[0] ?? null;
  const ongoing = Boolean(
    nextSlot &&
      timeToMinutes(nextSlot.start) <= nowMin &&
      timeToMinutes(nextSlot.end) > nowMin,
  );

  const holidayLabel =
    active.length === 0 ? (cal.offLabel ?? dayInfo.holiday) : null;

  return {
    totalActive: active.length,
    remainingCount: remaining.length,
    nextSlot,
    ongoing,
    holidayLabel,
    isMakeup: makeupCount > 0,
  };
}
