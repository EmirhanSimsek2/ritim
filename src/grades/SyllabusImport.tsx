import { useState } from 'react';
import { ClipboardPaste } from 'lucide-react';
import { useT } from '../i18n/index.ts';
import { parseSyllabusWeeks } from '../lib/syllabus-parse';
import type { ParsedSyllabusWeek, SyllabusWeek } from '../lib/syllabus';

type Props = {
  existingWeeks: readonly SyllabusWeek[];
  disabled: boolean;
  onCancel: () => void;
  onApply: (parsed: ParsedSyllabusWeek[]) => void;
};

/**
 * Paste importer for weekly syllabus topics: pasted text → preview table → apply.
 * The raw pasted text lives only in component state and is cleared on apply or cancel.
 */
export default function SyllabusImport({ existingWeeks, disabled, onCancel, onApply }: Props) {
  const t = useT();
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<ParsedSyllabusWeek[] | null>(null);
  const [error, setError] = useState('');

  const existingSet = new Set(existingWeeks.map((w) => w.week));

  function handlePreview() {
    const parsed = parseSyllabusWeeks(text);
    if (parsed.length === 0) {
      setError(t('syl.pasteNothing'));
      setPreview(null);
      return;
    }
    setError('');
    setPreview(parsed);
  }

  function close() {
    setText('');
    setPreview(null);
    setError('');
    onCancel();
  }

  return (
    <section className="card syl-import" data-testid="syllabus-import">
      <div className="card-heading">
        <div>
          <h3>
            <ClipboardPaste size={16} aria-hidden="true" /> {t('syl.pasteTitle')}
          </h3>
          <p>{t('syl.pasteHelp')}</p>
        </div>
      </div>

      {!preview ? (
        <>
          <label className="field">
            <span className="sr-only">{t('syl.pasteTitle')}</span>
            <textarea
              rows={7}
              value={text}
              maxLength={40_000}
              disabled={disabled}
              placeholder={t('syl.pastePlaceholder')}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          {error && <p className="syl-import-warn">{error}</p>}
          <div className="syl-actions-group">
            <button type="button" className="button secondary" onClick={close}>
              {t('syl.cancel')}
            </button>
            <button
              type="button"
              className="button primary"
              disabled={disabled || !text.trim()}
              onClick={handlePreview}
            >
              {t('syl.pastePreviewBtn')}
            </button>
          </div>
        </>
      ) : (
        <div data-testid="syllabus-import-preview">
          <p className="helper">{t('syl.pasteStats', { count: preview.length })}</p>
          <div className="syl-table-scroll">
            <table className="syl-import-table">
              <thead>
                <tr>
                  <th scope="col">{t('syl.pasteColWeek')}</th>
                  <th scope="col">{t('syl.pasteColPlanned')}</th>
                  <th scope="col">{t('syl.pasteColAction')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.map((item) => (
                  <tr key={item.week}>
                    <td>{t('syl.weekLabel', { week: item.week })}</td>
                    <td>{item.planned}</td>
                    <td>{existingSet.has(item.week) ? t('syl.pasteActionUpdate') : t('syl.pasteActionNew')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="syl-actions-group syl-import-actions">
            <button type="button" className="button secondary" onClick={() => setPreview(null)}>
              {t('syl.pasteBack')}
            </button>
            <button type="button" className="button secondary" onClick={close}>
              {t('syl.cancel')}
            </button>
            <button
              type="button"
              className="button primary"
              disabled={disabled}
              onClick={() => {
                onApply(preview);
                setText('');
                setPreview(null);
              }}
            >
              {t('syl.pasteApply')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
