import type { AcademicTerm, ScheduleSlot, ScheduleWeekSkips } from './academics.ts';
import { OFF_KINDS, type AcademicCalendar, type CalendarEvent } from './academic-calendar-schema.ts';

export * from './academic-calendar-schema.ts';

// Academic calendar helpers (Courses tab, Today strip, Worker MCP). Holidays are derived from the calendar every
// time, never written into the weekly schedule, so editing the calendar fixes the schedule by itself.

const DAY = 86400000;
const toMs = (date: string) => new Date(date + 'T12:00:00Z').valueOf();
export const addDays = (date: string, days: number) => new Date(toMs(date) + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((toMs(to) - toMs(from)) / DAY);
/** 0 = Sunday … 6 = Saturday. */
export const weekdayOf = (date: string) => new Date(toMs(date)).getUTCDay();
export const mondayOf = (date: string) => addDays(date, -((weekdayOf(date) + 6) % 7));

export function sortEvents(events: readonly CalendarEvent[]): CalendarEvent[] {
  return [...events].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.label.localeCompare(b.label));
}

export function eventsOn(events: readonly CalendarEvent[], date: string): CalendarEvent[] {
  return events.filter((e) => e.start <= date && date <= e.end);
}

export type CalendarDay = {
  /** Classes cancelled all day. */
  off: boolean;
  /** Classes cancelled from this time on (half day); null when not a half day. */
  offFrom: string | null;
  /** Label of the cancelling event(s). */
  offLabel: string | null;
  /** Make-up day on this date (follows the schedule of `makeup.makeupFor`, when chosen). */
  makeup: CalendarEvent | null;
  events: CalendarEvent[];
};

export function calendarDay(calendar: AcademicCalendar | undefined, date: string): CalendarDay {
  const events = calendar ? eventsOn(calendar.events, date) : [];
  const offEvents = events.filter((e) => OFF_KINDS.includes(e.kind));
  const allDay = offEvents.filter((e) => !e.fromTime);
  const partial = offEvents.filter((e) => e.fromTime).map((e) => e.fromTime!).sort();
  const off = allDay.length > 0;
  const labels = (off ? allDay : offEvents).map((e) => e.label);
  return {
    off,
    offFrom: off ? null : (partial[0] ?? null),
    offLabel: labels.length ? [...new Set(labels)].join(' · ') : null,
    makeup: events.find((e) => e.kind === 'makeup') ?? null,
    events,
  };
}

export type SlotCalendarStatus = { skipped: boolean; reason: 'none' | 'week' | 'term' | 'holiday' };

function holidayHits(slot: Pick<ScheduleSlot, 'start'>, day: CalendarDay | null): boolean {
  if (!day) return false;
  return day.off || (day.offFrom !== null && slot.start >= day.offFrom);
}

/**
 * Schedule slot status with the calendar: a weekly "attend" / "skip" mark wins, then a holiday on that day,
 * then the term-long skip. Same order as `isSlotSkipped`, with holidays in between.
 */
export function slotCalendarStatus(
  slot: Pick<ScheduleSlot, 'id' | 'skippedTerm' | 'start'>,
  week: string,
  skips: ScheduleWeekSkips | undefined,
  day: CalendarDay | null,
): SlotCalendarStatus {
  const override = skips?.[week]?.[slot.id];
  if (override === 'attend') return { skipped: false, reason: 'none' };
  if (override === 'skip') return { skipped: true, reason: 'week' };
  if (holidayHits(slot, day)) return { skipped: true, reason: 'holiday' };
  if (slot.skippedTerm) return { skipped: true, reason: 'term' };
  return { skipped: false, reason: 'none' };
}

/** Flips one slot for one week, relative to its default (holiday or term-long skip); undo-friendly. */
export function toggleSlotWeekWithCalendar(
  skips: ScheduleWeekSkips | undefined,
  week: string,
  slot: Pick<ScheduleSlot, 'id' | 'skippedTerm' | 'start'>,
  day: CalendarDay | null,
): ScheduleWeekSkips {
  const current = slotCalendarStatus(slot, week, skips, day);
  const byDefault = holidayHits(slot, day) || Boolean(slot.skippedTerm);
  const nextWeek = { ...(skips?.[week] ?? {}) };
  const desired = !current.skipped;
  if (desired === byDefault) delete nextWeek[slot.id];
  else nextWeek[slot.id] = desired ? 'skip' : 'attend';
  const next: ScheduleWeekSkips = { ...(skips ?? {}) };
  if (Object.keys(nextWeek).length === 0) delete next[week];
  else next[week] = nextWeek;
  return next;
}

/** Important dates from `from` for `days` days (term ranges only when they start in the window). */
export function upcomingEvents(calendar: AcademicCalendar | undefined, from: string, days = 21): CalendarEvent[] {
  if (!calendar) return [];
  const to = addDays(from, days);
  return sortEvents(
    calendar.events.filter((e) => (e.kind === 'term' ? e.start >= from && e.start <= to : e.end >= from && e.start <= to)),
  );
}

export function eventsInRange(calendar: AcademicCalendar | undefined, from: string, to: string): CalendarEvent[] {
  if (!calendar) return [];
  return sortEvents(calendar.events.filter((e) => e.end >= from && e.start <= to));
}

export type TermProposal = {
  event: CalendarEvent;
  weekOneStart: string;
  totalWeeks: number;
  breakWeeks: number[];
  /** Existing term that overlaps this calendar term (updated in place), or null (a new term is added). */
  match: AcademicTerm | null;
};

const termEnd = (t: AcademicTerm) => addDays(t.weekOneStart, (t.totalWeeks + t.breakWeeks.length) * 7 - 1);

/**
 * Term weeks from the calendar: week 1 is the Monday of the term start; a week whose weekdays (inside the term)
 * are all full-day holidays / breaks becomes a break week and does not count as a class week.
 */
export function termProposals(calendar: AcademicCalendar | undefined, existing: readonly AcademicTerm[]): TermProposal[] {
  if (!calendar) return [];
  const used = new Set<string>();
  return sortEvents(calendar.events.filter((e) => e.kind === 'term')).flatMap((event) => {
    const weekOneStart = mondayOf(event.start);
    const rawWeeks = Math.floor(daysBetween(weekOneStart, event.end) / 7) + 1;
    const breakWeeks: number[] = [];
    for (let w = 1; w <= rawWeeks; w++) {
      const days = [0, 1, 2, 3, 4]
        .map((d) => addDays(weekOneStart, (w - 1) * 7 + d))
        .filter((d) => d >= event.start && d <= event.end);
      if (days.length > 0 && days.every((d) => calendarDay(calendar, d).off)) breakWeeks.push(w);
    }
    const totalWeeks = rawWeeks - breakWeeks.length;
    if (totalWeeks < 1 || totalWeeks > 30 || rawWeeks > 30 || breakWeeks.length > 10) return [];
    const match =
      existing.find((t) => !used.has(t.id) && t.weekOneStart <= event.end && termEnd(t) >= weekOneStart) ?? null;
    if (match) used.add(match.id);
    return [{ event, weekOneStart, totalWeeks, breakWeeks, match }];
  });
}

/** Applies term proposals; the term whose range contains `today` becomes the active one. */
export function applyTermProposals(existing: readonly AcademicTerm[], proposals: readonly TermProposal[], today: string): AcademicTerm[] {
  const next = existing.map((t) => ({ ...t }));
  for (const p of proposals) {
    const fields = { weekOneStart: p.weekOneStart, totalWeeks: p.totalWeeks, breakWeeks: p.breakWeeks };
    const i = p.match ? next.findIndex((t) => t.id === p.match!.id) : -1;
    if (i >= 0) next[i] = { ...next[i], ...fields };
    else
      next.push({
        id: `cal-${p.event.id}`.slice(0, 60),
        name: p.event.label.slice(0, 80),
        ...fields,
        holidays: [],
        active: false,
      });
  }
  const current = next.find((t) => t.weekOneStart <= today && today <= termEnd(t));
  if (current) for (const t of next) t.active = t.id === current.id;
  else if (!next.some((t) => t.active) && next.length) next[next.length - 1].active = true;
  return next.slice(-20);
}
