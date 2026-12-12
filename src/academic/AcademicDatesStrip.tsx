import { ArrowRight, CalendarDays } from 'lucide-react';
import { useT } from '../i18n/index.ts';
import { calendarDay, daysBetween, upcomingEvents, type AcademicCalendar } from '../lib/academic-calendar';
import { KIND_KEYS, useDateRange } from './calendar-ui';
import '../academic-calendar.css';

/** Today strip: whether classes are off on `date`, then the next important academic dates (21 days, max 3). */
export default function AcademicDatesStrip({
  calendar,
  date,
  onOpen,
}: {
  calendar: AcademicCalendar | undefined;
  date: string;
  onOpen: () => void;
}) {
  const t = useT();
  const range = useDateRange();
  const day = calendarDay(calendar, date);
  const upcoming = upcomingEvents(calendar, date, 21)
    .filter((e) => !(e.start <= date && e.end >= date && (e.kind === 'holiday' || e.kind === 'break' || e.kind === 'makeup')))
    .slice(0, 3);
  if (!day.offLabel && !day.makeup && upcoming.length === 0) return null;
  return (
    <section className="academic-dates" data-testid="academic-dates" aria-label={t('cal.stripLabel')}>
      <CalendarDays size={16} aria-hidden="true" />
      <div className="academic-dates-body">
        {day.offLabel && (
          <strong data-testid="academic-dates-today">
            {day.off ? t('cal.todayOff', { label: day.offLabel }) : t('cal.todayHalf', { label: day.offLabel, time: day.offFrom ?? '' })}
          </strong>
        )}
        {day.makeup && (
          <strong>
            {day.makeup.makeupFor
              ? t('cal.todayMakeup', { date: range(day.makeup.makeupFor, day.makeup.makeupFor) })
              : t('cal.todayMakeupUnset')}
          </strong>
        )}
        {upcoming.length > 0 && (
          <ul>
            {upcoming.map((e) => {
              const inDays = daysBetween(date, e.start);
              return (
                <li key={e.id} data-kind={e.kind}>
                  <span className="calendar-kind" data-kind={e.kind}>
                    {t(KIND_KEYS[e.kind])}
                  </span>{' '}
                  {e.label} · {range(e.start, e.end)}{' '}
                  <small>{inDays <= 0 ? t('cal.ongoing') : inDays === 1 ? t('cal.tomorrow') : t('cal.inDays', { count: inDays })}</small>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <button type="button" className="text-button" onClick={onOpen}>
        {t('cal.open')} <ArrowRight size={14} />
      </button>
    </section>
  );
}
