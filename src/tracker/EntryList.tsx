import { Activity, BookOpen, Pencil, Trash2 } from 'lucide-react';
import Empty from '../components/Empty';
import { course, localizedSubject } from '../lib/display';
import type { Entry } from '../lib/model';
import { LEARNING_KEYS } from '../lib/study';
import { useTrackerFormat, type ResolvedCourses } from './shared';

/** Günüm › seçili günün kayıtları (en yenisi üstte), düzenle / sil eylemleriyle. */
export default function EntryList({
  entries,
  courses,
  saving,
  readOnly,
  onEdit,
  onDelete,
}: {
  entries: Entry[];
  courses: ResolvedCourses;
  saving: boolean;
  readOnly: boolean;
  onEdit: (entry: Entry) => void;
  onDelete: (entry: Entry) => void;
}) {
  const { t, dur } = useTrackerFormat();
  return entries.length ? (
    <div className="entry-list">
      {[...entries].reverse().map((e) => (
        <div className="entry-row" key={e.id} data-entry-id={e.id}>
          <span
            className="entry-icon"
            style={{
              background:
                e.kind === 'study'
                  ? (course(e.subject, courses)?.color ?? '#389789') + '19'
                  : '#f2ece3',
              color:
                e.kind === 'study' ? course(e.subject, courses)?.color : '#997b54',
            }}
          >
            {e.kind === 'study' ? (
              <BookOpen size={18} />
            ) : (
              <Activity size={18} />
            )}
          </span>
          <div className="entry-description">
            <strong>{localizedSubject(e, t, courses)}</strong>
            <span>{e.topic || e.method || t('today.activityEntry')}</span>
            {e.result && <small>{e.result}</small>}
            <div className="tags">
              {e.focus !== null && <span>{t('today.focusTag', { value: e.focus })}</span>}
              {e.learning && (
                <span>
                  {LEARNING_KEYS[e.learning]
                    ? t(LEARNING_KEYS[e.learning])
                    : e.learning}
                </span>
              )}
              {e.attempted !== null && e.correct !== null && (
                <span>
                  {t('today.unaided', { correct: e.correct, attempted: e.attempted })}
                </span>
              )}
            </div>
          </div>
          <strong
            className="entry-time"
            style={{ maxWidth: 90, whiteSpace: 'normal', textAlign: 'right' }}
          >
            {e.seconds === null ? t('today.noDuration') : dur(e.seconds)}
          </strong>
          <div className="entry-actions">
            <button
              className="entry-action"
              disabled={saving || readOnly}
              onClick={() => onEdit(e)}
            >
              <Pencil size={15} aria-hidden="true" />
              {t('today.edit')}
            </button>
            <button
              className="entry-action danger"
              disabled={saving || readOnly}
              onClick={() => onDelete(e)}
            >
              <Trash2 size={15} aria-hidden="true" />
              {t('today.delete')}
            </button>
          </div>
        </div>
      ))}
    </div>
  ) : (
    <Empty>{t('today.empty')}</Empty>
  );
}
