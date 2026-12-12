import { useEffect, useState } from 'react';
import { Bot } from 'lucide-react';
import { useT } from '../i18n/index.ts';

const MAX = 4000;

/** Free-form notes for AI assistants (MCP get_ai_notes), e.g. why a course could not be taken. */
export default function AiNotesCard({ notes, disabled, onSave }: { notes: string; disabled: boolean; onSave: (notes: string) => Promise<boolean> }) {
  const t = useT();
  const [draft, setDraft] = useState(notes);
  useEffect(() => setDraft(notes), [notes]);
  const dirty = draft !== notes;
  return (
    <section className="card academic-notes" data-testid="academic-ai-notes">
      <div className="card-heading">
        <div>
          <h2>
            <Bot size={17} aria-hidden="true" /> {t('acad.notesTitle')}
          </h2>
          <p>{t('acad.notesHelp')}</p>
        </div>
      </div>
      <label className="field">
        <span className="sr-only">{t('acad.notesTitle')}</span>
        <textarea
          rows={6}
          maxLength={MAX}
          value={draft}
          placeholder={t('acad.notesPlaceholder')}
          onChange={(e) => setDraft(e.target.value)}
        />
        <small>{t('acad.notesCount', { count: draft.length, max: MAX })}</small>
      </label>
      <div className="academic-form-actions">
        <button type="button" className="button secondary" disabled={!dirty} onClick={() => setDraft(notes)}>
          {t('quick.cancel')}
        </button>
        <button type="button" className="button primary" disabled={disabled || !dirty} onClick={() => void onSave(draft)}>
          {t('quick.save')}
        </button>
      </div>
    </section>
  );
}
