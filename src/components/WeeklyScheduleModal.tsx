import { useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  SCHEDULE_WEEKDAYS,
  academicWeekForDate,
  type AcademicTerm,
  type Course,
  type ScheduleSlot,
} from '../lib/academics';
import {
  calendarDay,
  slotCalendarStatus,
  weekdayOf,
  type CalendarDay,
} from '../lib/academic-calendar';
import {
  computeTimeBounds,
  layoutDayBlocks,
  shortCourseLabel,
} from '../lib/schedule-grid';
import { formatDate, shiftDate, today, weekStart, type TrackerState } from '../lib/model';
import { INTL_LOCALES, useLocale, useT, type MessageKey } from '../i18n/index.ts';
import { Field } from './FormFields';
import { useDialogTrap } from './useDialogTrap';

const WEEKDAY_KEYS: Record<number, MessageKey> = {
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

type Props = {
  open: boolean;
  onClose: () => void;
  state: TrackerState;
  allCourses: readonly Course[];
  liveCourses: readonly Course[];
  term: AcademicTerm;
  slots: readonly ScheduleSlot[];
  scheduleWeek: string;
  onChangeWeek: (week: string) => void;
  locked: boolean;
  formError: string;
  onClearError: () => void;
  onToggleWeekSkip: (slot: ScheduleSlot, day: CalendarDay) => Promise<void>;
  onToggleTermSkip: (slotId: string) => Promise<void>;
  onDeleteSlot: (slotId: string) => Promise<void>;
  onAddSlot: (form: HTMLFormElement) => Promise<boolean>;
};

export default function WeeklyScheduleModal({
  open,
  onClose,
  state,
  allCourses,
  liveCourses,
  term,
  slots,
  scheduleWeek,
  onChangeWeek,
  locked,
  formError,
  onClearError,
  onToggleWeekSkip,
  onToggleTermSkip,
  onDeleteSlot,
  onAddSlot,
}: Props) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const cellRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [slotFormOpen, setSlotFormOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useDialogTrap({
    active: open,
    dialogRef,
    initialFocusRef: closeBtnRef,
    focusKey: open ? 'open' : null,
    onClose,
  });

  const courseById = useMemo(
    () => new Map(allCourses.map((c) => [c.id, c])),
    [allCourses],
  );

  const todayDate = today();
  const weekInfo = academicWeekForDate(term, scheduleWeek);

  const visibleWeekdays = useMemo(() => {
    const base: number[] = [1, 2, 3, 4, 5];
    const hasSat =
      slots.some((s) => s.weekday === 6) ||
      Boolean(calendarDay(state.academicCalendar, shiftDate(scheduleWeek, 5)).makeup);
    const hasSun =
      slots.some((s) => s.weekday === 0) ||
      Boolean(calendarDay(state.academicCalendar, shiftDate(scheduleWeek, 6)).makeup);
    if (hasSat) base.push(6);
    if (hasSun) base.push(0);
    return base;
  }, [slots, state.academicCalendar, scheduleWeek]);

  const dayColumns = useMemo(() => {
    return visibleWeekdays.map((weekday) => {
      const offset = weekday === 0 ? 6 : weekday - 1;
      const dayDate = shiftDate(scheduleWeek, offset);
      const daySlots = slots.filter((s) => s.weekday === weekday);
      const dayInfo = academicWeekForDate(term, dayDate);
      const cal = calendarDay(state.academicCalendar, dayDate);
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
  }, [visibleWeekdays, scheduleWeek, slots, term, state.academicCalendar]);

  // Compute grid bounds from laid-out blocks (after 20-minute visual minimum) so short late slots are never clipped.
  const allShownBlocks = useMemo(
    () => dayColumns.flatMap((d) => d.blocks),
    [dayColumns],
  );
  const bounds = useMemo(() => computeTimeBounds(allShownBlocks), [allShownBlocks]);
  const totalMinutes = Math.max(60, bounds.endMin - bounds.startMin);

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

  const selectedBlock = useMemo(() => {
    if (!selectedKey) return null;
    for (const col of dayColumns) {
      const found = col.blocks.find((b) => b.key === selectedKey);
      if (found) return found;
    }
    return null;
  }, [dayColumns, selectedKey]);

  if (!open) return null;

  const selectedCourse = selectedBlock ? courseById.get(selectedBlock.slot.courseId) : undefined;
  const selectedTitle = selectedBlock
    ? `${selectedCourse?.code ? `${selectedCourse.code} · ` : ''}${selectedCourse?.name ?? selectedBlock.slot.courseId}`
    : '';
  const selectedDay = selectedBlock ? t(WEEKDAY_KEYS[selectedBlock.weekday]) : '';
  const selectedStatus =
    selectedBlock && !selectedBlock.isMakeup
      ? slotCalendarStatus(
          selectedBlock.slot,
          scheduleWeek,
          state.scheduleWeekSkips,
          selectedBlock.cal,
        )
      : null;

  function dismissInspector(target: 'cell' | 'close') {
    const prevKey = selectedKey;
    setSelectedKey(null);
    if (target === 'cell' && prevKey) {
      const cellEl = cellRefs.current.get(prevKey);
      if (cellEl?.isConnected) {
        cellEl.focus();
        return;
      }
    }
    closeBtnRef.current?.focus();
  }

  return (
    <div
      className="sched-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sched-modal-title"
      data-testid="weekly-schedule-modal"
      ref={dialogRef}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sched-modal-sheet">
        <header className="sched-modal-head">
          <div className="sched-modal-title-wrap">
            <h2 id="sched-modal-title">{t('sched.title')}</h2>
            <span className="schedule-week-badge" data-testid="modal-academic-week-badge">
              <CalendarDays size={13} aria-hidden="true" />
              {weekInfo.isBreak
                ? t('term.breakWeek', { term: term.name })
                : weekInfo.week
                  ? t('term.weekBadge', { term: term.name, week: weekInfo.week })
                  : term.name}
            </span>
          </div>
          <div className="sched-modal-head-actions">
            <button
              type="button"
              className="button secondary sched-modal-add-btn"
              aria-label={t('sched.addSlot')}
              disabled={locked || liveCourses.length === 0}
              onClick={() => {
                onClearError();
                setSlotFormOpen((v) => !v);
              }}
            >
              <Plus size={15} />
              <span>{t('sched.addSlot')}</span>
            </button>
            <button
              ref={closeBtnRef}
              type="button"
              className="icon-button"
              aria-label={t('quick.close')}
              onClick={onClose}
            >
              <X size={19} />
            </button>
          </div>
        </header>

        <div className="sched-modal-weekbar">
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
            {scheduleWeek !== weekStart(todayDate) && (
              <button
                type="button"
                className="text-button"
                onClick={() => onChangeWeek(weekStart(todayDate))}
              >
                {t('habit.todayBtn')}
              </button>
            )}
          </div>
        </div>

        {weekNotices.length > 0 && (
          <div className="sched-week-notices" data-testid="schedule-week-notices">
            {weekNotices.map((notice) => (
              <span
                key={notice.key}
                className={`sched-week-notice is-${notice.kind}`}
              >
                {notice.text}
              </span>
            ))}
          </div>
        )}

        {formError && (
          <div className="error-banner sched-modal-error" role="alert">
            <span>{formError}</span>
          </div>
        )}

        {slotFormOpen && (
          <form
            className="schedule-inline-form sched-modal-form"
            onSubmit={(e) => {
              e.preventDefault();
              void onAddSlot(e.currentTarget).then((ok) => {
                if (ok) setSlotFormOpen(false);
              });
            }}
          >
            <div className="form-grid">
              <Field label={t('entry.course')}>
                <select name="courseId" defaultValue={liveCourses[0]?.id ?? ''}>
                  {liveCourses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code ? `${c.code} · ${c.name}` : c.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('sched.dayLabel')}>
                <select name="weekday" defaultValue="1">
                  {SCHEDULE_WEEKDAYS.map((d) => (
                    <option key={d} value={d}>
                      {t(WEEKDAY_KEYS[d])}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="form-grid">
              <Field label={t('sched.startLabel')}>
                <input type="time" name="start" required defaultValue="09:30" />
              </Field>
              <Field label={t('sched.endLabel')}>
                <input type="time" name="end" required defaultValue="11:20" />
              </Field>
            </div>
            <div className="form-grid">
              <Field label={t('sched.roomLabel')}>
                <input type="text" name="room" maxLength={60} placeholder="B104" />
              </Field>
              <Field label={t('sched.kindLabel')}>
                <input type="text" name="kind" maxLength={40} placeholder="Ders / Lab" />
              </Field>
            </div>
            <div className="schedule-inline-actions">
              <button
                type="button"
                className="button secondary"
                onClick={() => setSlotFormOpen(false)}
              >
                {t('quick.cancel')}
              </button>
              <button type="submit" className="button primary" disabled={locked}>
                {t('quick.save')}
              </button>
            </div>
          </form>
        )}

        {slots.length === 0 && !slotFormOpen ? (
          <div className="sched-modal-empty">
            <p className="helper">{t('sched.empty')}</p>
          </div>
        ) : (
          <div className="sched-grid-scroll">
            <div
              className="sched-grid"
              style={{
                gridTemplateColumns: `36px repeat(${dayColumns.length}, minmax(0, 1fr))`,
              }}
              data-cols={dayColumns.length}
            >
              <div className="sched-grid-corner" aria-hidden="true" />
              {dayColumns.map((col) => {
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

              {dayColumns.map((col) => {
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
                            state.scheduleWeekSkips,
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
                            if (el) cellRefs.current.set(block.key, el);
                            else cellRefs.current.delete(block.key);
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
                          aria-pressed={selected}
                          onClick={() =>
                            setSelectedKey((prev) => (prev === block.key ? null : block.key))
                          }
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
        )}

        <footer
          className="sched-inspector"
          data-testid="schedule-slot-inspector"
        >
          <span
            className="sr-only"
            aria-live="polite"
            data-testid="schedule-inspector-live"
          >
            {selectedBlock
              ? `${selectedTitle} · ${selectedDay} ${selectedBlock.slot.start}–${selectedBlock.slot.end}`
              : ''}
          </span>
          {selectedBlock ? (
            <div className="sched-inspector-body">
              <div className="sched-inspector-info">
                <span
                  className="course-dot"
                  style={{ background: selectedCourse?.color ?? 'var(--green)' }}
                  aria-hidden="true"
                />
                <div className="sched-inspector-text">
                  <strong>{selectedTitle}</strong>
                  <small>
                    {selectedDay} · {selectedBlock.slot.start}–
                    {selectedBlock.slot.end}
                    {selectedBlock.slot.kind || selectedBlock.slot.room
                      ? ` · ${[selectedBlock.slot.kind, selectedBlock.slot.room].filter(Boolean).join(' · ')}`
                      : ''}
                  </small>
                </div>
                {selectedBlock.isMakeup ? (
                  <span className="schedule-free-tag">{t('cal.kind.makeup')}</span>
                ) : (
                  selectedStatus?.skipped && (
                    <span className="schedule-free-tag">
                      {selectedStatus.reason === 'term'
                        ? t('sched.freeTerm')
                        : selectedStatus.reason === 'holiday'
                          ? t('sched.freeHoliday')
                          : t('sched.freeWeek')}
                    </span>
                  )
                )}
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t('quick.close')}
                  onClick={() => dismissInspector('cell')}
                >
                  <X size={15} />
                </button>
              </div>
              {!selectedBlock.isMakeup && (
                <div className="sched-inspector-actions">
                  <button
                    type="button"
                    className="button secondary"
                    disabled={locked}
                    onClick={() =>
                      void onToggleWeekSkip(selectedBlock.slot, selectedBlock.cal)
                    }
                  >
                    {selectedStatus?.skipped
                      ? t('sched.restoreWeek')
                      : t('sched.skipWeekShort')}
                  </button>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={locked}
                    onClick={() => void onToggleTermSkip(selectedBlock.slot.id)}
                  >
                    {selectedBlock.slot.skippedTerm
                      ? t('sched.unmarkTerm')
                      : t('sched.markTerm')}
                  </button>
                  <button
                    type="button"
                    className="icon-button danger"
                    aria-label={t('sched.deleteSlot')}
                    disabled={locked}
                    onClick={() => {
                      const id = selectedBlock.slot.id;
                      dismissInspector('close');
                      void onDeleteSlot(id);
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <p className="sched-inspector-hint">{t('sched.tapCellHint')}</p>
          )}
        </footer>
      </div>
    </div>
  );
}
