import { useState, type ReactNode } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  DEFAULT_COURSE_COLORS,
  SCHEDULE_WEEKDAYS,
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
import { formatDate, shiftDate, today, weekStart } from '../lib/model';
import {
  calendarDay,
  slotCalendarStatus,
  toggleSlotWeekWithCalendar,
  weekdayOf,
  type CalendarDay,
} from '../lib/academic-calendar';
import { localizedDuration } from '../lib/display';
import type { TrackerState, Exam } from '../lib/model';
import { INTL_LOCALES, useLocale, useT, type MessageKey } from '../i18n/index.ts';
import { Field } from './FormFields';
import '../courses-schedule.css';

type Props = {
  state: TrackerState;
  exams: Exam[];
  examCard: (exam: Exam) => ReactNode;
  readOnly?: boolean;
  saving?: boolean;
  onAddExam: () => void;
  onStudyCourse: (id: string) => void;
  onSaveState?: (next: TrackerState, message?: string) => Promise<boolean>;
  /** Faz 4: Ders fotoğrafları bölümü buraya enjekte edilebilir. */
  photosSection?: ReactNode;
  /** Faz 7 (A hattı): Bekleyen AGÜ mail önerileri kartı. */
  mailSection?: ReactNode;
  /** Academic calendar card (lazy), shown under the weekly schedule. */
  calendarSection?: ReactNode;
};

const WEEKDAY_KEYS: Record<number, MessageKey> = {
  1: 'goals.day1',
  2: 'goals.day2',
  3: 'goals.day3',
  4: 'goals.day4',
  5: 'goals.day5',
  6: 'goals.day6',
  0: 'goals.day0',
};

export default function CoursesView({
  state,
  exams,
  examCard,
  readOnly = false,
  saving = false,
  onAddExam,
  onStudyCourse,
  onSaveState,
  photosSection,
  mailSection,
  calendarSection,
}: Props) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const duration = (seconds: number) => localizedDuration(seconds, t);
  const locked = readOnly || saving || !onSaveState;

  const allCourses = resolveCourses(state);
  const liveCourses = activeCourses(state);
  const archivedCourses = allCourses.filter((c) => c.archived);
  const term = activeTerm(state);
  const slots = sortSlots(state.scheduleSlots ?? []);

  const [scheduleWeek, setScheduleWeek] = useState(() => weekStart(today()));
  const [slotFormOpen, setSlotFormOpen] = useState(false);
  const [courseFormOpen, setCourseFormOpen] = useState(false);
  const [termFormOpen, setTermFormOpen] = useState(false);
  const [formError, setFormError] = useState('');

  const weekInfo = academicWeekForDate(term, scheduleWeek);

  async function handleToggleWeekSkip(slot: ScheduleSlot, day: CalendarDay) {
    if (locked) return;
    // Holidays come from the academic calendar; a click flips the slot relative to that default.
    const nextSkips = toggleSlotWeekWithCalendar(state.scheduleWeekSkips, scheduleWeek, slot, day);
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
    const nextSlots = (state.scheduleSlots ?? []).filter((s) => s.id !== slotId);
    await onSaveState({ ...state, scheduleSlots: nextSlots }, t('sched.msgSlotDeleted'));
  }

  async function handleAddSlot(form: HTMLFormElement) {
    if (locked) return;
    setFormError('');
    const f = new FormData(form);
    const courseId = String(f.get('courseId') ?? '').trim();
    const weekday = Number(f.get('weekday'));
    const start = String(f.get('start') ?? '').trim();
    const end = String(f.get('end') ?? '').trim();
    const room = String(f.get('room') ?? '').trim();
    const kind = String(f.get('kind') ?? '').trim();
    if (!courseId || !start || !end || end <= start) {
      setFormError(t('sched.errSlot'));
      return;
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
    if (await onSaveState({ ...state, scheduleSlots: nextSlots }, t('sched.msgSlotAdded'))) {
      setSlotFormOpen(false);
    }
  }

  async function handleAddCourse(form: HTMLFormElement) {
    if (locked) return;
    setFormError('');
    const f = new FormData(form);
    const name = String(f.get('name') ?? '').trim();
    const code = String(f.get('code') ?? '').trim();
    const color = String(f.get('color') ?? DEFAULT_COURSE_COLORS[0]).trim();
    if (!name) {
      setFormError(t('courses.errName'));
      return;
    }
    const baseList = [...allCourses];
    const id = makeCourseId(code || name, baseList.map((c) => c.id));
    const nextCourse: Course = { id, name, code, color, termId: term.id };
    if (await onSaveState({ ...state, courses: [...baseList, nextCourse] }, t('courses.msgAdded'))) {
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
    setFormError('');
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
    if (!name || !weekOneStart || !Number.isInteger(totalWeeks) || totalWeeks < 1 || totalWeeks > 30) {
      setFormError(t('term.errFields'));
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
      ? existing.map((item) => (item.id === updatedTerm.id ? updatedTerm : { ...item, active: false }))
      : [...existing.map((item) => ({ ...item, active: false })), updatedTerm];
    if (await onSaveState({ ...state, terms: nextTerms }, t('term.msgSaved'))) {
      setTermFormOpen(false);
    }
  }

  const courseById = new Map(allCourses.map((c) => [c.id, c]));

  return (
    <>
      {mailSection}
      <section className="card" data-testid="weekly-schedule-card">
        <div className="card-heading">
          <div>
            <h2>{t('sched.title')}</h2>
            <p>{t('sched.subtitle')}</p>
          </div>
          <div className="schedule-header-actions">
            <button
              type="button"
              className="button secondary"
              disabled={locked || liveCourses.length === 0}
              onClick={() => {
                setFormError('');
                setSlotFormOpen((open) => !open);
              }}
            >
              <Plus size={16} />
              {t('sched.addSlot')}
            </button>
          </div>
        </div>

        <div className="schedule-week-bar">
          <div className="date-nav">
            <button
              type="button"
              className="icon-button"
              aria-label={t('habit.prevWeek')}
              onClick={() => setScheduleWeek(shiftDate(scheduleWeek, -7))}
            >
              <ChevronLeft size={18} />
            </button>
            <strong>
              {formatDate(scheduleWeek, false, intl)} – {formatDate(shiftDate(scheduleWeek, 6), false, intl)}
            </strong>
            <button
              type="button"
              className="icon-button"
              aria-label={t('habit.nextWeek')}
              onClick={() => setScheduleWeek(shiftDate(scheduleWeek, 7))}
            >
              <ChevronRight size={18} />
            </button>
            {scheduleWeek !== weekStart(today()) && (
              <button
                type="button"
                className="text-button"
                onClick={() => setScheduleWeek(weekStart(today()))}
              >
                {t('habit.todayBtn')}
              </button>
            )}
          </div>
          <span className="schedule-week-badge" data-testid="academic-week-badge">
            <CalendarDays size={14} aria-hidden="true" />
            {weekInfo.isBreak
              ? t('term.breakWeek', { term: term.name })
              : weekInfo.week
                ? t('term.weekBadge', { term: term.name, week: weekInfo.week })
                : term.name}
          </span>
        </div>

        {formError && (
          <div className="error-banner" role="alert">
            <span>{formError}</span>
          </div>
        )}

        {slotFormOpen && (
          <form
            className="schedule-inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              void handleAddSlot(e.currentTarget);
            }}
          >
            <div className="form-grid">
              <Field label={t('entry.course')}>
                <select name="courseId" defaultValue={liveCourses[0]?.id ?? ''}>
                  {liveCourses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code ? `${c.code} · ${c.name}` : c.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('sched.dayLabel')}>
                <select name="weekday" defaultValue="1">
                  {SCHEDULE_WEEKDAYS.map((d) => (
                    <option key={d} value={d}>
                      {t(WEEKDAY_KEYS[d])}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="form-grid">
              <Field label={t('sched.startLabel')}>
                <input type="time" name="start" required defaultValue="09:30" />
              </Field>
              <Field label={t('sched.endLabel')}>
                <input type="time" name="end" required defaultValue="11:20" />
              </Field>
            </div>
            <div className="form-grid">
              <Field label={t('sched.roomLabel')}>
                <input type="text" name="room" maxLength={60} placeholder="B104" />
              </Field>
              <Field label={t('sched.kindLabel')}>
                <input type="text" name="kind" maxLength={40} placeholder="Ders / Lab" />
              </Field>
            </div>
            <div className="schedule-inline-actions">
              <button
                type="button"
                className="button secondary"
                onClick={() => setSlotFormOpen(false)}
              >
                {t('quick.cancel')}
              </button>
              <button type="submit" className="button primary" disabled={locked}>
                {t('quick.save')}
              </button>
            </div>
          </form>
        )}

        {slots.length === 0 ? (
          <p className="helper">{t('sched.empty')}</p>
        ) : (
          <div className="schedule-days">
            {SCHEDULE_WEEKDAYS.slice(0, 5).concat(
              slots.some((s) => s.weekday === 6) || calendarDay(state.academicCalendar, shiftDate(scheduleWeek, 5)).makeup ? [6] : [],
              slots.some((s) => s.weekday === 0) || calendarDay(state.academicCalendar, shiftDate(scheduleWeek, 6)).makeup ? [0] : [],
            ).map((weekday, idx) => {
              const offset = weekday === 0 ? 6 : weekday - 1;
              const dayDate = shiftDate(scheduleWeek, offset);
              const daySlots = slots.filter((s) => s.weekday === weekday);
              const dayInfo = academicWeekForDate(term, dayDate);
              const cal = calendarDay(state.academicCalendar, dayDate);
              const makeupFor = cal.makeup?.makeupFor ?? null;
              const makeupSlots = makeupFor ? slots.filter((s) => s.weekday === weekdayOf(makeupFor)) : [];
              return (
                <div className="schedule-day-col" key={`${weekday}-${idx}`}>
                  <div className="schedule-day-head">
                    <strong>{t(WEEKDAY_KEYS[weekday])}</strong>
                    <small>{formatDate(dayDate, false, intl)}</small>
                  </div>
                  {(dayInfo.holiday || cal.offLabel) && (
                    <span className="schedule-day-holiday" data-testid="schedule-day-holiday">
                      {cal.offLabel && cal.offFrom
                        ? t('sched.halfDay', { label: cal.offLabel, time: cal.offFrom })
                        : (cal.offLabel ?? dayInfo.holiday)}
                    </span>
                  )}
                  {cal.makeup && (
                    <span className="schedule-day-makeup" data-testid="schedule-day-makeup">
                      {makeupFor
                        ? t('sched.makeupFollows', { day: t(WEEKDAY_KEYS[weekdayOf(makeupFor)]), date: formatDate(makeupFor, false, intl) })
                        : t('sched.makeupUnset')}
                    </span>
                  )}
                  {makeupSlots.map((slot) => {
                    const c = courseById.get(slot.courseId);
                    return (
                      <div
                        key={`makeup-${slot.id}`}
                        className="schedule-slot makeup"
                        style={{ borderLeftColor: c?.color ?? 'var(--green)' }}
                        data-makeup-slot={slot.id}
                      >
                        <span className="schedule-slot-main">
                          <span className="schedule-slot-time">
                            {slot.start}–{slot.end}
                          </span>
                          <span className="schedule-slot-title">{c?.name ?? slot.courseId}</span>
                        </span>
                      </div>
                    );
                  })}
                  {daySlots.length === 0 && makeupSlots.length === 0 ? (
                    <span className="schedule-day-empty">{t('sched.dayFree')}</span>
                  ) : (
                    daySlots.map((slot) => {
                      const c = courseById.get(slot.courseId);
                      const status = slotCalendarStatus(slot, scheduleWeek, state.scheduleWeekSkips, cal);
                      return (
                        <div
                          key={slot.id}
                          className={`schedule-slot ${status.skipped ? 'skipped' : ''}`}
                          style={{ borderLeftColor: c?.color ?? 'var(--green)' }}
                          data-slot-id={slot.id}
                          data-skipped={status.skipped ? status.reason : 'no'}
                        >
                          <button
                            type="button"
                            className="schedule-slot-main"
                            disabled={locked}
                            onClick={() => void handleToggleWeekSkip(slot, cal)}
                            title={status.skipped ? t('sched.restoreWeek') : t('sched.skipWeek')}
                          >
                            <span className="schedule-slot-time">
                              {slot.start}–{slot.end}
                            </span>
                            <span className="schedule-slot-title">
                              {c?.name ?? slot.courseId}
                            </span>
                            {(slot.room || slot.kind) && (
                              <span className="schedule-slot-meta">
                                {[slot.kind, slot.room].filter(Boolean).join(' · ')}
                              </span>
                            )}
                          </button>
                          <div className="schedule-slot-footer">
                            {status.skipped && (
                              <span className="schedule-free-tag">
                                {status.reason === 'term'
                                  ? t('sched.freeTerm')
                                  : status.reason === 'holiday'
                                    ? t('sched.freeHoliday')
                                    : t('sched.freeWeek')}
                              </span>
                            )}
                            <div className="schedule-slot-actions">
                              <button
                                type="button"
                                className="text-button"
                                disabled={locked}
                                onClick={() => void handleToggleTermSkip(slot.id)}
                              >
                                {slot.skippedTerm ? t('sched.unmarkTerm') : t('sched.markTerm')}
                              </button>
                              <button
                                type="button"
                                className="icon-button"
                                aria-label={t('sched.deleteSlot')}
                                disabled={locked}
                                onClick={() => void handleDeleteSlot(slot.id)}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {calendarSection}

      {photosSection}

      <div className="courses-toolbar">
        <h2>{t('courses.listTitle')}</h2>
        <button
          type="button"
          className="button secondary"
          disabled={locked}
          onClick={() => {
            setFormError('');
            setCourseFormOpen((open) => !open);
          }}
        >
          <Plus size={16} />
          {t('courses.addCourse')}
        </button>
      </div>

      {courseFormOpen && (
        <form
          className="card schedule-inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void handleAddCourse(e.currentTarget);
          }}
        >
          <div className="form-grid">
            <Field label={t('courses.nameLabel')}>
              <input name="name" required maxLength={100} placeholder="Control Systems" />
            </Field>
            <Field label={t('courses.codeLabel')}>
              <input name="code" maxLength={30} placeholder="EE 302" />
            </Field>
          </div>
          <Field label={t('courses.colorLabel')}>
            <select name="color" defaultValue={DEFAULT_COURSE_COLORS[liveCourses.length % DEFAULT_COURSE_COLORS.length]}>
              {DEFAULT_COURSE_COLORS.map((hex) => (
                <option key={hex} value={hex}>
                  {hex}
                </option>
              ))}
            </select>
          </Field>
          <div className="schedule-inline-actions">
            <button type="button" className="button secondary" onClick={() => setCourseFormOpen(false)}>
              {t('quick.cancel')}
            </button>
            <button type="submit" className="button primary" disabled={locked}>
              {t('quick.save')}
            </button>
          </div>
        </form>
      )}

      <div className="course-grid">
        {liveCourses.map((c) => {
          const es = state.entries.filter((e) => e.kind === 'study' && e.subject === c.id);
          return (
            <section className="card course-card" key={c.id}>
              <span
                className="course-symbol"
                style={{ background: c.color + '1a', color: c.color }}
              >
                <BookOpen size={23} />
              </span>
              <small>{c.code}</small>
              <h2>{c.name}</h2>
              <div>
                <strong>{duration(es.reduce((a, e) => a + (e.seconds ?? 0), 0))}</strong>
                <span>{t('courses.sessions', { count: es.length })}</span>
              </div>
              <div className="course-card-actions">
                <button
                  className="text-button"
                  onClick={() => {
                    onStudyCourse(c.id);
                  }}
                >
                  {t('courses.study')} <ArrowRight size={16} />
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
            </section>
          );
        })}
      </div>

      {archivedCourses.length > 0 && (
        <details className="course-archived-list">
          <summary>{t('courses.archivedSummary', { count: archivedCourses.length })}</summary>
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

      <section className="card">
        <div className="card-heading">
          <div>
            <h2>{t('courses.calTitle')}</h2>
          </div>
          <div className="schedule-header-actions">
            <button
              type="button"
              className="button secondary"
              disabled={locked}
              onClick={() => {
                setFormError('');
                setTermFormOpen((open) => !open);
              }}
            >
              <CalendarDays size={16} />
              {t('term.editBtn')}
            </button>
            <button className="button secondary" disabled={readOnly} onClick={onAddExam}>
              <Plus size={16} />
              {t('courses.addDate')}
            </button>
          </div>
        </div>

        <div className="term-summary-bar">
          <span>
            <strong>{term.name}</strong> · {t('term.summary', {
              start: formatDate(term.weekOneStart, false, intl),
              weeks: term.totalWeeks,
            })}
          </span>
          {term.breakWeeks.length > 0 && (
            <small>{t('term.breaksList', { weeks: term.breakWeeks.join(', ') })}</small>
          )}
        </div>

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
                <input type="date" name="weekOneStart" required defaultValue={term.weekOneStart} />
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
              <button type="button" className="button secondary" onClick={() => setTermFormOpen(false)}>
                {t('quick.cancel')}
              </button>
              <button type="submit" className="button primary" disabled={locked}>
                {t('quick.save')}
              </button>
            </div>
          </form>
        )}

        <div className="calendar-list">
          {exams.map((e) => (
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
          ))}
        </div>
        <p className="helper">{t('courses.helper')}</p>
      </section>
    </>
  );
}
