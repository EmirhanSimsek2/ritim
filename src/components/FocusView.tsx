import { lazy, Suspense, useState } from 'react';
import { ArrowRight, ChevronDown, Play, Pause, Square, Clock3 } from 'lucide-react';
import { activeCourses, resolveCourses } from '../lib/academics';
import type { TrackerState } from '../lib/model';
import type { TimeBlock } from '../lib/timeline';
import { METHODS, METHOD_KEYS } from '../lib/study';
import { usePhoneViewport } from '../lib/device';
import { activityLabel, localizedSubject } from '../lib/display';
import { useT } from '../i18n/index.ts';
import { Field } from './FormFields';
import '../focus-phone.css';
import '../focus-wide.css';

// The side column is a small extra of this tab, so it stays out of the first bundle.
const PlannedToday = lazy(() => import('./PlannedToday'));

type Props = {
  state: TrackerState;
  timer: TrackerState['timer'];
  elapsedMs: number;
  timerReady: boolean;
  timerMode: 'free' | 'pomo';
  timerKind: 'study' | 'activity';
  timerSubject: string;
  saving: boolean;
  readOnly?: boolean;
  setTimerMode: (mode: 'free' | 'pomo') => void;
  setTimerKind: (kind: 'study' | 'activity') => void;
  setTimerSubject: (subject: string) => void;
  toggleTimer: () => Promise<void>;
  finishTimer: () => Promise<void>;
  startTimer: (form: HTMLFormElement) => Promise<void>;
  onManualEntry: () => void;
  onCancel: () => Promise<void>;
  /** Starts one of today's planned blocks (side column). */
  onStartPlanned?: (block: TimeBlock) => void;
};

/** Optional topic and method. startTimer reads both from the form, so they stay mounted while <details> is closed. */
function SessionDetails({ study }: { study: boolean }) {
  const t = useT();
  const [topic, setTopic] = useState('');
  const [method, setMethod] = useState<string>(METHODS[0]);
  return (
    <details className="focus-details">
      <summary>
        {t('focus.details')}
        <ChevronDown size={17} aria-hidden="true" />
      </summary>
      <Field label={t('focus.topicLabel')}>
        <input
          name="topic"
          maxLength={500}
          placeholder={t('focus.topicPlaceholder')}
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
        />
      </Field>
      {study && (
        <Field label={t('focus.methodLabel')}>
          <select name="method" value={method} onChange={(e) => setMethod(e.target.value)}>
            {METHODS.map((m) => (
              <option key={m} value={m}>
                {METHOD_KEYS[m] ? t(METHOD_KEYS[m]) : m}
              </option>
            ))}
          </select>
        </Field>
      )}
    </details>
  );
}

export default function FocusView({
  state,
  timer,
  elapsedMs,
  timerReady,
  timerMode,
  timerKind,
  timerSubject,
  saving,
  readOnly = false,
  setTimerMode,
  setTimerKind,
  setTimerSubject,
  toggleTimer,
  finishTimer,
  startTimer,
  onManualEntry,
  onCancel,
  onStartPlanned,
}: Props) {
  const t = useT();
  const phone = usePhoneViewport();
  const locked = saving || readOnly;
  const allCourses = resolveCourses(state);
  const selectableCourses = activeCourses(state);
  const courseOptions =
    timerKind === 'study' && timerSubject && !selectableCourses.some((c) => c.id === timerSubject)
      ? [
          ...(allCourses.find((c) => c.id === timerSubject)
            ? [allCourses.find((c) => c.id === timerSubject)!]
            : []),
          ...selectableCourses,
        ]
      : selectableCourses;
  return (
    <div className={'focus-layout ' + (phone ? 'focus-phone' : 'focus-wide')}>
      <section className="card focus-card">
        <div className="timer-badge">
          <span className="tiny-dot" />
          {timer
            ? timerReady
              ? t('focus.badgeReady')
              : timer.runningSince === null
                ? t('focus.badgePaused')
                : t('focus.badgeRunning')
            : t('focus.badgeIdle')}
        </div>
        <div className="timer-display" aria-live="off">
          {String(
            Math.floor(
              ((timer?.mode ?? timerMode) === 'pomo'
                ? Math.max(0, 1500000 - elapsedMs)
                : elapsedMs) / 60000,
            ),
          ).padStart(2, '0')}
          <span>:</span>
          {String(
            Math.floor(
              ((timer?.mode ?? timerMode) === 'pomo'
                ? Math.max(0, 1500000 - elapsedMs)
                : elapsedMs) / 1000,
            ) % 60,
          ).padStart(2, '0')}
        </div>
        <p className="timer-caption">
          {timer
            ? `${localizedSubject(timer, t)}${timer.topic ? ' · ' + timer.topic : ''}`
            : t('focus.captionIdle')}
        </p>
        {timer ? (
          <>
            <div className="timer-controls">
              <button
                className="button secondary"
                disabled={locked || timerReady}
                onClick={toggleTimer}
              >
                {timer.runningSince === null ? <Play size={17} /> : <Pause size={17} />}{' '}
                {timer.runningSince === null ? t('focus.resume') : t('focus.pause')}
              </button>
              <button className="button primary" disabled={locked} onClick={finishTimer}>
                <Square size={15} />
                {t('focus.finish')}
              </button>
            </div>
            <p className="helper">
              {timerReady ? t('focus.helperReady') : t('focus.helperRunning')}
            </p>
            <button className="text-button danger" disabled={locked} onClick={onCancel}>
              {t('focus.cancel')}
            </button>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (locked) return;
              startTimer(e.currentTarget);
            }}
          >
            <div className="segmented">
              <button
                type="button"
                className={timerMode === 'free' ? 'selected' : ''}
                onClick={() => setTimerMode('free')}
              >
                {t('focus.modeFree')}
              </button>
              <button
                type="button"
                className={timerMode === 'pomo' ? 'selected' : ''}
                onClick={() => setTimerMode('pomo')}
              >
                {t('focus.modePomo')}
              </button>
            </div>
            <div className="form-grid">
              <Field label={t('focus.whatFor')}>
                <select
                  value={timerKind}
                  onChange={(e) => {
                    const k = e.target.value as 'study' | 'activity';
                    setTimerKind(k);
                    setTimerSubject(k === 'study' ? (selectableCourses[0]?.id ?? 'de') : state.activities[0]);
                  }}
                >
                  <option value="study">{t('focus.kindStudy')}</option>
                  <option value="activity">{t('focus.kindActivity')}</option>
                </select>
              </Field>
              <Field label={timerKind === 'study' ? t('focus.course') : t('focus.activity')}>
                <select value={timerSubject} onChange={(e) => setTimerSubject(e.target.value)}>
                  {timerKind === 'study'
                    ? courseOptions.map((c) => (
                        <option value={c.id} key={c.id}>
                          {c.name}
                        </option>
                      ))
                    : state.activities.map((a) => (
                        <option key={a} value={a}>
                          {activityLabel(a, t)}
                        </option>
                      ))}
                </select>
              </Field>
            </div>
            <SessionDetails study={timerKind === 'study'} />
            <button className="button primary start-button" disabled={locked}>
              <Play size={18} fill="currentColor" />
              {t('focus.start')}
            </button>
            <p className="helper">{t('focus.pomoHelper')}</p>
          </form>
        )}
      </section>
      <aside className="focus-aside">
        {!phone && (
          <Suspense fallback={null}>
            <PlannedToday state={state} disabled={locked} onStart={onStartPlanned} />
          </Suspense>
        )}
        <button className="card manual-card" disabled={locked} onClick={onManualEntry}>
          <Clock3 size={23} />
          <strong>{t('focus.manualTitle')}</strong>
          <span>
            {t('focus.manualButton')} <ArrowRight size={16} />
          </span>
        </button>
      </aside>
    </div>
  );
}
