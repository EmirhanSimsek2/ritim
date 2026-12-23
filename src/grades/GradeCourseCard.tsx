import { useState, type FormEvent } from 'react';
import { AlertTriangle, Check, Clock, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useLocale, useT, type MessageKey } from '../i18n/index.ts';
import {
  IGNORE,
  newGradeId,
  type CanvasGradeCourse,
  type CourseResult,
  type GradeCourse,
  type GradeItem,
  type RuleResult,
} from '../lib/grades';
import { restoreGradeItem } from '../lib/undo-restore';
import type { UndoableNotice } from '../tracker/types';
import GradeCourseEditor from './GradeCourseEditor';

type Props = {
  course: GradeCourse;
  result: CourseResult;
  canvasCourses: readonly CanvasGradeCourse[];
  disabled: boolean;
  onSave: (course: GradeCourse, message?: string) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  onUndoable?: UndoableNotice;
  /** Inside a row of the summary table: no card frame, name, average or rules, because the row shows them. */
  embedded?: boolean;
};

export const fmt = (n: number | null) => (n === null ? '—' : String(Math.round(n * 10) / 10));
const RULE_STATUS_KEYS: Record<RuleResult['status'], MessageKey> = {
  ok: 'grades.ruleOk',
  pending: 'grades.rulePending',
  fail: 'grades.ruleFail',
};

type ItemDraft = { id: string | null; componentId: string; label: string; score: string; max: string };

/** Pass rules as chips: met, waiting or not met. */
export function GradeRules({ course, result }: { course: GradeCourse; result: CourseResult }) {
  const t = useT();
  if (result.rules.length === 0) return null;
  return (
    <ul className="grade-rules">
      {result.rules.map((r, i) => (
        <li key={i} data-status={r.status}>
          {r.status === 'ok' ? <Check size={13} aria-hidden="true" /> : r.status === 'fail' ? <X size={13} aria-hidden="true" /> : <Clock size={13} aria-hidden="true" />}
          {r.rule.kind === 'overallMin'
            ? t('grades.ruleOverall', { min: r.rule.min })
            : t('grades.ruleComponent', { label: componentLabel(course, r.rule.componentId, t), min: r.rule.min })}{' '}
          · {t(RULE_STATUS_KEYS[r.status])}
          {r.value !== null && ` (${fmt(r.value)})`}
        </li>
      ))}
    </ul>
  );
}

const componentLabel = (course: GradeCourse, id: string | null, t: ReturnType<typeof useT>) =>
  course.components.find((c) => c.id === id)?.label ?? t('grades.unassigned');

export default function GradeCourseCard({
  course,
  result,
  canvasCourses,
  disabled,
  onSave,
  onDelete,
  onUndoable,
  embedded = false,
}: Props) {
  const t = useT();
  const { locale } = useLocale();
  const fmtPct = (n: number) => (locale === 'tr' ? `%${fmt(n)}` : `${fmt(n)}%`);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ItemDraft | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const compLabel = (id: string | null) => componentLabel(course, id, t);
  const Frame = embedded ? 'div' : 'section';
  const frameClass = embedded ? 'grade-course' : 'card grade-course';

  if (editing)
    return (
      <Frame className={frameClass} data-grade-course={course.id}>
        <GradeCourseEditor
          course={course}
          canvasCourses={canvasCourses}
          disabled={disabled}
          onCancel={() => setEditing(false)}
          onSave={async (next) => {
            if (await onSave(next)) setEditing(false);
          }}
        />
      </Frame>
    );

  async function removeItem(id: string) {
    const item = course.items.find((i) => i.id === id);
    if (!item) return;
    const message = t('grades.toastItemDeleted');
    if (await onSave({ ...course, items: course.items.filter((i) => i.id !== id) }, message))
      onUndoable?.(message, (latest) => restoreGradeItem(latest, course, item));
  }

  async function submitItem(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const score = draft.score.trim() === '' ? null : Number(draft.score.replace(',', '.'));
    const item: GradeItem = {
      id: draft.id ?? newGradeId(),
      componentId: draft.componentId,
      label: draft.label.trim(),
      score: score !== null && Number.isFinite(score) ? score : null,
      max: Number(draft.max.replace(',', '.')) || 100,
    };
    const items = draft.id ? course.items.map((i) => (i.id === draft.id ? item : i)) : [...course.items, item];
    if (await onSave({ ...course, items })) setDraft(null);
  }

  const startItem = (item?: GradeItem) =>
    setDraft(
      item
        ? { id: item.id, componentId: item.componentId, label: item.label, score: item.score === null ? '' : String(item.score), max: String(item.max) }
        : { id: null, componentId: course.components[0]?.id ?? '', label: '', score: '', max: '100' },
    );

  const needed = result.neededOnRest;
  const ruleFailed = result.rules.some((r) => r.status === 'fail');

  return (
    <Frame className={frameClass} data-grade-course={course.id} data-fail={ruleFailed ? '1' : '0'}>
      {!embedded && (
        <div className="grade-top">
          <div className="grade-name">
            <strong>{course.code}</strong>
            {course.name && <span>{course.name}</span>}
            {course.unconfirmed && (
              <span className="grade-badge warn">
                <AlertTriangle size={12} aria-hidden="true" /> {t('grades.unconfirmed')}
              </span>
            )}
          </div>
          <div className="grade-average" data-testid="grade-average">
            <small>{t('grades.average')}</small>
            <b>{result.average === null ? t('grades.noGrades') : fmt(result.average)}</b>
          </div>
        </div>
      )}

      <div className="grade-share">
        <progress max={Math.max(result.totalWeight, 1)} value={result.gradedWeight} aria-hidden="true" />
        <span>{t('grades.gradedShare', { graded: fmt(result.gradedWeight), total: fmt(result.totalWeight) })}</span>
      </div>
      {Math.abs(result.totalWeight - 100) > 0.01 && (
        <p className="grade-warn">{t('grades.weightWarn', { total: fmt(result.totalWeight) })}</p>
      )}

      {!embedded && <GradeRules course={course} result={result} />}
      {needed !== null && (
        <p className="grade-needed">
          {needed <= 0
            ? t('grades.neededSecured')
            : needed > 100
              ? t('grades.neededImpossible', { value: fmt(needed) })
              : t('grades.needed', { value: fmt(needed) })}
        </p>
      )}
      {course.note && <p className="helper grade-note">{course.note}</p>}

      <div className="table-scroll">
        <table className="grade-table">
          <thead>
            <tr>
              <th>{t('grades.colComponent')}</th>
              <th>{t('grades.colWeight')}</th>
              <th>{t('grades.colGraded')}</th>
              <th>{t('grades.colScore')}</th>
            </tr>
          </thead>
          <tbody>
            {result.components.map((c) => (
              <tr key={c.id}>
                <td>{c.label}</td>
                <td>{fmtPct(c.weight)}</td>
                <td>{c.count === null ? c.graded : `${c.graded}/${c.count}`}</td>
                <td>{fmt(c.pct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>{t('grades.items')}</h3>
      {result.entries.length === 0 && <p className="helper">{t('grades.noItems')}</p>}
      <ul className="grade-items">
        {result.entries.map((e) => (
          <li key={`${e.source}-${e.id}`} data-source={e.source} data-graded={e.pct === null ? '0' : '1'}>
            <span className="grade-item-name">
              <span className="grade-badge">{t(e.source === 'canvas' ? 'grades.canvasTag' : 'grades.manualTag')}</span>
              {e.label}
            </span>
            <span className="grade-item-score">
              {e.pct === null
                ? e.missing
                  ? t('grades.missing')
                  : e.submitted
                    ? t('grades.submitted')
                    : t('grades.ungraded')
                : `${fmt(e.score)} / ${fmt(e.max)}`}
            </span>
            {e.source === 'canvas' ? (
              <select
                className="grade-item-map"
                value={course.canvasMap[e.id] ?? e.componentId ?? ''}
                disabled={disabled}
                aria-label={t('grades.mapAria', { name: e.label })}
                onChange={(ev) => void onSave({ ...course, canvasMap: { ...course.canvasMap, [e.id]: ev.target.value } })}
              >
                {!e.componentId && !course.canvasMap[e.id] && <option value="">{t('grades.unassigned')}</option>}
                {course.components.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
                <option value={IGNORE}>{t('grades.ignore')}</option>
              </select>
            ) : (
              <span className="grade-item-tools">
                <small>{compLabel(e.componentId)}</small>
                <button
                  type="button"
                  className="icon-button"
                  disabled={disabled}
                  aria-label={t('grades.editItem')}
                  title={t('grades.editItem')}
                  onClick={() => startItem(course.items.find((i) => i.id === e.id))}
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  disabled={disabled}
                  aria-label={t('grades.removeItem')}
                  title={t('grades.removeItem')}
                  onClick={() => void removeItem(e.id)}
                >
                  <X size={14} />
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>

      {draft ? (
        <form className="grade-item-form" onSubmit={(e) => void submitItem(e)}>
          <label className="field">
            <span>{t('grades.fLabel')}</span>
            <input
              value={draft.label}
              required
              maxLength={100}
              placeholder={t('grades.fLabelPh')}
              onChange={(e) => setDraft({ ...draft, label: e.target.value })}
            />
          </label>
          <label className="field">
            <span>{t('grades.fComponent')}</span>
            <select value={draft.componentId} required onChange={(e) => setDraft({ ...draft, componentId: e.target.value })}>
              {course.components.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t('grades.fScore')}</span>
            <input
              inputMode="decimal"
              value={draft.score}
              placeholder={t('grades.fScorePh')}
              onChange={(e) => setDraft({ ...draft, score: e.target.value })}
            />
          </label>
          <label className="field">
            <span>{t('grades.fMax')}</span>
            <input inputMode="decimal" value={draft.max} required onChange={(e) => setDraft({ ...draft, max: e.target.value })} />
          </label>
          <div className="grade-form-actions">
            <button type="submit" className="button primary" disabled={disabled}>
              <Check size={15} /> {t('grades.save')}
            </button>
            <button type="button" className="button secondary" onClick={() => setDraft(null)}>
              {t('grades.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <div className="grade-actions">
          <button type="button" className="text-button" disabled={disabled || course.components.length === 0} onClick={() => startItem()}>
            <Plus size={15} /> {t('grades.addItem')}
          </button>
          <span>
            <button
              type="button"
              className="icon-button"
              disabled={disabled}
              aria-label={t('grades.edit')}
              title={t('grades.edit')}
              onClick={() => setEditing(true)}
            >
              <Pencil size={15} />
            </button>
            {confirmDelete ? (
              <>
                <button type="button" className="text-button grade-danger" disabled={disabled} onClick={() => void onDelete()}>
                  {t('grades.confirmDelete')}
                </button>
                <button type="button" className="text-button" onClick={() => setConfirmDelete(false)}>
                  {t('grades.cancel')}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="icon-button"
                disabled={disabled}
                aria-label={t('grades.delete')}
                title={t('grades.delete')}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 size={15} />
              </button>
            )}
          </span>
        </div>
      )}
      {course.source && <p className="grade-source">{t('grades.source', { source: course.source })}</p>}
    </Frame>
  );
}
