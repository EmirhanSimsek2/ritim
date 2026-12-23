import { Check, Moon, Plus, Smile, Sun } from 'lucide-react';
import type { Day } from '../lib/model';
import { useTrackerFormat } from './shared';

/** One check-in line. With `opensDiary` it is a button; otherwise it is plain text without the "+". */
function CheckinRow({
  period,
  energy,
  mood,
  opensDiary,
  onOpenDiary,
}: {
  period: 'morning' | 'evening';
  energy: number | null;
  mood: number | null;
  opensDiary: boolean;
  onOpenDiary: () => void;
}) {
  const { t } = useTrackerFormat();
  const Icon = period === 'morning' ? Sun : Moon;
  const done = energy !== null || mood !== null;
  const className = `checkin-row ${period}`;
  const content = (
    <>
      <Icon size={20} />
      <div>
        <strong>{t(period === 'morning' ? 'today.morning' : 'today.evening')}</strong>
        <small>
          {t('today.energyMood', {
            energy: energy === null ? '—' : energy + '/5',
            mood: mood === null ? '—' : mood + '/5',
          })}
        </small>
      </div>
      {(done || opensDiary) && (
        <span className={done ? 'check-circle done' : 'check-circle'}>
          {done ? <Check size={13} /> : <Plus size={13} />}
        </span>
      )}
    </>
  );
  return opensDiary ? (
    <button type="button" className={className} onClick={onOpenDiary}>
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}

/**
 * My day: morning / evening energy and mood, and the button that opens the diary form. On phones the two rows
 * open it too (`rowsOpenDiary`); wider screens keep that one button.
 */
export default function CheckinCard({
  day,
  disabled,
  rowsOpenDiary = false,
  onOpenDiary,
}: {
  day: Day;
  disabled: boolean;
  rowsOpenDiary?: boolean;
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
      <CheckinRow
        period="morning"
        energy={day.amEnergy}
        mood={day.amMood}
        opensDiary={rowsOpenDiary && !disabled}
        onOpenDiary={onOpenDiary}
      />
      <CheckinRow
        period="evening"
        energy={day.pmEnergy}
        mood={day.pmMood}
        opensDiary={rowsOpenDiary && !disabled}
        onOpenDiary={onOpenDiary}
      />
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
