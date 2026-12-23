import { CalendarDays, Pencil } from 'lucide-react';
import type { AcademicTerm, Course, ScheduleSlot } from '../lib/academics';
import type { TrackerState } from '../lib/model';
import { useT } from '../i18n/index.ts';
import { ScheduleGrid, useWeekColumns, useWeekLabel, WeekNav, WeekNotices } from './WeeklyScheduleGrid';

type Props = {
  state: TrackerState;
  term: AcademicTerm;
  slots: readonly ScheduleSlot[];
  courseById: ReadonlyMap<string, Course>;
  scheduleWeek: string;
  onChangeWeek: (week: string) => void;
  /** One line about today, the same as on the compact card. */
  summary: string;
  /** Opens the dialog for editing; `key` is the pressed class block. */
  onEdit: (key: string | null) => void;
};

/** The week on the Courses page of wide screens. Every change is made in the dialog. */
export default function WeeklyScheduleInline({
  state,
  term,
  slots,
  courseById,
  scheduleWeek,
  onChangeWeek,
  summary,
  onEdit,
}: Props) {
  const t = useT();
  const weekLabel = useWeekLabel(term, scheduleWeek);
  const { dayColumns, weekNotices } = useWeekColumns({
    calendar: state.academicCalendar,
    term,
    slots,
    scheduleWeek,
  });
  return (
    <section className="card schedule-inline-card" data-testid="weekly-schedule-card">
      <div className="schedule-inline-head">
        <div>
          <div className="schedule-launch-top">
            <h2>{t('sched.title')}</h2>
            <span className="schedule-week-badge" data-testid="academic-week-badge">
              <CalendarDays size={13} aria-hidden="true" />
              {weekLabel}
            </span>
          </div>
          <p className="schedule-launch-summary">{summary}</p>
        </div>
        <WeekNav scheduleWeek={scheduleWeek} onChangeWeek={onChangeWeek} />
        <button
          type="button"
          className="button secondary"
          aria-haspopup="dialog"
          data-testid="open-weekly-schedule-btn"
          onClick={() => onEdit(null)}
        >
          <Pencil size={15} aria-hidden="true" />
          {t('sched.edit')}
        </button>
      </div>
      <WeekNotices notices={weekNotices} />
      <ScheduleGrid
        columns={dayColumns}
        skips={state.scheduleWeekSkips}
        courseById={courseById}
        scheduleWeek={scheduleWeek}
        onSelect={onEdit}
        opensDialog
      />
    </section>
  );
}
