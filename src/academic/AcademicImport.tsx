import { useState } from 'react';
import { ClipboardPaste, ShieldCheck } from 'lucide-react';
import { useT } from '../i18n/index.ts';
import type { Academic, CourseAttempt } from '../lib/academic';
import type { MergeResult, ParseResult } from '../lib/academic-parse';
import { useFormatNumber } from './format';

type Props = {
  academic: Academic;
  disabled: boolean;
  onCancel: () => void;
  onApply: (next: Academic) => Promise<void>;
};

type Preview = { parsed: ParseResult; merge: MergeResult; addUnmatched: boolean };

const attemptsText = (list: CourseAttempt[], inProgress: string) =>
  list.length ? list.map((a) => `${a.term} ${a.grade ?? inProgress}`).join(' · ') : '—';

/**
 * Paste importer: transcript / curriculum-form text → preview of the changes → apply. The pasted text lives only
 * in this component's state and is cleared on apply or cancel; personal identity lines are dropped by the parser.
 */
export default function AcademicImport({ academic, disabled, onCancel, onApply }: Props) {
  const t = useT();
  const num = useFormatNumber();
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');

  async function analyse(addUnmatched = true) {
    const [{ parseAcademicText, mergeParsed }, { curriculumCourses }] = await Promise.all([
      import('../lib/academic-parse'),
      import('../lib/academic-seed'),
    ]);
    const known = [...academic.courses.flatMap((c) => [c.code, c.takenAs].filter(Boolean)), ...curriculumCourses().map((c) => c.code)];
    const parsed = parseAcademicText(text, known);
    if (parsed.courses.length === 0 && Object.keys(parsed.summary).length === 0) {
      setError(t('acad.importNothing'));
      setPreview(null);
      return;
    }
    setError('');
    setPreview({ parsed, merge: mergeParsed(academic, parsed, addUnmatched), addUnmatched });
  }

  function close() {
    setText('');
    setPreview(null);
    onCancel();
  }

  const summary = preview?.parsed.summary;

  return (
    <section className="card academic-import" data-testid="academic-import">
      <div className="card-heading">
        <div>
          <h2>
            <ClipboardPaste size={17} aria-hidden="true" /> {t('acad.importTitle')}
          </h2>
          <p>{t('acad.importHelp')}</p>
        </div>
      </div>
      <p className="academic-privacy">
        <ShieldCheck size={14} aria-hidden="true" /> {t('acad.importPrivacy')}
      </p>
      {!preview ? (
        <>
          <label className="field">
            <span className="sr-only">{t('acad.importTitle')}</span>
            <textarea
              rows={10}
              value={text}
              maxLength={60000}
              placeholder={t('acad.importPlaceholder')}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          {error && <p className="academic-warn">{error}</p>}
          <div className="academic-form-actions">
            <button type="button" className="button secondary" onClick={close}>
              {t('quick.cancel')}
            </button>
            <button type="button" className="button primary" disabled={!text.trim()} onClick={() => void analyse()}>
              {t('acad.importAnalyse')}
            </button>
          </div>
        </>
      ) : (
        <div data-testid="academic-import-preview">
          <p className="helper">
            {t('acad.importStats', {
              courses: preview.parsed.courses.length,
              changes: preview.merge.changes.length,
              prep: preview.parsed.droppedPrep,
              personal: preview.parsed.droppedPersonal,
            })}
          </p>
          {summary && Object.keys(summary).length > 0 && (
            <p className="academic-import-summary">
              {t('acad.importSummary', {
                gpa: num(summary.gpa ?? null, 2),
                ects: num(summary.gpaEcts ?? null, 0),
                credits: `${num(summary.earnedCredits ?? null, 0)} / ${num(summary.totalCredits ?? null, 0)}`,
                ectsRatio: `${num(summary.earnedEcts ?? null, 0)} / ${num(summary.totalEcts ?? null, 0)}`,
              })}
            </p>
          )}
          {preview.merge.changes.length > 0 ? (
            <div className="table-scroll">
              <table className="academic-table">
                <thead>
                  <tr>
                    <th scope="col">{t('acad.colCode')}</th>
                    <th scope="col">{t('acad.importChange')}</th>
                    <th scope="col">{t('acad.importBefore')}</th>
                    <th scope="col">{t('acad.importAfter')}</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.merge.changes.map((c) => (
                    <tr key={c.code} data-kind={c.kind}>
                      <th scope="row">
                        {c.code}
                        {c.takenAs && <small className="academic-taken">{t('acad.takenAs', { code: c.takenAs })}</small>}
                      </th>
                      <td>{c.kind === 'add' ? t('acad.importAdd') : t('acad.importUpdate')}</td>
                      <td>{attemptsText(c.attempts.before, t('acad.inProgress'))}</td>
                      <td>{attemptsText(c.attempts.after, t('acad.inProgress'))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="helper">{t('acad.importNoChanges')}</p>
          )}
          <label className="academic-check">
            <input type="checkbox" checked={preview.addUnmatched} onChange={(e) => void analyse(e.target.checked)} />
            {t('acad.importAddUnmatched')}
          </label>
          <div className="academic-form-actions">
            <button type="button" className="button secondary" onClick={() => setPreview(null)}>
              {t('acad.importBack')}
            </button>
            <button type="button" className="button secondary" onClick={close}>
              {t('quick.cancel')}
            </button>
            <button
              type="button"
              className="button primary"
              disabled={disabled}
              onClick={async () => {
                await onApply(preview.merge.next);
                setText('');
              }}
            >
              {t('acad.importApply')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
