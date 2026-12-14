import { Suspense, lazy, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { GraduationCap, Plus, RefreshCw } from 'lucide-react';
import { LocalText, useT } from '../i18n/index.ts';
import { fetchJson } from '../lib/api';
import {
  blankGradeCourse,
  gradebookSchema,
  matchCanvasCourse,
  computeCourse,
  newGradeId,
  type CanvasGradesPayload,
  type Gradebook,
  type GradeCourse,
} from '../lib/grades';
import type { TrackerState } from '../lib/model';
import type { Syllabi } from '../lib/syllabus-schema';
import GradeCourseCard from './GradeCourseCard';
import GradeCourseEditor from './GradeCourseEditor';
import { getSyllabusDrafts, subscribeSyllabusDrafts } from './syllabus-drafts';
import '../grades.css';

const SyllabusPanel = lazy(() => import('./SyllabusPanel'));
const syllabusDraftsExist = () => getSyllabusDrafts().size > 0;

type Props = {
  state: TrackerState;
  readOnly?: boolean;
  demo?: boolean;
  onSave: (book: Gradebook, message: string) => Promise<boolean>;
  onSaveSyllabi?: (syllabi: Syllabi, message: string) => Promise<boolean>;
};

type CanvasState =
  | { status: 'loading' }
  | { status: 'demo' }
  | { status: 'error'; error: string }
  | { status: 'ready'; data: CanvasGradesPayload };

/** Grades tab: per-course weighted average over the graded part, Canvas items (read-only) + manual items. */
export default function GradesView({ state, readOnly = false, demo = false, onSave, onSaveSyllabi }: Props) {
  const t = useT();
  const [view, setView] = useState<'grades' | 'syllabus'>('grades');
  const hasSyllabusDrafts = useSyncExternalStore(subscribeSyllabusDrafts, syllabusDraftsExist, syllabusDraftsExist);
  const book: Gradebook = state.gradebook ?? { courses: [] };
  const [canvas, setCanvas] = useState<CanvasState>(demo ? { status: 'demo' } : { status: 'loading' });
  const [adding, setAdding] = useState<GradeCourse | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const disabled = readOnly || busy;

  const loadCanvas = useCallback(async () => {
    if (demo) return;
    setCanvas({ status: 'loading' });
    try {
      const { response, data } = await fetchJson<CanvasGradesPayload>(
        '/api/canvas/grades',
        { credentials: 'same-origin' },
        t('grades.canvasError', { error: '' }).trim(),
        30_000,
      );
      if (!response.ok) throw Error(data.error ?? String(response.status));
      setCanvas({ status: 'ready', data });
    } catch (cause) {
      setCanvas({ status: 'error', error: cause instanceof Error ? cause.message : String(cause) });
    }
  }, [demo, t]);

  useEffect(() => {
    void loadCanvas();
  }, [loadCanvas]);

  const canvasCourses = canvas.status === 'ready' ? canvas.data.courses : [];
  const results = useMemo(
    () => book.courses.map((course) => ({ course, result: computeCourse(course, matchCanvasCourse(course, canvasCourses)) })),
    [book.courses, canvasCourses],
  );

  async function commit(next: Gradebook, message: string) {
    const parsed = gradebookSchema.safeParse(next);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t('grades.errInvalid'));
      return false;
    }
    setBusy(true);
    setError('');
    try {
      return await onSave(parsed.data, message);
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

  return (
    <div className="grades" data-testid="grades-view">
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
                disabled={canvas.status === 'loading'}
                onClick={() => void loadCanvas()}
              >
                <RefreshCw size={15} className={canvas.status === 'loading' ? 'spin' : undefined} /> {t('grades.refresh')}
              </button>
            )}
            {!adding && (
              <button type="button" className="button secondary" disabled={disabled} onClick={() => setAdding(blankGradeCourse(newGradeId()))}>
                <Plus size={15} /> {t('grades.addCourse')}
              </button>
            )}
          </span>
        </div>
        <p className="grades-canvas-status" role="status" data-canvas={canvas.status}>
          {canvas.status === 'loading' && t('grades.canvasLoading')}
          {canvas.status === 'demo' && t('grades.canvasDemo')}
          {canvas.status === 'error' && t('grades.canvasError', { error: canvas.error })}
          {canvas.status === 'ready' &&
            (!canvas.data.configured
              ? t('grades.canvasOff')
              : canvas.data.error
                ? t('grades.canvasError', { error: canvas.data.error })
                : canvas.data.partial || canvas.data.errors.length > 0
                  ? t('grades.canvasPartial')
                  : t('grades.canvasOk', { count: canvas.data.courses.length }))}
        </p>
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

      {results.map(({ course, result }) => (
        <GradeCourseCard
          key={course.id}
          course={course}
          result={result}
          canvasCourses={canvasCourses}
          disabled={disabled}
          onSave={saveCourse}
          onDelete={() => commit({ courses: book.courses.filter((c) => c.id !== course.id) }, t('grades.toastDeleted'))}
        />
      ))}
        </>
      )}
    </div>
  );
}
