import { useMemo, type RefObject } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  academicWeekForDate,
  type AcademicTerm,
  type Course,
  type ScheduleSlot,
  type ScheduleWeekSkips,
} from '../lib/academics';
import {
  calendarDay,
  slotCalendarStatus,
  weekdayOf,
  type AcademicCalendar,
  type CalendarDay,
} from '../lib/academic-calendar';
import { computeTimeBounds, layoutDayBlocks, shortCourseLabel } from '../lib/schedule-grid';
import { formatDate, shiftDate, today, weekStart } from '../lib/model';
import { INTL_LOCALES, useLocale, useT, type MessageKey } from '../i18n/index.ts';

// Shared by the timetable dialog and the timetable on the Courses page.

export const WEEKDAY_KEYS: Record<number, MessageKey> = {
  1: 'goals.day1',
  2: 'goals.day2',
  3: 'goals.day3',
  4: 'goals.day4',
  5: 'goals.day5',
  6: 'goals.day6',
  0: 'goals.day0',
};

type GridBlock = {
  key: string;
  slot: ScheduleSlot;
  dayDate: string;
  weekday: number;
  cal: CalendarDay;
  isMakeup: boolean;
  start: string;
  end: string;
};

/** Day columns (with make-up classes) and the holiday / make-up notices of one week. */
export function useWeekColumns({
  calendar,
  term,
  slots,
  scheduleWeek,
}: {
  calendar: AcademicCalendar | undefined;
  term: AcademicTerm;
  slots: readonly ScheduleSlot[];
  scheduleWeek: string;
}) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const visibleWeekdays = useMemo(() => {
    const base: number[] = [1, 2, 3, 4, 5];
    const hasSat =
      slots.some((s) => s.weekday === 6) ||
      Boolean(calendarDay(calendar, shiftDate(scheduleWeek, 5)).makeup);
    const hasSun =
      slots.some((s) => s.weekday === 0) ||
      Boolean(calendarDay(calendar, shiftDate(scheduleWeek, 6)).makeup);
    if (hasSat) base.push(6);
    if (hasSun) base.push(0);
    return base;
  }, [slots, calendar, scheduleWeek]);

  const dayColumns = useMemo(() => {
    return visibleWeekdays.map((weekday) => {
      const offset = weekday === 0 ? 6 : weekday - 1;
      const dayDate = shiftDate(scheduleWeek, offset);
      const daySlots = slots.filter((s) => s.weekday === weekday);
      const dayInfo = academicWeekForDate(term, dayDate);
      const cal = calendarDay(calendar, dayDate);
      const makeupFor = cal.makeup?.makeupFor ?? null;
      const makeupSlots = makeupFor
        ? slots.filter((s) => s.weekday === weekdayOf(makeupFor) && !s.skippedTerm)
        : [];
      const rawBlocks: GridBlock[] = [
        ...makeupSlots.map((slot) => ({
          key: `makeup-${dayDate}-${slot.id}`,
          slot,
          dayDate,
          weekday,
          cal,
          isMakeup: true,
          start: slot.start,
          end: slot.end,
        })),
        ...daySlots.map((slot) => ({
          key: `slot-${dayDate}-${slot.id}`,
          slot,
          dayDate,
          weekday,
          cal,
          isMakeup: false,
          start: slot.start,
          end: slot.end,
        })),
      ];
      return {
        weekday,
        dayDate,
        dayInfo,
        cal,
        makeupFor,
        blocks: layoutDayBlocks(rawBlocks),
      };
    });
  }, [visibleWeekdays, scheduleWeek, slots, term, calendar]);

  const weekNotices = useMemo(() => {
    const items: Array<{ key: string; kind: 'holiday' | 'makeup'; text: string }> = [];
    for (const col of dayColumns) {
      const dayPrefix = `${t(WEEKDAY_KEYS[col.weekday])} (${formatDate(col.dayDate, false, intl)})`;
      const holiday = col.cal.offLabel ?? col.dayInfo.holiday;
      if (holiday) {
        const detail =
          col.cal.offLabel && col.cal.offFrom
            ? t('sched.halfDay', { label: col.cal.offLabel, time: col.cal.offFrom })
            : holiday;
        items.push({ key: `h-${col.dayDate}`, kind: 'holiday', text: `${dayPrefix} · ${detail}` });
      }
      if (col.cal.makeup) {
        const detail = col.makeupFor
          ? t('sched.makeupFollows', {
              day: t(WEEKDAY_KEYS[weekdayOf(col.makeupFor)]),
              date: formatDate(col.makeupFor, false, intl),
            })
          : t('sched.makeupUnset');
        items.push({ key: `m-${col.dayDate}`, kind: 'makeup', text: `${dayPrefix} · ${detail}` });
      }
    }
    return items;
  }, [dayColumns, t, intl]);

  return { dayColumns, weekNotices };
}

type WeekColumns = ReturnType<typeof useWeekColumns>;

/** "2026 Güz · 7. hafta", the break week text, or just the term name outside the term. */
export function useWeekLabel(term: AcademicTerm, date: string): string {
  const t = useT();
  const info = academicWeekForDate(term, date);
  if (info.isBreak) return t('term.breakWeek', { term: term.name });
  return info.week ? t('term.weekBadge', { term: term.name, week: info.week }) : term.name;
}

export function WeekNav({ scheduleWeek, onChangeWeek }: { scheduleWeek: string; onChangeWeek: (week: string) => void }) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const currentWeek = weekStart(today());
  return (
    <div className="date-nav">
      <button
        type="button"
        className="icon-button"
        aria-label={t('habit.prevWeek')}
        onClick={() => onChangeWeek(shiftDate(scheduleWeek, -7))}
      >
        <ChevronLeft size={18} />
      </button>
      <strong>
        {formatDate(scheduleWeek, false, intl)} –{' '}
        {formatDate(shiftDate(scheduleWeek, 6), false, intl)}
      </strong>
      <button
        type="button"
        className="icon-button"
        aria-label={t('habit.nextWeek')}
        onClick={() => onChangeWeek(shiftDate(scheduleWeek, 7))}
      >
        <ChevronRight size={18} />
      </button>
      {scheduleWeek !== currentWeek && (
        <button
          type="button"
          className="text-button"
          onClick={() => onChangeWeek(currentWeek)}
        >
          {t('habit.todayBtn')}
        </button>
      )}
    </div>
  );
}

export function WeekNotices({ notices }: { notices: WeekColumns['weekNotices'] }) {
  if (notices.length === 0) return null;
  return (
    <div className="sched-week-notices" data-testid="schedule-week-notices">
      {notices.map((notice) => (
        <span
          key={notice.key}
          className={`sched-week-notice is-${notice.kind}`}
        >
          {notice.text}
        </span>
      ))}
    </div>
  );
}

export function ScheduleGrid({
  columns,
  skips,
  courseById,
  scheduleWeek,
  selectedKey = null,
  onSelect,
  cellRefs,
  opensDialog = false,
}: {
  columns: WeekColumns['dayColumns'];
  skips: ScheduleWeekSkips | undefined;
  courseById: ReadonlyMap<string, Course>;
  scheduleWeek: string;
  selectedKey?: string | null;
  onSelect: (key: string) => void;
  cellRefs?: RefObject<Map<string, HTMLButtonElement>>;
  /** On the page a class block opens the dialog; in the dialog it selects the block. */
  opensDialog?: boolean;
}) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const todayDate = today();
  // Compute grid bounds from laid-out blocks (after 20-minute visual minimum) so short late slots are never clipped.
  const allShownBlocks = useMemo(
    () => columns.flatMap((d) => d.blocks),
    [columns],
  );
  const bounds = useMemo(() => computeTimeBounds(allShownBlocks), [allShownBlocks]);
  const totalMinutes = Math.max(60, bounds.endMin - bounds.startMin);

  return (
    <div className="sched-grid-scroll">
      <div
        className="sched-grid"
        style={{
          gridTemplateColumns: `36px repeat(${columns.length}, minmax(0, 1fr))`,
        }}
        data-cols={columns.length}
      >
        <div className="sched-grid-corner" aria-hidden="true" />
        {columns.map((col) => {
          const isToday = col.dayDate === todayDate;
          const dayNum = Number(col.dayDate.slice(8, 10));
          const holiday = col.cal.offLabel ?? col.dayInfo.holiday;
          return (
            <div
              key={col.dayDate}
              className={`sched-col-head ${isToday ? 'is-today' : ''}`}
            >
              <strong>{t(WEEKDAY_KEYS[col.weekday])}</strong>
              <small>{dayNum}</small>
              {holiday && (
                <span
                  className="sched-col-tag is-holiday"
                  data-testid="schedule-day-holiday"
                >
                  {col.cal.offFrom ? `½ ${col.cal.offFrom}` : t('sched.freeHoliday')}
                </span>
              )}
              {col.cal.makeup && (
                <span
                  className="sched-col-tag is-makeup"
                  data-testid="schedule-day-makeup"
                >
                  {t('cal.kind.makeup')}
                </span>
              )}
            </div>
          );
        })}

        <div className="sched-time-axis" aria-hidden="true">
          {bounds.hours.slice(0, -1).map((hour) => {
            const topPct = (((hour * 60) - bounds.startMin) / totalMinutes) * 100;
            return (
              <span
                key={hour}
                className="sched-time-tick"
                style={{ top: `${topPct}%` }}
              >
                {String(hour).padStart(2, '0')}
              </span>
            );
          })}
        </div>

        {columns.map((col) => {
          const isToday = col.dayDate === todayDate;
          return (
            <div
              key={`lane-${col.dayDate}`}
              className={`sched-day-lane ${isToday ? 'is-today' : ''}`}
            >
              {bounds.hours.slice(1, -1).map((hour) => {
                const topPct = (((hour * 60) - bounds.startMin) / totalMinutes) * 100;
                return (
                  <span
                    key={hour}
                    className="sched-hour-line"
                    style={{ top: `${topPct}%` }}
                    aria-hidden="true"
                  />
                );
              })}
              {col.blocks.map((block) => {
                const c = courseById.get(block.slot.courseId);
                const status = block.isMakeup
                  ? { skipped: false, reason: 'none' as const }
                  : slotCalendarStatus(
                      block.slot,
                      scheduleWeek,
                      skips,
                      col.cal,
                    );
                const topPct =
                  ((block.startMin - bounds.startMin) / totalMinutes) * 100;
                const heightPct =
                  ((block.endMin - block.startMin) / totalMinutes) * 100;
                const widthPct = 100 / block.cols;
                const leftPct = block.col * widthPct;
                const selected = selectedKey === block.key;
                const color = c?.color ?? 'var(--green)';
                const codeLabel = shortCourseLabel(c, block.slot.courseId);
                const statusLabel = block.isMakeup
                  ? t('cal.kind.makeup')
                  : status.skipped
                    ? status.reason === 'term'
                      ? t('sched.freeTerm')
                      : status.reason === 'holiday'
                        ? t('sched.freeHoliday')
                        : t('sched.freeWeek')
                    : null;
                const cellAria = [
                  `${t(WEEKDAY_KEYS[block.weekday])} ${formatDate(block.dayDate, false, intl)}`,
                  c?.name ?? block.slot.courseId,
                  `${block.slot.start}–${block.slot.end}`,
                  block.slot.room,
                  statusLabel,
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <button
                    key={block.key}
                    ref={(el) => {
                      if (el) cellRefs?.current.set(block.key, el);
                      else cellRefs?.current.delete(block.key);
                    }}
                    type="button"
                    className={`sched-cell ${status.skipped ? 'is-skipped' : ''} ${block.isMakeup ? 'is-makeup' : ''} ${selected ? 'is-selected' : ''}`}
                    style={{
                      top: `${topPct}%`,
                      height: `${heightPct}%`,
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                      ['--slot-color' as string]: color,
                    }}
                    data-slot-id={block.isMakeup ? undefined : block.slot.id}
                    data-makeup-slot={block.isMakeup ? block.slot.id : undefined}
                    data-skipped={status.skipped ? status.reason : 'no'}
                    aria-label={cellAria}
                    aria-pressed={opensDialog ? undefined : selected}
                    aria-haspopup={opensDialog ? 'dialog' : undefined}
                    onClick={() => onSelect(block.key)}
                  >
                    <span className="sched-cell-code">{codeLabel}</span>
                    {c?.name && c.code && (
                      <span className="sched-cell-name">{c.name}</span>
                    )}
                    {block.slot.room && (
                      <span className="sched-cell-room">{block.slot.room}</span>
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
