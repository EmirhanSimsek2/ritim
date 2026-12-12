import { useMemo, useState } from 'react';
import { Calculator, RefreshCw } from 'lucide-react';
import { useT } from '../i18n/index.ts';
import { fetchJson } from '../lib/api';
import {
  SIMULATION_LETTERS,
  courseStatus,
  latestGraded,
  normCode,
  simulateGpa,
  type Academic,
  type LetterGrade,
} from '../lib/academic';
import { computeCourse, matchCanvasCourse, type CanvasGradeCourse, type CanvasGradesPayload, type Gradebook } from '../lib/grades';
import { useFormatNumber } from './format';

type Props = {
  academic: Academic;
  gradebook?: Gradebook;
  demo: boolean;
  disabled: boolean;
  onSave: (simulation: Academic['simulation']) => Promise<boolean>;
};

/**
 * GPA scenario for the courses being taken: pick an expected letter per course and see the new GANO. The Grades
 * tab's weighted average (graded part only) is shown as a hint; it is never turned into a letter automatically,
 * because letter cut-offs are set per instructor.
 */
export default function GpaSimulator({ academic, gradebook, demo, disabled, onSave }: Props) {
  const t = useT();
  const fmt = useFormatNumber();
  const [draft, setDraft] = useState<Record<string, LetterGrade>>(academic.simulation);
  const [canvas, setCanvas] = useState<CanvasGradeCourse[]>([]);
  const [canvasStatus, setCanvasStatus] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle');
  const taking = academic.courses.filter((c) => courseStatus(c) === 'taking' || draft[c.id]);
  const sim = useMemo(() => simulateGpa(academic, draft), [academic, draft]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(academic.simulation);

  const hints = useMemo(() => {
    const map = new Map<string, { average: number | null; graded: number; total: number }>();
    for (const course of gradebook?.courses ?? []) {
      const r = computeCourse(course, matchCanvasCourse(course, canvas));
      map.set(normCode(course.code), { average: r.average, graded: r.gradedWeight, total: r.totalWeight });
    }
    return map;
  }, [gradebook, canvas]);

  async function loadCanvas() {
    setCanvasStatus('loading');
    try {
      const { response, data } = await fetchJson<CanvasGradesPayload>('/api/canvas/grades', { credentials: 'same-origin' }, t('acad.hintError'), 30_000);
      if (!response.ok) throw Error(String(response.status));
      setCanvas(data.courses);
      setCanvasStatus('ok');
    } catch {
      setCanvasStatus('error');
    }
  }

  if (taking.length === 0) return null;
  const delta = sim.gpa !== null && sim.base !== null ? sim.gpa - sim.base : null;

  return (
    <section className="card academic-sim" data-testid="academic-sim">
      <div className="card-heading">
        <div>
          <h2>
            <Calculator size={17} aria-hidden="true" /> {t('acad.simTitle')}
          </h2>
          <p>{t('acad.simHelp')}</p>
        </div>
        {!demo && (gradebook?.courses.length ?? 0) > 0 && (
          <button type="button" className="button secondary" disabled={canvasStatus === 'loading'} onClick={() => void loadCanvas()}>
            <RefreshCw size={14} className={canvasStatus === 'loading' ? 'spin' : undefined} /> {t('acad.hintRefresh')}
          </button>
        )}
      </div>
      {canvasStatus === 'error' && <p className="academic-warn">{t('acad.hintError')}</p>}
      <ul className="academic-sim-list">
        {taking.map((c) => {
          const previous = latestGraded(c)?.grade ?? null;
          const hint = hints.get(normCode(c.code)) ?? (c.takenAs ? hints.get(normCode(c.takenAs)) : undefined);
          return (
            <li key={c.id} data-course={c.code}>
              <span className="academic-sim-name">
                <strong>{c.code}</strong> {c.name}
                <small>
                  {t('acad.simEcts', { ects: fmt(c.ects) })}
                  {previous && ` · ${t('acad.simReplaces', { grade: previous })}`}
                  {hint?.average != null &&
                    ` · ${t('acad.simHint', { avg: fmt(hint.average, 1), share: fmt(hint.total ? (hint.graded / hint.total) * 100 : 0) })}`}
                </small>
              </span>
              <select
                aria-label={t('acad.simLetterFor', { code: c.code })}
                value={draft[c.id] ?? ''}
                onChange={(e) => {
                  const next = { ...draft };
                  if (e.target.value) next[c.id] = e.target.value as LetterGrade;
                  else delete next[c.id];
                  setDraft(next);
                }}
              >
                <option value="">—</option>
                {SIMULATION_LETTERS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </li>
          );
        })}
      </ul>
      <div className="academic-sim-result" data-testid="academic-sim-result">
        <span>
          <small>{t('acad.simCurrent')}</small>
          <b>{fmt(sim.base, 2)}</b>
        </span>
        <span aria-hidden="true">→</span>
        <span>
          <small>{t('acad.simProjected')}</small>
          <b data-delta={delta === null ? '0' : delta > 0 ? '+' : delta < 0 ? '-' : '0'}>{sim.courses.length ? fmt(sim.gpa, 2) : '—'}</b>
        </span>
        <small className="academic-sim-basis">
          {sim.basis === 'official' ? t('acad.simBasisOfficial', { ects: fmt(sim.gpaEcts) }) : t('acad.simBasisTable', { ects: fmt(sim.gpaEcts) })}
        </small>
      </div>
      <div className="academic-form-actions">
        <button type="button" className="button secondary" disabled={!dirty} onClick={() => setDraft(academic.simulation)}>
          {t('acad.simReset')}
        </button>
        <button type="button" className="button primary" disabled={disabled || !dirty} onClick={() => void onSave(draft)}>
          {t('acad.simSave')}
        </button>
      </div>
    </section>
  );
}
