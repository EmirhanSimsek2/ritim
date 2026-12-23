import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { GraduationCap, Plus, RefreshCw } from 'lucide-react';
import { INTL_LOCALES, LocalText, useLocale, useT } from '../i18n/index.ts';
import { fetchJson } from '../lib/api';
import {
  CANVAS_GRADES_REFRESH_MS,
  isCanvasGradesStale,
  peekCanvasGradesCache,
  readCanvasGradesCache,
  writeCanvasGradesCache,
} from '../lib/canvas-grades-cache';
import { formatSyncTime } from '../lib/state-cache';
import {
  blankGradeCourse,
  gradebookSchema,
  matchCanvasCourse,
  missingGradeCourses,
  computeCourse,
  newGradeId,
  syncCanvasIdsToCourses,
  type CanvasGradesPayload,
  type Gradebook,
  type GradeCourse,
} from '../lib/grades';
import { activeCourses, resolveCourses, type Course } from '../lib/academics';
import type { TrackerState } from '../lib/model';
import type { Syllabi } from '../lib/syllabus-schema';
import { usePhoneViewport } from '../lib/device';
import { restoreGradeCourse } from '../lib/undo-restore';
import type { GradesSection, UndoableNotice } from '../tracker/types';
import GradeCourseCard from './GradeCourseCard';
import GradeCourseEditor from './GradeCourseEditor';
import GradesSummary from './GradesSummary';
import { getSyllabusDrafts, subscribeSyllabusDrafts } from './syllabus-drafts';
import '../grades.css';

const SyllabusPanel = lazy(() => import('./SyllabusPanel'));
const syllabusDraftsExist = () => getSyllabusDrafts().size > 0;

type Props = {
  state: TrackerState;
  readOnly?: boolean;
  demo?: boolean;
  onSave: (book: Gradebook, message: string, syncedCourses?: Course[]) => Promise<boolean>;
  onSaveSyllabi?: (syllabi: Syllabi, message: string) => Promise<boolean>;
  /** Which half is open; owned by Tracker so the school hub row can open the syllabus. */
  section?: GradesSection;
  onSectionChange?: (section: GradesSection) => void;
  /** Shows "deleted" with an Undo button after a delete was saved. */
  onUndoable?: UndoableNotice;
};

type CanvasViewState = {
  data: CanvasGradesPayload | null;
  fetchedAt: number | null;
  refreshing: boolean;
  error: string;
};

/** Grades tab: per-course weighted average over the graded part, Canvas items (read-only) + manual items. */
export default function GradesView({
  state,
  readOnly = false,
  demo = false,
  onSave,
  onSaveSyllabi,
  section,
  onSectionChange,
  onUndoable,
}: Props) {
  const t = useT();
  const phone = usePhoneViewport();
  const { locale } = useLocale();
  const intl = INTL_LOCALES[locale];
  const [ownView, setOwnView] = useState<GradesSection>('grades');
  const view = section ?? ownView;
  const setView = (next: GradesSection) => {
    setOwnView(next);
    onSectionChange?.(next);
  };
  const hasSyllabusDrafts = useSyncExternalStore(subscribeSyllabusDrafts, syllabusDraftsExist, syllabusDraftsExist);
  const book: Gradebook = state.gradebook ?? { courses: [] };
  const [canvas, setCanvas] = useState<CanvasViewState>(() => {
    if (demo) return { data: null, fetchedAt: null, refreshing: false, error: '' };
    const cached = peekCanvasGradesCache();
    return {
      data: cached?.data ?? null,
      fetchedAt: cached?.fetchedAt ?? null,
      refreshing: !readOnly,
      error: '',
    };
  });
  const [adding, setAdding] = useState<GradeCourse | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const disabled = readOnly || busy;

  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const fetchedAtRef = useRef<number | null>(canvas.fetchedAt);
  fetchedAtRef.current = canvas.fetchedAt;
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadCanvas = useCallback(async () => {
    if (demo || inFlightRef.current) return;
    inFlightRef.current = true;
    setCanvas((prev) => ({ ...prev, refreshing: true, error: '' }));
    try {
      const { response, data } = await fetchJson<CanvasGradesPayload>(
        '/api/canvas/grades',
        { credentials: 'same-origin' },
        tRef.current('grades.canvasError', { error: '' }).trim(),
        30_000,
      );
      if (!response.ok) throw Error(data.error ?? String(response.status));
      if (!mountedRef.current) return;
      if (data.error) {
        // Keep previously cached courses visible (or server-returned fallback courses) if Canvas returned a top-level error.
        const fallbackAt = typeof data.fetchedAt === 'number' && data.fetchedAt > 0 ? data.fetchedAt : null;
        setCanvas((prev) => ({
          data: prev.data && prev.data.courses.length > 0 ? prev.data : data,
          fetchedAt: prev.fetchedAt ?? fallbackAt,
          refreshing: false,
          error: data.error ?? '',
        }));
        return;
      }
      const now = typeof data.fetchedAt === 'number' && data.fetchedAt > 0 ? data.fetchedAt : Date.now();
      void writeCanvasGradesCache(data, now);
      setCanvas({ data, fetchedAt: now, refreshing: false, error: '' });
    } catch (cause) {
      if (!mountedRef.current) return;
      const msg = cause instanceof Error ? cause.message : String(cause);
      setCanvas((prev) => ({ ...prev, refreshing: false, error: msg }));
    } finally {
      inFlightRef.current = false;
    }
  }, [demo]);

  // Hydrate from persistent IndexedDB cache (and server D1 snapshot on cold start), then refresh silently in the background.
  useEffect(() => {
    if (demo) return;
    let active = true;
    void readCanvasGradesCache().then(async (cached) => {
      if (!active) return;
      if (cached) {
        setCanvas((prev) =>
          prev.data && (prev.fetchedAt ?? 0) >= cached.fetchedAt
            ? prev
            : { ...prev, data: cached.data, fetchedAt: cached.fetchedAt },
        );
        return;
      }
      if (readOnly) return;
      try {
        const { response, data } = await fetchJson<CanvasGradesPayload>(
          '/api/canvas/grades?cached=1',
          { credentials: 'same-origin' },
          '',
          8_000,
        );
        if (!active || !response.ok || !data.fetchedAt || data.courses.length === 0) return;
        const ts = data.fetchedAt;
        void writeCanvasGradesCache(data, ts);
        setCanvas((prev) =>
          prev.data && (prev.fetchedAt ?? 0) >= ts
            ? prev
            : { ...prev, data, fetchedAt: ts },
        );
      } catch {
        // Live fetch below handles fresh data or errors.
      }
    });
    if (!readOnly) void loadCanvas();
    return () => {
      active = false;
    };
  }, [demo, readOnly, loadCanvas]);

  // Periodic background refresh while the tab stays open or becomes visible again after staleness.
  useEffect(() => {
    if (demo || readOnly) return;
    const refreshIfDue = () => {
      if (document.visibilityState === 'visible' && isCanvasGradesStale(fetchedAtRef.current)) {
        void loadCanvas();
      }
    };
    const id = window.setInterval(refreshIfDue, CANVAS_GRADES_REFRESH_MS);
    document.addEventListener('visibilitychange', refreshIfDue);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', refreshIfDue);
    };
  }, [demo, readOnly, loadCanvas]);

  const canvasCourses = canvas.data?.courses ?? [];
  const missingFromActive = useMemo(
    () => missingGradeCourses(activeCourses(state), book),
    [state, book],
  );
  const results = useMemo(
    () => book.courses.map((course) => ({ course, result: computeCourse(course, matchCanvasCourse(course, canvasCourses)) })),
    [book.courses, canvasCourses],
  );

  const canvasStatusCode = demo
    ? 'demo'
    : canvas.error
      ? 'error'
      : canvas.refreshing && !canvas.data
        ? 'loading'
        : canvas.data
          ? 'ready'
          : 'loading';

  const lastUpdated = canvas.fetchedAt ? formatSyncTime(canvas.fetchedAt, Date.now(), intl) : '';
  const canvasStatusText = useMemo(() => {
    if (demo) return t('grades.canvasDemo');
    if (canvas.error) {
      return lastUpdated
        ? t('grades.canvasErrorCached', { error: canvas.error, time: lastUpdated })
        : t('grades.canvasError', { error: canvas.error });
    }
    if (!canvas.data) return canvas.refreshing ? t('grades.canvasLoading') : '';
    if (!canvas.data.configured) return t('grades.canvasOff');
    if (canvas.refreshing) {
      return lastUpdated
        ? t('grades.canvasRefreshingCached', { count: canvas.data.courses.length, time: lastUpdated })
        : t('grades.canvasLoading');
    }
    if (canvas.data.partial || canvas.data.errors.length > 0) {
      return lastUpdated
        ? `${t('grades.canvasPartial')} · ${t('grades.canvasUpdatedAt', { time: lastUpdated })}`
        : t('grades.canvasPartial');
    }
    return lastUpdated
      ? t('grades.canvasOkUpdated', { count: canvas.data.courses.length, time: lastUpdated })
      : t('grades.canvasOk', { count: canvas.data.courses.length });
  }, [demo, canvas.error, canvas.data, canvas.refreshing, lastUpdated, t]);

  async function commit(next: Gradebook, message: string) {
    const parsed = gradebookSchema.safeParse(next);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t('grades.errInvalid'));
      return false;
    }
    setBusy(true);
    setError('');
    try {
      const syncedCourses = syncCanvasIdsToCourses(resolveCourses(state), parsed.data) ?? undefined;
      return await onSave(parsed.data, message, syncedCourses);
    } finally {
      setBusy(false);
    }
  }

  const saveCourse = (course: GradeCourse, message = t('grades.toastSaved')) =>
    commit({ courses: book.courses.some((c) => c.id === course.id) ? book.courses.map((c) => (c.id === course.id ? course : c)) : [...book.courses, course] }, message);

  async function seed() {
    const { syllabusGradebook } = await import('../lib/grades-seed');
    const seeded = syllabusGradebook().courses.filter((s) => !book.courses.some((c) => c.id === s.id));
    await commit({ courses: [...book.courses, ...seeded] }, t('grades.toastSeeded'));
  }

  async function syncActiveCourses() {
    if (missingFromActive.length === 0) return;
    await commit(
      { courses: [...book.courses, ...missingFromActive] },
      t('grades.toastSyncedCourses', { count: missingFromActive.length }),
    );
  }

  async function deleteCourse(course: GradeCourse) {
    const index = book.courses.findIndex((c) => c.id === course.id);
    const message = t('grades.toastDeleted');
    const ok = await commit({ courses: book.courses.filter((c) => c.id !== course.id) }, message);
    if (ok) onUndoable?.(message, (latest) => restoreGradeCourse(latest, course, index));
    return ok;
  }

  const courseCard = ({ course, result }: (typeof results)[number], embedded: boolean) => (
    <GradeCourseCard
      key={course.id}
      course={course}
      result={result}
      canvasCourses={canvasCourses}
      disabled={disabled}
      onSave={saveCourse}
      onDelete={() => deleteCourse(course)}
      onUndoable={onUndoable}
      embedded={embedded}
    />
  );

  return (
    <div className="grades" data-testid="grades-view">
      {/* From 721px up the school hub row switches between the two halves; CSS hides this switch there. */}
      <div className="grades-switch" role="group" aria-label={t('syl.switchAria')} data-testid="grades-switch">
        <button type="button" aria-pressed={view === 'grades'} onClick={() => setView('grades')}>
          {t('syl.tabGrades')}
        </button>
        <button type="button" aria-pressed={view === 'syllabus'} onClick={() => setView('syllabus')}>
          {t('syl.tabSyllabus')}
          {hasSyllabusDrafts && <span className="grades-switch-draft"> {t('syl.draftMark')}</span>}
        </button>
      </div>

      {view === 'syllabus' ? (
        <Suspense fallback={<p className="helper">{t('syl.loading')}</p>}>
          <SyllabusPanel
            state={state}
            readOnly={readOnly}
            onSave={onSaveSyllabi ?? (async () => false)}
            onOpenGrades={() => setView('grades')}
          />
        </Suspense>
      ) : (
        <>
          <section className="card grades-head">
        <div className="card-heading">
          <div>
            <h2>
              <GraduationCap size={18} aria-hidden="true" /> {t('nav.grades')}
            </h2>
            <p>{t('grades.subtitle')}</p>
          </div>
          <span className="grades-head-actions">
            {!demo && (
              <button
                type="button"
                className="button secondary"
                disabled={canvas.refreshing}
                onClick={() => void loadCanvas()}
              >
                <RefreshCw size={15} className={canvas.refreshing ? 'spin' : undefined} /> {t('grades.refresh')}
              </button>
            )}
            {!adding && book.courses.length > 0 && missingFromActive.length > 0 && (
              <button type="button" className="button secondary" disabled={disabled} onClick={() => void syncActiveCourses()}>
                <Plus size={15} /> {t('grades.syncCourses', { count: missingFromActive.length })}
              </button>
            )}
            {!adding && (
              <button type="button" className="button secondary" disabled={disabled} onClick={() => setAdding(blankGradeCourse(newGradeId()))}>
                <Plus size={15} /> {t('grades.addCourse')}
              </button>
            )}
          </span>
        </div>
        <p className="grades-canvas-status" role="status" data-canvas={canvasStatusCode}>
          {canvasStatusText}
        </p>
        {hasSyllabusDrafts && (
          <p className="grades-draft-note">
            {t('grades.syllabusDraft')}{' '}
            <button type="button" className="text-button" onClick={() => setView('syllabus')}>
              {t('grades.openSyllabus')}
            </button>
          </p>
        )}
        {error && (
          <div className="error-banner" role="alert">
            <LocalText text={error} />
          </div>
        )}
        {book.courses.length === 0 && !adding && (
          <div className="grades-empty">
            <p>{t('grades.empty')}</p>
            <p className="helper">{t('grades.seedHelp')}</p>
            <button type="button" className="button primary" disabled={disabled} onClick={() => void seed()}>
              <GraduationCap size={16} /> {t('grades.seed')}
            </button>
          </div>
        )}
      </section>

      {adding && (
        <section className="card">
          <GradeCourseEditor
            course={adding}
            canvasCourses={canvasCourses}
            disabled={disabled}
            onCancel={() => setAdding(null)}
            onSave={async (course) => {
              if (await saveCourse(course)) setAdding(null);
            }}
          />
        </section>
      )}

      {phone
        ? results.map((row) => courseCard(row, false))
        : results.length > 0 && <GradesSummary rows={results} details={(row) => courseCard(row, true)} />}
        </>
      )}
    </div>
  );
}
