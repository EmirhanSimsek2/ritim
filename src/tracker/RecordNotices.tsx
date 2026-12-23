import { Check, X } from 'lucide-react';
import { localizedSubject } from '../lib/display';
import { formatDate, type Entry } from '../lib/model';
import { useTrackerFormat, type ResolvedCourses } from './shared';
import type { UndoableItem } from './types';

export type DeletedEntry = { entry: Entry; index: number };

/** Sağ alttaki bildirimler: silinen kayıtlar (geri al) ve kısa kayıt mesajı (toast). */
export default function RecordNotices({
  deletedEntries,
  toast,
  courses,
  saving,
  readOnly,
  onUndo,
  onDismiss,
  undoable = [],
  onUndoItem,
  onDismissItem,
}: {
  deletedEntries: DeletedEntry[];
  toast: string;
  courses: ResolvedCourses;
  saving: boolean;
  readOnly: boolean;
  onUndo: (item: DeletedEntry) => void;
  onDismiss: (entryId: string) => void;
  /** Deletes outside the record list: grade, calendar event, schedule slot. */
  undoable?: UndoableItem[];
  onUndoItem?: (item: UndoableItem) => void;
  onDismissItem?: (id: number) => void;
}) {
  const { t, intl } = useTrackerFormat();
  return (
    <div className="record-notices" aria-label={t('notice.region')}>
      {deletedEntries.map((item) => (
        <div className="record-notice" key={item.entry.id} role="status">
          <Check size={17} aria-hidden="true" />
          <div>
            <strong>{t('notice.deleted')}</strong>
            <small>
              {formatDate(item.entry.date, false, intl)} · {localizedSubject(item.entry, t, courses)}
              {item.entry.topic ? ' · ' + item.entry.topic : ''}
            </small>
          </div>
          <button
            type="button"
            disabled={saving || readOnly}
            onClick={() => onUndo(item)}
          >
            {t('notice.undo')}
          </button>
          <button
            type="button"
            className="notice-close"
            aria-label={t('notice.closeDeleted')}
            disabled={saving}
            onClick={() => onDismiss(item.entry.id)}
          >
            <X size={17} />
          </button>
        </div>
      ))}
      {undoable.map((item) => (
        <div className="record-notice" key={item.id} role="status">
          <Check size={17} aria-hidden="true" />
          <div>
            <strong>{item.message}</strong>
          </div>
          <button type="button" disabled={saving || readOnly} onClick={() => onUndoItem?.(item)}>
            {t('notice.undo')}
          </button>
          <button
            type="button"
            className="notice-close"
            aria-label={t('notice.closeDeleted')}
            disabled={saving}
            onClick={() => onDismissItem?.(item.id)}
          >
            <X size={17} />
          </button>
        </div>
      ))}
      {toast && (
        <div className="record-notice" role="status">
          <Check size={17} aria-hidden="true" />
          {toast}
        </div>
      )}
    </div>
  );
}
