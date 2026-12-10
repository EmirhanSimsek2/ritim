import { Field } from '../components/FormFields';
import { useT } from '../i18n/index.ts';

/** Faaliyet listesi düzenleme formu (satır başına bir faaliyet); doğrulama ve kayıt Tracker'dadır. */
export default function ActivitiesForm({
  activities,
  saving,
  submit,
}: {
  activities: string[];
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
      <Field
        label={t('trk.actLabel')}
        hint={t('trk.actHint')}
      >
        <textarea
          name="activities"
          rows={10}
          defaultValue={activities.join('\n')}
        />
      </Field>
      <button className="button primary full" disabled={saving}>
        {t('trk.actSave')}
      </button>
    </form>
  );
}
