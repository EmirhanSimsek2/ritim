import { formatDate, shiftDate, summarise, today, type TrackerState } from '../lib/model';
import { useTrackerFormat } from './shared';
import '../week-chart.css';

/** Haftanın yedi günü için çalışma + diğer süre çubukları (Günüm ve Haftalık bakış ortak). */
export default function WeekChart({
  state,
  week,
  selected,
  onSelectDay,
}: {
  state: TrackerState;
  week: string;
  /** Day currently shown (My day); marked separately from today so the chart never implies the wrong day. */
  selected?: string;
  onSelectDay: (date: string) => void;
}) {
  const { t, intl, dur } = useTrackerFormat();
  const max = Math.max(
    3600,
    ...Array.from({ length: 7 }, (_, i) => {
      const s = summarise(state, shiftDate(week, i), shiftDate(week, i));
      return s.studySeconds + s.activitySeconds;
    }),
  );
  return (
    <div className="week-chart">
      {Array.from({ length: 7 }, (_, i) => {
        const d = shiftDate(week, i),
          s = summarise(state, d, d);
        return (
          <div
            key={d}
            className={[
              'chart-day',
              d === today() && 'is-today',
              d === selected && 'is-selected',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <small>
              {s.studySeconds + s.activitySeconds
                ? dur(s.studySeconds + s.activitySeconds)
                : s.untimedActivities
                  ? t('today.untimedRecord')
                  : '—'}
            </small>
            <div
              className="bar-track"
              title={t('today.barTitle', {
                date: formatDate(d, false, intl),
                study: dur(s.studySeconds),
                other: dur(s.activitySeconds),
                untimed: s.untimedActivities
                  ? t('today.barUntimed', { count: s.untimedActivities })
                  : '',
              })}
            >
              <div className="bar-stack">
                <i
                  className="bar-activity"
                  style={{ height: `${(s.activitySeconds / max) * 120}px` }}
                />
                <i
                  className="bar-study"
                  style={{ height: `${(s.studySeconds / max) * 120}px` }}
                />
              </div>
            </div>
            <button
              aria-pressed={selected === undefined ? undefined : d === selected}
              onClick={() => onSelectDay(d)}
            >
              {new Date(d + 'T12:00Z').toLocaleDateString(intl, {
                weekday: 'short',
              })}
              <span>{new Date(d + 'T12:00Z').getUTCDate()}</span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
