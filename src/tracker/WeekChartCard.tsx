import { ArrowUpRight } from 'lucide-react';
import { formatDate, shiftDate, type TrackerState } from '../lib/model';
import WeekChart from './WeekChart';
import { useTrackerFormat, type Summary } from './shared';

/** My day (desktop): study and other time for each day of the shown week. */
export default function WeekChartCard({
  state,
  date,
  week,
  report,
  onNavigate,
  onSelectDay,
}: {
  state: TrackerState;
  date: string;
  week: string;
  report: Summary;
  onNavigate: (tab: string) => void;
  onSelectDay: (date: string) => void;
}) {
  const { t, intl } = useTrackerFormat();
  const weekEnd = shiftDate(week, 6);
  return (
    <section className="card chart-card">
      <div className="card-heading">
        <div>
          <h2>{t('today.weekTitle')}</h2>
          <p>
            {formatDate(week, false, intl)} – {formatDate(weekEnd, false, intl)}
          </p>
        </div>
        <button
          className="text-button"
          onClick={() => onNavigate('review')}
        >
          {t('today.details')} <ArrowUpRight size={15} />
        </button>
      </div>
      <WeekChart state={state} week={week} selected={date} onSelectDay={onSelectDay} />
      <div className="chart-legend">
        <span>
          <i className="green-dot" />
          {t('today.legendStudy')}
        </span>
        <span>
          <i className="purple-dot" />
          {t('today.legendOther')}
        </span>
        <small>
          {report.untimedActivities
            ? t('today.untimedExcluded', { count: report.untimedActivities })
            : t('today.onlyRecorded')}
        </small>
      </div>
    </section>
  );
}
