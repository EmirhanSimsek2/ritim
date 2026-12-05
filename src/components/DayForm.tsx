import { Sun, Moon } from 'lucide-react';
import type { Day } from '../lib/model';
import { useT } from '../i18n/index.ts';
import SleepFields from '../SleepFields';
import { Field, Score } from './FormFields';

export default function DayForm({
  day,
  date,
  saving,
  submit,
}: {
  day: Day;
  date: string;
  saving: boolean;
  submit: (form: HTMLFormElement) => void;
}) {
  const t = useT();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(e.currentTarget);
      }}
    >
      <p className="helper">{t('dayForm.helper')}</p>
      <h3>
        <Sun size={18} />
        {t('dayForm.morning')}
      </h3>
      <div className="form-grid">
        <Score name="amEnergy" label={t('dayForm.energy')} value={day.amEnergy} />
        <Score name="amMood" label={t('dayForm.mood')} value={day.amMood} />
      </div>
      <h3>
        <Moon size={18} />
        {t('dayForm.evening')}
      </h3>
      <div className="form-grid">
        <Score name="pmEnergy" label={t('dayForm.energy')} value={day.pmEnergy} />
        <Score name="pmMood" label={t('dayForm.mood')} value={day.pmMood} />
      </div>
      <h3>
        <Moon size={18} />
        {t('dayForm.sleep')}
      </h3>
      <SleepFields day={day} wakeDate={date} />
      <Field label={t('dayForm.notes')}>
        <textarea
          name="notes"
          defaultValue={day.notes}
          maxLength={2000}
          rows={3}
          placeholder={t('dayForm.notesPlaceholder')}
        />
      </Field>
      <button className="button primary full" disabled={saving}>
        {t('dayForm.save')}
      </button>
    </form>
  );
}
