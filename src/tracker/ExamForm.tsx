import { Field } from '../components/FormFields';
import { useT } from '../i18n/index.ts';
import { activeCourses, resolveCourses } from '../lib/academics';
import type { Exam, TrackerState } from '../lib/model';

/** Sınav / teslim ekleme-düzenleme formu; kaydetme ve silme mantığı Tracker'dadır. */
export default function ExamForm({
  state,
  exam,
  draft,
  saving,
  submit,
  onDelete,
}: {
  state: TrackerState;
  /** Düzenlenen sınav (yoksa yeni kayıt). */
  exam?: Exam;
  /** Mail önerisinden gelen ön doldurma. */
  draft?: Partial<Exam>;
  saving: boolean;
  submit: (form: HTMLFormElement) => void;
  onDelete: (exam: Exam) => void;
}) {
  const t = useT();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(e.currentTarget);
      }}
    >
      <Field label={t('trk.examCourse')}>
        <select
          name="course"
          defaultValue={exam?.course ?? draft?.course ?? activeCourses(state)[0]?.id ?? 'de'}
        >
          {resolveCourses(state).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('trk.examName')}>
        <input
          required
          name="label"
          defaultValue={exam?.label ?? draft?.label ?? ''}
          maxLength={200}
          placeholder={t('trk.examNamePlaceholder')}
        />
      </Field>
      <div className="form-grid">
        <Field label={t('trk.examStart')}>
          <input
            name="start"
            type="date"
            defaultValue={exam?.start ?? draft?.start ?? ''}
          />
        </Field>
        <Field label={t('trk.examEnd')}>
          <input
            name="end"
            type="date"
            defaultValue={exam?.end ?? draft?.end ?? ''}
          />
        </Field>
      </div>
      <p className="helper">{t('trk.examHelp')}</p>
      <Field label={t('trk.examNote')}>
        <textarea
          name="note"
          rows={3}
          maxLength={2000}
          defaultValue={exam?.note ?? draft?.note ?? ''}
        />
      </Field>
      <button className="button primary full" disabled={saving}>
        {t('trk.examSave')}
      </button>
      {exam && (
        <button
          type="button"
          className="text-button danger"
          disabled={saving}
          onClick={() => onDelete(exam)}
        >
          {t('trk.examDelete')}
        </button>
      )}
    </form>
  );
}
