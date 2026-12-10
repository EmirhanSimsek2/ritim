import { lazy } from 'react';
import {
  BookOpen,
  BookOpenText,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Moon,
  Sun,
  Target,
} from 'lucide-react';
import Empty from '../components/Empty';
import { WeekLearningsCard } from '../components/LearningsCard';
import SleepFocusCard from '../components/SleepFocusCard';
import { resolveCourses } from '../lib/academics';
import { decimal } from '../lib/display';
import { goalsForWeek } from '../lib/goals';
import { shiftDate, summarise, today, weekStart, formatDate, type TrackerState } from '../lib/model';
import LazyTab from './LazyTab';
import Stat from './Stat';
import WeekChart from './WeekChart';
import { useTrackerFormat, type Summary } from './shared';

// Haftalık bakış zaten tembel yüklenir; içindeki ağır kartlar da kendi parçalarında kalır.
const HabitWeekOverview = lazy(() => import('../Habits').then((m) => ({ default: m.HabitWeekOverview })));
const PlanWeekResults = lazy(() => import('../components/PlanResults'));

export type ReviewViewProps = {
  state: TrackerState;
  /** Gösterilen haftanın başlangıcı ve özeti (Günüm ile ortak). */
  week: string;
  report: Summary;
  onChangeWeek: (week: string) => void;
  onChangeDate: (date: string) => void;
  onNavigate: (tab: string) => void;
};

/** Haftalık bakış sekmesi (açılış sekmesi değil; `React.lazy` ile yüklenir). */
export default function ReviewView({
  state,
  week,
  report,
  onChangeWeek,
  onChangeDate,
  onNavigate,
}: ReviewViewProps) {
  const { t, intl, dur } = useTrackerFormat();
  const weekEnd = shiftDate(week, 6),
    previous = summarise(state, shiftDate(week, -7), shiftDate(week, -1));
  const weekGoals = goalsForWeek(state, week);
  const showDay = (d: string) => {
    onChangeDate(d);
    onNavigate('today');
  };
  return (
    <>
      <div className="date-toolbar">
        <div className="date-nav">
          <button
            className="icon-button"
            aria-label={t('review.prevWeek')}
            onClick={() => onChangeWeek(shiftDate(week, -7))}
          >
            <ChevronLeft size={18} />
          </button>
          <strong>
            {formatDate(week, false, intl)} –{' '}
            {formatDate(weekEnd, false, intl)}
          </strong>
          <button
            className="icon-button"
            aria-label={t('review.nextWeek')}
            onClick={() => onChangeWeek(shiftDate(week, 7))}
          >
            <ChevronRight size={18} />
          </button>
          <button
            className="text-button"
            onClick={() => onChangeWeek(weekStart(today()))}
          >
            {t('review.thisWeek')}
          </button>
        </div>
      </div>
      <WeekLearningsCard state={state} week={week} />
      <SleepFocusCard state={state} endDate={weekEnd < today() ? weekEnd : today()} />
      <section className="stats-grid">
        <Stat
          label={t('review.statStudy')}
          value={dur(report.studySeconds)}
          note={
            previous.study.length
              ? t('review.prevNote', {
                  value: dur(previous.studySeconds),
                })
              : t('review.prevNone')
          }
          icon={<BookOpen size={19} />}
          color="green"
        />
        <Stat
          label={t('review.statFocus')}
          value={
            report.focus === null ? '—' : `${decimal(report.focus)} / 5`
          }
          note={t('review.focusNote', { count: report.focusCount })}
          icon={<Target size={19} />}
          color="purple"
        />
        <Stat
          label={t('review.statUnaided')}
          value={
            report.attempted
              ? `${Math.round((report.correct / report.attempted) * 100)}%`
              : '—'
          }
          note={t('review.unaidedNote', {
            correct: report.correct,
            attempted: report.attempted,
            sessions: report.questionSessions,
          })}
          icon={<Check size={19} />}
          color="blue"
        />
        <Stat
          label={t('review.statPages')}
          value={String(report.pages)}
          note={t('review.pagesNote', { count: report.pageDays })}
          icon={<BookOpenText size={19} />}
          color="peach"
        />
      </section>
      <section className="card">
        <div className="card-heading">
          <div>
            <h2>{t('review.distTitle')}</h2>
            <p>
              {t('review.distSub')}
              {report.untimedActivities
                ? t('review.distUntimed', {
                    count: report.untimedActivities,
                  })
                : ''}
            </p>
          </div>
          <span className="pill">
            {t('review.total', {
              value: dur(
                report.studySeconds + report.activitySeconds,
              ),
            })}
          </span>
        </div>
        <WeekChart state={state} week={week} onSelectDay={showDay} />
        <div className="chart-legend">
          <span>
            <i className="green-dot" />
            {t('review.statStudy')}
          </span>
          <span>
            <i className="purple-dot" />
            {t('review.legendOther')}
          </span>
        </div>
      </section>
      <LazyTab scope="plan-results">
        <PlanWeekResults
          state={state}
          week={week}
          onDate={(next) => {
            onChangeDate(next);
            onNavigate('planner');
          }}
        />
      </LazyTab>
      <section className="card report-table-card">
        <div className="card-heading">
          <div>
            <h2>{t('review.gainTitle')}</h2>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{t('review.colCourse')}</th>
                <th>{t('review.colTimeGoal')}</th>
                <th>{t('review.colFocus')}</th>
                <th>{t('review.colLearning')}</th>
              </tr>
            </thead>
            <tbody>
              {resolveCourses(state).filter((c) => !c.archived || report.study.some((e) => e.subject === c.id) || weekGoals?.courseHours[c.id] !== undefined).map((c) => {
                const es = report.study.filter(
                    (e) => e.subject === c.id,
                  ),
                  seconds = es.reduce(
                    (a, e) => a + (e.seconds ?? 0),
                    0,
                  ),
                  scores = es.filter((e) => e.focus !== null),
                  go = weekGoals?.courseHours[c.id],
                  ls = es.filter((e) => e.learning);
                return (
                  <tr key={c.id}>
                    <td>
                      <i
                        className="course-dot"
                        style={{ background: c.color }}
                      />
                      {c.name}
                      <small>
                        {t('review.sessions', { count: es.length })}
                      </small>
                    </td>
                    <td>
                      {dur(seconds)}
                      <small>
                        {go === undefined
                          ? t('review.noGoal')
                          : t('review.goalPct', {
                              hours: decimal(go),
                              pct: Math.round(
                                go > 0
                                  ? (seconds / (go * 3600)) * 100
                                  : 0,
                              ),
                            })}
                      </small>
                      {go !== undefined && go > 0 && (
                        <progress max={go * 3600} value={seconds} />
                      )}
                    </td>
                    <td>
                      {scores.length
                        ? `${decimal(scores.reduce((a, e) => a + e.focus!, 0) / scores.length)}/5`
                        : '—'}
                      <small>
                        {t('review.ratings', { count: scores.length })}
                      </small>
                    </td>
                    <td>
                      {ls.length ? (
                        <>
                          {t('review.independent', {
                            count: ls.filter(
                              (e) => e.learning === 'independent',
                            ).length,
                          })}{' '}
                          <small>
                            {t('review.partialStuck', {
                              partial: ls.filter(
                                (e) => e.learning === 'partial',
                              ).length,
                              stuck: ls.filter(
                                (e) => e.learning === 'stuck',
                              ).length,
                            })}
                          </small>
                        </>
                      ) : (
                        <span className="muted">
                          {t('review.noNotes')}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      <div className="equal-grid">
        <section className="card">
          <div className="card-heading">
            <div>
              <h2>{t('review.lifeTitle')}</h2>
            </div>
          </div>
          {Array.from(
            new Set(
              report.entries
                .filter((e) => e.kind === 'activity')
                .map((e) => e.subject),
            ),
          ).map((a) => {
            const es = report.entries.filter(
                (e) => e.kind === 'activity' && e.subject === a,
              ),
              secs = es.reduce((s, e) => s + (e.seconds ?? 0), 0),
              unknown = es.filter((e) => e.seconds === null).length;
            return (
              <div className="activity-bar" key={a}>
                <div>
                  <span>{a}</span>
                  <strong>
                    {unknown === es.length
                      ? t('today.noDuration')
                      : dur(secs)}
                  </strong>
                </div>
                {unknown > 0 && (
                  <p className="helper">
                    {t('review.untimedRecords', { count: unknown })}
                  </p>
                )}
                {secs > 0 && (
                  <progress
                    max={report.activitySeconds || 1}
                    value={secs}
                  />
                )}
              </div>
            );
          })}
          {!report.activityCount && (
            <Empty>{t('review.noActivity')}</Empty>
          )}
        </section>
        <section className="card">
          <div className="card-heading">
            <div>
              <h2>{t('review.wellTitle')}</h2>
              <p>{t('review.wellSub')}</p>
            </div>
          </div>
          <div className="wellbeing-line">
            <Moon size={18} />
            <span>{t('review.avgSleep')}</span>
            <strong>
              {report.sleep === null
                ? '—'
                : t('review.hoursShort', {
                    value: decimal(report.sleep),
                  })}
            </strong>
            <small>{t('review.days', { count: report.sleepDays })}</small>
          </div>
          {(['amEnergy', 'amMood', 'pmEnergy', 'pmMood'] as const).map(
            (k, i) => {
              const vs = Object.entries(state.days)
                .filter(
                  ([d, v]) =>
                    d >= week && d <= weekEnd && v[k] !== null,
                )
                .map(([, v]) => v[k]!);
              return (
                <div className="wellbeing-line" key={k}>
                  {i < 2 ? <Sun size={18} /> : <Moon size={18} />}
                  <span>
                    {t(
                      (
                        [
                          'review.amEnergy',
                          'review.amMood',
                          'review.pmEnergy',
                          'review.pmMood',
                        ] as const
                      )[i],
                    )}
                  </span>
                  <strong>
                    {vs.length
                      ? decimal(
                          vs.reduce((a, b) => a + b, 0) / vs.length,
                        ) + '/5'
                      : '—'}
                  </strong>
                  <small>{t('review.days', { count: vs.length })}</small>
                </div>
              );
            },
          )}
        </section>
      </div>
      <LazyTab scope="habit-week">
        <HabitWeekOverview state={state} week={week} />
      </LazyTab>
      <section className="reflection">
        <CircleHelp size={24} />
        <div>
          <h2>{t('review.nextTitle')}</h2>
          <p>
            {report.study.some((e) => e.learning === 'stuck')
              ? t('review.nextStuck')
              : t('review.nextDefault')}
          </p>
          <small>{t('review.footnote')}</small>
        </div>
      </section>
    </>
  );
}
