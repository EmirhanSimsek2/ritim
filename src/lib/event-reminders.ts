// Timed per-event reminders (pure): prefs schema, event collection (exams, Canvas assignments, lectures) and the
// reminder queue the per-minute cron sends from. Shared by the Worker, the settings UI and tests.
// Push text is Turkish like the other pushes.
import { z } from 'zod';
import { academicWeekForDate, type AcademicTerm, type Course, type ScheduleSlot, type ScheduleWeekSkips } from './academics.ts';
import type { AcademicCalendar } from './academic-calendar.ts';
import type { CanvasGradeCourse } from './grades.ts';
import { examDay, examKind, isRange, isRangeSettled, rangeLabel } from './exam-range.ts';
import { courseShortLabel } from './morning-digest.ts';
import { shiftDate, type Exam } from './model.ts';
import { activeSlotsOn } from './schedule-grid.ts';
import { foldTr } from './search.ts';

export { examKind };

export const REMINDER_OFFSETS = ['15m', '30m', '1h', '2h', '3h', '1d', 'eve'] as const;
export type ReminderOffset = (typeof REMINDER_OFFSETS)[number];
export const REMINDER_GROUPS = ['exam', 'assignment', 'lecture'] as const;
export type ReminderGroup = (typeof REMINDER_GROUPS)[number];
export const MAX_OFFSETS_PER_GROUP = 3;

const groupSchema = z.object({
  enabled: z.boolean(),
  offsets: z
    .array(z.enum(REMINDER_OFFSETS))
    .max(MAX_OFFSETS_PER_GROUP)
    .transform((list) => REMINDER_OFFSETS.filter((o) => list.includes(o))),
});

export const eventReminderPrefsSchema = z.object({
  enabled: z.boolean(),
  /** Hour (Istanbul) of the "evening before" reminder. */
  eveningHour: z.number().int().min(12).max(23),
  exam: groupSchema,
  assignment: groupSchema,
  lecture: groupSchema,
});
export type EventReminderPrefs = z.infer<typeof eventReminderPrefsSchema>;

export const DEFAULT_EVENT_REMINDERS: EventReminderPrefs = {
  enabled: true,
  eveningHour: 20,
  exam: { enabled: true, offsets: ['1h', 'eve'] },
  assignment: { enabled: true, offsets: ['1h', 'eve'] },
  // Off by default: a push before every class is noisy.
  lecture: { enabled: false, offsets: ['15m'] },
};

/** Stored JSON → prefs; empty or invalid text falls back to the defaults (never breaks the cron). */
export function parseEventReminderPrefs(raw: string | null | undefined): EventReminderPrefs {
  if (!raw) return structuredClone(DEFAULT_EVENT_REMINDERS);
  try {
    const parsed = eventReminderPrefsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : structuredClone(DEFAULT_EVENT_REMINDERS);
  } catch {
    return structuredClone(DEFAULT_EVENT_REMINDERS);
  }
}

// Turkey has been on fixed UTC+3 since 2016 (no DST). A fixed offset keeps the per-minute path free of Intl,
// which is comparatively expensive under the Workers Free 10 ms CPU limit.
const ISTANBUL_OFFSET_MS = 3 * 3_600_000;
const MINUTE_MS = 60_000;

/** Istanbul wall time ("YYYY-MM-DD", "HH:mm") → epoch ms. */
export function istanbulMs(date: string, time = '00:00'): number {
  return Date.parse(`${date}T${time}:00Z`) - ISTANBUL_OFFSET_MS;
}

/** Epoch ms → Istanbul date "YYYY-MM-DD". */
export function istanbulDateOf(ms: number): string {
  return new Date(ms + ISTANBUL_OFFSET_MS).toISOString().slice(0, 10);
}

const OFFSET_MINUTES: Partial<Record<ReminderOffset, number>> = {
  '15m': 15,
  '30m': 30,
  '1h': 60,
  '2h': 120,
  '3h': 180,
  '1d': 1440,
};

export type ReminderEvent = {
  /** Stable id of the event occurrence, part of the dedupe key. */
  key: string;
  group: ReminderGroup;
  title: string;
  date: string;
  /** "HH:mm" or null for date-only events. */
  time: string | null;
  /** An exam range whose day is still open: `date` is only where it begins ("4–8 Oca"). */
  range?: string;
  place?: string;
};

export type ReminderSource = {
  courses: readonly Course[];
  exams: readonly Exam[];
  scheduleSlots?: readonly ScheduleSlot[];
  scheduleWeekSkips?: ScheduleWeekSkips;
  academicCalendar?: AcademicCalendar;
  term: AcademicTerm;
  canvasCourses: readonly CanvasGradeCourse[];
};

const norm = (s: string) => foldTr(s).replace(/[^a-z0-9]/g, '');

/** Events starting between `from` and `to` (Istanbul dates, inclusive) for the enabled groups. */
export function collectReminderEvents(
  source: ReminderSource,
  prefs: EventReminderPrefs,
  from: string,
  to: string,
): ReminderEvent[] {
  const events: ReminderEvent[] = [];
  const inRange = (date: string) => date >= from && date <= to;
  const examEvents: ReminderEvent[] = [];

  for (const exam of source.exams) {
    const date = examDay(exam);
    if (!date || !inRange(date) || isRangeSettled(exam, source.exams)) continue;
    const kind = examKind(exam);
    const group: ReminderGroup = kind === 'assignment' ? 'assignment' : 'exam';
    if (!prefs[group].enabled) continue;
    const course = courseShortLabel(exam.course, source.courses, exam.course);
    examEvents.push({
      key: `exam:${exam.id}`,
      group,
      title: `${course} ${exam.label}`.trim(),
      date,
      ...(isRange(exam) && kind !== 'assignment'
        ? { time: null, range: rangeLabel(exam.start, exam.end) }
        : { time: exam.time ?? null }),
    });
  }
  events.push(...examEvents);

  if (prefs.assignment.enabled) {
    // Same day and one name contains the other: the Ritim entry already covers it (and may carry a time).
    const examKeys = source.exams
      .map((e) => ({ date: examDay(e), label: norm(e.label) }))
      .filter((e) => e.date && inRange(e.date));
    for (const course of source.canvasCourses) {
      const label = course.code || course.name;
      for (const item of course.items) {
        if (item.submitted || item.excused || item.score !== null || !item.due || item.due.length < 16) continue;
        const date = item.due.slice(0, 10);
        if (!inRange(date)) continue;
        const name = norm(item.name);
        if (name && examKeys.some((e) => e.date === date && e.label && (e.label.includes(name) || name.includes(e.label)))) {
          continue;
        }
        events.push({
          key: `canvas:${course.id}:${item.id}`,
          group: 'assignment',
          title: `${label.replace(/-S\d+$/i, '').trim().slice(0, 24)} ${item.name}`.trim(),
          date,
          time: item.due.slice(11, 16),
        });
      }
    }
  }

  if (prefs.lecture.enabled && source.scheduleSlots?.length) {
    const archived = new Set(source.courses.filter((c) => c.archived).map((c) => c.id));
    for (let date = from; date <= to; date = shiftDate(date, 1)) {
      const week = academicWeekForDate(source.term, date);
      if (week.week === null || week.holiday) continue;
      for (const slot of activeSlotsOn(source.scheduleSlots, source.scheduleWeekSkips, source.academicCalendar, date)) {
        if (archived.has(slot.courseId)) continue;
        const course = courseShortLabel(slot.courseId, source.courses, slot.courseId);
        events.push({
          key: `lecture:${slot.id}:${date}`,
          group: 'lecture',
          title: `${course} ${slot.kind || 'Ders'}`.trim(),
          date,
          time: slot.start,
          place: slot.room || undefined,
        });
      }
    }
  }
  return events;
}

export type ReminderItem = {
  /** Fire time (epoch ms, whole minute). */
  at: number;
  /** Dedupe key for notification_sent_log. */
  key: string;
  title: string;
  body: string;
  /** The text is wrong from here on (event start, or midnight for "tomorrow"): never delivered later. */
  until?: number;
  /** Failed attempts so far; `at` is then the next attempt, the planned time stays in `key`. */
  tries?: number;
};

const TITLE_MAX = 120;
const BODY_MAX = 200;

function leadText(offset: ReminderOffset, minutes: number): string {
  if (offset === '1d' || offset === 'eve') return 'Yarın';
  return minutes >= 60 && minutes % 60 === 0 ? `${minutes / 60} saat sonra` : `${minutes} dk sonra`;
}

/** Fire time of one offset, or null when the offset does not apply (minute offsets on date-only events). */
export function reminderFireAt(event: Pick<ReminderEvent, 'date' | 'time'>, offset: ReminderOffset, eveningHour: number): number | null {
  if (offset === 'eve') {
    return istanbulMs(shiftDate(event.date, -1), `${String(eveningHour).padStart(2, '0')}:00`);
  }
  if (!event.time) return offset === '1d' ? reminderFireAt(event, 'eve', eveningHour) : null;
  return istanbulMs(event.date, event.time) - OFFSET_MINUTES[offset]! * MINUTE_MS;
}

/**
 * Reminder queue: every enabled offset of every event whose fire time is in (fromMs, toMs] and before the event
 * starts. Offsets landing on the same minute for one event collapse into one push. Sorted by fire time.
 */
export function buildReminderQueue(
  events: readonly ReminderEvent[],
  prefs: EventReminderPrefs,
  fromMs: number,
  toMs: number,
  limit = 200,
): ReminderItem[] {
  if (!prefs.enabled) return [];
  const items = new Map<string, ReminderItem>();
  for (const event of events) {
    const group = prefs[event.group];
    if (!group.enabled) continue;
    const startMs = istanbulMs(event.date, event.time ?? '00:00');
    for (const offset of group.offsets) {
      const at = reminderFireAt(event, offset, prefs.eveningHour);
      if (at === null || at <= fromMs || at > toMs || at >= startMs) continue;
      const key = `remind:${event.key}:${at}`;
      if (items.has(key)) continue;
      const minutes = Math.round((startMs - at) / MINUTE_MS);
      const parts = [
        event.range
          ? `Yarın başlıyor · ${event.range}, kesin gün belli değil`
          : event.time
            ? `${leadText(offset, minutes)} · ${event.time}`
            : 'Yarın',
      ];
      if (event.place) parts.push(event.place);
      items.set(key, {
        at,
        key,
        title: `Ritim · ${event.title}`.slice(0, TITLE_MAX),
        body: parts.join(' · ').slice(0, BODY_MAX),
        until: offset === '1d' || offset === 'eve' ? istanbulMs(event.date, '00:00') : startMs,
      });
    }
  }
  return [...items.values()].sort((a, b) => a.at - b.at || a.key.localeCompare(b.key)).slice(0, limit);
}

/** The planned time of a reminder, also after failed attempts moved `at`. */
export const plannedAt = (item: Pick<ReminderItem, 'key'>): number => Number(item.key.slice(item.key.lastIndexOf(':') + 1));

/** The reminder as sent at `nowMs`: a late one says how much time is really left. */
export function remindNow(item: ReminderItem, nowMs: number): ReminderItem {
  if (item.until === undefined) return item;
  const minutes = Math.round((item.until - nowMs) / MINUTE_MS);
  return { ...item, body: item.body.replace(/^\d+ (?:saat|dk) sonra/, leadText('1h', minutes)) };
}

/** Next attempt after a failure at `nowMs` (1, 2, 4, 8, then every 15 minutes), or null when it would be too late. */
export function retryReminder(item: ReminderItem, nowMs: number): ReminderItem | null {
  const tries = (item.tries ?? 0) + 1;
  const at = nowMs + Math.min(15, 2 ** (tries - 1)) * MINUTE_MS;
  return item.until !== undefined && at < item.until ? { ...item, at, tries } : null;
}

/** One push for everything due in the same minute (keeps subrequests at one per subscription). */
export function combineReminders(items: readonly ReminderItem[]): { title: string; body: string } | null {
  if (items.length === 0) return null;
  if (items.length === 1) return { title: items[0].title, body: items[0].body };
  const lines = items.map((i) => `${i.title.replace(/^Ritim · /, '')}: ${i.body}`);
  return { title: `Ritim · ${items.length} hatırlatma`, body: lines.join('\n').slice(0, 300) };
}
