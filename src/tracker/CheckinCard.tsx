import { Check, Moon, Plus, Smile, Sun } from 'lucide-react';
import type { Day } from '../lib/model';
import { useTrackerFormat } from './shared';

/** My day: morning / evening energy and mood, and the button that opens the diary form. */
export default function CheckinCard({
  day,
  disabled,
  onOpenDiary,
}: {
  day: Day;
  disabled: boolean;
  onOpenDiary: () => void;
}) {
  const { t } = useTrackerFormat();
  return (
    <section className="card checkin-card">
      <div className="card-heading">
        <div>
          <h2>{t('today.moodTitle')}</h2>
          <p>{t('today.moodHelp')}</p>
        </div>
        <Smile size={21} />
      </div>
      <div className="checkin-row">
        <Sun size={20} />
        <div>
          <strong>{t('today.morning')}</strong>
          <small>
            {t('today.energyMood', {
              energy: day.amEnergy === null ? '—' : day.amEnergy + '/5',
              mood: day.amMood === null ? '—' : day.amMood + '/5',
            })}
          </small>
        </div>
        <span
          className={
            day.amEnergy !== null || day.amMood !== null
              ? 'check-circle done'
              : 'check-circle'
          }
        >
          {day.amEnergy !== null || day.amMood !== null ? (
            <Check size={13} />
          ) : (
            <Plus size={13} />
          )}
        </span>
      </div>
      <div className="checkin-row">
        <Moon size={20} />
        <div>
          <strong>{t('today.evening')}</strong>
          <small>
            {t('today.energyMood', {
              energy: day.pmEnergy === null ? '—' : day.pmEnergy + '/5',
              mood: day.pmMood === null ? '—' : day.pmMood + '/5',
            })}
          </small>
        </div>
        <span
          className={
            day.pmEnergy !== null || day.pmMood !== null
              ? 'check-circle done'
              : 'check-circle'
          }
        >
          {day.pmEnergy !== null || day.pmMood !== null ? (
            <Check size={13} />
          ) : (
            <Plus size={13} />
          )}
        </span>
      </div>
      <button
        className="button secondary full"
        disabled={disabled}
        onClick={onOpenDiary}
      >
        <Plus size={16} />
        {t('today.fillDiary')}
      </button>
    </section>
  );
}
