import { lazy, Suspense, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  BookOpenText,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Mail,
  Moon,
  Pencil,
  Play,
  Plus,
  Smile,
  Sprout,
  Sun,
} from 'lucide-react';
import ActiveProjectsCard from '../components/ActiveProjectsCard';
import Empty from '../components/Empty';
import LearningReviewCard from '../components/LearningReviewCard';
import LearningsCard from '../components/LearningsCard';
import LowStockCard from '../components/LowStockCard';
import { resolveCourses } from '../lib/academics';
import { decimal, localizedSubject } from '../lib/display';
import { goalsAt, readingGoalStatus } from '../lib/goals';
import type { InventoryClient } from '../lib/inventory-api';
import type { LearningAction } from '../lib/learnings';
import {
  formatDate,
  getSleepHours,
  shiftDate,
  summarise,
  today,
  type Day,
  type Entry,
  type Exam,
  type TrackerState,
} from '../lib/model';
import type { Project } from '../lib/projects';
import { collectExtraDeadlines } from '../lib/upcoming-deadlines';
import EntryList from './EntryList';
import Stat from './Stat';
import WeekChart from './WeekChart';
import { useTrackerFormat, type Summary } from './shared';
import { readTodayMore, writeTodayMore } from '../lib/nav-prefs';
import '../today-more.css';

// Academic calendar strip: its own small lazy chunk, loaded only when a calendar exists.
const AcademicDatesStrip = lazy(() => import('../academic/AcademicDatesStrip'));

export type TodayViewProps = {
  state: TrackerState;
  /** Gösterilen gün ve onun kaydı (`state.days[date] ?? blankDay()`). */
  date: string;
  day: Day;
  /** Gösterilen haftanın başlangıcı ve özeti (Haftalık bakış ile ortak). */
  week: string;
  report: Summary;
  upcoming: Exam[];
  elapsedMs: number;
  saving: boolean;
  readOnly: boolean;
  showNotifications: boolean;
  urgentMailCount: number;
  showHabits: boolean;
  showLowStock: boolean;
  inventoryClient: InventoryClient;
  examCard: (exam: Exam) => ReactNode;
  onNavigate: (tab: string) => void;
  onChangeDate: (date: string) => void;
  /** Kayıt formunu açar; `entry` verilirse düzenleme. */
  onOpenEntry: (entry?: Entry) => void;
  onDeleteEntry: (entry: Entry) => void;
  onOpenModal: (type: 'day' | 'reading') => void;
  onChangeLearning: (action: LearningAction) => Promise<boolean>;
  onCompleteProjectStep: (project: Project, stepId: string) => void;
  onAddProjectToPlan: (project: Project) => void;
  /** Projeler sekmesini açar; `projectId` verilirse o proje seçili gelir. */
  onOpenProject: (projectId: string | null) => void;
};

/** Günüm sekmesi: günün kayıtları, özet kartları, hafta grafiği ve günlük kartlar. */
export default function TodayView({
  state,
  date,
  day,
  week,
  report,
  upcoming,
  elapsedMs,
  saving,
  readOnly,
  showNotifications,
  urgentMailCount,
  showHabits,
  showLowStock,
  inventoryClient,
  examCard,
  onNavigate,
  onChangeDate,
  onOpenEntry,
  onDeleteEntry,
  onOpenModal,
  onChangeLearning,
  onCompleteProjectStep,
  onAddProjectToPlan,
  onOpenProject,
}: TodayViewProps) {
  const { t, intl, dur } = useTrackerFormat();
  const courses = resolveCourses(state);
  const isFutureDay = date > today(),
    daily = summarise(state, date, date),
    weekEnd = shiftDate(week, 6);
  const timer = state.timer;
  const [moreOpen, setMoreOpen] = useState(() => readTodayMore());
  const showDay = (d: string) => {
    onChangeDate(d);
    onNavigate('today');
  };
  return (
    <>
      {showNotifications && urgentMailCount > 0 && (
        <div className="mail-banner" role="status" data-testid="mail-urgent-banner">
          <span className="mail-banner-left">
            <Mail size={16} aria-hidden="true" />
            <span>{t('mail.bannerText', { count: urgentMailCount })}</span>
          </span>
          <button
            type="button"
            className="text-button"
            onClick={() => onNavigate('courses')}
          >
            {t('mail.bannerAction')} <ArrowRight size={15} />
          </button>
        </div>
      )}
      {(state.academicCalendar?.events.length ?? 0) > 0 && (
        <Suspense fallback={null}>
          <AcademicDatesStrip calendar={state.academicCalendar} date={date} onOpen={() => onNavigate('courses')} />
        </Suspense>
      )}
      {timer && (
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
      )}
      <section className="stats-grid">
        <Stat
          icon={<BookOpen size={19} />}
          label={t('today.statStudy')}
          value={dur(daily.studySeconds)}
          note={t('today.statStudyNote', { count: daily.study.length })}
          color="green"
        />
        <Stat
          icon={<Clock3 size={19} />}
          label={t('today.statOther')}
          value={
            daily.activityCount > 0 &&
            daily.activityCount === daily.untimedActivities
              ? t('today.durationUnknown')
              : dur(daily.activitySeconds)
          }
          note={
            daily.untimedActivities
              ? t('today.otherNoteUntimed', {
                  count: daily.activityCount,
                  untimed: daily.untimedActivities,
                })
              : t('today.otherNote')
          }
          color="purple"
        />
        <Stat
          icon={<Moon size={19} />}
          label={t('today.statSleep')}
          value={
            getSleepHours(day, date) === null
              ? '—'
              : t('today.sleepHours', { hours: decimal(getSleepHours(day, date)!) })
          }
          note={
            day.bedtime && day.wake && day.sleepDate
              ? `${formatDate(day.sleepDate, false, intl)} ${day.bedtime} → ${formatDate(date, false, intl)} ${day.wake}`
              : day.bedtime || day.wake
                ? t('today.sleepIncomplete')
                : t('today.sleepDefault')
          }
          color="blue"
        />
        <Stat
          icon={<BookOpenText size={19} />}
          label={t('today.statReading')}
          value={day.pages === null ? '—' : t('today.pages', { count: day.pages })}
          note={day.book || t('today.pagesNote')}
          color="peach"
        />
      </section>
      <section className="card daily-records">
        <div className="date-toolbar">
          <div className="date-nav">
            <button
              className="icon-button"
              aria-label={t('today.prevDay')}
              onClick={() => onChangeDate(shiftDate(date, -1))}
            >
              <ChevronLeft size={18} />
            </button>
            <label>
              <CalendarDays size={16} />
              <input
                aria-label={t('today.shownDay')}
                type="date"
                value={date}
                max={today()}
                onChange={(e) => onChangeDate(e.target.value)}
              />
            </label>
            <button
              className="icon-button"
              aria-label={t('today.nextDay')}
              disabled={date >= today()}
              onClick={() => onChangeDate(shiftDate(date, 1))}
            >
              <ChevronRight size={18} />
            </button>
            {date !== today() && (
              <button
                className="text-button"
                onClick={() => onChangeDate(today())}
              >
                {t('today.todayBtn')}
              </button>
            )}
          </div>
          <button
            className="button primary"
            disabled={isFutureDay || readOnly}
            onClick={() => onOpenEntry()}
          >
            <Plus size={17} />
            {t('today.addEntry')}
          </button>
        </div>
        {isFutureDay && (
          <p className="helper">{t('today.futureHelp')}</p>
        )}
        <div className="card-heading">
          <div>
            <h2>{t('today.entriesTitle')}</h2>
            <p>{formatDate(date, true, intl)}</p>
          </div>
          <span className="pill">
            {t('today.entryCount', { count: daily.entries.length })}
          </span>
        </div>
        <EntryList
          entries={daily.entries}
          courses={courses}
          saving={saving}
          readOnly={readOnly}
          onEdit={onOpenEntry}
          onDelete={onDeleteEntry}
        />
        {day.notes && (
          <div className="daily-note">
            <strong>{t('today.dayNote')}</strong>
            <p>{day.notes}</p>
          </div>
        )}
      </section>

      <div className="dashboard-grid">
        <section className="card checkin-card">
          <div className="card-heading">
            <div>
              <h2>{t('today.moodTitle')}</h2>
              <p>{t('today.moodHelp')}</p>
            </div>
            <Smile size={21} />
          </div>
          <div className="checkin-row">
            <Sun size={20} />
            <div>
              <strong>{t('today.morning')}</strong>
              <small>
                {t('today.energyMood', {
                  energy: day.amEnergy === null ? '—' : day.amEnergy + '/5',
                  mood: day.amMood === null ? '—' : day.amMood + '/5',
                })}
              </small>
            </div>
            <span
              className={
                day.amEnergy !== null || day.amMood !== null
                  ? 'check-circle done'
                  : 'check-circle'
              }
            >
              {day.amEnergy !== null || day.amMood !== null ? (
                <Check size={13} />
              ) : (
                <Plus size={13} />
              )}
            </span>
          </div>
          <div className="checkin-row">
            <Moon size={20} />
            <div>
              <strong>{t('today.evening')}</strong>
              <small>
                {t('today.energyMood', {
                  energy: day.pmEnergy === null ? '—' : day.pmEnergy + '/5',
                  mood: day.pmMood === null ? '—' : day.pmMood + '/5',
                })}
              </small>
            </div>
            <span
              className={
                day.pmEnergy !== null || day.pmMood !== null
                  ? 'check-circle done'
                  : 'check-circle'
              }
            >
              {day.pmEnergy !== null || day.pmMood !== null ? (
                <Check size={13} />
              ) : (
                <Plus size={13} />
              )}
            </span>
          </div>
          <button
            className="button secondary full"
            disabled={isFutureDay || readOnly}
            onClick={() => onOpenModal('day')}
          >
            <Plus size={16} />
            {t('today.fillDiary')}
          </button>
        </section>
        {(() => {
          const dayGoal = goalsAt(state, date);
          const readingGoal = dayGoal?.pages ?? null;
          const readingStatus = readingGoalStatus(day.pages, readingGoal, { date });
          return (
            <section className="card reading-card" data-reading-status={readingStatus}>
              <div className="card-heading">
                <div>
                  <h2>{t('today.statReading')}</h2>
                  <p>{formatDate(date, true, intl)}</p>
                </div>
                <BookOpenText size={21} />
              </div>
              <p className="reading-total">
                {day.pages === null
                  ? t('today.readingNone')
                  : t('today.pages', { count: day.pages })}
              </p>
              {readingGoal !== null && readingGoal > 0 && readingStatus !== 'none' && (
                <div className="reading-goal-row">
                  <span
                    className={
                      readingStatus === 'met'
                        ? 'reading-goal-badge met'
                        : readingStatus === 'missed'
                          ? 'reading-goal-badge missed'
                          : 'reading-goal-progress'
                    }
                    data-testid="reading-goal-status"
                  >
                    {readingStatus === 'met'
                      ? t('today.readingMet')
                      : readingStatus === 'missed'
                        ? t('today.readingMissed')
                        : t('today.readingTarget', {
                            done: day.pages ?? 0,
                            goal: readingGoal,
                          })}
                  </span>
                  {(readingStatus === 'met' || readingStatus === 'missed') && (
                    <small className="reading-goal-ratio">
                      {t('today.readingTarget', {
                        done: day.pages ?? 0,
                        goal: readingGoal,
                      })}
                    </small>
                  )}
                </div>
              )}
              {day.book && <p className="reading-book">{day.book}</p>}
              <button
                className="button secondary full"
                disabled={isFutureDay || readOnly}
                onClick={() => onOpenModal('reading')}
              >
                {day.pages !== null || day.book ? (
                  <Pencil size={16} />
                ) : (
                  <Plus size={16} />
                )}
                {day.pages !== null || day.book
                  ? t('today.readingEdit')
                  : t('today.readingAdd')}
              </button>
            </section>
          );
        })()}
      </div>
      <section className="card">
        <div className="card-heading">
          <div>
            <h2>{t('today.horizonTitle')}</h2>
          </div>
          <CalendarDays size={20} />
        </div>
        {upcoming.slice(0, 3).map(examCard)}
        {collectExtraDeadlines({
          projects: state.projects ?? [],
          courses,
          todayDate: today(),
        })
          .slice(0, 2)
          .map((item) => (
            <div className="exam" key={item.id} data-testid="today-extra-deadline">
              <span className="exam-date">
                <strong>{new Date(item.date + 'T12:00Z').getUTCDate()}</strong>
                <small>
                  {new Date(item.date + 'T12:00Z').toLocaleDateString(intl, { month: 'short' })}
                </small>
              </span>
              <div>
                <strong>{item.title}</strong>
                <p>
                  {t('courses.deadlineProject')}
                  {item.subtitle ? ` · ${item.subtitle}` : ''}
                </p>
                <small>{formatDate(item.date, false, intl)}</small>
              </div>
              {item.kind === 'project' && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t('courses.openProject')}
                  onClick={() => onOpenProject(item.projectId)}
                >
                  <ArrowRight size={15} />
                </button>
              )}
            </div>
          ))}
        {!upcoming.length &&
          collectExtraDeadlines({ projects: state.projects ?? [], courses, todayDate: today() }).length === 0 && (
            <Empty>{t('today.noExams')}</Empty>
          )}
        <button
          className="text-button card-link"
          onClick={() => onNavigate('courses')}
        >
          {t('today.openCalendar')} <ArrowRight size={16} />
        </button>
      </section>
      <LearningsCard
        key={date}
        items={day.learnings ?? []}
        activities={state.activities}
        isFutureDay={isFutureDay}
        saving={saving}
        readOnly={readOnly}
        onChange={onChangeLearning}
      />
      <ActiveProjectsCard
        projects={state.projects ?? []}
        wipLimit={state.projectWipLimit}
        readOnly={readOnly}
        saving={saving}
        onCompleteStep={onCompleteProjectStep}
        onAddToPlan={onAddProjectToPlan}
        onOpenProject={(projectId) => onOpenProject(projectId)}
        onOpenProjects={() => onOpenProject(null)}
      />
      <details
        className="today-more"
        data-testid="today-more"
        open={moreOpen}
        onToggle={(event) => {
          setMoreOpen(event.currentTarget.open);
          writeTodayMore(event.currentTarget.open);
        }}
      >
        <summary>{t('today.more')}</summary>
        <div className="today-more-body">
          <section className="card chart-card">
            <div className="card-heading">
              <div>
                <h2>{t('today.weekTitle')}</h2>
                <p>
                  {formatDate(week, false, intl)} – {formatDate(weekEnd, false, intl)}
                </p>
              </div>
              <button
                className="text-button"
                onClick={() => onNavigate('review')}
              >
                {t('today.details')} <ArrowUpRight size={15} />
              </button>
            </div>
            <WeekChart state={state} week={week} selected={date} onSelectDay={showDay} />
            <div className="chart-legend">
              <span>
                <i className="green-dot" />
                {t('today.legendStudy')}
              </span>
              <span>
                <i className="purple-dot" />
                {t('today.legendOther')}
              </span>
              <small>
                {report.untimedActivities
                  ? t('today.untimedExcluded', { count: report.untimedActivities })
                  : t('today.onlyRecorded')}
              </small>
            </div>
          </section>
          {showHabits && !!state.habits.length && (
            <button
              className="habit-home-link"
              onClick={() => onNavigate('habits')}
            >
              <Sprout size={21} />
              <div>
                <strong>{t('today.habitsLink')}</strong>
                <span>{t('today.habitsLinkHelp')}</span>
              </div>
              <ArrowRight size={17} />
            </button>
          )}
          <LearningReviewCard state={state} date={date} />
          {showLowStock && <LowStockCard client={inventoryClient} onOpenInventory={() => onNavigate('inventory')} />}
        </div>
      </details>
    </>
  );
}
