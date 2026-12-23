import { Check, Play } from 'lucide-react';
import { resolveCourses } from '../lib/academics';
import { localizedDuration, localizedSubject } from '../lib/display';
import { today, type TrackerState } from '../lib/model';
import { clock, planKind, type TimeBlock } from '../lib/timeline';
import { useT } from '../i18n/index.ts';
import '../planned-today.css';

/** Today's tasks that are planned or done: timed ones by start time, "sometime today" ones last. */
function todaysTasks(state: TrackerState): TimeBlock[] {
  return (state.days[today()]?.blocks ?? [])
    .filter((block) => block.lane === 'activity' && (block.status === 'planned' || block.status === 'happened'))
    .sort((a, b) => Number(!!a.flexible) - Number(!!b.flexible) || (a.flexible ? 0 : a.start - b.start));
}

/** Focus (side column, tablet and desktop): today's day plan; a waiting task starts the timer in one click. */
export default function PlannedToday({
  state,
  disabled,
  onStart,
}: {
  state: TrackerState;
  disabled: boolean;
  onStart?: (block: TimeBlock) => void;
}) {
  const t = useT();
  const courses = resolveCourses(state);
  const tasks = todaysTasks(state);
  const { timer } = state;
  return (
    <section className="card planned-today" aria-labelledby="planned-today-title">
      <h2 id="planned-today-title">{t('focus.planTitle')}</h2>
      {tasks.length ? (
        <ul>
          {tasks.map((block) => {
            const running = timer?.planId === block.id && timer.planDate === today();
            const done = block.status === 'happened';
            return (
              <li key={block.id} data-plan-id={block.id} data-state={running ? 'running' : done ? 'done' : 'waiting'}>
                <div>
                  <strong>{block.title}</strong>
                  <small>
                    {block.flexible
                      ? t('plan.flexibleDur', { duration: localizedDuration((block.end - block.start) * 60, t) })
                      : `${clock(block.start)}–${clock(block.end)}`}
                    {block.subject &&
                      ` · ${localizedSubject({ kind: planKind(block.category), subject: block.subject }, t, courses)}`}
                  </small>
                </div>
                {running ? (
                  <span className="planned-today-state">
                    <span className="live-dot" aria-hidden="true" />
                    {t('focus.planRunning')}
                  </span>
                ) : done ? (
                  <span className="planned-today-state">
                    <Check size={14} aria-hidden="true" />
                    {t('plan.statusDone')}
                  </span>
                ) : (
                  onStart && (
                    <button
                      type="button"
                      className="button secondary"
                      disabled={disabled || !!timer}
                      aria-label={t('focus.planStart', { title: block.title })}
                      onClick={() => onStart(block)}
                    >
                      <Play size={14} aria-hidden="true" />
                      {t('plan.start')}
                    </button>
                  )
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p>{t('focus.planEmpty')}</p>
      )}
    </section>
  );
}
