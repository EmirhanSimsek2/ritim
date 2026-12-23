import { useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  SCHEDULE_WEEKDAYS,
  type AcademicTerm,
  type Course,
  type ScheduleSlot,
} from '../lib/academics';
import { slotCalendarStatus, type CalendarDay } from '../lib/academic-calendar';
import type { TrackerState } from '../lib/model';
import { useT } from '../i18n/index.ts';
import { Field } from './FormFields';
import { ScheduleGrid, useWeekColumns, useWeekLabel, WeekNav, WeekNotices, WEEKDAY_KEYS } from './WeeklyScheduleGrid';
import { useDialogTrap } from './useDialogTrap';

type Props = {
  open: boolean;
  /** Class block that was pressed on the page; it starts selected. */
  initialKey?: string | null;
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
  initialKey = null,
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
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const cellRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [slotFormOpen, setSlotFormOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(initialKey);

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

  const weekLabel = useWeekLabel(term, scheduleWeek);

  const { dayColumns, weekNotices } = useWeekColumns({
    calendar: state.academicCalendar,
    term,
    slots,
    scheduleWeek,
  });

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
              {weekLabel}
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
          <WeekNav scheduleWeek={scheduleWeek} onChangeWeek={onChangeWeek} />
        </div>

        <WeekNotices notices={weekNotices} />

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
          <ScheduleGrid
            columns={dayColumns}
            skips={state.scheduleWeekSkips}
            courseById={courseById}
            scheduleWeek={scheduleWeek}
            selectedKey={selectedKey}
            onSelect={(key) => setSelectedKey((prev) => (prev === key ? null : key))}
            cellRefs={cellRefs}
          />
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
