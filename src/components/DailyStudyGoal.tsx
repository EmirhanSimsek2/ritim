import { today, type TrackerState } from '../lib/model';
import { localizedDuration } from '../lib/display';
import { dailyStudyProgress } from '../lib/goals';
import { useT } from '../i18n/index.ts';
import '../goals.css';

export default function DailyStudyGoal({
  state,
  date,
}: {
  state: TrackerState;
  date: string;
}) {
  const t = useT();
  const duration = (seconds: number) => localizedDuration(seconds, t);
  const progress = dailyStudyProgress(state, date);
  if (!progress) return null;
  return (
    <div className="daily-study-goal">
      <div>
        <span>
          {date > today() ? t('goals.dsgPlanned') : t('goals.dsgToday')}
        </span>
        <strong>
          {date > today()
            ? duration(progress.targetSeconds)
            : duration(progress.seconds) +
              ' / ' +
              duration(progress.targetSeconds)}
        </strong>
      </div>
      {date <= today() && (
        <>
          <progress
            aria-label={t('goals.dsgAria')}
            value={progress.seconds}
            max={progress.targetSeconds}
          />
          <small>
            {progress.seconds >= progress.targetSeconds
              ? t('goals.dsgReached')
              : t('goals.dsgProgress')}{' '}
            {t('goals.dsgTasks')}
          </small>
        </>
      )}
    </div>
  );
}
