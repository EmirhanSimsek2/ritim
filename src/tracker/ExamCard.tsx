import { CalendarDays, Pencil } from 'lucide-react';
import { course } from '../lib/display';
import { formatDate, type Exam } from '../lib/model';
import { useTrackerFormat, type ResolvedCourses } from './shared';

/** Sınav / teslim kartı (Günüm › Ufukta ve Dersler & takvim). */
export default function ExamCard({
  exam: e,
  courses,
  disabled,
  onEdit,
}: {
  exam: Exam;
  courses: ResolvedCourses;
  disabled: boolean;
  onEdit: (exam: Exam) => void;
}) {
  const { t, intl } = useTrackerFormat();
  return (
    <div className="exam">
      <span className="exam-date">
        {e.start ? (
          <>
            <strong>{new Date(e.start + 'T12:00Z').getUTCDate()}</strong>
            <small>
              {new Date(e.start + 'T12:00Z').toLocaleDateString(intl, {
                month: 'short',
              })}
            </small>
          </>
        ) : (
          <CalendarDays size={23} />
        )}
      </span>
      <div>
        <strong>{course(e.course, courses)?.name ?? e.course}</strong>
        <p>{e.label}</p>
        <small>
          {e.start
            ? e.end && e.end !== e.start
              ? t('today.examRange', {
                  range: `${formatDate(e.start, false, intl)} – ${formatDate(e.end, false, intl)}`,
                })
              : formatDate(e.start, false, intl)
            : t('today.examUndecided')}
        </small>
      </div>
      <button
        className="icon-button"
        aria-label={t('today.examEdit')}
        disabled={disabled}
        onClick={() => onEdit(e)}
      >
        <Pencil size={15} />
      </button>
    </div>
  );
}
