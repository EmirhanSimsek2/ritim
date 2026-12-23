import { lazy, Suspense, type ReactNode } from 'react';
import {
  ArrowRight,
  BookOpen,
  BookOpenText,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Mail,
  Moon,
  Plus,
  Sprout,
} from 'lucide-react';
import ActiveProjectsCard from '../components/ActiveProjectsCard';
import LearningReviewCard from '../components/LearningReviewCard';
import LearningsCard from '../components/LearningsCard';
import LowStockCard from '../components/LowStockCard';
import { resolveCourses } from '../lib/academics';
import { usePhoneViewport } from '../lib/device';
import { decimal } from '../lib/display';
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
import { activeProjects, type Project } from '../lib/projects';
import type { SleepFeelPatch } from '../components/SleepNightCard';
import CheckinCard from './CheckinCard';
import EntryList from './EntryList';
import FocusStrip from './FocusStrip';
import HorizonCard from './HorizonCard';
import ReadingCard from './ReadingCard';
import Stat from './Stat';
import TodayMore from './TodayMore';
import WeekChartCard from './WeekChartCard';
import { useTrackerFormat, type Summary } from './shared';
import '../today-phone.css';

// Academic calendar strip: its own small lazy chunk, loaded only when a calendar exists.
const AcademicDatesStrip = lazy(() => import('../academic/AcademicDatesStrip'));
const SleepNightCard = lazy(() => import('../components/SleepNightCard'));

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
  onSleepFeel: (feel: SleepFeelPatch) => void;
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
  onSleepFeel,
  onChangeLearning,
  onCompleteProjectStep,
  onAddProjectToPlan,
  onOpenProject,
}: TodayViewProps) {
  const { t, intl, dur } = useTrackerFormat();
  const courses = resolveCourses(state);
  const isFutureDay = date > today(),
    daily = summarise(state, date, date);
  const timer = state.timer;
  const showDay = (d: string) => {
    onChangeDate(d);
    onNavigate('today');
  };
  const phone = usePhoneViewport();
  const addEntryButton = (
    <button
      className="button primary"
      disabled={isFutureDay || readOnly}
      onClick={() => onOpenEntry()}
    >
      <Plus size={17} />
      {t('today.addEntry')}
    </button>
  );
  const top = (
    <>
      {timer && <FocusStrip timer={timer} courses={courses} elapsedMs={elapsedMs} onNavigate={onNavigate} />}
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
          {!phone && addEntryButton}
        </div>
        {isFutureDay && (
          <p className="helper">{t('today.futureHelp')}</p>
        )}
        <div className="card-heading">
          <div>
            <h2>{t('today.entriesTitle')}</h2>
            <p>
              {formatDate(date, true, intl)}
              {phone && ` · ${t('today.entryCount', { count: daily.entries.length })}`}
            </p>
          </div>
          {phone ? (
            addEntryButton
          ) : (
            <span className="pill">
              {t('today.entryCount', { count: daily.entries.length })}
            </span>
          )}
        </div>
        <EntryList
          key={date}
          entries={daily.entries}
          courses={courses}
          saving={saving}
          readOnly={readOnly}
          collapsed={phone}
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
      {!isFutureDay && (date === today() || getSleepHours(day, date) !== null || !!day.sleepQuality || !!day.sleepTrouble) && (
        <Suspense fallback={null}>
          <SleepNightCard day={day} date={date} disabled={saving || readOnly} onChange={onSleepFeel} />
        </Suspense>
      )}
    </>
  );
  const checkin = (
    <CheckinCard day={day} disabled={isFutureDay || readOnly} onOpenDiary={() => onOpenModal('day')} />
  );
  const horizon = (
    <HorizonCard
      state={state}
      courses={courses}
      upcoming={upcoming}
      phone={phone}
      examCard={examCard}
      onNavigate={onNavigate}
      onOpenProject={onOpenProject}
    />
  );
  const hasHabits = showHabits && !!state.habits.length;
  const rest = (
    <>
      <ReadingCard
        state={state}
        day={day}
        date={date}
        disabled={isFutureDay || readOnly}
        onOpenReading={() => onOpenModal('reading')}
      />
      {hasHabits && (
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
      <LearningReviewCard state={state} date={date} />
      {showLowStock && <LowStockCard client={inventoryClient} onOpenInventory={() => onNavigate('inventory')} />}
    </>
  );
  // Branch in JS, not with CSS display:none, so no card is ever mounted twice.
  if (phone) {
    const contents = [
      t('today.statReading'),
      ...(hasHabits ? [t('nav.habits')] : []),
      t('learn.title'),
      ...(activeProjects(state.projects ?? []).length ? [t('nav.projects')] : []),
      ...(showLowStock ? [t('lowStock.title')] : []),
    ];
    return (
      <div className="today-phone">
        {top}
        {checkin}
        {horizon}
        <TodayMore contents={contents}>{rest}</TodayMore>
      </div>
    );
  }
  return (
    <>
      {top}
      <div className="dashboard-grid">
        <WeekChartCard
          state={state}
          date={date}
          week={week}
          report={report}
          onNavigate={onNavigate}
          onSelectDay={showDay}
        />
        {checkin}
      </div>
      {horizon}
      {rest}
    </>
  );
}
