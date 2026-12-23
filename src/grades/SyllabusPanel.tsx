import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BookOpen, ClipboardPaste, Plus, Trash2 } from 'lucide-react';
import { INTL_LOCALES, LocalText, useLocale, useT } from '../i18n/index.ts';
import { academicWeekForDate, activeCourses, resolveCourses } from '../lib/academics';
import { formatDate, today, type TrackerState } from '../lib/model';
import {
  SYLLABUS_WEEK_STATUS,
  emptyCourseSyllabus,
  examsFor,
  gradeWeightsFor,
  mergeParsedWeeks,
  removeCourseSyllabus,
  syllabiSchema,
  syllabusProgress,
  termForCourse,
  upsertCourseSyllabus,
  weekDates,
  type CourseSyllabus,
  type ParsedSyllabusWeek,
  type Syllabi,
  type SyllabusWeek,
  type SyllabusWeekStatus,
} from '../lib/syllabus';
import { useMediaQuery, usePhoneViewport } from '../lib/device';
import { weekToOpen } from './current-week';
import SyllabusImport from './SyllabusImport';
import {
  clearSyllabusDraft,
  getSyllabusDrafts,
  subscribeSyllabusDrafts,
  updateSyllabusDraft,
} from './syllabus-drafts';
import '../syllabus.css';

type Props = {
  state: TrackerState;
  readOnly?: boolean;
  onSave: (syllabi: Syllabi, message: string) => Promise<boolean>;
  onOpenGrades?: () => void;
  /** Optional current-day override for deterministic component tests. */
  currentDate?: string;
};

const STATUS_KEYS: Record<SyllabusWeekStatus, 'syl.status.open' | 'syl.status.asPlanned' | 'syl.status.different' | 'syl.status.noClass'> = {
  open: 'syl.status.open',
  asPlanned: 'syl.status.asPlanned',
  different: 'syl.status.different',
  noClass: 'syl.status.noClass',
};

function nextWeekNumber(weeks: readonly SyllabusWeek[]): number | null {
  if (weeks.length >= 20) return null;
  const used = new Set(weeks.map((w) => w.week));
  for (let w = 1; w <= 20; w++) {
    if (!used.has(w)) return w;
  }
  return null;
}

/**
 * Course syllabus panel inside the Grades tab: weekly planned vs. actually covered topics,
 * paste importer, resources, course note, plus read-only grade weights and exam dates.
 */
export default function SyllabusPanel({
  state,
  readOnly = false,
  onSave,
  onOpenGrades,
  currentDate,
}: Props) {
  const t = useT();
  const { locale } = useLocale();
  const intlLocale = INTL_LOCALES[locale];

  const allCourses = useMemo(() => resolveCourses(state), [state]);
  const courses = useMemo(() => activeCourses(state), [state]);
  const savedCourses = state.syllabi?.courses ?? [];
  const savedById = useMemo(
    () => new Map(savedCourses.map((c) => [c.courseId, c])),
    [savedCourses],
  );

  const defaultCourseId = useMemo(
    () => courses.find((c) => savedById.has(c.id))?.id ?? courses[0]?.id ?? '',
    [courses, savedById],
  );
  const [selectedId, setSelectedId] = useState<string>(defaultCourseId);
  const activeId = courses.some((c) => c.id === selectedId) ? selectedId : defaultCourseId;

  const savedCurrent = activeId ? savedById.get(activeId) : undefined;
  // Unsaved edits live in a page-session store (not component state), so switching course, switching to the
  // Grades view or leaving the tab never drops them. Without a draft the panel shows the saved syllabus.
  const drafts = useSyncExternalStore(subscribeSyllabusDrafts, getSyllabusDrafts, getSyllabusDrafts);
  const saved = useMemo(() => savedCurrent ?? emptyCourseSyllabus(activeId), [savedCurrent, activeId]);
  const draft = drafts.get(activeId) ?? saved;
  const dirty = drafts.has(activeId);
  const [importing, setImporting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const phone = usePhoneViewport();
  // From 900px up a week is one table-like row with a status list instead of four buttons.
  const rows = useMediaQuery('(min-width: 900px)') && !phone;
  const panelRef = useRef<HTMLDivElement | null>(null);

  const disabled = readOnly || busy;
  const selectedCourse = courses.find((c) => c.id === activeId);
  const term = useMemo(() => termForCourse(selectedCourse, state), [selectedCourse, state]);
  const nowDate = currentDate ?? today();
  const currentWeek = useMemo(() => academicWeekForDate(term, nowDate).week, [term, nowDate]);
  const progress = useMemo(() => syllabusProgress(draft, currentWeek), [draft, currentWeek]);
  const weights = useMemo(
    () => (activeId ? gradeWeightsFor(activeId, allCourses, state.gradebook) : null),
    [activeId, allCourses, state.gradebook],
  );
  const courseExams = useMemo(
    () => (activeId ? examsFor(activeId, state.exams, allCourses, term.weekOneStart) : []),
    [activeId, state.exams, allCourses, term.weekOneStart],
  );

  // Opens at the current week. One frame later, because changing tabs also scrolls the page to the top.
  const openAt = useRef(phone ? null : weekToOpen(draft.weeks, currentWeek));
  useEffect(() => {
    const week = openAt.current;
    if (week === null) return;
    const frame = requestAnimationFrame(() => {
      panelRef.current?.querySelector(`[data-week="${week}"]`)?.scrollIntoView?.({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  function selectCourse(courseId: string) {
    setSelectedId(courseId);
    setImporting(false);
    setConfirmDelete(false);
    setError('');
  }

  function patchDraft(updater: (prev: CourseSyllabus) => CourseSyllabus) {
    if (!activeId) return;
    updateSyllabusDraft(activeId, saved, updater);
    setError('');
  }

  function discardDraft() {
    clearSyllabusDraft(activeId);
    setImporting(false);
    setError('');
  }

  function updateWeek(weekNum: number, changes: Partial<SyllabusWeek>) {
    patchDraft((prev) => ({
      ...prev,
      weeks: prev.weeks.map((w) => (w.week === weekNum ? { ...w, ...changes } : w)),
    }));
  }

  function addWeek() {
    const next = nextWeekNumber(draft.weeks);
    if (next === null) return;
    const added: SyllabusWeek = { week: next, planned: '', status: 'open', actual: '', note: '' };
    patchDraft((prev) => ({
      ...prev,
      weeks: [...prev.weeks, added].sort((a, b) => a.week - b.week),
    }));
  }

  function removeWeek(weekNum: number) {
    patchDraft((prev) => ({
      ...prev,
      weeks: prev.weeks.filter((w) => w.week !== weekNum),
    }));
  }

  function addResource() {
    if (draft.resources.length >= 10) return;
    patchDraft((prev) => ({ ...prev, resources: [...prev.resources, ''] }));
  }

  function updateResource(index: number, value: string) {
    patchDraft((prev) => ({
      ...prev,
      resources: prev.resources.map((r, i) => (i === index ? value : r)),
    }));
  }

  function removeResource(index: number) {
    patchDraft((prev) => ({
      ...prev,
      resources: prev.resources.filter((_, i) => i !== index),
    }));
  }

  async function commitSyllabi(next: Syllabi, message: string): Promise<boolean> {
    const parsed = syllabiSchema.safeParse(next);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t('syl.errInvalid'));
      return false;
    }
    setBusy(true);
    setError('');
    try {
      const ok = await onSave(parsed.data, message);
      if (ok) {
        clearSyllabusDraft(activeId);
        setConfirmDelete(false);
      }
      return ok;
    } finally {
      setBusy(false);
    }
  }

  function cleanedDraft(sourceDraft: CourseSyllabus): CourseSyllabus {
    return {
      ...sourceDraft,
      resources: sourceDraft.resources.map((r) => r.trim()).filter(Boolean),
    };
  }

  async function handleSave() {
    if (!activeId) return;
    const next = upsertCourseSyllabus(state.syllabi, cleanedDraft(draft));
    await commitSyllabi(next, t('syl.toastSaved'));
  }

  async function handleDelete() {
    if (!activeId) return;
    await commitSyllabi(removeCourseSyllabus(state.syllabi, activeId), t('syl.toastDeleted'));
  }

  function handleApplyPaste(parsed: ParsedSyllabusWeek[]) {
    patchDraft((prev) => ({ ...prev, weeks: mergeParsedWeeks(prev.weeks, parsed) }));
    setImporting(false);
  }

  const recordedCount = progress.counts.asPlanned + progress.counts.different + progress.counts.noClass;
  const openPastSet = new Set(progress.openPastWeeks);
  const saveActions = (
    <div className="syl-actions-group">
      {dirty && <span className="syl-unsaved">{t('syl.unsaved')}</span>}
      {dirty && (
        <button
          type="button"
          className="text-button"
          disabled={disabled}
          data-testid="syllabus-discard"
          onClick={discardDraft}
        >
          {t('syl.discard')}
        </button>
      )}
      <button type="button" className="button primary" disabled={disabled} onClick={() => void handleSave()}>
        {t('syl.save')}
      </button>
    </div>
  );

  return (
    <div className="syl" data-testid="syllabus-panel" ref={panelRef}>
      <section className="card syl-head">
        <div className="card-heading">
          <div>
            <h2>
              <BookOpen size={18} aria-hidden="true" /> {t('syl.title')}
            </h2>
            <p>{t('syl.subtitle')}</p>
          </div>
          {activeId && (
            <span className="syl-head-actions">
              <button
                type="button"
                className="button secondary"
                disabled={disabled}
                onClick={() => setImporting((open) => !open)}
              >
                <ClipboardPaste size={15} aria-hidden="true" /> {t('syl.pasteBtn')}
              </button>
            </span>
          )}
        </div>

        {courses.length === 0 ? (
          <p className="helper">{t('syl.noCourses')}</p>
        ) : (
          <div className="syl-courses" role="group" aria-label={t('syl.coursesLabel')}>
            {courses.map((course) => {
              const hasSyl = savedById.has(course.id);
              const hasDraft = drafts.has(course.id);
              const selected = course.id === activeId;
              return (
                <button
                  key={course.id}
                  type="button"
                  className="syl-course-btn"
                  aria-pressed={selected}
                  data-course={course.id}
                  data-has-syllabus={hasSyl ? '1' : '0'}
                  data-unsaved={hasDraft ? '1' : '0'}
                  onClick={() => selectCourse(course.id)}
                >
                  {hasSyl && <span className="syl-course-dot" title={t('syl.hasSyllabus')} aria-hidden="true" />}
                  <span>
                    {course.code && <span className="syl-course-code">{course.code} · </span>}
                    {course.name}
                  </span>
                  {hasDraft && <span className="syl-course-draft">{t('syl.draftMark')}</span>}
                </button>
              );
            })}
          </div>
        )}

        {error && (
          <div className="error-banner syl-error" role="alert">
            <LocalText text={error} />
          </div>
        )}
      </section>

      {activeId && selectedCourse && (
        <>
          <section className="syl-context" data-testid="syllabus-context">
            <div className="syl-context-box" data-testid="syllabus-weights">
              <div className="syl-context-head">
                <strong>{t('syl.weightsTitle')}</strong>
                {onOpenGrades && (
                  <button type="button" className="text-button" onClick={onOpenGrades}>
                    {t('syl.weightsEditHint')}
                  </button>
                )}
              </div>
              {weights ? (
                <ul className="syl-chips">
                  {weights.components.map((c) => (
                    <li key={`${c.kind}-${c.label}`}>
                      {c.label} {locale === 'tr' ? `%${c.weight}` : `${c.weight}%`}
                      {c.count !== null ? ` (${c.count})` : ''}
                    </li>
                  ))}
                  {weights.rules.map((r, i) => (
                    <li key={`rule-${i}`} className="syl-chip-rule">
                      {r.kind === 'overallMin'
                        ? t('grades.ruleOverall', { min: r.min })
                        : t('grades.ruleComponent', { label: r.componentLabel, min: r.min })}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="helper">{t('syl.weightsMissing')}</p>
              )}
            </div>

            <div className="syl-context-box" data-testid="syllabus-exams">
              <div className="syl-context-head">
                <strong>{t('syl.examsTitle')}</strong>
              </div>
              {courseExams.length > 0 ? (
                <ul className="syl-exams">
                  {courseExams.map((exam) => {
                    const dateLabel = exam.start
                      ? exam.end && exam.end !== exam.start
                        ? `${formatDate(exam.start, false, intlLocale)} – ${formatDate(exam.end, false, intlLocale)}`
                        : formatDate(exam.start, false, intlLocale)
                      : t('syl.examNoDate');
                    return (
                      <li key={exam.id}>
                        <span>{exam.label}</span>
                        <span>{dateLabel}</span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="helper">{t('syl.examsEmpty')}</p>
              )}
            </div>
          </section>

          {importing && (
            <SyllabusImport
              existingWeeks={draft.weeks}
              disabled={disabled}
              onCancel={() => setImporting(false)}
              onApply={handleApplyPaste}
            />
          )}

          <section className="card" data-testid="syllabus-weeks">
            <div className="card-heading">
              <div>
                <h3>{t('syl.weeksTitle')}</h3>
                <div className="syl-progress">
                  <span>
                    {t('syl.progress', {
                      term: term.name,
                      total: draft.weeks.length,
                      recorded: recordedCount,
                    })}
                  </span>
                  {currentWeek !== null && (
                    <span className="syl-pill">{t('syl.progressCurrent', { week: currentWeek })}</span>
                  )}
                  {progress.openPastWeeks.length > 0 && (
                    <span className="syl-pill syl-pill-warn">
                      {t('syl.progressOpenPast', { count: progress.openPastWeeks.length })}
                    </span>
                  )}
                  {progress.differentWeeks.length > 0 && (
                    <span className="syl-pill">
                      {t('syl.progressDifferent', { count: progress.differentWeeks.length })}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                className="button secondary"
                disabled={disabled || draft.weeks.length >= 20}
                onClick={addWeek}
              >
                <Plus size={15} aria-hidden="true" /> {t('syl.addWeek')}
              </button>
            </div>

            {draft.weeks.length === 0 ? (
              <p className="helper">{t('syl.weeksEmpty')}</p>
            ) : (
              <div className={rows ? 'syl-weeks is-rows' : 'syl-weeks'}>
                {rows && (
                  <div className="syl-week-columns" aria-hidden="true">
                    <span>{t('syl.colWeek')}</span>
                    <span>{t('syl.fPlanned')}</span>
                    <span>{t('syl.colStatus')}</span>
                    <span>{t('syl.fWeekNote')}</span>
                  </div>
                )}
                {draft.weeks.map((w) => {
                  const dates = weekDates(term, w.week);
                  const isCurrent = currentWeek !== null && w.week === currentWeek;
                  const isOpenPast = openPastSet.has(w.week);
                  const meta = (
                    <div className="syl-week-meta">
                      <strong>{t('syl.weekLabel', { week: w.week })}</strong>
                      {dates && (
                        <span className="syl-week-dates">
                          {formatDate(dates.start, false, intlLocale)} – {formatDate(dates.end, false, intlLocale)}
                        </span>
                      )}
                      {isCurrent && <span className="syl-pill">{t('syl.currentBadge')}</span>}
                      {isOpenPast && <span className="syl-pill syl-pill-warn">{t('syl.openPastBadge')}</span>}
                    </div>
                  );
                  const remove = (
                    <button
                      type="button"
                      className="icon-button"
                      disabled={disabled}
                      aria-label={t('syl.removeWeek', { week: w.week })}
                      onClick={() => removeWeek(w.week)}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  );
                  const planned = (
                    <label className="field">
                      <span>{t('syl.fPlanned')}</span>
                      <input
                        type="text"
                        value={w.planned}
                        maxLength={400}
                        disabled={disabled}
                        placeholder={t('syl.fPlannedPh')}
                        onChange={(e) => updateWeek(w.week, { planned: e.target.value })}
                      />
                    </label>
                  );
                  const actual = w.status === 'different' && (
                    <label className="field syl-week-actual">
                      <span>{t('syl.fActual')}</span>
                      <input
                        type="text"
                        value={w.actual}
                        maxLength={400}
                        disabled={disabled}
                        placeholder={t('syl.fActualPh')}
                        onChange={(e) => updateWeek(w.week, { actual: e.target.value })}
                      />
                    </label>
                  );
                  const note = (
                    <label className="field">
                      <span>{t('syl.fWeekNote')}</span>
                      <input
                        type="text"
                        value={w.note}
                        maxLength={200}
                        disabled={disabled}
                        placeholder={t('syl.fWeekNotePh')}
                        onChange={(e) => updateWeek(w.week, { note: e.target.value })}
                      />
                    </label>
                  );
                  return (
                    <div
                      key={w.week}
                      className="syl-week"
                      data-week={w.week}
                      data-status={w.status}
                      data-current={isCurrent ? '1' : undefined}
                      data-open-past={isOpenPast ? '1' : undefined}
                    >
                      {rows ? (
                        <>
                          {meta}
                          {planned}
                          <select
                            className="syl-status-select"
                            aria-label={t('syl.statusAria', { week: w.week })}
                            value={w.status}
                            disabled={disabled}
                            onChange={(e) => updateWeek(w.week, { status: e.target.value as SyllabusWeekStatus })}
                          >
                            {SYLLABUS_WEEK_STATUS.map((status) => (
                              <option key={status} value={status}>
                                {t(STATUS_KEYS[status])}
                              </option>
                            ))}
                          </select>
                          {note}
                          {remove}
                          {actual}
                        </>
                      ) : (
                        <>
                          <div className="syl-week-top">
                            {meta}
                            <div className="syl-actions-group">
                              <div
                                className="syl-status-group"
                                role="group"
                                aria-label={t('syl.statusAria', { week: w.week })}
                              >
                                {SYLLABUS_WEEK_STATUS.map((status) => (
                                  <button
                                    key={status}
                                    type="button"
                                    className="syl-status-btn"
                                    aria-pressed={w.status === status}
                                    disabled={disabled}
                                    onClick={() => updateWeek(w.week, { status })}
                                  >
                                    {t(STATUS_KEYS[status])}
                                  </button>
                                ))}
                              </div>
                              {remove}
                            </div>
                          </div>
                          <div className="syl-week-fields">
                            {planned}
                            {actual}
                            {note}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="card" data-testid="syllabus-resources">
            <div className="card-heading">
              <h3>{t('syl.resourcesTitle')}</h3>
              <button
                type="button"
                className="button secondary"
                disabled={disabled || draft.resources.length >= 10}
                onClick={addResource}
              >
                <Plus size={15} aria-hidden="true" /> {t('syl.addResource')}
              </button>
            </div>
            {draft.resources.length === 0 ? (
              <p className="helper">{t('syl.resourcesEmpty')}</p>
            ) : (
              <div className="syl-resources">
                {draft.resources.map((res, idx) => (
                  <div key={idx} className="syl-resource-row">
                    <input
                      type="text"
                      value={res}
                      maxLength={200}
                      disabled={disabled}
                      placeholder={t('syl.resourcePh')}
                      aria-label={t('syl.resourcesTitle')}
                      onChange={(e) => updateResource(idx, e.target.value)}
                    />
                    <button
                      type="button"
                      className="icon-button"
                      disabled={disabled}
                      aria-label={t('syl.removeResource')}
                      onClick={() => removeResource(idx)}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card" data-testid="syllabus-meta">
            <h3>{t('syl.noteTitle')}</h3>
            <div className="syl-meta-grid">
              <label className="field">
                <span>{t('syl.fNote')}</span>
                <textarea
                  rows={3}
                  value={draft.note}
                  maxLength={1000}
                  disabled={disabled}
                  placeholder={t('syl.fNotePh')}
                  onChange={(e) => patchDraft((prev) => ({ ...prev, note: e.target.value }))}
                />
              </label>
              <label className="field">
                <span>{t('syl.fSource')}</span>
                <input
                  type="text"
                  value={draft.source}
                  maxLength={200}
                  disabled={disabled}
                  placeholder={t('syl.fSourcePh')}
                  onChange={(e) => patchDraft((prev) => ({ ...prev, source: e.target.value }))}
                />
              </label>
            </div>

            <div className="syl-actions">
              <div>
                {savedCurrent && !confirmDelete && (
                  <button
                    type="button"
                    className="text-button syl-danger"
                    disabled={disabled}
                    onClick={() => setConfirmDelete(true)}
                  >
                    {t('syl.delete')}
                  </button>
                )}
                {savedCurrent && confirmDelete && (
                  <span className="syl-actions-group">
                    <button
                      type="button"
                      className="button secondary syl-danger"
                      disabled={disabled}
                      onClick={() => void handleDelete()}
                    >
                      {t('syl.confirmDelete')}
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      disabled={disabled}
                      onClick={() => setConfirmDelete(false)}
                    >
                      {t('syl.cancel')}
                    </button>
                  </span>
                )}
              </div>
              {phone && saveActions}
            </div>
          </section>

          {/* The bar stays in view while there are unsaved changes. */}
          {!phone && (
            <div className={`syl-save-bar ${dirty ? 'is-sticky' : ''}`} data-testid="syllabus-save-bar">
              {saveActions}
            </div>
          )}
        </>
      )}
    </div>
  );
}
