import { Check, ArrowRight, X, Minus, Circle } from 'lucide-react';
import { formatDate, shiftDate, today, type TrackerState } from '../lib/model';
import { planSummary, type PlanSummary } from '../lib/plan-summary';
import { INTL_LOCALES, useLocale, useT, type MessageKey, type Params } from '../i18n/index.ts';
import '../plan-results.css';

type T = (key: MessageKey, params?: Params) => string;

const outcomes = [
  { key: 'done', label: 'planRes.done', Icon: Check },
  { key: 'moved', label: 'planRes.moved', Icon: ArrowRight },
  { key: 'missed', label: 'planRes.missed', Icon: X },
  { key: 'cancelled', label: 'planRes.cancelled', Icon: Minus },
  { key: 'pending', label: 'planRes.pending', Icon: Circle },
] as const;

function pendingLabel(date: string, t: T) {
  return date < today()
    ? t('planRes.noResult')
    : date > today()
      ? t('planRes.planned')
      : t('planRes.pending');
}

function describe(summary: PlanSummary, date: string, t: T) {
  return (
    t('planRes.total', { count: summary.total }) +
    outcomes
      .map(
        (item) =>
          `${summary[item.key]} ${item.key === 'pending' ? pendingLabel(date, t) : t(item.label)}`,
      )
      .join(', ')
  );
}

export function PlanDaySummary({
  state,
  date,
}: {
  state: TrackerState;
  date: string;
}) {
  const t = useT();
  const summary = planSummary(state, date);
  if (!summary.total) return null;
  return (
    <div className="plan-day-summary" aria-label={t('planRes.dayAria')}>
      <div className="plan-result-heading">
        <strong>{t('planRes.doneOf', { done: summary.done, total: summary.total })}</strong>
        <span>{date > today() ? t('planRes.plannedTasks') : t('planRes.taskStatus')}</span>
      </div>
      <div
        className="plan-result-bar"
        role="img"
        aria-label={describe(summary, date, t)}
      >
        {outcomes.map(
          ({ key }) =>
            summary[key] > 0 && (
              <span
                key={key}
                className={`plan-result-${key}`}
                style={{ width: `${(summary[key] / summary.total) * 100}%` }}
              />
            ),
        )}
      </div>
      <div className="plan-result-legend">
        {outcomes.map(
          ({ key, label, Icon }) =>
            summary[key] > 0 && (
              <span key={key}>
                <Icon size={13} className={`plan-result-ink-${key}`} />
                {summary[key]} {key === 'pending' ? pendingLabel(date, t) : t(label)}
              </span>
            ),
        )}
      </div>
    </div>
  );
}

export default function PlanWeekResults({
  state,
  week,
  onDate,
}: {
  state: TrackerState;
  week: string;
  onDate: (date: string) => void;
}) {
  const t = useT();
  const { locale } = useLocale();
  const intl = INTL_LOCALES[locale];
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = shiftDate(week, index);
    return { date, summary: planSummary(state, date) };
  });
  const max = Math.max(1, ...days.map((day) => day.summary.total));
  return (
    <section className="card plan-week-results">
      <div className="card-heading">
        <div>
          <h2>{t('planRes.weekTitle')}</h2>
          <p>
            {t('planRes.weekRange', {
              from: formatDate(week, false, intl),
              to: formatDate(shiftDate(week, 6), false, intl),
            })}
          </p>
        </div>
      </div>
      {days.some((day) => day.summary.total) ? (
        <>
          <div className="plan-week-grid">
            {days.map(({ date, summary }) => (
              <button
                className={`plan-week-day${date === today() ? ' is-today' : ''}`}
                key={date}
                onClick={() => onDate(date)}
                aria-label={t('planRes.dayButtonAria', {
                  date: formatDate(date, false, intl),
                  summary: describe(summary, date, t),
                })}
              >
                <small>
                  {summary.total ? `${summary.done}/${summary.total}` : '—'}
                </small>
                <span className="plan-week-track">
                  {outcomes.map(
                    ({ key }) =>
                      summary[key] > 0 && (
                        <span
                          key={key}
                          className={`plan-result-${key}`}
                          style={{ height: `${(summary[key] / max) * 100}%` }}
                        />
                      ),
                  )}
                </span>
                <strong>
                  {new Date(date + 'T12:00Z').toLocaleDateString(intl, {
                    weekday: 'short',
                  })}
                </strong>
                <small>
                  {new Date(date + 'T12:00Z').getUTCDate()}
                  {date > today() ? ` · ${t('planRes.planShort')}` : ''}
                </small>
              </button>
            ))}
          </div>
          <div className="plan-result-legend">
            {outcomes.map(({ key, label, Icon }) => (
              <span key={key}>
                <Icon size={13} className={`plan-result-ink-${key}`} />
                {key === 'pending' ? t('planRes.pendingLegend') : t(label)}
              </span>
            ))}
          </div>
          <p className="helper">{t('planRes.weekHelp')}</p>
        </>
      ) : (
        <p className="helper">{t('planRes.weekEmpty')}</p>
      )}
    </section>
  );
}
