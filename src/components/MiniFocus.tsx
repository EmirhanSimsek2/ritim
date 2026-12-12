import { Hourglass, Pause, Play, Square, Timer, X } from 'lucide-react';
import { activeCourses, resolveCourses } from '../lib/academics';
import { activityLabel, localizedSubject } from '../lib/display';
import { formatFocusClock } from '../lib/focus-window';
import type { TrackerState } from '../lib/model';
import { METHODS } from '../lib/study';
import { useT } from '../i18n/index.ts';
import '../focus-window.css';

const POMO_MS = 1500000;

type Props = {
  state: TrackerState;
  timer: TrackerState['timer'];
  elapsedMs: number;
  timerReady: boolean;
  timerMode: 'free' | 'pomo';
  timerKind: 'study' | 'activity';
  timerSubject: string;
  saving: boolean;
  readOnly: boolean;
  /** Already localized; one line, click dismisses. */
  error: string;
  onDismissError: () => void;
  setTimerMode: (mode: 'free' | 'pomo') => void;
  setTimerKind: (kind: 'study' | 'activity') => void;
  setTimerSubject: (subject: string) => void;
  toggleTimer: () => Promise<void>;
  finishTimer: () => Promise<void>;
  startTimer: (form: HTMLFormElement) => Promise<void>;
  onCancel: () => Promise<void>;
};

/**
 * Desktop focus window (Kıvılcım hotkey): the time and the few controls needed to run a session, nothing else
 * from Ritim. Topic and method are left to the entry form that "Finish" opens.
 */
export default function MiniFocus({
  state,
  timer,
  elapsedMs,
  timerReady,
  timerMode,
  timerKind,
  timerSubject,
  saving,
  readOnly,
  error,
  onDismissError,
  setTimerMode,
  setTimerKind,
  setTimerSubject,
  toggleTimer,
  finishTimer,
  startTimer,
  onCancel,
}: Props) {
  const t = useT();
  const locked = saving || readOnly;
  const mode = timer?.mode ?? timerMode;
  const shownMs = timer ? (mode === 'pomo' ? POMO_MS - elapsedMs : elapsedMs) : mode === 'pomo' ? POMO_MS : 0;
  const paused = !!timer && timer.runningSince === null;
  const status = !timer ? 'idle' : timerReady ? 'ready' : paused ? 'paused' : 'running';
  const allCourses = resolveCourses(state);
  const courses = activeCourses(state);
  const current = timerKind === 'study' && !courses.some((c) => c.id === timerSubject)
    ? allCourses.find((c) => c.id === timerSubject)
    : undefined;
  const subject = timer ? `${localizedSubject(timer, t, allCourses)}${timer.topic ? ' · ' + timer.topic : ''}` : '';
  const caption = timerReady ? t('focus.badgeReady') : paused ? `${t('focus.badgePaused')} · ${subject}` : subject;
  return (
    <div className="mini-focus-card" data-status={status}>
      <div className="mini-focus-row">
        <span className="mini-focus-time" aria-live="off">
          {formatFocusClock(shownMs)}
        </span>
        {timer ? (
          <div className="mini-focus-actions">
            <button
              type="button"
              className="mini-focus-btn"
              disabled={locked || timerReady}
              onClick={() => void toggleTimer()}
              aria-label={paused ? t('focus.resume') : t('focus.pause')}
              title={paused ? t('focus.resume') : t('focus.pause')}
            >
              {paused ? <Play size={16} fill="currentColor" /> : <Pause size={16} fill="currentColor" />}
            </button>
            <button
              type="button"
              className="mini-focus-btn primary"
              disabled={locked}
              onClick={() => void finishTimer()}
              aria-label={t('focus.finish')}
              title={t('focus.finish')}
            >
              <Square size={14} fill="currentColor" />
            </button>
            <button
              type="button"
              className="mini-focus-btn ghost"
              disabled={locked}
              onClick={() => void onCancel()}
              aria-label={t('focus.cancel')}
              title={t('focus.cancel')}
            >
              <X size={15} />
            </button>
          </div>
        ) : (
          <form
            className="mini-focus-actions"
            onSubmit={(e) => {
              e.preventDefault();
              if (!locked) void startTimer(e.currentTarget);
            }}
          >
            <input type="hidden" name="topic" value="" />
            <input type="hidden" name="method" value={METHODS[0]} />
            <button
              type="submit"
              className="mini-focus-btn primary mini-focus-start"
              disabled={locked}
              aria-label={t('focus.start')}
              title={t('focus.start')}
            >
              <Play size={18} fill="currentColor" />
            </button>
          </form>
        )}
      </div>
      {timer ? (
        <p className="mini-focus-caption" title={caption}>
          <span className="mini-focus-dot" aria-hidden="true" />
          {caption}
        </p>
      ) : (
        <div className="mini-focus-setup">
          <select
            aria-label={timerKind === 'study' ? t('focus.course') : t('focus.activity')}
            value={`${timerKind}:${timerSubject}`}
            disabled={locked}
            onChange={(e) => {
              const [kind, ...rest] = e.target.value.split(':');
              setTimerKind(kind === 'activity' ? 'activity' : 'study');
              setTimerSubject(rest.join(':'));
            }}
          >
            <optgroup label={t('focus.kindStudy')}>
              {[...(current ? [current] : []), ...courses].map((c) => (
                <option key={c.id} value={`study:${c.id}`}>
                  {c.name}
                </option>
              ))}
            </optgroup>
            <optgroup label={t('focus.kindActivity')}>
              {state.activities.map((a) => (
                <option key={a} value={`activity:${a}`}>
                  {activityLabel(a, t)}
                </option>
              ))}
            </optgroup>
          </select>
          <div className="mini-focus-modes" role="group">
            <button
              type="button"
              className="mini-focus-btn ghost"
              aria-pressed={timerMode === 'free'}
              aria-label={t('focus.modeFree')}
              title={t('focus.modeFree')}
              onClick={() => setTimerMode('free')}
            >
              <Timer size={15} />
            </button>
            <button
              type="button"
              className="mini-focus-btn ghost"
              aria-pressed={timerMode === 'pomo'}
              aria-label={t('focus.modePomo')}
              title={t('focus.modePomo')}
              onClick={() => setTimerMode('pomo')}
            >
              <Hourglass size={15} />
            </button>
          </div>
        </div>
      )}
      {error && (
        <button type="button" className="mini-focus-error" role="alert" title={error} onClick={onDismissError}>
          {error}
        </button>
      )}
    </div>
  );
}
