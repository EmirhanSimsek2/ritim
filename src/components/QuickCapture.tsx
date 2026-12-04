import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { FileText, Mic, PenTool, Plus, X } from 'lucide-react';
import { parseInlineTags, type Note } from '../lib/notes';
import {
  buildQuickTextNote,
  type QuickCaptureMode,
} from '../lib/quick-capture';
import { useDialogTrap } from './useDialogTrap';
import VoiceCapture, { type VoiceSaveResult } from './VoiceCapture';

const TEXT = {
  fabLabel: 'Hızlı Not',
  fabAriaLabel: '+ Hızlı Not',
  menuLabel: 'Hızlı yakalama seçenekleri',
  optionText: 'Metin',
  optionVoice: 'Ses',
  optionDrawing: 'Çizim',
  soonBadge: 'Yakında',
  shortcutHint: 'Alt+N',
  eyebrow: 'HIZLI YAKALAMA',
  close: 'Kapat',
  titles: {
    note: 'Hızlı metin notu',
    voice: 'Sesli not',
    drawing: 'Hızlı çizim',
  } as Record<QuickCaptureMode, string>,
  inputLabel: 'Hızlı not metni',
  inputPlaceholder: 'Aklındakini yaz… #etiket ekleyebilirsin (Enter kaydeder)',
  emptyError: 'Kaydetmek için bir şeyler yaz.',
  saveError: 'Not kaydedilemedi.',
  tagsLabel: 'Yakalanan etiketler',
  inboxHint: 'Enter kaydeder · Shift+Enter yeni satır · Gelen kutusuna düşer',
  cancel: 'İptal',
  save: 'Kaydet',
  saving: 'Kaydediliyor…',
  placeholderDrawing:
    'Hızlı çizim aracı Faz 3’te bağlanacak. Şimdilik fikrini hızlı metin notu olarak Gelen Kutusu’na ekleyebilirsin.',
  switchToText: 'Metin notuna geç',
};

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
};

export default function QuickCapture({
  mode,
  initialMenuOpen = false,
  onOpenMode,
  onClose,
  onSaveTextNote,
  onAttachAudio,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(initialMenuOpen);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const fabRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const detectedTags = useMemo(() => parseInlineTags(draft), [draft]);

  useEffect(() => {
    if (mode !== null) {
      setMenuOpen(false);
      setError('');
    }
  }, [mode]);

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
    onClose,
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
    const note = buildQuickTextNote(draft);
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

  function handleTextareaKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submitDraft();
    }
  }

  return (
    <>
      <div className="quick-fab-wrap" ref={wrapRef} data-testid="quick-capture-fab">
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
            <button
              type="button"
              role="menuitem"
              className="quick-fab-item is-soon"
              data-quick-mode="drawing"
              onClick={() => openMode('drawing')}
            >
              <PenTool size={16} aria-hidden="true" />
              <span>{TEXT.optionDrawing}</span>
              <span className="quick-soon-badge">{TEXT.soonBadge}</span>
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
            if (event.target === event.currentTarget && !saving) onClose();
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
          >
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
                onClick={onClose}
              >
                <X size={19} aria-hidden="true" />
              </button>
            </header>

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
                    {error}
                  </div>
                )}

                <div className="quick-dialog-footer">
                  <small className="quick-hint">{TEXT.inboxHint}</small>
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
            ) : mode === 'voice' ? (
              <VoiceCapture
                createNote={onSaveTextNote}
                attachAudio={onAttachAudio}
                onBusyChange={setSaving}
                onDone={onClose}
                onCancel={onClose}
              />
            ) : (
              <div className="quick-placeholder">
                <p role="status">{TEXT.placeholderDrawing}</p>
                <div className="quick-dialog-actions">
                  <button
                    type="button"
                    className="button secondary"
                    onClick={onClose}
                  >
                    {TEXT.close}
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    onClick={() => openMode('note')}
                  >
                    <FileText size={15} aria-hidden="true" />
                    {TEXT.switchToText}
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}
