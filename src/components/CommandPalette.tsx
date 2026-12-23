import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  ArrowRight,
  Clock3,
  FileText,
  FlaskConical,
  Lightbulb,
  Mic,
  Pin,
  Play,
  Plus,
  Search,
  X,
} from 'lucide-react';
import type { Note, NoteKind } from '../lib/notes';
import {
  matchesCommandText,
  searchPaletteNotes,
  type QuickCaptureMode,
} from '../lib/quick-capture';
import { useT, LocalText } from '../i18n/index.ts';
import { useDialogTrap } from './useDialogTrap';

// Metinler i18n anahtarlarından (cmd.*) seçili dilde üretilir; anahtar sözcükler "|" ile ayrılır.
function useText() {
  const t = useT();
  return useMemo(
    () => ({
      title: t('cmd.title'),
      searchLabel: t('cmd.searchLabel'),
      searchPlaceholder: t('cmd.searchPlaceholder'),
      close: t('cmd.close'),
      groupActions: t('cmd.groupActions'),
      groupTabs: t('cmd.groupTabs'),
      groupNotes: t('cmd.groupNotes'),
      actionNewNote: t('cmd.newNote'),
      actionNewVoice: t('cmd.newVoice'),
      actionInventoryGo: t('cmd.inventoryGo'),
      actionInventoryAdd: t('cmd.inventoryAdd'),
      actionAddEntry: t('cmd.addEntry'),
      actionStartFocus: t('cmd.startFocus'),
      offlineBadge: t('sync.offline'),
      archivedBadge: t('cmd.archived'),
      untitled: t('cmd.untitled'),
      loadingNotes: t('cmd.loadingNotes'),
      emptyResults: t('cmd.empty'),
      footerHint: t('cmd.footer'),
      kwNewNote: t('cmd.kwNewNote').split('|'),
      kwNewVoice: t('cmd.kwNewVoice').split('|'),
      kwInventoryGo: t('cmd.kwInventoryGo').split('|'),
      kwInventoryAdd: t('cmd.kwInventoryAdd').split('|'),
      kwAddEntry: t('cmd.kwAddEntry').split('|'),
      kwStartFocus: t('cmd.kwStartFocus').split('|'),
      kwTab: t('cmd.kwTab').split('|'),
    }),
    [t],
  );
}

export type CommandNavItem = {
  id: string;
  label: string;
};

type PaletteGroup = 'actions' | 'tabs' | 'notes';

type PaletteEntry = {
  id: string;
  group: PaletteGroup;
  label: string;
  detail?: string;
  badge?: string;
  shortcut?: string;
  pinned?: boolean;
  disabled?: boolean;
  icon: 'note' | 'voice' | 'tab' | 'inventory-add' | 'entry' | 'focus' | NoteKind;
  run: () => void;
};

type Props = {
  open: boolean;
  navItems: readonly CommandNavItem[];
  notes: readonly Note[];
  loadingNotes?: boolean;
  notesError?: string;
  initialQuery?: string;
  onClose: () => void;
  onNavigate: (tabId: string) => void;
  onQuickCapture: (mode: QuickCaptureMode) => void;
  onSelectNote: (note: Note) => void;
  // §9.2: Envanter komutları; verilmezse paletten gizlenir.
  onOpenInventory?: () => void;
  onAddInventoryItem?: () => void;
  onAddEntry?: () => void;
  /** Offline: records are read-only, so the action is listed but cannot run. */
  addEntryDisabled?: boolean;
  onStartFocus?: () => void;
};

function EntryIcon({ icon }: { icon: PaletteEntry['icon'] }) {
  if (icon === 'voice') return <Mic size={16} aria-hidden="true" />;
  if (icon === 'tab') return <ArrowRight size={15} aria-hidden="true" />;
  if (icon === 'inventory-add') return <Plus size={16} aria-hidden="true" />;
  if (icon === 'entry') return <Clock3 size={16} aria-hidden="true" />;
  if (icon === 'focus') return <Play size={16} aria-hidden="true" />;
  if (icon === 'idea') return <Lightbulb size={16} aria-hidden="true" />;
  if (icon === 'lab') return <FlaskConical size={16} aria-hidden="true" />;
  return <FileText size={16} aria-hidden="true" />;
}

export default function CommandPalette({
  open,
  navItems,
  notes,
  loadingNotes = false,
  notesError = '',
  initialQuery = '',
  onClose,
  onNavigate,
  onQuickCapture,
  onSelectNote,
  onOpenInventory,
  onAddInventoryItem,
  onAddEntry,
  addEntryDisabled = false,
  onStartFocus,
}: Props) {
  const TEXT = useText();
  const [query, setQuery] = useState(initialQuery);
  const [activeIndex, setActiveIndex] = useState(0);

  const dialogRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery(initialQuery);
      setActiveIndex(0);
    }
  }, [open, initialQuery]);

  useDialogTrap({
    active: open,
    dialogRef,
    initialFocusRef: inputRef,
    onClose,
  });

  const entries = useMemo<PaletteEntry[]>(() => {
    const list: PaletteEntry[] = [];

    const actions: Array<{
      id: string;
      label: string;
      keywords: string[];
      mode: QuickCaptureMode;
      icon: 'note' | 'voice';
      shortcut?: string;
    }> = [
      {
        id: 'action-quick-note',
        label: TEXT.actionNewNote,
        keywords: TEXT.kwNewNote,
        mode: 'note',
        icon: 'note',
        shortcut: 'Alt+N',
      },
      {
        id: 'action-quick-voice',
        label: TEXT.actionNewVoice,
        keywords: TEXT.kwNewVoice,
        mode: 'voice',
        icon: 'voice',
      },
    ];

    for (const action of actions) {
      if (matchesCommandText(action.label, action.keywords, query)) {
        list.push({
          id: action.id,
          group: 'actions',
          label: action.label,
          icon: action.icon,
          shortcut: action.shortcut,
          run: () => onQuickCapture(action.mode),
        });
      }
    }

    // Shown only when the caller passes a handler.
    const appActions: Array<{
      id: string;
      label: string;
      keywords: string[];
      icon: PaletteEntry['icon'];
      disabled?: boolean;
      run?: () => void;
    }> = [
      {
        id: 'action-entry-add',
        label: TEXT.actionAddEntry,
        keywords: TEXT.kwAddEntry,
        icon: 'entry',
        disabled: addEntryDisabled,
        run: onAddEntry,
      },
      {
        id: 'action-focus-start',
        label: TEXT.actionStartFocus,
        keywords: TEXT.kwStartFocus,
        icon: 'focus',
        run: onStartFocus,
      },
      {
        id: 'action-inventory-go',
        label: TEXT.actionInventoryGo,
        keywords: TEXT.kwInventoryGo,
        icon: 'tab',
        run: onOpenInventory,
      },
      {
        id: 'action-inventory-add',
        label: TEXT.actionInventoryAdd,
        keywords: TEXT.kwInventoryAdd,
        icon: 'inventory-add',
        run: onAddInventoryItem,
      },
    ];
    for (const action of appActions) {
      const run = action.run;
      if (run && matchesCommandText(action.label, action.keywords, query)) {
        list.push({
          id: action.id,
          group: 'actions',
          label: action.label,
          icon: action.icon,
          disabled: action.disabled,
          badge: action.disabled ? TEXT.offlineBadge : undefined,
          run,
        });
      }
    }

    for (const item of navItems) {
      if (matchesCommandText(item.label, [item.id, ...TEXT.kwTab], query)) {
        list.push({
          id: `tab-${item.id}`,
          group: 'tabs',
          label: item.label,
          icon: 'tab',
          run: () => onNavigate(item.id),
        });
      }
    }

    const matchedNotes = searchPaletteNotes(notes, query, 8);
    for (const note of matchedNotes) {
      const tagPreview = note.tags
        .slice(0, 3)
        .map((tag) => `#${tag}`)
        .join(' ');
      const excerpt = note.text.trim().slice(0, 72);
      list.push({
        id: `note-${note.id}`,
        group: 'notes',
        label: note.title.trim() || TEXT.untitled,
        detail: tagPreview || excerpt || undefined,
        badge: note.archived ? TEXT.archivedBadge : undefined,
        pinned: note.pinned,
        icon: note.kind,
        run: () => onSelectNote(note),
      });
    }

    return list;
  }, [
    navItems,
    notes,
    onNavigate,
    onQuickCapture,
    onSelectNote,
    onOpenInventory,
    onAddInventoryItem,
    onAddEntry,
    addEntryDisabled,
    onStartFocus,
    query,
    TEXT,
  ]);

  const safeActiveIndex =
    entries.length === 0 ? -1 : Math.min(activeIndex, entries.length - 1);

  // Arrow keys can select a row below the visible part. Hovering must not scroll the list under the pointer.
  const byKeyboard = useRef(false);
  useEffect(() => {
    if (!byKeyboard.current) return;
    byKeyboard.current = false;
    dialogRef.current?.querySelector('.command-item.active')?.scrollIntoView({ block: 'nearest' });
  }, [safeActiveIndex]);

  if (!open) return null;

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (entries.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      byKeyboard.current = true;
      setActiveIndex((current) => (current + 1) % entries.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      byKeyboard.current = true;
      setActiveIndex((current) => (current - 1 + entries.length) % entries.length);
      return;
    }
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const target = entries[safeActiveIndex] ?? entries[0];
      if (!target?.disabled) target?.run();
    }
  }

  const groups: { id: PaletteGroup; label: string }[] = [
    { id: 'actions', label: TEXT.groupActions },
    { id: 'tabs', label: TEXT.groupTabs },
    { id: 'notes', label: TEXT.groupNotes },
  ];

  return (
    <div
      className="quick-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="quick-dialog command-palette"
        role="dialog"
        aria-modal="true"
        aria-labelledby="command-palette-title"
        data-testid="command-palette"
      >
        <h2 id="command-palette-title" className="sr-only">
          {TEXT.title}
        </h2>
        <div className="command-search-row">
          <Search size={17} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            placeholder={TEXT.searchPlaceholder}
            aria-label={TEXT.searchLabel}
            aria-controls="command-palette-list"
            autoComplete="off"
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
          />
          <button
            type="button"
            className="icon-button"
            aria-label={TEXT.close}
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div id="command-palette-list" className="command-results">
          {notesError && (
            <p className="command-status command-error" role="alert">
              <LocalText text={notesError} />
            </p>
          )}
          {entries.length === 0 ? (
            <p className="command-empty">
              {loadingNotes ? TEXT.loadingNotes : TEXT.emptyResults}
            </p>
          ) : (
            groups.map((group) => {
              const items = entries
                .map((entry, index) => ({ entry, index }))
                .filter(({ entry }) => entry.group === group.id);
              if (items.length === 0) {
                if (group.id === 'notes' && loadingNotes) {
                  return (
                    <div key={group.id} className="command-group">
                      <span className="command-group-label">{group.label}</span>
                      <p className="command-status" role="status">
                        {TEXT.loadingNotes}
                      </p>
                    </div>
                  );
                }
                return null;
              }
              return (
                <div key={group.id} className="command-group">
                  <span className="command-group-label">{group.label}</span>
                  {items.map(({ entry, index }) => {
                    const active = index === safeActiveIndex;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        className={`command-item ${active ? 'active' : ''}`}
                        data-command-id={entry.id}
                        disabled={entry.disabled}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={entry.run}
                      >
                        <span className="command-item-icon">
                          <EntryIcon icon={entry.icon} />
                        </span>
                        <span className="command-item-body">
                          <span className="command-item-title">{entry.label}</span>
                          {entry.detail && (
                            <small className="command-item-detail">{entry.detail}</small>
                          )}
                        </span>
                        {entry.pinned && (
                          <span className="command-item-pin" aria-hidden="true">
                            <Pin size={13} />
                          </span>
                        )}
                        {entry.badge && (
                          <span className="quick-soon-badge">{entry.badge}</span>
                        )}
                        {entry.shortcut && (
                          <kbd className="quick-kbd">{entry.shortcut}</kbd>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        <div className="command-footer">
          <small className="quick-hint">{TEXT.footerHint}</small>
        </div>
      </section>
    </div>
  );
}
