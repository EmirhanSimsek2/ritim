import { ArrowRight, Play } from 'lucide-react';
import { localizedSubject } from '../lib/display';
import type { TrackerState } from '../lib/model';
import { useTrackerFormat, type ResolvedCourses } from './shared';

/** My day: the running session, always the first thing on the page. */
export default function FocusStrip({
  timer,
  courses,
  elapsedMs,
  onNavigate,
}: {
  timer: NonNullable<TrackerState['timer']>;
  courses: ResolvedCourses;
  elapsedMs: number;
  onNavigate: (tab: string) => void;
}) {
  const { t, dur } = useTrackerFormat();
  return (
    <button
      className="focus-strip"
      onClick={() => onNavigate('focus')}
    >
      <span className="focus-strip-icon">
        <Play size={19} />
      </span>
      <div>
        <strong>{t('today.activeSession')}</strong>
        <span>
          {localizedSubject(timer, t, courses)} · {dur(elapsedMs / 1000)}
        </span>
      </div>
      <span>
        {t('today.backToTimer')} <ArrowRight size={17} />
      </span>
    </button>
  );
}
