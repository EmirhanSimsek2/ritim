import { useMemo, useState } from 'react';
import { ClipboardPaste, GraduationCap, Plus } from 'lucide-react';
import { LocalText, useT } from '../i18n/index.ts';
import {
  academicSchema,
  blankAcademic,
  blankAcademicCourse,
  computeTotals, dropCourse, undoDrop,
  courseIdFor,
  type Academic,
  type AcademicCourse,
} from '../lib/academic';
import type { TrackerState } from '../lib/model';
import AcademicSummaryCard from './AcademicSummaryCard';
import CurriculumTable from './CurriculumTable';
import PrereqPanel from './PrereqPanel';
import GpaSimulator from './GpaSimulator';
import AiNotesCard from './AiNotesCard';
import AcademicImport from './AcademicImport';
import AcademicCourseEditor from './AcademicCourseEditor';
import '../academic.css';

type Props = {
  state: TrackerState;
  readOnly?: boolean;
  demo?: boolean;
  onSave: (academic: Academic, message: string) => Promise<boolean>;
};

/** Academic status tab: official summary, curriculum per semester, prerequisites, GPA scenario and AI notes. */
export default function AcademicView({ state, readOnly = false, demo = false, onSave }: Props) {
  const t = useT();
  const academic: Academic = state.academic ?? blankAcademic();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [adding, setAdding] = useState<AcademicCourse | null>(null);
  const disabled = readOnly || busy;
  const totals = useMemo(() => computeTotals(academic.courses), [academic.courses]);

  async function commit(next: Academic, message: string) {
    const parsed = academicSchema.safeParse(next);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t('acad.errInvalid'));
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

  const saveCourse = (course: AcademicCourse) =>
    commit(
      {
        ...academic,
        courses: academic.courses.some((c) => c.id === course.id)
          ? academic.courses.map((c) => (c.id === course.id ? course : c))
          : [...academic.courses, course],
      },
      t('acad.toastCourseSaved'),
    );

  const deleteCourse = (id: string) => {
    const simulation = { ...academic.simulation };
    delete simulation[id];
    return commit({ ...academic, simulation, courses: academic.courses.filter((c) => c.id !== id) }, t('acad.toastCourseDeleted'));
  };

  async function seed() {
    const { curriculumCourses, CURRICULUM_SOURCE } = await import('../lib/academic-seed');
    const have = new Set(academic.courses.map((c) => c.code.toUpperCase()));
    const added = curriculumCourses().filter((c) => !have.has(c.code.toUpperCase()));
    await commit(
      {
        ...academic,
        summary: { ...academic.summary, source: academic.summary.source || CURRICULUM_SOURCE },
        courses: [...academic.courses, ...added],
      },
      t('acad.toastSeeded'),
    );
  }

  return (
    <div className="academic" data-testid="academic-view">
      <section className="card academic-head">
        <div className="card-heading">
          <div>
            <h2>
              <GraduationCap size={18} aria-hidden="true" /> {t('nav.academic')}
            </h2>
            <p>{t('acad.subtitle')}</p>
          </div>
          <span className="academic-head-actions">
            {!importing && (
              <button type="button" className="button secondary" disabled={disabled} onClick={() => setImporting(true)}>
                <ClipboardPaste size={15} /> {t('acad.import')}
              </button>
            )}
            {!adding && (
              <button
                type="button"
                className="button secondary"
                disabled={disabled}
                onClick={() => setAdding(blankAcademicCourse(courseIdFor('NEW', academic.courses.map((c) => c.id))))}
              >
                <Plus size={15} /> {t('acad.addCourse')}
              </button>
            )}
          </span>
        </div>
        {error && (
          <div className="error-banner" role="alert">
            <LocalText text={error} />
          </div>
        )}
        {academic.courses.length === 0 && (
          <div className="academic-empty">
            <p>{t('acad.empty')}</p>
            <p className="helper">{t('acad.seedHelp')}</p>
            <button type="button" className="button primary" disabled={disabled} onClick={() => void seed()}>
              <GraduationCap size={16} /> {t('acad.seed')}
            </button>
          </div>
        )}
      </section>

      {importing && (
        <AcademicImport
          academic={academic}
          disabled={disabled}
          onCancel={() => setImporting(false)}
          onApply={async (next) => {
            if (await commit(next, t('acad.toastImported'))) setImporting(false);
          }}
        />
      )}

      {adding && (
        <section className="card">
          <AcademicCourseEditor
            course={adding}
            isNew
            existingIds={academic.courses.map((c) => c.id)}
            disabled={disabled}
            onCancel={() => setAdding(null)}
            onSave={async (course) => {
              if (await saveCourse(course)) setAdding(null);
            }}
          />
        </section>
      )}

      <AcademicSummaryCard
        academic={academic}
        totals={totals}
        disabled={disabled}
        onSave={(summary) => commit({ ...academic, summary }, t('acad.toastSummarySaved'))}
      />

      {academic.courses.length > 0 && (
        <>
          <GpaSimulator
            academic={academic}
            gradebook={state.gradebook}
            demo={demo}
            disabled={disabled}
            onSave={(simulation) => commit({ ...academic, simulation }, t('acad.toastScenarioSaved'))}
          />
          <CurriculumTable
            academic={academic}
            disabled={disabled}
            onSave={saveCourse}
            onDelete={deleteCourse}
            onDrop={(id) => commit(dropCourse(academic, id), t('acad.toastDropped'))}
            onUndoDrop={(id) => commit(undoDrop(academic, id), t('acad.toastDropUndone'))}
          />
          <PrereqPanel courses={academic.courses} />
        </>
      )}

      <AiNotesCard notes={academic.aiNotes} disabled={disabled} onSave={(aiNotes) => commit({ ...academic, aiNotes }, t('acad.toastNotesSaved'))} />
    </div>
  );
}
