import { BookOpenText, Pencil, Plus } from 'lucide-react';
import { goalsAt, readingGoalStatus } from '../lib/goals';
import { formatDate, type Day, type TrackerState } from '../lib/model';
import { useTrackerFormat } from './shared';

/** My day: pages read on the shown day against that day's reading goal. */
export default function ReadingCard({
  state,
  day,
  date,
  disabled,
  onOpenReading,
}: {
  state: TrackerState;
  day: Day;
  date: string;
  disabled: boolean;
  onOpenReading: () => void;
}) {
  const { t, intl } = useTrackerFormat();
  const readingGoal = goalsAt(state, date)?.pages ?? null;
  const readingStatus = readingGoalStatus(day.pages, readingGoal, { date });
  return (
    <section className="card reading-card" data-reading-status={readingStatus}>
      <div className="card-heading">
        <div>
          <h2>{t('today.statReading')}</h2>
          <p>{formatDate(date, true, intl)}</p>
        </div>
        <BookOpenText size={21} />
      </div>
      <p className="reading-total">
        {day.pages === null
          ? t('today.readingNone')
          : t('today.pages', { count: day.pages })}
      </p>
      {readingGoal !== null && readingGoal > 0 && readingStatus !== 'none' && (
        <div className="reading-goal-row">
          <span
            className={
              readingStatus === 'met'
                ? 'reading-goal-badge met'
                : readingStatus === 'missed'
                  ? 'reading-goal-badge missed'
                  : 'reading-goal-progress'
            }
            data-testid="reading-goal-status"
          >
            {readingStatus === 'met'
              ? t('today.readingMet')
              : readingStatus === 'missed'
                ? t('today.readingMissed')
                : t('today.readingTarget', {
                    done: day.pages ?? 0,
                    goal: readingGoal,
                  })}
          </span>
          {(readingStatus === 'met' || readingStatus === 'missed') && (
            <small className="reading-goal-ratio">
              {t('today.readingTarget', {
                done: day.pages ?? 0,
                goal: readingGoal,
              })}
            </small>
          )}
        </div>
      )}
      {day.book && <p className="reading-book">{day.book}</p>}
      <button
        className="button secondary full"
        disabled={disabled}
        onClick={onOpenReading}
      >
        {day.pages !== null || day.book ? (
          <Pencil size={16} />
        ) : (
          <Plus size={16} />
        )}
        {day.pages !== null || day.book
          ? t('today.readingEdit')
          : t('today.readingAdd')}
      </button>
    </section>
  );
}
