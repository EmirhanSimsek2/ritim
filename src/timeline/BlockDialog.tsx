import { useRef, useState } from 'react';
import { X, Trash2 } from 'lucide-react';
import { activeCourses } from '../lib/academics';
import { formatDate, today, type TrackerState } from '../lib/model';
import {
  blockCategoryForPlan,
  blockSchema,
  clock,
  planKind,
  toMinutes,
  type PlanKind,
  type TimeBlock,
} from '../lib/timeline';
import { INTL_LOCALES, useLocale, useT, LocalText } from '../i18n/index.ts';
import Field from './Field';
import { useDialogTrap } from '../components/useDialogTrap';

export type Draft = Partial<TimeBlock> & {
  lane: TimeBlock['lane'];
  start: number;
  end: number;
};

/** Add / edit form of one plan block. */
export default function BlockDialog({
  draft,
  date,
  state,
  saving,
  onClose,
  onSave,
  onDelete,
  errorMessage,
}: {
  draft: Draft;
  date: string;
  state: TrackerState;
  saving: boolean;
  onClose: () => void;
  onSave: (block: TimeBlock) => Promise<boolean>;
  onDelete?: () => Promise<void>;
  errorMessage: string;
}) {
  const t = useT();
  const { locale } = useLocale();
  const [error, setError] = useState('');
  const [flexible, setFlexible] = useState(draft.flexible ?? false);
  const [midnight, setMidnight] = useState(draft.end === 1440);
  const [kind, setKind] = useState<PlanKind>(() => planKind(draft.category));
  const [subject, setSubject] = useState(draft.subject ?? '');
  const location = draft.lane === 'location';
  const dialogRef = useRef<HTMLElement>(null);
  useDialogTrap({ active: true, dialogRef, onClose, disabled: saving });
  async function submit(form: HTMLFormElement) {
    setError('');
    if (!location && !subject.trim()) {
      setError(t(kind === 'study' ? 'plan.pickCourse' : 'plan.pickActivity'));
      return;
    }
    const values = new FormData(form);
    const start = flexible ? 0 : toMinutes(String(values.get('start')));
    const end = flexible
      ? Number(values.get('minutes'))
      : midnight
        ? 1440
        : toMinutes(String(values.get('end')));
    const parsed = blockSchema.safeParse({
      ...draft,
      id: draft.id ?? crypto.randomUUID(),
      title: values.get('title'),
      start,
      end,
      category: location
        ? 'other'
        : blockCategoryForPlan(kind, subject, draft.category, draft.subject ?? ''),
      status: values.get('status') ?? draft.status ?? 'planned',
      approximate: values.get('approximate') === 'on',
      notes: values.get('notes') ?? '',
      place: values.get('place') ?? '',
      priority: values.get('priority') === 'on',
      flexible: !location && flexible,
      subject: location ? '' : subject,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t('plan.checkTimes'));
      return;
    }
    if (date > today() && parsed.data.status !== 'planned') {
      setError(t('plan.futurePlanOnlyDialog'));
      return;
    }
    if (await onSave(parsed.data)) onClose();
  }
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="modal plan-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="block-dialog-title"
        data-block-dialog
      >
        <header>
          <div>
            <span className="little-label">
              {formatDate(date, true, INTL_LOCALES[locale])}
            </span>
            <h2 id="block-dialog-title">
              {draft.id
                ? t('plan.dialogEdit')
                : location
                  ? t('plan.dialogAddLocation')
                  : t('plan.dialogAdd')}
            </h2>
          </div>
          <button
            className="icon-button"
            aria-label={t('plan.closeDialog')}
            onClick={onClose}
            disabled={saving}
          >
            <X size={21} />
          </button>
        </header>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit(event.currentTarget);
          }}
        >
          {(error || errorMessage) && (
            <p className="error-banner" role="alert">
              <LocalText text={error || errorMessage} />
            </p>
          )}
          <Field
            label={location ? t('plan.locationName') : t('plan.whatToDo')}
          >
            <input
              name="title"
              required
              maxLength={100}
              defaultValue={draft.title ?? ''}
              placeholder={
                location
                  ? t('plan.locationPlaceholder')
                  : t('plan.titlePlaceholder')
              }
            />
          </Field>
          {!location && (
            <div className="form-grid">
              <Field label={t('plan.kind')}>
                <select
                  name="category"
                  value={kind}
                  onChange={(event) => {
                    const next = event.target.value as PlanKind;
                    setKind(next);
                    setSubject(
                      next === 'study'
                        ? draft.category === 'study'
                          ? (draft.subject ?? '')
                          : ''
                        : draft.category && draft.category !== 'study'
                          ? (draft.subject ?? '')
                          : '',
                    );
                  }}
                >
                  <option value="study">{t('plan.kindStudy')}</option>
                  <option value="activity">{t('plan.kindActivity')}</option>
                </select>
              </Field>
              <Field
                label={t(kind === 'study' ? 'plan.course' : 'plan.activity')}
              >
                <select
                  name="subject"
                  value={subject}
                  required
                  onChange={(event) => setSubject(event.target.value)}
                >
                  <option value="">
                    {t(
                      kind === 'study'
                        ? 'plan.selectCourse'
                        : 'plan.selectActivity',
                    )}
                  </option>
                  {kind === 'study'
                    ? activeCourses(state).map((item) => (
                        <option value={item.id} key={item.id}>
                          {item.name}
                        </option>
                      ))
                    : Array.from(
                        new Set([
                          ...state.activities,
                          ...(subject ? [subject] : []),
                        ]),
                      ).map((item) => <option key={item}>{item}</option>)}
                </select>
              </Field>
            </div>
          )}
          {!location && (
            <div className="segmented plan-schedule-mode">
              <button
                type="button"
                className={flexible ? 'selected' : ''}
                onClick={() => setFlexible(true)}
              >
                {t('plan.modeFlexible')}
              </button>
              <button
                type="button"
                className={!flexible ? 'selected' : ''}
                onClick={() => setFlexible(false)}
              >
                {t('plan.modeTimed')}
              </button>
            </div>
          )}
          {flexible && !location ? (
            <Field label={t('plan.minutesLabel')}>
              <input
                name="minutes"
                type="number"
                min="1"
                max="1440"
                step="1"
                required
                defaultValue={draft.end - draft.start}
              />
            </Field>
          ) : (
            <>
              <div className="form-grid">
                <Field label={t('plan.startLabel')}>
                  <input
                    name="start"
                    type="time"
                    required
                    defaultValue={clock(draft.start)}
                  />
                </Field>
                <Field label={t('plan.endLabel')}>
                  <input
                    name="end"
                    type="time"
                    required={!midnight}
                    disabled={midnight}
                    defaultValue={
                      draft.end === 1440 ? '00:00' : clock(draft.end)
                    }
                  />
                </Field>
              </div>
              <label className="timeline-check">
                <input
                  type="checkbox"
                  checked={midnight}
                  onChange={(event) => setMidnight(event.target.checked)}
                />
                {t('plan.endsMidnight')}
              </label>
            </>
          )}
          {!location && (
            <label className="timeline-check">
              <input
                name="priority"
                type="checkbox"
                defaultChecked={draft.priority ?? false}
              />
              {t('plan.priorityCheck')}
            </label>
          )}
          <details
            className="plan-extra"
            open={!!draft.place || !!draft.notes || draft.status === 'happened'}
          >
            <summary>{t('plan.moreDetails')}</summary>
            {!location && (
              <Field label={t('plan.placeOptional')}>
                <input
                  name="place"
                  maxLength={100}
                  defaultValue={draft.place ?? ''}
                  placeholder={t('plan.placePlaceholder')}
                />
              </Field>
            )}
            <Field label={t('plan.noteOptional')}>
              <textarea
                name="notes"
                rows={2}
                maxLength={1000}
                defaultValue={draft.notes ?? ''}
              />
            </Field>
            <Field label={t('plan.status')}>
              <select name="status" defaultValue={draft.status ?? 'planned'}>
                <option value="planned">{t('plan.statusPlanned')}</option>
                <option value="happened" disabled={date > today()}>
                  {t('plan.statusDone')}
                </option>
                {!location && (
                  <option value="missed" disabled={date > today()}>
                    {t('plan.statusMissed')}
                  </option>
                )}
                {!location && (
                  <option value="cancelled" disabled={date > today()}>
                    {t('plan.statusCancelled')}
                  </option>
                )}
              </select>
            </Field>
            {!flexible && (
              <label className="timeline-check">
                <input
                  name="approximate"
                  type="checkbox"
                  defaultChecked={draft.approximate ?? true}
                />
                {t('plan.approx')}
              </label>
            )}
          </details>
          <button className="button primary full" disabled={saving}>
            {saving ? t('plan.saving') : t('plan.saveTask')}
          </button>
          {onDelete && (
            <button
              type="button"
              className="text-button danger timeline-delete"
              disabled={saving}
              onClick={onDelete}
            >
              <Trash2 size={15} />
              {t('plan.deleteRecord')}
            </button>
          )}
        </form>
      </section>
    </div>
  );
}
