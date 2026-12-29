import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  BookOpen,
  CalendarDays,
  ChevronDown,
  Maximize2,
  Plus,
} from 'lucide-react';
import {
  DEFAULT_COURSE_COLORS,
  academicWeekForDate,
  activeCourses,
  activeTerm,
  makeCourseId,
  resolveCourses,
  sortSlots,
  toggleSlotTermSkip,
  type AcademicTerm,
  type Course,
  type ScheduleSlot,
} from '../lib/academics';
import { formatDate, weekStart } from '../lib/model';
import { splitExamsByPast } from '../lib/exams';
import { readCanvasGradesCache } from '../lib/canvas-grades-cache';
import { droppedCourseFilter } from '../lib/course-filter';
import { collectExtraDeadlines } from '../lib/upcoming-deadlines';
import type { CanvasGradeCourse } from '../lib/grades';
import {
  toggleSlotWeekWithCalendar,
  type CalendarDay,
} from '../lib/academic-calendar';
import { timestampToIstanbul } from '../lib/course-photos';
import { summarizeTodaySchedule } from '../lib/schedule-grid';
import { localizedDuration } from '../lib/display';
import { useMediaQuery, usePhoneViewport } from '../lib/device';
import { restoreScheduleSlot } from '../lib/undo-restore';
import type { TrackerState, Exam } from '../lib/model';
import type { UndoableNotice } from '../tracker/types';
import { INTL_LOCALES, useLocale, useT } from '../i18n/index.ts';
import { Field } from './FormFields';
import '../courses-schedule.css';

const WeeklyScheduleModal = lazy(() => import('./WeeklyScheduleModal'));
const WeeklyScheduleInline = lazy(() => import('./WeeklyScheduleInline'));

type Props = {
  state: TrackerState;
  exams: Exam[];
  examCard: (exam: Exam) => ReactNode;
  demo?: boolean;
  readOnly?: boolean;
  saving?: boolean;
  onAddExam: () => void;
  onStudyCourse: (id: string) => void;
  onOpenProject?: (projectId: string) => void;
  onSaveState?: (next: TrackerState, message?: string) => Promise<boolean>;
  /** Lecture photos card injected near the top for fast mobile access. */
  photosSection?: ReactNode;
  /** Pending AGU mail / Canvas suggestions card. */
  mailSection?: ReactNode;
  /** Collapsible academic calendar card (lazy). It receives the term editor to show inside the card. */
  calendarSection?: ReactNode | ((termEditor: ReactNode) => ReactNode);
  /** Shows "deleted" with an Undo button after a delete was saved. */
  onUndoable?: UndoableNotice;
};

function currentIstanbulNow(): { date: string; time: string } {
  const ts = timestampToIstanbul(Date.now());
  return {
    date: ts.date,
    time: ts.time.startsWith('24:') ? `00:${ts.time.slice(3)}` : ts.time,
  };
}

export default function CoursesView({
  state,
  exams,
  examCard,
  demo = false,
  readOnly = false,
  saving = false,
  onAddExam,
  onStudyCourse,
  onOpenProject,
  onSaveState,
  photosSection,
  mailSection,
  calendarSection,
  onUndoable,
}: Props) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const duration = (seconds: number) => localizedDuration(seconds, t);
  const locked = readOnly || saving || !onSaveState;

  const allCourses = resolveCourses(state);
  const liveCourses = activeCourses(state);
  const archivedCourses = allCourses.filter((c) => c.archived);
  const term = activeTerm(state);
  const slots = useMemo(() => sortSlots(state.scheduleSlots ?? []), [state.scheduleSlots]);

  const [nowStamp, setNowStamp] = useState(currentIstanbulNow);
  const [cachedCanvasCourses, setCachedCanvasCourses] = useState<CanvasGradeCourse[]>([]);
  const [scheduleWeek, setScheduleWeek] = useState(() => weekStart(nowStamp.date));
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleKey, setScheduleKey] = useState<string | null>(null);
  const phone = usePhoneViewport();
  // Wide screens show the week on the page; an empty timetable keeps the short card.
  const scheduleInline = useMediaQuery('(min-width: 1100px)') && !phone && slots.length > 0;
  const [coursesOpen, setCoursesOpen] = useState(false);
  const [courseFormOpen, setCourseFormOpen] = useState(false);
  const [termFormOpen, setTermFormOpen] = useState(false);
  const [slotError, setSlotError] = useState('');
  const [courseError, setCourseError] = useState('');
  const [termError, setTermError] = useState('');

  useEffect(() => {
    const refresh = () => setNowStamp(currentIstanbulNow());
    const id = window.setInterval(refresh, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // The week on the page follows the calendar past Sunday midnight, unless another week is being looked at.
  const todayWeek = weekStart(nowStamp.date);
  const lastTodayWeek = useRef(todayWeek);
  useEffect(() => {
    const previous = lastTodayWeek.current;
    if (previous === todayWeek) return;
    lastTodayWeek.current = todayWeek;
    setScheduleWeek((week) => (week === previous ? todayWeek : week));
  }, [todayWeek]);

  const courseById = useMemo(
    () => new Map(allCourses.map((c) => [c.id, c])),
    [allCourses],
  );

  useEffect(() => {
    if (demo) return;
    let alive = true;
    void readCanvasGradesCache().then((snap) => {
      if (alive && snap?.data.courses.length) setCachedCanvasCourses(snap.data.courses);
    });
    return () => {
      alive = false;
    };
  }, [demo]);

  const extraDeadlines = useMemo(
    () =>
      collectExtraDeadlines({
        projects: state.projects ?? [],
        canvasCourses: cachedCanvasCourses,
        courses: allCourses,
        isLeft: droppedCourseFilter(state.academic?.courses),
        todayDate: nowStamp.date,
      }),
    [state.projects, state.academic?.courses, cachedCanvasCourses, allCourses, nowStamp.date],
  );

  const { upcoming: upcomingExams, past: pastExams } = useMemo(
    () => splitExamsByPast(exams, nowStamp.date, term.weekOneStart),
    [exams, nowStamp.date, term.weekOneStart],
  );

  const renderCalendarItem = (e: Exam) => (
    <div className="calendar-item" key={e.id}>
      {examCard(e)}
      <div className="exam-detail">
        <p>{e.note}</p>
        <small>{t('courses.source', { source: e.source })}</small>
        {!e.start && <span className="pill">{t('courses.noExactDay')}</span>}
        {e.end && e.end !== e.start && (
          <span className="pill">{t('courses.dateRange')}</span>
        )}
      </div>
    </div>
  );

  const currentWeekInfo = academicWeekForDate(term, weekStart(nowStamp.date));
  const todaySummary = useMemo(
    () =>
      summarizeTodaySchedule(
        slots,
        state.scheduleWeekSkips,
        state.academicCalendar,
        term,
        nowStamp.date,
        nowStamp.time,
      ),
    [slots, state.scheduleWeekSkips, state.academicCalendar, term, nowStamp.date, nowStamp.time],
  );

  const scheduleSummaryText = useMemo(() => {
    if (slots.length === 0) return t('sched.compactEmpty');
    if (todaySummary.holidayLabel) {
      return t('sched.compactHoliday', { label: todaySummary.holidayLabel });
    }
    if (todaySummary.nextSlot) {
      const c = courseById.get(todaySummary.nextSlot.courseId);
      const label = c?.code || c?.name || todaySummary.nextSlot.courseId;
      if (todaySummary.ongoing) {
        return t('sched.compactOngoing', {
          course: label,
          end: todaySummary.nextSlot.end,
          count: todaySummary.remainingCount,
        });
      }
      return t('sched.compactNext', {
        course: label,
        start: todaySummary.nextSlot.start,
        count: todaySummary.remainingCount,
      });
    }
    if (todaySummary.totalActive > 0) {
      return t('sched.compactDoneToday', { count: todaySummary.totalActive });
    }
    return t('sched.compactFreeToday');
  }, [slots.length, todaySummary, courseById, t]);

  async function handleToggleWeekSkip(slot: ScheduleSlot, day: CalendarDay) {
    if (locked) return;
    // Holidays come from the academic calendar; a click flips the slot relative to that default.
    const nextSkips = toggleSlotWeekWithCalendar(
      state.scheduleWeekSkips,
      scheduleWeek,
      slot,
      day,
    );
    await onSaveState(
      { ...state, scheduleWeekSkips: nextSkips },
      t('sched.msgUpdated'),
    );
  }

  async function handleToggleTermSkip(slotId: string) {
    if (locked) return;
    const nextSlots = toggleSlotTermSkip(state.scheduleSlots ?? [], slotId);
    await onSaveState(
      { ...state, scheduleSlots: nextSlots },
      t('sched.msgTermUpdated'),
    );
  }

  async function handleDeleteSlot(slotId: string) {
    if (locked) return;
    const current = state.scheduleSlots ?? [];
    const index = current.findIndex((s) => s.id === slotId);
    if (index < 0) return;
    const slot = current[index];
    const message = t('sched.msgSlotDeleted');
    if (await onSaveState({ ...state, scheduleSlots: current.filter((s) => s.id !== slotId) }, message))
      onUndoable?.(message, (latest) => restoreScheduleSlot(latest, slot, index));
  }

  async function handleAddSlot(form: HTMLFormElement): Promise<boolean> {
    if (locked) return false;
    setSlotError('');
    const f = new FormData(form);
    const courseId = String(f.get('courseId') ?? '').trim();
    const weekday = Number(f.get('weekday'));
    const start = String(f.get('start') ?? '').trim();
    const end = String(f.get('end') ?? '').trim();
    const room = String(f.get('room') ?? '').trim();
    const kind = String(f.get('kind') ?? '').trim();
    if (!courseId || !start || !end || end <= start) {
      setSlotError(t('sched.errSlot'));
      return false;
    }
    const slot: ScheduleSlot = {
      id: crypto.randomUUID(),
      courseId,
      weekday,
      start,
      end,
      room,
      kind,
      skippedTerm: false,
    };
    const nextSlots = [...(state.scheduleSlots ?? []), slot];
    return onSaveState(
      { ...state, scheduleSlots: nextSlots },
      t('sched.msgSlotAdded'),
    );
  }

  async function handleAddCourse(form: HTMLFormElement) {
    if (locked) return;
    setCourseError('');
    const f = new FormData(form);
    const name = String(f.get('name') ?? '').trim();
    const code = String(f.get('code') ?? '').trim();
    const color = String(f.get('color') ?? DEFAULT_COURSE_COLORS[0]).trim();
    if (!name) {
      setCourseError(t('courses.errName'));
      return;
    }
    const baseList = [...allCourses];
    const id = makeCourseId(code || name, baseList.map((c) => c.id));
    const nextCourse: Course = { id, name, code, color, termId: term.id };
    if (
      await onSaveState(
        { ...state, courses: [...baseList, nextCourse] },
        t('courses.msgAdded'),
      )
    ) {
      setCourseFormOpen(false);
    }
  }

  async function handleToggleArchiveCourse(courseId: string, archived: boolean) {
    if (locked) return;
    const baseList = [...allCourses];
    const nextCourses = baseList.map((c) =>
      c.id === courseId ? { ...c, archived } : c,
    );
    await onSaveState(
      { ...state, courses: nextCourses },
      archived ? t('courses.msgArchived') : t('courses.msgRestored'),
    );
  }

  async function handleSaveTerm(form: HTMLFormElement) {
    if (locked) return;
    setTermError('');
    const f = new FormData(form);
    const name = String(f.get('name') ?? '').trim();
    const weekOneStart = String(f.get('weekOneStart') ?? '').trim();
    const totalWeeks = Number(f.get('totalWeeks') ?? 15);
    const breakRaw = String(f.get('breakWeeks') ?? '').trim();
    const breakWeeks = breakRaw
      ? Array.from(
          new Set(
            breakRaw
              .split(/[,\s]+/)
              .map(Number)
              .filter((n) => Number.isInteger(n) && n >= 1 && n <= 30),
          ),
        ).sort((a, b) => a - b)
      : [];
    if (
      !name ||
      !weekOneStart ||
      !Number.isInteger(totalWeeks) ||
      totalWeeks < 1 ||
      totalWeeks > 30
    ) {
      setTermError(t('term.errFields'));
      return;
    }
    const updatedTerm: AcademicTerm = {
      ...term,
      name,
      weekOneStart,
      totalWeeks,
      breakWeeks,
      active: true,
    };
    const existing = state.terms ?? [];
    const nextTerms = existing.some((item) => item.id === updatedTerm.id)
      ? existing.map((item) =>
          item.id === updatedTerm.id ? updatedTerm : { ...item, active: false },
        )
      : [...existing.map((item) => ({ ...item, active: false })), updatedTerm];
    if (await onSaveState({ ...state, terms: nextTerms }, t('term.msgSaved'))) {
      setTermFormOpen(false);
    }
  }

  // From 761px up the term editor sits in the calendar card; phones keep it with the exam dates.
  const termInCalendar = !phone && typeof calendarSection === 'function';
  const termButton = (
    <button
      type="button"
      className="button secondary"
      disabled={locked}
      onClick={() => {
        setTermError('');
        setTermFormOpen((open) => !open);
      }}
    >
      <CalendarDays size={15} />
      {t('term.editBtn')}
    </button>
  );
  const termBody = (
    <>
      <div className="term-summary-bar">
        <span>
          <strong>{term.name}</strong> ·{' '}
          {t('term.summary', {
            start: formatDate(term.weekOneStart, false, intl),
            weeks: term.totalWeeks,
          })}
        </span>
        {term.breakWeeks.length > 0 && (
          <small>{t('term.breaksList', { weeks: term.breakWeeks.join(', ') })}</small>
        )}
      </div>

      {termError && (
        <div className="error-banner" role="alert">
          <span>{termError}</span>
        </div>
      )}

      {termFormOpen && (
        <form
          className="schedule-inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSaveTerm(e.currentTarget);
          }}
        >
          <div className="form-grid">
            <Field label={t('term.nameLabel')}>
              <input name="name" required maxLength={80} defaultValue={term.name} />
            </Field>
            <Field label={t('term.weekOneLabel')}>
              <input
                type="date"
                name="weekOneStart"
                required
                defaultValue={term.weekOneStart}
              />
            </Field>
          </div>
          <div className="form-grid">
            <Field label={t('term.totalWeeksLabel')}>
              <input
                type="number"
                name="totalWeeks"
                min={1}
                max={30}
                required
                defaultValue={term.totalWeeks}
              />
            </Field>
            <Field label={t('term.breakWeeksLabel')}>
              <input
                type="text"
                name="breakWeeks"
                defaultValue={term.breakWeeks.join(', ')}
                placeholder="8"
              />
            </Field>
          </div>
          <div className="schedule-inline-actions">
            <button
              type="button"
              className="button secondary"
              onClick={() => setTermFormOpen(false)}
            >
              {t('quick.cancel')}
            </button>
            <button type="submit" className="button primary" disabled={locked}>
              {t('quick.save')}
            </button>
          </div>
        </form>
      )}
    </>
  );
  const termEditor = termInCalendar ? (
    <div className="term-editor" data-testid="term-editor">
      <div className="term-editor-actions">{termButton}</div>
      {termBody}
    </div>
  ) : null;

  function openSchedule(key: string | null) {
    setSlotError('');
    setScheduleKey(key);
    setScheduleOpen(true);
  }

  return (
    <>
      {mailSection}

      {scheduleInline ? (
        <Suspense fallback={<section className="card schedule-inline-card" aria-busy="true" />}>
          <WeeklyScheduleInline
            state={state}
            term={term}
            slots={slots}
            courseById={courseById}
            scheduleWeek={scheduleWeek}
            onChangeWeek={setScheduleWeek}
            summary={scheduleSummaryText}
            onEdit={openSchedule}
          />
        </Suspense>
      ) : (
        <section className="card schedule-launch-section" data-testid="weekly-schedule-card">
          <button
            type="button"
            className="schedule-launch-btn"
            data-testid="open-weekly-schedule-btn"
            onClick={() => {
              setScheduleWeek(weekStart(nowStamp.date));
              openSchedule(null);
            }}
          >
            <div className="schedule-launch-main">
              <div className="schedule-launch-top">
                <h2>{t('sched.title')}</h2>
                <span className="schedule-week-badge" data-testid="academic-week-badge">
                  <CalendarDays size={13} aria-hidden="true" />
                  {currentWeekInfo.isBreak
                    ? t('term.breakWeek', { term: term.name })
                    : currentWeekInfo.week
                      ? t('term.weekBadge', { term: term.name, week: currentWeekInfo.week })
                      : term.name}
                </span>
              </div>
              <p className="schedule-launch-summary">{scheduleSummaryText}</p>
            </div>
            <span className="schedule-launch-action" aria-hidden="true">
              <Maximize2 size={16} />
            </span>
          </button>
        </section>
      )}

      {photosSection}

      <section className="card exam-calendar-card" data-testid="exam-calendar-card">
        <div className="card-heading">
          <div>
            <h2>{t('courses.calTitle')}</h2>
          </div>
          <div className="schedule-header-actions">
            {!termInCalendar && termButton}
            <button className="button secondary" disabled={readOnly} onClick={onAddExam}>
              <Plus size={15} />
              {t('courses.addDate')}
            </button>
          </div>
        </div>

        {!termInCalendar && termBody}

        {upcomingExams.length > 0 ? (
          <div className="calendar-list" data-testid="upcoming-exams-list">
            {upcomingExams.map(renderCalendarItem)}
          </div>
        ) : extraDeadlines.length === 0 ? (
          <p className="helper" data-testid="upcoming-exams-empty">{t('courses.calEmptyUpcoming')}</p>
        ) : null}
        {extraDeadlines.length > 0 && (
          <div className="extra-deadlines" data-testid="extra-deadlines-list">
            <h3>{t('courses.extraDeadlinesTitle')}</h3>
            <ul className="extra-deadlines-list">
              {extraDeadlines.map((item) => (
                <li key={item.id} className="extra-deadline-row">
                  <span className="exam-date">
                    <strong>{new Date(item.date + 'T12:00Z').getUTCDate()}</strong>
                    <small>
                      {new Date(item.date + 'T12:00Z').toLocaleDateString(intl, { month: 'short' })}
                    </small>
                  </span>
                  <div className="extra-deadline-body">
                    <strong>{item.title}</strong>
                    <small>
                      <span className="pill">
                        {t(item.kind === 'project' ? 'courses.deadlineProject' : 'courses.deadlineCanvas')}
                      </span>
                      {item.subtitle && <> · {item.subtitle}</>}
                      {item.time && <> · {item.time}</>}
                    </small>
                  </div>
                  {item.kind === 'project' && onOpenProject && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => onOpenProject(item.projectId)}
                    >
                      {t('courses.openProject')} <ArrowRight size={14} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {pastExams.length > 0 && (
          <details className="past-exams-details" data-testid="past-exams-details">
            <summary>{t('courses.pastExamsSummary', { count: pastExams.length })}</summary>
            <div className="calendar-list past-exams-list">
              {pastExams.map(renderCalendarItem)}
            </div>
          </details>
        )}
        {phone && <p className="helper">{t('courses.helper')}</p>}
      </section>

      <details
        className={`card collapsible-card ${coursesOpen ? 'is-open' : ''}`}
        data-testid="my-courses-card"
        open={coursesOpen}
        onToggle={(e) => setCoursesOpen(e.currentTarget.open)}
      >
        <summary className="collapsible-trigger" data-testid="my-courses-toggle">
          <BookOpen size={17} aria-hidden="true" className="collapsible-lead-icon" />
          <span className="collapsible-title-group">
            <span className="collapsible-title-row">
              <span className="collapsible-title">{t('courses.listTitle')}</span>
              <span className="collapsible-count">{liveCourses.length}</span>
            </span>
            {!coursesOpen && liveCourses.length > 0 && (
              <small className="collapsible-preview">
                {liveCourses
                  .slice(0, 4)
                  .map((c) => c.code || c.name)
                  .join(' · ')}
                {liveCourses.length > 4 ? ` +${liveCourses.length - 4}` : ''}
              </small>
            )}
          </span>
          <ChevronDown size={17} aria-hidden="true" className="collapsible-chevron" />
        </summary>

        <div className="collapsible-body">
          <div className="collapsible-body-toolbar">
            <button
              type="button"
              className="button secondary collapsible-add-btn"
              aria-label={t('courses.addCourse')}
              disabled={locked}
              onClick={() => {
                setCourseError('');
                setCoursesOpen(true);
                setCourseFormOpen((open) => !open);
              }}
            >
              <Plus size={15} />
              <span>{t('courses.addCourse')}</span>
            </button>
          </div>
          {courseError && (
            <div className="error-banner" role="alert">
              <span>{courseError}</span>
            </div>
          )}
          {courseFormOpen && (
            <form
              className="schedule-inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                void handleAddCourse(e.currentTarget);
              }}
            >
              <div className="form-grid">
                <Field label={t('courses.nameLabel')}>
                  <input
                    name="name"
                    required
                    maxLength={100}
                    placeholder="Control Systems"
                  />
                </Field>
                <Field label={t('courses.codeLabel')}>
                  <input name="code" maxLength={30} placeholder="EE 302" />
                </Field>
              </div>
              <Field label={t('courses.colorLabel')}>
                <select
                  name="color"
                  defaultValue={
                    DEFAULT_COURSE_COLORS[
                      liveCourses.length % DEFAULT_COURSE_COLORS.length
                    ]
                  }
                >
                  {DEFAULT_COURSE_COLORS.map((hex) => (
                    <option key={hex} value={hex}>
                      {hex}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="schedule-inline-actions">
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setCourseFormOpen(false)}
                >
                  {t('quick.cancel')}
                </button>
                <button type="submit" className="button primary" disabled={locked}>
                  {t('quick.save')}
                </button>
              </div>
            </form>
          )}

          <ul className="course-list" data-testid="my-courses-list">
            {liveCourses.map((c) => {
              const es = state.entries.filter(
                (e) => e.kind === 'study' && e.subject === c.id,
              );
              const totalSec = es.reduce((a, e) => a + (e.seconds ?? 0), 0);
              return (
                <li className="course-row" key={c.id}>
                  <span
                    className="course-dot"
                    style={{ background: c.color }}
                    aria-hidden="true"
                  />
                  <div className="course-row-main">
                    {c.code && <span className="course-row-code">{c.code}</span>}
                    <strong className="course-row-name">{c.name}</strong>
                  </div>
                  <div className="course-row-meta">
                    <span
                      className="course-row-duration"
                      title={t('courses.sessions', { count: es.length })}
                    >
                      {duration(totalSec)}
                    </span>
                    <button
                      type="button"
                      className="text-button course-row-study"
                      aria-label={`${c.name} · ${t('courses.study')}`}
                      onClick={() => onStudyCourse(c.id)}
                    >
                      <span className="course-row-study-label">
                        {t('courses.studyShort')}
                      </span>
                      <ArrowRight size={15} />
                    </button>
                    {onSaveState && liveCourses.length > 1 && (
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={t('courses.archiveAria', { name: c.name })}
                        disabled={locked}
                        onClick={() => void handleToggleArchiveCourse(c.id, true)}
                      >
                        <Archive size={15} />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          {archivedCourses.length > 0 && (
            <details className="course-archived-list">
              <summary>
                {t('courses.archivedSummary', { count: archivedCourses.length })}
              </summary>
              {archivedCourses.map((c) => (
                <div className="course-archived-row" key={c.id}>
                  <span>
                    <strong>{c.name}</strong> {c.code ? `· ${c.code}` : ''}
                  </span>
                  <button
                    type="button"
                    className="text-button"
                    disabled={locked}
                    onClick={() => void handleToggleArchiveCourse(c.id, false)}
                  >
                    <ArchiveRestore size={14} />
                    {t('courses.restore')}
                  </button>
                </div>
              ))}
            </details>
          )}
        </div>
      </details>

      {typeof calendarSection === 'function' ? calendarSection(termEditor) : calendarSection}

      {scheduleOpen && (
        <Suspense fallback={null}>
          <WeeklyScheduleModal
            open={scheduleOpen}
            initialKey={scheduleKey}
            onClose={() => {
              setSlotError('');
              setScheduleOpen(false);
            }}
            state={state}
            allCourses={allCourses}
            liveCourses={liveCourses}
            term={term}
            slots={slots}
            scheduleWeek={scheduleWeek}
            onChangeWeek={setScheduleWeek}
            locked={locked}
            formError={slotError}
            onClearError={() => setSlotError('')}
            onToggleWeekSkip={handleToggleWeekSkip}
            onToggleTermSkip={handleToggleTermSkip}
            onDeleteSlot={handleDeleteSlot}
            onAddSlot={handleAddSlot}
          />
        </Suspense>
      )}
    </>
  );
}
