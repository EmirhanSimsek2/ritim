import { useState } from 'react';
import { AlertTriangle, Pencil } from 'lucide-react';
import { useT, type MessageKey } from '../i18n/index.ts';
import { LETTER_SCALE, summaryMismatches, type Academic, type AcademicSummary, type GpaTotals } from '../lib/academic';
import { useFormatNumber } from './format';

type Props = {
  academic: Academic;
  totals: GpaTotals;
  disabled: boolean;
  onSave: (summary: AcademicSummary) => Promise<boolean>;
};

const FIELDS: { key: Exclude<keyof AcademicSummary, 'asOf' | 'source'>; label: MessageKey; max: number; step: string }[] = [
  { key: 'gpa', label: 'acad.fGpa', max: 4, step: '0.01' },
  { key: 'gpaEcts', label: 'acad.fGpaEcts', max: 400, step: '0.5' },
  { key: 'earnedCredits', label: 'acad.fEarnedCredits', max: 400, step: '0.5' },
  { key: 'totalCredits', label: 'acad.fTotalCredits', max: 400, step: '0.5' },
  { key: 'earnedEcts', label: 'acad.fEarnedEcts', max: 600, step: '0.5' },
  { key: 'totalEcts', label: 'acad.fTotalEcts', max: 600, step: '0.5' },
];

/** Official GPA / credit / ECTS summary (entered by hand or imported) with a check against the course table. */
export default function AcademicSummaryCard({ academic, totals, disabled, onSave }: Props) {
  const t = useT();
  const fmt = useFormatNumber();
  const s = academic.summary;
  const [editing, setEditing] = useState(false);
  const [formError, setFormError] = useState('');
  const mismatches = summaryMismatches(academic, totals);

  async function submit(form: HTMLFormElement) {
    const f = new FormData(form);
    const next: AcademicSummary = { ...s };
    for (const field of FIELDS) {
      const raw = String(f.get(field.key) ?? '').trim().replace(',', '.');
      const value = raw === '' ? null : Number(raw);
      if (value !== null && (!Number.isFinite(value) || value < 0 || value > field.max)) {
        setFormError(t('acad.errSummary'));
        return;
      }
      next[field.key] = value;
    }
    const asOf = String(f.get('asOf') ?? '').trim();
    next.asOf = asOf || null;
    next.source = String(f.get('source') ?? '').trim().slice(0, 120);
    setFormError('');
    if (await onSave(next)) setEditing(false);
  }

  return (
    <section className="card academic-summary" data-testid="academic-summary">
      <div className="card-heading">
        <div>
          <h2>{t('acad.summaryTitle')}</h2>
          <p>
            {s.asOf ? t('acad.asOf', { date: s.asOf }) : t('acad.summaryHelp')}
            {s.source && ` · ${s.source}`}
          </p>
        </div>
        {!editing && (
          <button type="button" className="button secondary" disabled={disabled} onClick={() => setEditing(true)}>
            <Pencil size={14} /> {t('acad.editSummary')}
          </button>
        )}
      </div>

      {editing ? (
        <form
          className="academic-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(e.currentTarget);
          }}
        >
          {FIELDS.map((field) => (
            <label key={field.key} className="field">
              <span>{t(field.label)}</span>
              <input name={field.key} type="number" inputMode="decimal" min={0} max={field.max} step={field.step} defaultValue={s[field.key] ?? ''} />
            </label>
          ))}
          <label className="field">
            <span>{t('acad.fAsOf')}</span>
            <input name="asOf" type="date" defaultValue={s.asOf ?? ''} />
          </label>
          <label className="field">
            <span>{t('acad.fSource')}</span>
            <input name="source" maxLength={120} defaultValue={s.source} />
          </label>
          {formError && <p className="academic-warn">{formError}</p>}
          <div className="academic-form-actions">
            <button type="button" className="button secondary" onClick={() => setEditing(false)}>
              {t('quick.cancel')}
            </button>
            <button type="submit" className="button primary" disabled={disabled}>
              {t('quick.save')}
            </button>
          </div>
        </form>
      ) : (
        <div className="academic-stats">
          <div className="academic-stat" data-testid="academic-gpa">
            <small>{t('acad.gpa')}</small>
            <b>{fmt(s.gpa ?? totals.gpa, 2)}</b>
            <span>{t('acad.gpaBasis', { ects: fmt(s.gpaEcts ?? totals.gpaEcts) })}</span>
          </div>
          <div className="academic-stat">
            <small>{t('acad.credits')}</small>
            <b>
              {fmt(s.earnedCredits ?? totals.earnedCredits)} / {fmt(s.totalCredits ?? totals.totalCredits)}
            </b>
          </div>
          <div className="academic-stat">
            <small>{t('acad.ects')}</small>
            <b>
              {fmt(s.earnedEcts ?? totals.earnedEcts)} / {fmt(s.totalEcts ?? totals.totalEcts)}
            </b>
          </div>
        </div>
      )}

      {mismatches.length > 0 && (
        <div className="academic-mismatch" role="status" data-testid="academic-mismatch">
          <AlertTriangle size={15} aria-hidden="true" />
          <div>
            <p>{t('acad.mismatch')}</p>
            <ul>
              {mismatches.map((m) => (
                <li key={m.field}>
                  {t(FIELDS.find((f) => f.key === m.field)!.label)}:{' '}
                  {t('acad.mismatchRow', { entered: fmt(m.entered, m.field === 'gpa' ? 2 : 0), computed: fmt(m.computed, m.field === 'gpa' ? 2 : 0) })}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <details className="academic-scale">
        <summary>{t('acad.scaleTitle')}</summary>
        <p className="helper">{t('acad.scaleHelp')}</p>
        <ul>
          {LETTER_SCALE.map((l) => (
            <li key={l.letter} data-confirmed={l.confirmed ? '1' : '0'}>
              <b>{l.letter}</b> {l.points === null ? t('acad.scaleExcluded') : fmt(l.points, 2)}
              {!l.confirmed && <span className="academic-badge warn">{t('acad.unconfirmed')}</span>}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
