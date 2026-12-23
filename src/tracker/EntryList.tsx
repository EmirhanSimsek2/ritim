import { useEffect, useId, useRef, useState } from 'react';
import { Activity, BookOpen, ChevronRight, Pencil, Trash2 } from 'lucide-react';
import Empty from '../components/Empty';
import { course, localizedSubject } from '../lib/display';
import type { Entry } from '../lib/model';
import { LEARNING_KEYS } from '../lib/study';
import { useTrackerFormat, type ResolvedCourses } from './shared';

const COLLAPSED_ROWS = 3;

/**
 * Günüm › seçili günün kayıtları (en yenisi üstte), düzenle / sil eylemleriyle.
 * `collapsed` (phones, narrow tablets): only the newest three until "Show all" (the parent resets it with a per-day `key`), and
 * the whole row opens the edit form, which also has "Delete".
 */
export default function EntryList({
  entries,
  courses,
  saving,
  readOnly,
  collapsed = false,
  onEdit,
  onDelete,
}: {
  entries: Entry[];
  courses: ResolvedCourses;
  saving: boolean;
  readOnly: boolean;
  collapsed?: boolean;
  onEdit: (entry: Entry) => void;
  onDelete: (entry: Entry) => void;
}) {
  const { t, dur } = useTrackerFormat();
  const [showAll, setShowAll] = useState(false);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const openedId = useRef<string | null>(null);
  const locked = saving || readOnly;
  // Rows are plain text while saving, so the button that opened the form is gone when the form closes and the
  // modal cannot give focus back to it. Focus the new button of the same record instead.
  useEffect(() => {
    if (!openedId.current || locked || document.querySelector('[role="dialog"]')) return;
    if (document.activeElement === document.body)
      [...(listRef.current?.querySelectorAll<HTMLElement>('button.entry-row') ?? [])]
        .find((row) => row.dataset.entryId === openedId.current)
        ?.focus();
    openedId.current = null;
  });
  const newestFirst = [...entries].reverse();
  const collapsible = collapsed && entries.length > COLLAPSED_ROWS;
  return entries.length ? (
    <div className="entry-list" id={listId} ref={listRef}>
      {(collapsible && !showAll ? newestFirst.slice(0, COLLAPSED_ROWS) : newestFirst).map((e) => {
        const content = (
          <>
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
          </>
        );
        if (collapsed)
          return locked ? (
            <div className="entry-row" key={e.id} data-entry-id={e.id}>
              {content}
            </div>
          ) : (
            <button
              type="button"
              className="entry-row"
              key={e.id}
              data-entry-id={e.id}
              onClick={() => {
                openedId.current = e.id;
                onEdit(e);
              }}
            >
              {content}
              <span className="sr-only">{t('today.edit')}</span>
              <ChevronRight className="entry-chevron" size={16} aria-hidden="true" />
            </button>
          );
        return (
          <div className="entry-row" key={e.id} data-entry-id={e.id}>
            {content}
            <div className="entry-actions">
              <button
                className="entry-action"
                disabled={locked}
                onClick={() => onEdit(e)}
              >
                <Pencil size={15} aria-hidden="true" />
                {t('today.edit')}
              </button>
              <button
                className="entry-action danger"
                disabled={locked}
                onClick={() => onDelete(e)}
              >
                <Trash2 size={15} aria-hidden="true" />
                {t('today.delete')}
              </button>
            </div>
          </div>
        );
      })}
      {collapsible && (
        <button
          type="button"
          className="text-button entry-list-toggle"
          aria-expanded={showAll}
          aria-controls={listId}
          onClick={() => setShowAll(!showAll)}
        >
          {showAll ? t('today.showFewer') : t('today.showAll', { count: entries.length })}
        </button>
      )}
    </div>
  ) : (
    <Empty>{t('today.empty')}</Empty>
  );
}
