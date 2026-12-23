import { Moon } from 'lucide-react';
import { localizedDuration } from '../lib/display';
import { getSleepHours, getSleepStages, type Day } from '../lib/model';
import { useT } from '../i18n/index.ts';
import '../sleep-night.css';

export type SleepFeelPatch = Pick<Day, 'sleepQuality' | 'sleepTrouble'>;

const FEELINGS = [
  [1, 'sleepNight.bad'],
  [2, 'sleepNight.okay'],
  [3, 'sleepNight.good'],
] as const;
const STAGES = [
  ['deep', 'sleepNight.deep'],
  ['light', 'sleepNight.light'],
  ['rem', 'sleepNight.rem'],
] as const;

/** Last night: what the band measured (stages, awakenings) next to how it felt. */
export default function SleepNightCard({
  day,
  date,
  disabled,
  onChange,
}: {
  day: Day;
  date: string;
  disabled: boolean;
  onChange: (feel: SleepFeelPatch) => void;
}) {
  const t = useT();
  const hours = getSleepHours(day, date);
  const stages = getSleepStages(day);
  const staged = stages ? stages.deep + stages.light + stages.rem : 0;
  const minutes = (value: number) => localizedDuration(value * 60, t);
  return (
    <section className="card sleep-night" data-testid="sleep-night">
      <div className="card-heading">
        <div>
          <h2>{t('sleepNight.title')}</h2>
          <p>{hours === null ? t('sleepNight.noTimes') : t('sleepNight.asleep', { duration: localizedDuration(hours * 3600, t) })}</p>
        </div>
        <Moon size={21} aria-hidden="true" />
      </div>
      {stages && staged > 0 && (
        <>
          <div className="sleep-night-bar" aria-hidden="true">
            {STAGES.map(([key]) => (
              <i key={key} className={key} style={{ flexGrow: stages[key] }} />
            ))}
          </div>
          <ul className="sleep-night-legend">
            {STAGES.map(([key, label]) => (
              <li key={key}>
                <i className={key} aria-hidden="true" />
                {t(label)} <strong>{minutes(stages[key])}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      {stages && (
        <p className="sleep-night-awake">
          {stages.wakeups > 0
            ? t('sleepNight.wakeups', { count: stages.wakeups, duration: minutes(stages.awake) })
            : t('sleepNight.noWakeups')}
        </p>
      )}
      <div className="sleep-night-feel" role="group" aria-label={t('sleepNight.question')}>
        <span>{t('sleepNight.question')}</span>
        {FEELINGS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            disabled={disabled}
            aria-pressed={day.sleepQuality === value}
            onClick={() =>
              onChange({ sleepQuality: day.sleepQuality === value ? undefined : value, sleepTrouble: day.sleepTrouble })
            }
          >
            {t(label)}
          </button>
        ))}
        <button
          type="button"
          disabled={disabled}
          aria-pressed={!!day.sleepTrouble}
          onClick={() => onChange({ sleepQuality: day.sleepQuality, sleepTrouble: day.sleepTrouble ? undefined : true })}
        >
          {t('sleepNight.trouble')}
        </button>
      </div>
    </section>
  );
}
