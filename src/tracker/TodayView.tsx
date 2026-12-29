import { lazy, Suspense, useId, useState, type ReactNode } from 'react';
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
import { useMediaQuery, usePhoneViewport } from '../lib/device';
import { decimal } from '../lib/display';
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
import { activeProjects, type Project } from '../lib/projects';
import type { SleepFeelPatch } from '../components/SleepNightCard';
import CheckinCard from './CheckinCard';
import EntryList from './EntryList';
import FocusStrip from './FocusStrip';
import HorizonCard from './HorizonCard';
import Stat from './Stat';
import TodayMore from './TodayMore';
import WeekChartCard from './WeekChartCard';
import { useTrackerFormat, type Summary } from './shared';
import '../today.css';
import '../today-phone.css';

// Academic calendar strip: its own small lazy chunk, loaded only when a calendar exists.
const AcademicDatesStrip = lazy(() => import('../academic/AcademicDatesStrip'));
const SleepNightCard = lazy(() => import('../components/SleepNightCard'));

export type TodayViewProps = {
  demo: boolean;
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

/** Below this width the sleep box shows / hides the night card; from here up the night has its own card. */
const MERGED_BOXES = '(max-width: 899px)';

/** A past day without any sleep data has no night to show. */
function hasNight(day: Day, date: string) {
  return (
    date <= today() &&
    (date === today() || getSleepHours(day, date) !== null || !!day.sleepQuality || !!day.sleepTrouble)
  );
}

/**
 * My day: the four summary boxes. The reading box opens the reading form. With `nightCard` (phones, narrow
 * tablets) the sleep box shows / hides that card below the boxes; give the component a per-day `key` then.
 */
function TodayStats({
  state,
  day,
  date,
  daily,
  readOnly,
  nightCard,
  onOpenReading,
}: Pick<TodayViewProps, 'state' | 'day' | 'date' | 'readOnly'> & {
  daily: Summary;
  nightCard?: ReactNode;
  onOpenReading: () => void;
}) {
  const { t, intl, dur } = useTrackerFormat();
  const sleepCardId = useId();
  // Only the first value looks at the rating: rating the night must not close the card under the finger.
  const [sleepOpen, setSleepOpen] = useState(date === today() && !day.sleepQuality);
  const isFutureDay = date > today();
  const readingGoal = goalsAt(state, date)?.pages ?? null;
  const readingStatus = readingGoalStatus(day.pages, readingGoal, { date });
  const readingGoalNote =
    readingStatus === 'met'
      ? t('today.readingMet')
      : readingStatus === 'missed'
        ? t('today.readingMissed')
        : readingStatus === 'progress'
          ? t('today.readingTarget', { done: day.pages ?? 0, goal: readingGoal ?? 0 })
          : '';
  return (
    <>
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
          action={
            nightCard
              ? { onClick: () => setSleepOpen(!sleepOpen), expanded: sleepOpen, controls: sleepCardId }
              : undefined
          }
        />
        <Stat
          icon={<BookOpenText size={19} />}
          label={t('today.statReading')}
          value={day.pages === null ? '—' : t('today.pages', { count: day.pages })}
          note={[readingGoalNote, day.book].filter(Boolean).join(' · ') || t('today.pagesNote')}
          color="peach"
          action={!isFutureDay && !readOnly ? { onClick: onOpenReading } : undefined}
        />
      </section>
      {nightCard && <div id={sleepCardId}>{sleepOpen && nightCard}</div>}
    </>
  );
}

/** Günüm sekmesi: günün kayıtları, özet kartları, hafta grafiği ve günlük kartlar. */
export default function TodayView({
  demo,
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
  const { t, intl } = useTrackerFormat();
  const courses = resolveCourses(state);
  const isFutureDay = date > today(),
    daily = summarise(state, date, date);
  const timer = state.timer;
  const showDay = (d: string) => {
    onChangeDate(d);
    onNavigate('today');
  };
  const phone = usePhoneViewport();
  const narrow = useMediaQuery(MERGED_BOXES);
  const merged = phone || narrow;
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
  const strips = (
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
    </>
  );
  const dateNav = (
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
  );
  const futureHelp = isFutureDay && <p className="helper">{t('today.futureHelp')}</p>;
  const records = (
    <section className="card daily-records">
      {phone && <div className="date-toolbar">{dateNav}</div>}
      {phone && futureHelp}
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
        collapsed={merged}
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
  );
  const nightCard = hasNight(day, date) && (
    <Suspense fallback={null}>
      <SleepNightCard day={day} date={date} disabled={saving || readOnly} onChange={onSleepFeel} />
    </Suspense>
  );
  const stats = (
    <TodayStats
      key={merged ? date : 'wide'}
      state={state}
      day={day}
      date={date}
      daily={daily}
      readOnly={readOnly}
      nightCard={merged && nightCard}
      onOpenReading={() => onOpenModal('reading')}
    />
  );
  const checkin = (
    <CheckinCard
      day={day}
      disabled={isFutureDay || readOnly}
      rowsOpenDiary={phone}
      onOpenDiary={() => onOpenModal('day')}
    />
  );
  const horizon = (
    <HorizonCard
      demo={demo}
      readOnly={readOnly}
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
  const habitsLink = hasHabits && (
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
  );
  const learnings = (
    <LearningsCard
      key={date}
      items={day.learnings ?? []}
      courses={courses}
      activities={state.activities}
      isFutureDay={isFutureDay}
      saving={saving}
      readOnly={readOnly}
      collapsible={phone}
      onChange={onChangeLearning}
    />
  );
  const projects = (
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
  );
  const review = <LearningReviewCard state={state} date={date} />;
  const lowStock = showLowStock && (
    <LowStockCard client={inventoryClient} onOpenInventory={() => onNavigate('inventory')} />
  );
  // Branch in JS, not with CSS display:none, so no card is ever mounted twice.
  if (phone) {
    const contents = [
      ...(hasHabits ? [t('nav.habits')] : []),
      t('learn.title'),
      ...(activeProjects(state.projects ?? []).length ? [t('nav.projects')] : []),
      ...(showLowStock ? [t('lowStock.title')] : []),
    ];
    return (
      <div className="today-phone">
        {strips}
        {records}
        {stats}
        {checkin}
        {horizon}
        <TodayMore contents={contents}>
          {habitsLink}
          {learnings}
          {projects}
          {review}
          {lowStock}
        </TodayMore>
      </div>
    );
  }
  // Two real columns: each card keeps its own height, and Tab goes down the left one first.
  return (
    <div className="today-wide">
      {strips}
      <div className="date-toolbar">
        {dateNav}
        {addEntryButton}
      </div>
      {futureHelp}
      {stats}
      <div className="today-columns">
        <div className="today-column">
          {records}
          <WeekChartCard
            state={state}
            date={date}
            week={week}
            report={report}
            onNavigate={onNavigate}
            onSelectDay={showDay}
          />
          {habitsLink}
          {learnings}
          {review}
        </div>
        <div className="today-column">
          {checkin}
          {!merged && nightCard}
          {horizon}
          {projects}
          {lowStock}
        </div>
      </div>
    </div>
  );
}
