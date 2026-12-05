import { Trash2 } from 'lucide-react';
import type { Day } from '../lib/model';
import { useT } from '../i18n/index.ts';
import { Field } from './FormFields';

export default function ReadingForm({
  day,
  saving,
  submit,
  clearReading,
}: {
  day: Day;
  saving: boolean;
  submit: (form: HTMLFormElement) => void;
  clearReading: (form: HTMLFormElement) => void;
}) {
  const t = useT();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(e.currentTarget);
      }}
    >
      <div className="form-grid">
        <Field label={t('readingForm.book')}>
          <input
            name="book"
            defaultValue={day.book}
            maxLength={300}
            placeholder={t('readingForm.bookPlaceholder')}
          />
        </Field>
        <Field label={t('readingForm.pages')}>
          <input
            name="pages"
            type="number"
            min="0"
            max="10000"
            step="1"
            defaultValue={day.pages ?? ''}
            placeholder={t('readingForm.pagesPlaceholder')}
          />
        </Field>
      </div>
      <button
        type="button"
        className="text-button danger reading-delete"
        disabled={saving || !(day.pages !== null || day.book)}
        onClick={(e) => clearReading(e.currentTarget.form!)}
      >
        <Trash2 size={15} />
        {t('readingForm.delete')}
      </button>
      <p className="helper">{t('readingForm.deleteHelp')}</p>
      <button className="button primary full" disabled={saving}>
        {t('readingForm.save')}
      </button>
    </form>
  );
}
