import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, History } from 'lucide-react';
import { formatDate, today, type TrackerState } from '../lib/model';
import { localizedDuration } from '../lib/display';
import { INTL_LOCALES, useLocale, useLocalizeText, useT } from '../i18n/index.ts';
import { movePlanBlock, setPlanOutcome } from '../lib/plan-actions';
import { pendingPlans } from '../lib/plan-summary';

export default function PlanBacklog({
  state,
  save,
  disabled,
  onEditing,
}: {
  state: TrackerState;
  save: (state: TrackerState, message?: string) => Promise<boolean>;
  disabled: boolean;
  onEditing: (value: boolean) => void;
}) {
  const t = useT();
  const lt = useLocalizeText();
  const { locale } = useLocale();
  const [moving, setMoving] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const latest = useRef(state);
  latest.current = state;
  const lock = useRef(false);
  const items = pendingPlans(state);
  useEffect(() => {
    onEditing(!!moving || busy);
    return () => onEditing(false);
  }, [moving, busy, onEditing]);
  async function act(action: () => TrackerState, message: string) {
    if (disabled || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      if (await save(action(), message)) setMoving(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('backlog.failed'));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (!items.length) return null;
  return (
    <details className="card plan-backlog">
      <summary>
        <History size={17} />
        <span>
          {t('backlog.title', { count: items.length })}
          <small>{t('backlog.hint')}</small>
        </span>
      </summary>
      {error && (
        <p className="error-banner" role="alert">
          {lt(error)}
        </p>
      )}
      {(all ? items : items.slice(0, 5)).map(({ date, block }) => {
        const key = `${date}/${block.id}`;
        const running =
          state.timer?.planId === block.id && state.timer.planDate === date;
        const unavailable = disabled || busy || running;
        return (
          <article key={key} className="plan-backlog-item">
            <strong>{block.title}</strong>
            <small>
              {formatDate(date, false, INTL_LOCALES[locale])} ·{' '}
              {localizedDuration((block.end - block.start) * 60, t)} · {t('backlog.noResult')}
            </small>
            {running && (
              <p className="helper">{t('backlog.running')}</p>
            )}
            <div className="plan-backlog-actions">
              <button
                className="button secondary"
                disabled={unavailable}
                onClick={() =>
                  void act(
                    () =>
                      movePlanBlock(
                        latest.current,
                        date,
                        block.id,
                        today(),
                        undefined,
                        true,
                      ),
                    t('backlog.toastToday'),
                  )
                }
              >
                <ArrowRight size={14} />
                {t('backlog.toToday')}
              </button>
              <button
                className="text-button"
                disabled={unavailable}
                onClick={() => setMoving(moving === key ? null : key)}
              >
                {t('backlog.pickDate')}
              </button>
              <button
                className="text-button"
                disabled={unavailable}
                onClick={() =>
                  void act(
                    () =>
                      setPlanOutcome(
                        latest.current,
                        date,
                        block.id,
                        'happened',
                      ),
                    t('backlog.toastDone'),
                  )
                }
              >
                <Check size={14} />
                {t('backlog.done')}
              </button>
              <button
                className="text-button"
                disabled={unavailable}
                onClick={() =>
                  void act(
                    () =>
                      setPlanOutcome(latest.current, date, block.id, 'missed'),
                    t('backlog.toastMissed'),
                  )
                }
              >
                {t('backlog.missed')}
              </button>
              <button
                className="text-button"
                disabled={unavailable}
                onClick={() =>
                  void act(
                    () =>
                      setPlanOutcome(
                        latest.current,
                        date,
                        block.id,
                        'cancelled',
                      ),
                    t('backlog.toastCancelled'),
                  )
                }
              >
                {t('backlog.cancelTask')}
              </button>
            </div>
            {moving === key && (
              <form
                className="plan-move-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const values = new FormData(event.currentTarget);
                  void act(
                    () =>
                      movePlanBlock(
                        latest.current,
                        date,
                        block.id,
                        String(values.get('date')),
                        undefined,
                        true,
                      ),
                    t('backlog.toastMoved'),
                  );
                }}
              >
                <label className="field">
                  <span>{t('backlog.newDay')}</span>
                  <input
                    type="date"
                    name="date"
                    min={today()}
                    defaultValue={today()}
                    required
                  />
                </label>
                <button className="button secondary" disabled={unavailable}>
                  {t('backlog.move')}
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setMoving(null)}
                >
                  {t('backlog.close')}
                </button>
              </form>
            )}
          </article>
        );
      })}
      {items.length > 5 && (
        <button className="text-button" onClick={() => setAll(!all)}>
          {all ? t('backlog.showLess') : t('backlog.showAll', { count: items.length })}
        </button>
      )}
      <p className="helper">{t('backlog.footer')}</p>
    </details>
  );
}
