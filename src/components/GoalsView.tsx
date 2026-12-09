import { BookOpen, Target, Moon, Sun, BookOpenText } from 'lucide-react';
import { activeTerm, resolveCourses } from '../lib/academics';
import type { MilestoneGoal } from '../lib/milestone-goals';
import MilestoneGoalsSection from './MilestoneGoalsSection';
import { formatDate, getSleepHours, today as todayIso } from '../lib/model';
import type { TrackerState, Day } from '../lib/model';
import {
  goalSchedule,
  goalsAt,
  hasGoalValues,
  readingGoalStatus,
  STUDY_DAYS,
  weeklyGoalHours,
} from '../lib/goals';
import Empty from './Empty';
import { decimal as formatDecimal, localizedDuration } from '../lib/display';
import DailyStudyGoal from './DailyStudyGoal';
import { INTL_LOCALES, useLocale, useT, type MessageKey } from '../i18n/index.ts';

type Props = {
  state: TrackerState;
  day: Day;
  date: string;
  readOnly?: boolean;
  onEditGoals: () => void;
  /** v3.1 Paket 3: çıktı hedeflerini kaydeder (verilmezse bölüm gösterilmez). */
  onSaveMilestones?: (next: MilestoneGoal[], message: string) => Promise<boolean>;
};

export default function GoalsView({ state, day, date, readOnly = false, onEditGoals, onSaveMilestones }: Props) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const duration = (seconds: number) => localizedDuration(seconds, t);
  const decimal = (n: number) => formatDecimal(n, intl);
  const schedule = goalSchedule(state);
  const goal = goalsAt(state, date);
  const upcoming = schedule.find((item) => item.from > date);
  const courses = resolveCourses(state);
  const dailyMode = goal?.studyMode === 'daily';
  const dayCount = goal?.studyDays?.length || 1;
  const readingStatus = readingGoalStatus(day.pages, goal?.pages, { date });
  return (
    <>
      <div className="goals-toolbar">
        <p className="goals-selected-date">
          {t('goals.forDate', { date: formatDate(date, true, intl) })}
        </p>
        <button className="button primary" disabled={readOnly} onClick={onEditGoals}>
          <Target size={17} />
          {schedule.length ? t('goals.edit') : t('goals.set')}
        </button>
      </div>
      {upcoming && (
        <p className="goal-schedule-note">
          {t('goals.upcoming', { date: formatDate(upcoming.from, true, intl) })}
        </p>
      )}
      {onSaveMilestones && (
        <MilestoneGoalsSection
          goals={state.milestoneGoals ?? []}
          projects={state.projects ?? []}
          term={activeTerm(state)}
          today={todayIso()}
          readOnly={readOnly}
          onSave={onSaveMilestones}
        />
      )}
      {!goal || !hasGoalValues(goal) ? (
        <section className="card">
          <Empty>
            {goal
              ? t('goals.emptyPeriod')
              : upcoming
                ? t('goals.emptyUpcoming')
                : t('goals.emptyNone')}
          </Empty>
        </section>
      ) : (
        <div className="equal-grid">
          {Object.keys(goal.courseHours).length > 0 && (
            <section className="card">
              <div className="card-heading">
                <div>
                  <h2>
                    {dailyMode ? t('goals.dailyTitle') : t('goals.weeklyTitle')}
                  </h2>
                  <p>{t('goals.fromWeek', { date: formatDate(goal.from, false, intl) })}</p>
                </div>
                <BookOpen size={21} />
              </div>
              {dailyMode && (
                <p className="helper">
                  {t('goals.dailyShared', {
                    days: STUDY_DAYS.filter((d) => goal.studyDays?.includes(d.id))
                      .map((d) => t(`goals.day${d.id}` as MessageKey))
                      .join(' · '),
                  })}
                </p>
              )}
              {courses.filter(
                (course) => goal.courseHours[course.id] !== undefined,
              ).map((course) => (
                <div className="goal-row" key={course.id}>
                  <i
                    className="course-dot"
                    style={{ background: course.color }}
                  />
                  <span>
                    {course.name}
                    {dailyMode && (
                      <small>
                        {t('goals.weeklyEquiv', {
                          time: duration(goal.courseHours[course.id] * 3600),
                        })}
                      </small>
                    )}
                  </span>
                  <strong>
                    {dailyMode
                      ? t('goals.perDay', {
                          time: duration((goal.courseHours[course.id] / dayCount) * 3600),
                        })
                      : duration(goal.courseHours[course.id] * 3600)}
                  </strong>
                </div>
              ))}
              <div className="goal-total">
                {t('goals.weeklyTotal')}{' '}
                <strong>{duration(weeklyGoalHours(goal) * 3600)}</strong>
              </div>
              <DailyStudyGoal state={state} date={date} />
              <p className="helper">{t('goals.reviewNote')}</p>
            </section>
          )}
          {(goal.pages !== null || goal.sleepHours !== null) && (
            <section className="card">
              <div className="card-heading">
                <div>
                  <h2>{t('goals.lifeTitle')}</h2>
                  <p>{t('goals.fromDate', { date: formatDate(goal.from, false, intl) })}</p>
                </div>
                <Sun size={21} />
              </div>
              {goal.pages !== null && (
                <div className="habit-goal">
                  <BookOpenText size={25} />
                  <div>
                    <strong>{t('goals.reading')}</strong>
                    <p>{t('goals.pagesPerDay', { count: goal.pages })}</p>
                  </div>
                </div>
              )}
              {goal.sleepHours !== null && (
                <div className="habit-goal">
                  <Moon size={25} />
                  <div>
                    <strong>{t('goals.sleep')}</strong>
                    <p>{t('goals.hoursPerNight', { hours: decimal(goal.sleepHours) })}</p>
                  </div>
                </div>
              )}
              <div className="daily-targets">
                <strong>{t('goals.actualTarget', { date: formatDate(date, false, intl) })}</strong>
                {goal.pages !== null && (
                  <p
                    className={
                      readingStatus === 'met'
                        ? 'goal-status-met'
                        : readingStatus === 'missed'
                          ? 'goal-status-missed'
                          : undefined
                    }
                    data-reading-status={readingStatus}
                  >
                    {t('goals.readingProgress', { done: day.pages ?? '—', goal: goal.pages })}
                  </p>
                )}
                {goal.sleepHours !== null && (
                  <p>
                    {t('goals.sleepProgress', {
                      done:
                        getSleepHours(day, date) === null
                          ? '—'
                          : decimal(getSleepHours(day, date)!),
                      goal: decimal(goal.sleepHours),
                    })}
                  </p>
                )}
              </div>
            </section>
          )}
        </div>
      )}
      {!!schedule.length && (
        <details className="card goal-schedule-history">
          <summary>{t('goals.history', { count: schedule.length })}</summary>
          <ul>
            {[...schedule].reverse().map((item) => (
              <li key={item.from}>
                <strong>{formatDate(item.from, true, intl)}</strong>
                <small>
                  {item.studyMode === 'daily' ? t('goals.modeDaily') : t('goals.modeWeekly')}
                  {' · '}
                  {t('goals.perWeek', { time: duration(weeklyGoalHours(item) * 3600) })}
                  {item.pages !== null
                    ? ' · ' + t('goals.histPages', { count: item.pages })
                    : ''}
                  {item.sleepHours !== null
                    ? ' · ' + t('goals.histSleep', { hours: decimal(item.sleepHours) })
                    : ''}
                </small>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
