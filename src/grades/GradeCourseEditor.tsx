import { useState, type FormEvent } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { useLocale, useT, type MessageKey } from '../i18n/index.ts';
import {
  GRADE_KINDS,
  IGNORE,
  gradeCourseSchema,
  newGradeId,
  type CanvasGradeCourse,
  type GradeComponent,
  type GradeCourse,
  type GradeKind,
  type PassRule,
} from '../lib/grades';

type Props = {
  course: GradeCourse;
  canvasCourses: readonly CanvasGradeCourse[];
  disabled: boolean;
  onCancel: () => void;
  onSave: (course: GradeCourse) => Promise<void>;
};

const KIND_KEYS = Object.fromEntries(GRADE_KINDS.map((k) => [k, `grades.kind.${k}`])) as Record<GradeKind, MessageKey>;

type CompDraft = { id: string; label: string; kind: GradeKind; weight: string; count: string };

const num = (s: string) => Number(s.trim().replace(',', '.'));

/** Edit one course: code/name, Canvas link, components (weights), pass rules, reminder note. */
export default function GradeCourseEditor({ course, canvasCourses, disabled, onCancel, onSave }: Props) {
  const t = useT();
  const { locale } = useLocale();
  const componentRule = course.rules.find((r): r is Extract<PassRule, { kind: 'componentMin' }> => r.kind === 'componentMin');
  const overallRule = course.rules.find((r) => r.kind === 'overallMin');
  const [code, setCode] = useState(course.code === 'NEW' ? '' : course.code);
  const [name, setName] = useState(course.name);
  const [canvasId, setCanvasId] = useState(course.canvasCourseId === null ? '' : String(course.canvasCourseId));
  const [note, setNote] = useState(course.note);
  const [unconfirmed, setUnconfirmed] = useState(course.unconfirmed);
  const [comps, setComps] = useState<CompDraft[]>(
    course.components.map((c) => ({
      id: c.id,
      label: c.label,
      kind: c.kind,
      weight: String(c.weight),
      count: c.count === null ? '' : String(c.count),
    })),
  );
  const [ruleComp, setRuleComp] = useState(componentRule?.componentId ?? '');
  const [ruleMin, setRuleMin] = useState(componentRule ? String(componentRule.min) : '');
  const [overallMin, setOverallMin] = useState(overallRule ? String(overallRule.min) : '');
  const [error, setError] = useState('');

  const total = comps.reduce((s, c) => s + (Number.isFinite(num(c.weight)) ? num(c.weight) : 0), 0);
  const setComp = (i: number, patch: Partial<CompDraft>) => setComps(comps.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const components: GradeComponent[] = comps.map((c) => ({
      id: c.id,
      label: c.label.trim(),
      kind: c.kind,
      weight: num(c.weight),
      count: c.count.trim() === '' ? null : Math.round(num(c.count)),
    }));
    const ids = new Set(components.map((c) => c.id));
    const rules: PassRule[] = [];
    if (ruleComp && ids.has(ruleComp) && ruleMin.trim() !== '') rules.push({ kind: 'componentMin', componentId: ruleComp, min: num(ruleMin) });
    if (overallMin.trim() !== '') rules.push({ kind: 'overallMin', min: num(overallMin) });
    // Drop manual items and Canvas mappings that point at removed components (the user removed that component).
    const next: GradeCourse = {
      ...course,
      code: code.trim(),
      name: name.trim(),
      canvasCourseId: canvasId ? Number(canvasId) : null,
      components,
      items: course.items.filter((i) => ids.has(i.componentId)),
      canvasMap: Object.fromEntries(Object.entries(course.canvasMap).filter(([, v]) => v === IGNORE || ids.has(v))),
      rules,
      note: note.trim(),
      unconfirmed,
    };
    const parsed = gradeCourseSchema.safeParse(next);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t('grades.errInvalid'));
      return;
    }
    setError('');
    await onSave(parsed.data);
  }

  return (
    <form className="grade-editor" onSubmit={(e) => void submit(e)} data-testid="grade-editor">
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      <div className="form-grid">
        <label className="field">
          <span>{t('grades.fCode')}</span>
          <input value={code} required maxLength={20} onChange={(e) => setCode(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('grades.fName')}</span>
          <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      <label className="field">
        <span>{t('grades.fCanvas')}</span>
        <select value={canvasId} onChange={(e) => setCanvasId(e.target.value)}>
          <option value="">{t('grades.fCanvasAuto')}</option>
          {canvasCourses.map((c) => (
            <option key={c.id} value={String(c.id)}>
              {c.code ? `${c.code} · ${c.name}` : c.name}
            </option>
          ))}
          {course.canvasCourseId !== null && !canvasCourses.some((c) => c.id === course.canvasCourseId) && (
            <option value={String(course.canvasCourseId)}>#{course.canvasCourseId}</option>
          )}
        </select>
      </label>

      <fieldset className="grade-components">
        <legend>
          {t('grades.components')} · {locale === 'tr' ? `%${Math.round(total * 10) / 10}` : `${Math.round(total * 10) / 10}%`}
        </legend>
        {comps.map((c, i) => (
          <div className="grade-comp-row" key={c.id}>
            <label className="field">
              <span>{t('grades.fLabel')}</span>
              <input value={c.label} required maxLength={60} onChange={(e) => setComp(i, { label: e.target.value })} />
            </label>
            <label className="field">
              <span>{t('grades.fKind')}</span>
              <select value={c.kind} onChange={(e) => setComp(i, { kind: e.target.value as GradeKind })}>
                {GRADE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(KIND_KEYS[k])}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t('grades.fWeight')}</span>
              <input inputMode="decimal" value={c.weight} required onChange={(e) => setComp(i, { weight: e.target.value })} />
            </label>
            <label className="field">
              <span>{t('grades.fCount')}</span>
              <input
                inputMode="numeric"
                value={c.count}
                placeholder={t('grades.fCountPh')}
                onChange={(e) => setComp(i, { count: e.target.value })}
              />
            </label>
            <button
              type="button"
              className="icon-button"
              aria-label={t('grades.removeComponent')}
              title={t('grades.removeComponent')}
              onClick={() => setComps(comps.filter((_, j) => j !== i))}
            >
              <X size={15} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="text-button"
          disabled={comps.length >= 15}
          onClick={() => setComps([...comps, { id: `${course.id}-${newGradeId()}`, label: '', kind: 'other', weight: '', count: '' }])}
        >
          <Plus size={15} /> {t('grades.addComponent')}
        </button>
      </fieldset>

      <fieldset className="grade-components">
        <legend>{t('grades.rules')}</legend>
        <div className="form-grid">
          <label className="field">
            <span>{t('grades.fRuleComponent')}</span>
            <select value={ruleComp} onChange={(e) => setRuleComp(e.target.value)}>
              <option value="">{t('grades.none')}</option>
              {comps
                .filter((c) => c.label.trim())
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            <span>{t('grades.fRuleMin')}</span>
            <input inputMode="decimal" value={ruleMin} disabled={!ruleComp} onChange={(e) => setRuleMin(e.target.value)} />
          </label>
        </div>
        <label className="field">
          <span>{t('grades.fOverallMin')}</span>
          <input inputMode="decimal" value={overallMin} placeholder={t('grades.none')} onChange={(e) => setOverallMin(e.target.value)} />
        </label>
      </fieldset>

      <label className="field">
        <span>{t('grades.fNote')}</span>
        <textarea value={note} maxLength={300} rows={2} onChange={(e) => setNote(e.target.value)} />
      </label>
      <label className="grade-check">
        <input type="checkbox" checked={unconfirmed} onChange={(e) => setUnconfirmed(e.target.checked)} />
        <span>{t('grades.fUnconfirmed')}</span>
      </label>

      <div className="grade-form-actions">
        <button type="submit" className="button primary" disabled={disabled}>
          <Check size={15} /> {t('grades.save')}
        </button>
        <button type="button" className="button secondary" onClick={onCancel}>
          {t('grades.cancel')}
        </button>
      </div>
    </form>
  );
}
