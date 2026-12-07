import { useRef, useState, type KeyboardEvent } from 'react';
import { Archive, ArrowRight, Check, ExternalLink, Trash2, X } from 'lucide-react';
import type { Course, ProjectSpace } from '../lib/model.ts';
import type { Note } from '../lib/notes.ts';
import { useT } from '../i18n/index.ts';
import { useDialogTrap } from '../components/useDialogTrap';
import { noteDisplayTitle, notePreview } from './preview';
import {
  nextTriageIndex,
  TRIAGE_SPACE_KEYS,
  triageKeyAction,
  triagePatch,
  triageQueue,
  triageSpaces,
  type TriageAction,
} from './triage.ts';
import '../inbox-triage.css';

// §11.3: Gelen Kutusu'nu klavyeyle tek tek ayıklama. Sıra açılışta sabitlenir (yeni gelen not
// ayıklamanın ortasında sırayı kaydırmaz); işlenen ya da başka yerden değişen not atlanır.
type Props = {
  notes: readonly Note[];
  projectSpaces: readonly ProjectSpace[];
  courses?: readonly Course[];
  busy?: boolean;
  locale?: string;
  onUpdate: (note: Note, patch: Partial<Note>, successMessage: string) => Promise<boolean>;
  onDelete: (note: Note) => Promise<boolean>;
  onOpen: (noteId: string) => void;
  onClose: () => void;
};

function formatDate(ms: number, locale: string): string {
  try {
    return new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function InboxTriage({
  notes,
  projectSpaces,
  courses,
  busy = false,
  locale = 'tr-TR',
  onUpdate,
  onDelete,
  onOpen,
  onClose,
}: Props) {
  const t = useT();
  const [queue] = useState(() => triageQueue(notes));
  const [from, setFrom] = useState(0);
  const [processed, setProcessed] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, setPending] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const spaces = triageSpaces(projectSpaces, courses);
  const keyed = spaces.slice(0, TRIAGE_SPACE_KEYS);
  const position = nextTriageIndex(queue, from, notes);
  const note = position >= 0 ? notes.find((item) => item.id === queue[position]) ?? null : null;
  const locked = busy || pending;

  // Esc'i kendimiz yönetiyoruz: silme onayı açıkken önce onayı iptal eder.
  useDialogTrap({ active: true, dialogRef, onClose, disabled: locked, closeOnEscape: false });

  function advance(done: boolean) {
    setConfirmDelete(false);
    if (done) setProcessed((count) => count + 1);
    setFrom(position + 1);
  }

  async function run(action: TriageAction) {
    if (action.type === 'close') {
      if (confirmDelete) setConfirmDelete(false);
      else if (!locked) onClose();
      return;
    }
    if (!note || locked) return;
    if (action.type === 'skip') return advance(false);
    if (action.type === 'open') return onOpen(note.id);
    if (action.type === 'delete' && !confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setPending(true);
    try {
      let ok: boolean;
      if (action.type === 'delete') {
        ok = await onDelete(note);
      } else {
        const patch = triagePatch(action, spaces);
        if (!patch) return;
        const message =
          action.type === 'space'
            ? t('triage.toastMoved', { space: spaces[action.index].name })
            : action.type === 'archive'
              ? t('triage.toastArchived')
              : t('triage.toastKept');
        ok = await onUpdate(note, patch, message);
      }
      if (ok) advance(true);
    } finally {
      setPending(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    // Odaklı düğmede Enter/Boşluk düğmenin kendisine aittir.
    if (target.tagName === 'BUTTON' && (event.key === 'Enter' || event.key === ' ')) return;
    // Silme onayında Enter = onayla.
    const action =
      confirmDelete && event.key === 'Enter'
        ? ({ type: 'delete' } as const)
        : triageKeyAction(event.key, keyed.length, {
            ctrl: event.ctrlKey,
            alt: event.altKey,
            meta: event.metaKey,
          });
    if (!action) {
      if (confirmDelete && event.key.length === 1) setConfirmDelete(false);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    void run(action);
  }

  const total = queue.length;
  const done = note === null;

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !locked) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal inbox-triage"
        role="dialog"
        aria-modal="true"
        aria-labelledby="inbox-triage-title"
        data-testid="inbox-triage"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <header>
          <div>
            <span className="little-label">{t('triage.eyebrow')}</span>
            <h2 id="inbox-triage-title">{t('triage.title')}</h2>
          </div>
          <div className="inbox-triage-head-right">
            {!done && (
              <span className="inbox-triage-progress" aria-live="polite">
                {t('triage.progress', { current: position + 1, total })}
              </span>
            )}
            <button
              type="button"
              className="icon-button"
              aria-label={t('triage.close')}
              disabled={locked}
              onClick={onClose}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </header>

        {done ? (
          <div className="inbox-triage-done" data-testid="inbox-triage-done">
            <Check size={28} aria-hidden="true" />
            <p>{t('triage.done', { count: processed })}</p>
            <button type="button" className="button primary" onClick={onClose}>
              {t('triage.close')}
            </button>
          </div>
        ) : (
          <>
            <article className="inbox-triage-note" data-testid="inbox-triage-note">
              <strong>{noteDisplayTitle(note, t('notes.untitled'))}</strong>
              <small>{formatDate(note.createdAt, locale)}</small>
              {notePreview(note) && <p>{notePreview(note)}</p>}
              {note.tags.length > 0 && (
                <div className="tags">
                  {note.tags.map((tag) => (
                    <span key={tag}>#{tag}</span>
                  ))}
                </div>
              )}
            </article>

            <p className="inbox-triage-section">{t('triage.moveTo')}</p>
            {keyed.length > 0 ? (
              <div className="inbox-triage-spaces">
                {keyed.map((space, index) => (
                  <button
                    key={space.key}
                    type="button"
                    className="inbox-triage-space"
                    disabled={locked}
                    onClick={() => void run({ type: 'space', index })}
                  >
                    <kbd>{index + 1}</kbd>
                    <i className="notes-space-dot" style={{ background: space.color }} />
                    <span>{space.code || space.name}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="helper">{t('triage.noSpaces')}</p>
            )}

            {confirmDelete ? (
              <div className="inbox-triage-confirm" role="alert">
                <span>{t('triage.deleteConfirm')}</span>
                <button type="button" className="button secondary" disabled={locked} onClick={() => void run({ type: 'delete' })}>
                  <Trash2 size={15} aria-hidden="true" />
                  {t('triage.deleteYes')}
                </button>
                <button type="button" className="button secondary" disabled={locked} onClick={() => setConfirmDelete(false)}>
                  {t('triage.deleteNo')}
                </button>
              </div>
            ) : (
              <div className="inbox-triage-actions">
                <button type="button" className="button secondary" disabled={locked} onClick={() => void run({ type: 'keep' })}>
                  <kbd>K</kbd> <Check size={15} aria-hidden="true" /> {t('triage.keep')}
                </button>
                <button type="button" className="button secondary" disabled={locked} onClick={() => void run({ type: 'archive' })}>
                  <kbd>A</kbd> <Archive size={15} aria-hidden="true" /> {t('triage.archive')}
                </button>
                <button type="button" className="button secondary" disabled={locked} onClick={() => void run({ type: 'skip' })}>
                  <kbd>S</kbd> <ArrowRight size={15} aria-hidden="true" /> {t('triage.skip')}
                </button>
                <button type="button" className="button secondary" disabled={locked} onClick={() => void run({ type: 'open' })}>
                  <kbd>↵</kbd> <ExternalLink size={15} aria-hidden="true" /> {t('triage.open')}
                </button>
                <button type="button" className="button secondary" disabled={locked} onClick={() => void run({ type: 'delete' })}>
                  <kbd>D</kbd> <Trash2 size={15} aria-hidden="true" /> {t('triage.delete')}
                </button>
              </div>
            )}
            <p className="helper inbox-triage-hint">{t('triage.hint')}</p>
          </>
        )}
      </div>
    </div>
  );
}
