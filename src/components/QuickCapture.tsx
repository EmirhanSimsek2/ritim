import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { FileText, Mic, Plus, X } from 'lucide-react';
import { parseInlineTags, type Note } from '../lib/notes';
import type { Course, ProjectSpace } from '../lib/model';
import { listSpaces, resolveSpace } from '../notes/filter';
import {
  buildQuickTextNote,
  type QuickCaptureMode,
} from '../lib/quick-capture';
import { useT, LocalText } from '../i18n/index.ts';
import { watchShellScroll } from '../lib/mobile-viewport';
import { useDialogTrap } from './useDialogTrap';
import DiscardQuestion from './DiscardQuestion';
import VoiceCapture, { type VoiceSaveResult } from './VoiceCapture';
import QuickSpacePicker, { cycleQuickSpace } from './QuickSpacePicker';

// Metinler i18n anahtarlarından (quick.*) seçili dilde üretilir.
function useText() {
  const t = useT();
  return useMemo(
    () => ({
      fabLabel: t('quick.fabLabel'),
      fabAriaLabel: t('quick.fabAria'),
      menuLabel: t('quick.menuLabel'),
      optionText: t('quick.optText'),
      optionVoice: t('quick.optVoice'),
      shortcutHint: 'Alt+N',
      eyebrow: t('quick.eyebrow'),
      close: t('quick.close'),
      titles: {
        note: t('quick.titleNote'),
        voice: t('quick.titleVoice'),
      } as Record<QuickCaptureMode, string>,
      inputLabel: t('quick.inputLabel'),
      inputPlaceholder: t('quick.inputPlaceholder'),
      emptyError: t('quick.emptyError'),
      saveError: t('quick.saveError'),
      tagsLabel: t('quick.tagsLabel'),
      inboxHint: t('quick.inboxHint'),
      cancel: t('quick.cancel'),
      save: t('quick.save'),
      saving: t('quick.saving'),
    }),
    [t],
  );
}

const NO_SPACES: readonly ProjectSpace[] = [];

export type QuickSaveResult =
  | { ok: true; note: Note }
  | { ok: false; error: string };

type Props = {
  mode: QuickCaptureMode | null;
  initialMenuOpen?: boolean;
  onOpenMode: (mode: QuickCaptureMode) => void;
  onClose: () => void;
  onSaveTextNote: (note: Note) => Promise<QuickSaveResult>;
  onAttachAudio: (
    note: Note,
    media: Note['media'][number],
    blob: Blob,
  ) => Promise<VoiceSaveResult>;
  /** Alan seçici: aktif proje alanları ve kullanıcının dersleri (`resolveCourses(state)`). */
  projectSpaces?: readonly ProjectSpace[];
  courses?: readonly Course[];
};

export default function QuickCapture({
  mode,
  initialMenuOpen = false,
  onOpenMode,
  onClose,
  onSaveTextNote,
  onAttachAudio,
  projectSpaces = NO_SPACES,
  courses,
}: Props) {
  const TEXT = useText();
  const t = useT();
  // null = Gelen Kutusu. Pencere her açıldığında Gelen Kutusu'na sıfırlanır.
  const [space, setSpace] = useState<Note['space']>(null);
  const [coursesOpen, setCoursesOpen] = useState(false);
  const prevModeRef = useRef<QuickCaptureMode | null>(mode);
  const spaceLists = useMemo(() => listSpaces(projectSpaces, courses), [projectSpaces, courses]);
  const selectedSpace = useMemo(
    () => resolveSpace(space, projectSpaces, courses),
    [space, projectSpaces, courses],
  );
  const [menuOpen, setMenuOpen] = useState(initialMenuOpen);
  // Phones only: the button steps aside while the page scrolls down.
  const [scrolledAway, setScrolledAway] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const fabRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const detectedTags = useMemo(() => parseInlineTags(draft), [draft]);

  // The text draft survives closing; a voice recording does not, so closing it asks first.
  function requestClose() {
    const recorded = dialogRef.current?.querySelector('.voice-capture:is([data-phase="recording"],[data-phase="review"])');
    if (recorded) setAsking(true);
    else onClose();
  }

  useEffect(() => {
    setAsking(false);
    if (mode !== null) {
      setMenuOpen(false);
      setError('');
    }
    if (prevModeRef.current === null && mode !== null) {
      setSpace(null);
      setCoursesOpen(false);
    }
    prevModeRef.current = mode;
  }, [mode]);

  // Seçili alan arşivlenir/silinirse Gelen Kutusu'na düş (resolveSpace arşivliyi `archived: true` ile döndürür).
  useEffect(() => {
    if (space && (!selectedSpace || selectedSpace.archived)) setSpace(null);
  }, [space, selectedSpace]);

  // Derse geçilince Dersler grubu bir kez açılır; sonradan daraltmak kullanıcıya kalır.
  function selectSpace(next: Note['space']) {
    setSpace(next);
    if (next?.type === 'course') setCoursesOpen(true);
  }

  useEffect(() => watchShellScroll(setScrolledAway), []);

  useEffect(() => {
    if (menuOpen) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && wrapRef.current && !wrapRef.current.contains(target)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuOpen(false);
        fabRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  useDialogTrap({
    active: mode !== null,
    dialogRef,
    initialFocusRef: mode === 'note' ? textareaRef : undefined,
    focusKey: mode,
    onClose: () => (asking ? setAsking(false) : requestClose()),
    disabled: saving,
  });

  function openMode(nextMode: QuickCaptureMode) {
    setMenuOpen(false);
    setError('');
    onOpenMode(nextMode);
  }

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [],
    );
    if (items.length === 0) return;
    event.preventDefault();
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    const nextIndex =
      currentIndex === -1
        ? delta > 0
          ? 0
          : items.length - 1
        : (currentIndex + delta + items.length) % items.length;
    items[nextIndex]?.focus();
  }

  async function submitDraft() {
    if (saving) return;
    const note = buildQuickTextNote(draft, { space });
    if (!note) {
      setError(TEXT.emptyError);
      textareaRef.current?.focus();
      return;
    }
    setSaving(true);
    setError('');
    try {
      const result = await onSaveTextNote(note);
      if (!result.ok) {
        setError(result.error || TEXT.saveError);
        return;
      }
      setDraft('');
      onClose();
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitDraft();
  }

  // PC: Ctrl+Tab / Ctrl+Shift+Tab ile Gelen Kutusu → proje alanları (→ dersler) arasında döngü.
  function handleDialogKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Tab' || !event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    if (saving) return;
    const includeCourses = coursesOpen || space?.type === 'course';
    selectSpace(
      cycleQuickSpace(space, spaceLists.projects, spaceLists.courses, includeCourses, event.shiftKey),
    );
  }

  function handleTextareaKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submitDraft();
    }
  }

  return (
    <>
      <div
        className={`quick-fab-wrap${scrolledAway && !menuOpen ? ' is-hidden' : ''}`}
        ref={wrapRef}
        data-testid="quick-capture-fab"
      >
        {menuOpen && mode === null && (
          <div
            id="quick-capture-menu"
            ref={menuRef}
            className="quick-fab-menu"
            role="menu"
            aria-label={TEXT.menuLabel}
            onKeyDown={handleMenuKeyDown}
          >
            <button
              type="button"
              role="menuitem"
              className="quick-fab-item"
              data-quick-mode="note"
              onClick={() => openMode('note')}
            >
              <FileText size={16} aria-hidden="true" />
              <span>{TEXT.optionText}</span>
              <kbd className="quick-kbd">{TEXT.shortcutHint}</kbd>
            </button>
            <button
              type="button"
              role="menuitem"
              className="quick-fab-item"
              data-quick-mode="voice"
              onClick={() => openMode('voice')}
            >
              <Mic size={16} aria-hidden="true" />
              <span>{TEXT.optionVoice}</span>
            </button>
          </div>
        )}
        <button
          ref={fabRef}
          type="button"
          className="button primary quick-fab-button"
          aria-label={TEXT.fabAriaLabel}
          aria-haspopup="menu"
          aria-expanded={menuOpen && mode === null}
          aria-controls="quick-capture-menu"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <Plus size={17} aria-hidden="true" />
          <span>{TEXT.fabLabel}</span>
        </button>
      </div>

      {mode !== null && (
        <div
          className="quick-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving) requestClose();
          }}
        >
          <section
            ref={dialogRef}
            className="quick-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="quick-capture-title"
            data-testid="quick-capture-dialog"
            data-mode={mode}
            onKeyDown={handleDialogKeyDown}
          >
            {asking && (
              <DiscardQuestion text={t('quick.discardVoice')} onKeep={() => setAsking(false)} onDiscard={onClose} />
            )}
            <header className="quick-dialog-header">
              <div>
                <span className="little-label">{TEXT.eyebrow}</span>
                <h2 id="quick-capture-title">{TEXT.titles[mode]}</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label={TEXT.close}
                disabled={saving}
                onClick={requestClose}
              >
                <X size={19} aria-hidden="true" />
              </button>
            </header>

            <QuickSpacePicker
              value={space}
              projects={spaceLists.projects}
              courses={spaceLists.courses}
              selected={selectedSpace}
              coursesOpen={coursesOpen}
              disabled={saving}
              onChange={selectSpace}
              onCoursesOpenChange={setCoursesOpen}
            />

            {mode === 'note' ? (
              <form className="quick-note-form" onSubmit={handleSubmit}>
                <label className="quick-note-field">
                  <span className="sr-only">{TEXT.inputLabel}</span>
                  <textarea
                    ref={textareaRef}
                    name="text"
                    rows={3}
                    value={draft}
                    disabled={saving}
                    aria-label={TEXT.inputLabel}
                    placeholder={TEXT.inputPlaceholder}
                    onChange={(event) => {
                      setDraft(event.target.value);
                      if (error) setError('');
                    }}
                    onKeyDown={handleTextareaKeyDown}
                  />
                </label>

                {detectedTags.length > 0 && (
                  <div
                    className="quick-tags-preview"
                    aria-label={TEXT.tagsLabel}
                  >
                    {detectedTags.map((tag) => (
                      <span key={tag} className="quick-tag-chip">
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}

                {error && (
                  <div className="error-banner quick-error" role="alert">
                    <LocalText text={error} />
                  </div>
                )}

                <div className="quick-dialog-footer">
                  <small className="quick-hint" data-testid="quick-space-hint">
                    {selectedSpace
                      ? t('quick.spaceHint', { space: selectedSpace.name })
                      : TEXT.inboxHint}
                  </small>
                  <div className="quick-dialog-actions">
                    <button
                      type="button"
                      className="button secondary"
                      disabled={saving}
                      onClick={onClose}
                    >
                      {TEXT.cancel}
                    </button>
                    <button
                      type="submit"
                      className="button primary"
                      disabled={saving || draft.trim().length === 0}
                    >
                      {saving ? TEXT.saving : TEXT.save}
                    </button>
                  </div>
                </div>
              </form>
            ) : (
              <VoiceCapture
                createNote={onSaveTextNote}
                attachAudio={onAttachAudio}
                onBusyChange={setSaving}
                space={space}
                onDone={onClose}
                onCancel={requestClose}
              />
            )}
          </section>
        </div>
      )}
    </>
  );
}
