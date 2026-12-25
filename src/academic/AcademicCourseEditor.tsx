import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { LocalText, useT } from '../i18n/index.ts';
import {
  LETTER_GRADES,
  academicCourseSchema,
  courseIdFor,
  normCode,
  type AcademicCourse,
  type CourseAttempt,
  type LetterGrade,
} from '../lib/academic';

type Props = {
  course: AcademicCourse;
  existingIds: string[];
  isNew?: boolean;
  disabled: boolean;
  onCancel: () => void;
  onSave: (course: AcademicCourse) => Promise<void>;
  onDelete?: () => Promise<void>;
};

const IN_PROGRESS = '';

/** Inline editor for one curriculum course: fields, attempt history (term + letter) and prerequisites. */
export default function AcademicCourseEditor({ course, existingIds, isNew = false, disabled, onCancel, onSave, onDelete }: Props) {
  const t = useT();
  const [attempts, setAttempts] = useState<CourseAttempt[]>(course.attempts);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function submit(form: HTMLFormElement) {
    const f = new FormData(form);
    const text = (name: string) => String(f.get(name) ?? '').trim();
    const numberOrNull = (name: string) => {
      const raw = text(name).replace(',', '.');
      return raw === '' ? null : Number(raw);
    };
    const code = normCode(text('code'));
    const yearRaw = text('year');
    const [year, season] = yearRaw ? (yearRaw.split('-') as [string, 'fall' | 'spring']) : [null, null];
    const next: AcademicCourse = {
      ...course,
      id: isNew ? courseIdFor(code || 'NEW', existingIds) : course.id,
      code,
      name: text('name'),
      required: text('required') !== 'S',
      credit: numberOrNull('credit'),
      ects: numberOrNull('ects'),
      year: year === null ? null : Number(year),
      season,
      takenAs: normCode(text('takenAs')),
      attempts: attempts.filter((a) => a.term.trim()).map((a) => ({
        term: a.term.trim(),
        grade: a.grade,
        ...(a.dropped && a.grade === 'F' ? { dropped: true } : {}),
      })),
      prereqs: [...new Set(text('prereqs').split(/[,\s]+/).map(normCode).filter(Boolean))],
      note: text('note').slice(0, 300),
    };
    const parsed = academicCourseSchema.safeParse(next);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t('acad.errInvalid'));
      return;
    }
    setError('');
    await onSave(parsed.data);
  }

  const updateAttempt = (i: number, patch: Partial<CourseAttempt>) =>
    setAttempts((list) => list.map((a, j) => (j === i ? { ...a, ...patch } : a)));

  return (
    <form
      className="academic-editor"
      data-testid="academic-course-editor"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(e.currentTarget);
      }}
    >
      <div className="academic-form">
        <label className="field">
          <span>{t('acad.colCode')}</span>
          <input name="code" required maxLength={20} defaultValue={course.code} placeholder="EE222" />
        </label>
        <label className="field academic-span-2">
          <span>{t('acad.colName')}</span>
          <input name="name" maxLength={120} defaultValue={course.name} />
        </label>
        <label className="field">
          <span>{t('acad.colType')}</span>
          <select name="required" defaultValue={course.required ? 'Z' : 'S'}>
            <option value="Z">{t('acad.typeRequired')}</option>
            <option value="S">{t('acad.typeElective')}</option>
          </select>
        </label>
        <label className="field">
          <span>{t('acad.colCredit')}</span>
          <input name="credit" type="number" inputMode="decimal" min={0} max={30} step="0.5" defaultValue={course.credit ?? ''} />
        </label>
        <label className="field">
          <span>{t('acad.colEcts')}</span>
          <input name="ects" type="number" inputMode="decimal" min={0} max={60} step="0.5" defaultValue={course.ects ?? ''} />
        </label>
        <label className="field">
          <span>{t('acad.fSemester')}</span>
          <select name="year" defaultValue={course.year && course.season ? `${course.year}-${course.season}` : ''}>
            <option value="">{t('acad.semesterOther')}</option>
            {[1, 2, 3, 4].flatMap((year) =>
              (['fall', 'spring'] as const).map((season) => (
                <option key={`${year}-${season}`} value={`${year}-${season}`}>
                  {t(season === 'fall' ? 'acad.semesterFall' : 'acad.semesterSpring', { year })}
                </option>
              )),
            )}
          </select>
        </label>
        <label className="field">
          <span>{t('acad.fTakenAs')}</span>
          <input name="takenAs" maxLength={20} defaultValue={course.takenAs} placeholder="GLB104" />
        </label>
        <label className="field academic-span-2">
          <span>{t('acad.fPrereqs')}</span>
          <input name="prereqs" maxLength={200} defaultValue={course.prereqs.join(', ')} placeholder="EE221, ENG102" />
        </label>
        <label className="field academic-span-2">
          <span>{t('acad.fNote')}</span>
          <input name="note" maxLength={300} defaultValue={course.note} />
        </label>
      </div>

      <fieldset className="academic-attempts">
        <legend>{t('acad.attempts')}</legend>
        <p className="helper">{t('acad.attemptsHelp')}</p>
        {attempts.map((a, i) => (
          <div className="academic-attempt" key={i}>
            <input
              aria-label={t('acad.fTerm')}
              value={a.term}
              maxLength={30}
              placeholder="26-27 Güz"
              onChange={(e) => updateAttempt(i, { term: e.target.value })}
            />
            <select
              aria-label={t('acad.colGrade')}
              value={a.grade ?? IN_PROGRESS}
              onChange={(e) => updateAttempt(i, { grade: e.target.value === IN_PROGRESS ? null : (e.target.value as LetterGrade) })}
            >
              <option value={IN_PROGRESS}>{t('acad.inProgress')}</option>
              {LETTER_GRADES.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="icon-button"
              aria-label={t('acad.removeAttempt')}
              onClick={() => setAttempts((list) => list.filter((_, j) => j !== i))}
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        {attempts.length < 10 && (
          <button type="button" className="text-button" onClick={() => setAttempts((list) => [...list, { term: '', grade: null }])}>
            <Plus size={14} /> {t('acad.addAttempt')}
          </button>
        )}
      </fieldset>

      {error && (
        <p className="academic-warn" role="alert">
          <LocalText text={error} />
        </p>
      )}
      <div className="academic-form-actions">
        {onDelete &&
          (confirmDelete ? (
            <button type="button" className="button secondary academic-danger" disabled={disabled} onClick={() => void onDelete()}>
              <Trash2 size={14} /> {t('acad.confirmDelete')}
            </button>
          ) : (
            <button type="button" className="text-button academic-danger" disabled={disabled} onClick={() => setConfirmDelete(true)}>
              <Trash2 size={14} /> {t('acad.deleteCourse')}
            </button>
          ))}
        <span className="academic-spacer" />
        <button type="button" className="button secondary" onClick={onCancel}>
          {t('quick.cancel')}
        </button>
        <button type="submit" className="button primary" disabled={disabled}>
          {t('quick.save')}
        </button>
      </div>
    </form>
  );
}
