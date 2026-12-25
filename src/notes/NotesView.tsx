import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  CalendarPlus,
  Check,
  ListChecks,
  ChevronDown,
  CloudOff,
  ClipboardPaste,
  Download,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Link2,
  Mic,
  MoreHorizontal,
  Pin,
  PinOff,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import Empty from '../components/Empty';
import ErrorBoundary from '../components/ErrorBoundary';
import VoiceCapture, { type VoiceSaveResult } from '../components/VoiceCapture';
import { useDialogTrap } from '../components/useDialogTrap';
import {
  createNoteSaver,
  NOTE_TITLE_MAX,
  type FlushResult,
  type NoteDraft,
  type NoteEditorHandle,
  type NoteSaver,
  type SaverState,
} from './note-saver';
import type { Course, ProjectSpace } from '../lib/model';
import { isBlankNote, isTrashed, type Note } from '../lib/notes';
import { MAX_MEDIA_PER_NOTE, deleteMedia, uploadMedia, type NoteMediaItem } from '../lib/media';
import { clearNoteDraft, enqueueMediaDelete, queueNoteEdit, writeNoteDraft } from '../lib/outbox';
import { downloadNoteMarkdown } from '../lib/note-export';
import type { ProjectSpaceAction } from '../lib/project-spaces';
import { findProjectForSpace, type Project } from '../lib/projects';
import type { TranscribeResult } from '../lib/transcribe';
import {
  createApiNotesClient,
  createEmptyNote,
  createMemoryNotesClient,
  type NotesClient,
} from '../lib/notes-api';
import {
  countBySection,
  countBySpace,
  defaultNotesFilter,
  filterNotes,
  filterRevealingNoteSimple,
  resolveSpace,
  type NotePriority,
  type NotesFilter,
  type NotesSection,
  type SimpleNotesSection,
} from './filter';
import NoteAudioSection from './NoteAudioSection';
import NoteAttachments, { type NoteAttachmentsHandle } from './NoteAttachments';
import NoteDetailMeta from './NoteDetailMeta';
import NoteDocView from './NoteDocView';
import { extractOpenTasks } from './detail';
import DrawingPanel from './DrawingPanel';
import { drawingPreviewSrc } from './drawing';
import { noteDisplayTitle, notePreview } from './preview';
import { INTL_LOCALES, useLocale, useT, LocalText } from '../i18n/index.ts';
import PopupMenu, { type PopupMenuItem } from './PopupMenu';
import ProjectSpaceManager from './ProjectSpaceManager';
import SpaceFilterMenu from './SpaceFilterMenu';
import PhoneNoteFilters from './PhoneNoteFilters';
import InboxTriage from './InboxTriage';
import { useMediaQuery, usePhoneViewport } from '../lib/device';
import { SINGLE_COLUMN_QUERY, revealInList, useListDetailPane } from './useListDetailPane';
import WrappingTitle, { type TitleField } from './WrappingTitle';
import SwipeNoteCard from './SwipeNoteCard';
import NoteActionSheet from './NoteActionSheet';
import '../notes.css';
import '../note-detail.css';
import '../note-gestures.css';
import '../notes-phone.css';

// §4.4: TipTap + lowlight ilk açılış paketine girmez; Notlar sekmesi bir not gösterince yüklenir.
const NoteEditor = lazy(() => import('./NoteEditor'));

const VISIBLE_SECTIONS: readonly SimpleNotesSection[] = ['all', 'inbox', 'archive', 'trash'];

function normalizeSimpleSection(section: NotesSection): SimpleNotesSection {
  return section === 'inbox' || section === 'archive' || section === 'trash' ? section : 'all';
}

// Metinler i18n anahtarlarından (notes.*) seçili dilde üretilir.
function useText() {
  const t = useT();
  return useMemo(
    () => ({
      editorLoading: t('notes.editorLoading'),
      copySuffix: t('notes.copySuffix'),
      toastServerTaken: t('notes.toastServerTaken'),
      toastCopyKept: (title: string) => t('notes.toastCopyKept', { title }),
      sectionsLabel: t('notes.sectionsLabel'),
      sections: {
        all: t('notes.sectionAll'),
        inbox: t('notes.sectionInbox'),
        archive: t('notes.sectionArchive'),
        trash: t('notes.sectionTrash'),
      } as Record<SimpleNotesSection, string>,
      newNote: t('notes.newNote'),
      triageOpen: t('notes.triageOpen'),
      triageOpenLabel: (count: number) => t('notes.triageOpenLabel', { count }),
      creating: t('notes.creating'),
      moreActions: t('notes.moreActions'),
      addMenu: t('notes.addMenu'),
      addMenuLabel: t('notes.addMenuLabel'),
      addPhotoPdf: t('notes.addPhotoPdf'),
      addPaste: t('notes.addPaste'),
      addVoice: t('notes.addVoice'),
      voiceTitle: t('notes.voiceTitle'),
      voiceAttachFailed: t('notes.voiceAttachFailed'),
      voiceLimit: t('notes.mediaLimit', { max: MAX_MEDIA_PER_NOTE }),
      voiceDemoDisabled: t('notes.voiceDemoDisabled'),
      exportMarkdown: t('notes.exportMarkdown'),
      printNote: t('notes.print'),
      loading: t('notes.loading'),
      retry: t('notes.retry'),
      offlineCopy: t('notes.offlineCopy'),
      dismissError: t('notes.dismissError'),
      searchLabel: t('notes.searchLabel'),
      searchPlaceholder: t('notes.searchPlaceholder'),
      clearSearch: t('notes.clearSearch'),
      priorityLabel: t('notes.priorityFilter'),
      allPriorities: t('notes.allPriorities'),
      clearFilters: t('notes.clearFilters'),
      removeTagFilter: (tag: string) => t('notes.removeTagFilter', { tag }),
      removePriorityFilter: (priority: string) => t('notes.removePriorityFilter', { priority }),
      manageSpacesTitle: t('notes.manageSpaces'),
      openLinkedProject: (project: string) => t('notes.openLinkedProject', { project }),
      linkProject: t('notes.linkProject'),
      closeDialog: t('notes.closeDialog'),
      priorities: {
        high: t('notes.priorityHigh'),
        medium: t('notes.priorityMedium'),
        low: t('notes.priorityLow'),
      } as Record<NotePriority, string>,
      priorityShort: {
        high: t('notes.priorityShortHigh'),
        medium: t('notes.priorityShortMedium'),
        low: t('notes.priorityShortLow'),
      } as Record<NotePriority, string>,
      titleLabel: t('notes.titleLabel'),
      untitled: t('notes.untitled'),
      noPreview: t('notes.noPreview'),
      pinnedBadge: t('notes.pinnedBadge'),
      noteCount: (count: number) => t('notes.noteCount', { count }),
      emptySearch: t('notes.emptySearch'),
      emptyInbox: t('notes.emptyInbox'),
      emptyAll: t('notes.emptyAll'),
      emptyArchive: t('notes.emptyArchive'),
      selectPrompt: t('notes.selectPrompt'),
      detailBack: t('notes.detailBack'),
      pin: t('notes.pin'),
      unpin: t('notes.unpin'),
      archive: t('notes.archive'),
      unarchive: t('notes.unarchive'),
      deleteNote: t('notes.delete'),
      deleteConfirm: (title: string) => t('notes.deleteConfirm', { title }),
      demoHint: t('notes.demoHint'),
      toastCreated: t('notes.toastCreated'),
      toastVoiceAdded: t('notes.toastVoiceAdded'),
      toastExported: (filename: string) => t('notes.toastExported', { filename }),
      toastPinned: t('notes.toastPinned'),
      toastUnpinned: t('notes.toastUnpinned'),
      toastArchived: t('notes.toastArchived'),
      toastUnarchived: t('notes.toastUnarchived'),
      toastDeleted: t('notes.toastDeleted'),
      emptyTrash: t('notes.emptyTrash'),
      trashHint: t('notes.trashHint'),
      restore: t('notes.restore'),
      deleteForever: t('notes.deleteForever'),
      emptyTrashBtn: t('notes.emptyTrashBtn'),
      emptyTrashConfirm: (count: number) => t('notes.emptyTrashConfirm', { count }),
      toastTrashed: t('notes.toastTrashed'),
      toastRestored: t('notes.toastRestored'),
      toastTrashEmptied: t('notes.toastTrashEmptied'),
      undo: t('notes.undo'),
      trashBanner: t('notes.trashBanner'),
      cardMore: (title: string) => t('notes.cardMore', { title }),
      closeMenu: t('notes.closeMenu'),
      openNote: t('notes.openNote'),
      swipeTrash: t('notes.swipeTrash'),
      swipeArchive: t('notes.swipeArchive'),
      swipeUnarchive: t('notes.swipeUnarchive'),
      swipeRestore: t('notes.swipeRestore'),
      toastAttachmentAdded: t('notes.toastAttachmentAdded'),
      toastAttachmentRemoved: t('notes.toastAttachmentRemoved'),
      toastTranscribed: t('notes.toastTranscribed'),
      loadError: t('notes.loadError'),
      drawingThumbAlt: t('notes.drawingThumbAlt'),
      demoToast: (message: string) => t('notes.demoToast', { message }),
    }),
    [t],
  );
}

type Props = {
  demo?: boolean;
  projectSpaces: readonly ProjectSpace[];
  /** Kullanıcının dersleri (`resolveCourses(state)`, arşivliler dahil); verilmezse eski 6 sabit ders. */
  courses?: readonly Course[];
  savingSpaces?: boolean;
  resetKey?: number;
  refreshKey?: number;
  focusNote?: { id: string; archived: boolean; nonce: number } | null;
  /** Projeler sekmesinden "Notları aç": listeyi bu alana (`project:<id>`) süzerek açar. */
  focusSpace?: { key: string; nonce: number } | null;
  client?: NotesClient;
  initialNotes?: readonly Note[];
  initialSection?: NotesSection;
  onProjectSpaceAction?: (action: ProjectSpaceAction) => Promise<boolean>;
  onEditingChange?: (editing: boolean) => void;
  onNotice?: (message: string) => void;
  onOpenSettings?: () => void;
  /** Proje ↔ Alan 1:1 bağı: bağlı projeyi göstermek ve Projeler sekmesinde açmak için. */
  projects?: readonly Project[];
  onOpenProject?: (projectId: string) => void;
  /** Açık not görev maddelerini bugünkü Gün Planına ekler. */
  onAddTaskToPlan?: (title: string, courseId?: string | null) => Promise<boolean>;
};

const NO_PROJECTS: readonly Project[] = [];

const IDLE_SAVER_STATE: SaverState = {
  status: 'idle',
  error: '',
  serverNote: null,
};

function formatNoteDate(ms: number, locale = 'tr-TR'): string {
  try {
    return new Date(ms).toLocaleDateString(locale, {
      day: 'numeric',
      month: 'short',
    });
  } catch {
    return '';
  }
}

export default function NotesView({
  demo = false,
  projectSpaces,
  courses,
  savingSpaces = false,
  resetKey = 0,
  refreshKey = 0,
  focusNote = null,
  focusSpace = null,
  client: providedClient,
  initialNotes,
  initialSection = 'all',
  onProjectSpaceAction,
  onEditingChange,
  onNotice,
  onOpenSettings,
  projects = NO_PROJECTS,
  onOpenProject,
  onAddTaskToPlan,
}: Props) {
  const t = useT();
  const TEXT = useText();
  const [plannedTasks, setPlannedTasks] = useState<Record<string, boolean>>({});
  const [planningTask, setPlanningTask] = useState<string | null>(null);
  const intl = INTL_LOCALES[useLocale().locale];
  const defaultSection = normalizeSimpleSection(initialSection);
  const client = useMemo(
    () => providedClient ?? (demo ? createMemoryNotesClient() : createApiNotesClient()),
    [providedClient, demo],
  );
  const [notes, setNotes] = useState<Note[]>(() => (initialNotes ? [...initialNotes] : []));
  const [loading, setLoading] = useState(initialNotes === undefined);
  const [creating, setCreating] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [fromCache, setFromCache] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<NotesFilter>(() => defaultNotesFilter(defaultSection));
  const [selectedId, setSelectedId] = useState<string | null>(
    () => initialNotes?.[0]?.id ?? null,
  );
  const phone = usePhoneViewport();
  const singleColumn = useMediaQuery(SINGLE_COLUMN_QUERY) && !phone;
  const { pane: mobilePane, showDetail, showList } = useListDetailPane('list', singleColumn);
  const listRef = useRef<HTMLDivElement | null>(null);
  const detailRef = useRef<HTMLElement | null>(null);
  const [spacesDialogOpen, setSpacesDialogOpen] = useState(false);
  // "Projeye bağla": Alan Yöneticisi bu alanın düzenleme formuyla açılır.
  const [spacesDialogEditId, setSpacesDialogEditId] = useState<string | null>(null);
  const [triageOpen, setTriageOpen] = useState(false);
  const [editorEpoch, setEditorEpoch] = useState(0);
  const [saverStateEntry, setSaverStateEntry] = useState<{ key: string; state: SaverState }>({
    key: '',
    state: IDLE_SAVER_STATE,
  });
  const [editorPaused, setEditorPaused] = useState(false);
  const [titleState, setTitleState] = useState<{ key: string; value: string }>(() => ({
    key: initialNotes?.[0] ? `${initialNotes[0].id}:0` : '',
    value: initialNotes?.[0]?.title ?? '',
  }));
  const [workersAiAvailable, setWorkersAiAvailable] = useState(true);
  const [voiceOpenFor, setVoiceOpenFor] = useState<string | null>(null);
  const attachmentsRef = useRef<NoteAttachmentsHandle | null>(null);
  const [attachDisabledReason, setAttachDisabledReason] = useState<string | null>(null);
  const lastResetKey = useRef(resetKey);
  const editorRef = useRef<NoteEditorHandle | null>(null);
  const activeSaverRef = useRef<NoteSaver | null>(null);
  const activeSaverNoteIdRef = useRef<string | null>(null);
  const lastTitleVersionRef = useRef<{ key: string; version: number }>({ key: '', version: 0 });
  const titleInputRef = useRef<TitleField | null>(null);
  const pendingTitleFocusIdRef = useRef<string | null>(null);
  const spacesDialogRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const discardingRef = useRef(new Set<string>());
  const busy = creating || savingNote;
  const filterToggleRef = useRef<HTMLButtonElement | null>(null);
  const [cardMenu, setCardMenu] = useState<{
    noteId: string;
    anchor: { x: number; y: number; align?: 'start' | 'end' } | null;
  } | null>(null);
  const [undoNoteId, setUndoNoteId] = useState<string | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (undoTimer.current) clearTimeout(undoTimer.current);
    },
    [],
  );
  const notesRef = useRef<Note[]>(notes);
  notesRef.current = notes;
  // Asenkron çağrılar (ek yükleme sonrası) eski render kapanımını görmesin diye busy'nin güncel kopyası.
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useDialogTrap({
    active: spacesDialogOpen,
    dialogRef: spacesDialogRef,
    onClose: () => closeSpacesDialog(),
    disabled: savingSpaces,
  });

  function closeSpacesDialog() {
    setSpacesDialogOpen(false);
    setSpacesDialogEditId(null);
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Dil değişince notlar yeniden yüklenmesin: güncel hata metni ref'ten okunur.
  const loadErrorRef = useRef(TEXT.loadError);
  loadErrorRef.current = TEXT.loadError;
  const loadNotes = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      try {
        const loaded = await client.list(signal);
        if (signal?.aborted) return;
        setNotes(loaded);
        setFromCache(client.isFromCache?.() ?? false);
      } catch (cause) {
        if (signal?.aborted) return;
        setError(cause instanceof Error ? cause.message : loadErrorRef.current);
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    if (initialNotes !== undefined) return;
    const controller = new AbortController();
    if (lastResetKey.current !== resetKey) {
      lastResetKey.current = resetKey;
      client.reset?.();
      setFilter(defaultNotesFilter(defaultSection));
      setSelectedId(null);
      showList(false);
    }
    loadNotes(controller.signal);
    return () => controller.abort();
  }, [client, initialNotes, defaultSection, loadNotes, resetKey, refreshKey, showList]);

  // The queue sent an edit made offline: take over the server version so the next save builds on it.
  useEffect(
    () =>
      client.onQueuedSent?.((sent) => {
        setNotes((current) =>
          current.map((item) => (item.id === sent.id && item.version <= sent.version ? sent : item)),
        );
        if (activeSaverNoteIdRef.current === sent.id) activeSaverRef.current?.markSent();
        setFromCache(false);
      }),
    [client],
  );

  useEffect(() => {
    if (!fromCache) return;
    const reload = () => void loadNotes();
    window.addEventListener('online', reload);
    return () => window.removeEventListener('online', reload);
  }, [fromCache, loadNotes]);

  useEffect(() => {
    if (!focusNote) return;
    setSelectedId(focusNote.id);
    setFilter(defaultNotesFilter(focusNote.archived ? 'archive' : 'all'));
    showDetail();
  }, [focusNote, showDetail]);

  useEffect(() => {
    if (!focusSpace) return;
    setFilter({ ...defaultNotesFilter('all'), spaceKey: focusSpace.key });
    showList(false);
  }, [focusSpace, showList]);

  const sectionCounts = useMemo(() => countBySection(notes), [notes]);
  const spaceCounts = useMemo(() => countBySpace(notes), [notes]);
  const visibleNotes = useMemo(() => filterNotes(notes, filter), [notes, filter]);

  const selectedNote = useMemo(
    () => visibleNotes.find((note) => note.id === selectedId) ?? visibleNotes[0] ?? null,
    [visibleNotes, selectedId],
  );

  // Başka nota geçilince açık ses paneli kapanır; geri dönünce eski panel yeniden görünmez.
  const selectedNoteId = selectedNote?.id ?? null;
  useEffect(() => {
    setVoiceOpenFor((open) => (open !== null && open !== selectedNoteId ? null : open));
  }, [selectedNoteId]);
  const activeKey = selectedNoteId ? `${selectedNoteId}:${editorEpoch}` : '';

  // From 961px the list and the note scroll on their own: another filter starts the list at its top, another note
  // starts at its title, and a note opened from elsewhere is brought into view in the list.
  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [filter]);
  useLayoutEffect(() => {
    if (detailRef.current) detailRef.current.scrollTop = 0;
    revealInList(listRef.current, '.note-card.active');
  }, [selectedNoteId]);

  // §9.1: Başlık ve TipTap editörü aynı kaydediciyi (800 ms debounce + sürüm kilidi) paylaşır.
  const activeSaver = useMemo<NoteSaver | null>(() => {
    if (!selectedNoteId) return null;
    const baseNote =
      notesRef.current.find((item) => item.id === selectedNoteId) ?? selectedNote;
    if (!baseNote) return null;
    const key = `${selectedNoteId}:${editorEpoch}`;
    let created: NoteSaver | null = null;
    created = createNoteSaver({
      client,
      base: baseNote,
      drafts: demo ? undefined : { write: writeNoteDraft, clear: clearNoteDraft },
      onSaved: (saved) => {
        if (!mountedRef.current) return;
        setNotes((current) => current.map((item) => (item.id === saved.id ? saved : item)));
      },
      onState: (next) => {
        if (!mountedRef.current || activeSaverRef.current !== created) return;
        setSaverStateEntry({ key, state: next });
      },
    });
    return created;
    // Kaydedici seçili not + editorEpoch başına bir kez kurulur; sonraki güncellemeler syncBase ile işlenir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, selectedNoteId, editorEpoch]);

  activeSaverRef.current = activeSaver;
  activeSaverNoteIdRef.current = selectedNoteId;

  const activeSaverState =
    saverStateEntry.key === activeKey ? saverStateEntry.state : IDLE_SAVER_STATE;
  const titleValue =
    titleState.key === activeKey ? titleState.value : (selectedNote?.title ?? '');
  const titleLocked = activeSaverState.status === 'conflict' || editorPaused;

  useEffect(() => {
    if (!activeSaver) return;
    const saverNoteId = activeSaverNoteIdRef.current;
    activeSaver.setSilent(false);
    setEditorPaused(false);
    const flushNow = () => {
      activeSaver.saveDraft();
      void activeSaver.flush();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flushNow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flushNow);
      activeSaver.setSilent(true);
      void activeSaver.flush().then((res) => {
        // Sökülme anında ağ/5xx yüzünden kaydı düşen taslağı kaybetme: çevrimdışı kuyruğa bırak.
        if (!demo && !res.ok && !res.conflict && saverNoteId) {
          const draft = activeSaver.getDraft();
          const base = notesRef.current.find((item) => item.id === saverNoteId);
          if (draft && base) {
            void queueNoteEdit({ ...base, ...draft }, base.version).then(() => clearNoteDraft(saverNoteId));
          }
        }
      });
      if (saverNoteId) void discardIfBlank(saverNoteId, activeSaver);
    };
  }, [activeSaver]);

  // Telefonda notun içinden "Geri" ile listeye dönmek de notu bırakmaktır (masaüstünde iki bölme yan yanadır).
  const viewRef = useRef({ phone, mobilePane });
  viewRef.current = { phone, mobilePane };
  const prevPaneRef = useRef(mobilePane);
  useEffect(() => {
    const previous = prevPaneRef.current;
    prevPaneRef.current = mobilePane;
    if (!phone || previous !== 'detail' || mobilePane !== 'list') return;
    const noteId = activeSaverNoteIdRef.current;
    if (noteId) void discardIfBlank(noteId, activeSaverRef.current);
  }, [phone, mobilePane]);

  /**
   * "Yeni not"a basılıp hiçbir şey yazılmadan bırakılan not listede yer kaplamasın: not bırakılınca (başka nota
   * geçince, telefonda listeye dönünce, Notlar'dan çıkınca) bekleyen kayıt gönderilir, not hâlâ boşsa sessizce
   * silinir. Not hâlâ açıksa (ör. çakışma sonrası editör yenilendi) ya da sunucuda başka cihazda değiştiyse
   * (sürüm kilidi) dokunulmaz.
   */
  async function discardIfBlank(noteId: string, saver: NoteSaver | null) {
    if (discardingRef.current.has(noteId) || busyRef.current) return;
    let note = notesRef.current.find((item) => item.id === noteId);
    if (!note || !isBlankNote(note)) {
      if (!saver?.hasPending()) return;
    }
    if (saver) {
      const flushed = await saver.flush();
      if (!flushed.ok) return;
      if (!note || flushed.note.version >= note.version) note = flushed.note;
    }
    if (!note || !isBlankNote(note) || busyRef.current) return;
    const isStillOpen = () => {
      const view = viewRef.current;
      return (
        mountedRef.current &&
        activeSaverNoteIdRef.current === noteId &&
        !(view.phone && view.mobilePane === 'list')
      );
    };
    if (isStillOpen() || saver?.hasPending() || discardingRef.current.has(noteId)) return;
    discardingRef.current.add(noteId);
    try {
      const result = await client.remove(note.id, note.version);
      if (!result.ok) return;
      // Silme sürerken kullanıcı telefonda aynı notu geri açıp yazmaya başladıysa taslağı silme.
      if (isStillOpen() || saver?.hasPending()) return;
      saver?.discard();
      if (!mountedRef.current) return;
      setNotes((current) => current.filter((item) => item.id !== noteId));
      setSelectedId((current) => (current === noteId ? null : current));
    } catch {
      // Ağ hatası: boş not kalır, bir sonraki bırakışta yeniden denenir.
    } finally {
      discardingRef.current.delete(noteId);
    }
  }

  useEffect(() => {
    if (!activeSaver || !selectedNote) return;
    const sameKey = lastTitleVersionRef.current.key === activeKey;
    const versionAdvanced = sameKey && selectedNote.version > lastTitleVersionRef.current.version;
    activeSaver.syncBase(selectedNote);
    lastTitleVersionRef.current = { key: activeKey, version: selectedNote.version };
    if (
      versionAdvanced &&
      !activeSaver.hasPending() &&
      activeSaver.getState().status !== 'conflict'
    ) {
      setTitleState((current) =>
        current.key === activeKey && current.value === selectedNote.title
          ? current
          : { key: activeKey, value: selectedNote.title },
      );
    }
  }, [activeSaver, activeKey, selectedNote]);

  // §9.1: Yeni not oluşturulunca odak başlık alanında başlar.
  useEffect(() => {
    if (!selectedNoteId || pendingTitleFocusIdRef.current !== selectedNoteId) return;
    pendingTitleFocusIdRef.current = null;
    const input = titleInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [selectedNoteId]);

  function getSaverControl(noteId: string) {
    const saver = activeSaverNoteIdRef.current === noteId ? activeSaverRef.current : null;
    const editorHandle = editorRef.current?.noteId === noteId ? editorRef.current : null;
    if (!saver && !editorHandle) return null;
    return {
      pause() {
        saver?.pause();
        setEditorPaused(true);
        editorHandle?.pause();
      },
      flush(): Promise<FlushResult> {
        if (saver) return saver.flush();
        return editorHandle!.flush();
      },
      resume() {
        saver?.resume();
        setEditorPaused(false);
        editorHandle?.resume();
      },
      discard() {
        saver?.discard();
        editorHandle?.discard();
      },
    };
  }

  function handleTitleChange(rawValue: string) {
    if (!selectedNote || !activeSaver || titleLocked) return;
    const next = rawValue.replace(/[\r\n]+/g, ' ').slice(0, NOTE_TITLE_MAX);
    setTitleState({ key: activeKey, value: next });
    activeSaver.editTitle(next);
  }

  const selectedProjectSpaceId = filter.spaceKey?.startsWith('project:')
    ? filter.spaceKey.slice('project:'.length)
    : null;
  const linkedProject = useMemo(
    () => (selectedProjectSpaceId ? findProjectForSpace(projects, selectedProjectSpaceId) : null),
    [projects, selectedProjectSpaceId],
  );
  const hasActiveFilters =
    filter.query.trim() !== '' ||
    filter.spaceKey !== null ||
    filter.priority !== 'all' ||
    filter.tag !== null;

  const activeSection = normalizeSimpleSection(filter.section);

  function selectSection(section: SimpleNotesSection) {
    setFilter((current) => ({
      ...current,
      section,
      spaceKey: section === 'inbox' ? null : current.spaceKey,
      kind: 'all',
      tag: null,
    }));
    showList(false);
  }

  function handleSelectSpace(spaceKey: string | null) {
    setFilter((current) => ({
      ...current,
      section: spaceKey !== null && current.section === 'inbox' ? 'all' : current.section,
      spaceKey,
    }));
    showList(false);
  }

  function toggleTagFilter(tag: string) {
    setFilter((current) => ({
      ...current,
      tag: current.tag === tag ? null : tag,
    }));
    showList(false);
  }

  function clearFilters() {
    setFilter((current) => ({
      ...current,
      query: '',
      spaceKey: null,
      kind: 'all',
      priority: 'all',
      tag: null,
    }));
  }

  function handleSelectNote(noteId: string) {
    setSelectedId(noteId);
    showDetail();
  }

  function notify(message: string) {
    onNotice?.(demo ? TEXT.demoToast(message) : message);
  }

  async function handleCreateNote() {
    if (busy) return;
    setCreating(true);
    setError('');
    try {
      let space: Note['space'] = null;
      if (filter.spaceKey) {
        const [type, ...rest] = filter.spaceKey.split(':');
        const id = rest.join(':');
        if ((type === 'course' || type === 'project') && id) {
          space = { type, id };
        }
      }
      const draft = createEmptyNote({
        kind: 'note',
        space,
        inbox: space === null,
      });
      const result = await client.save(draft, 0);
      if (!result.ok) {
        if (result.conflict && result.serverNote) {
          setNotes((current) => [
            result.serverNote!,
            ...current.filter((item) => item.id !== result.serverNote!.id),
          ]);
        }
        setError(result.error);
        return;
      }
      pendingTitleFocusIdRef.current = result.note.id;
      setNotes((current) => [result.note, ...current]);
      setSelectedId(result.note.id);
      showDetail();
      setFilter((current) => filterRevealingNoteSimple(result.note, current));
      notify(TEXT.toastCreated);
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveTranscript(
    noteId: string,
    mediaId: string,
    result: TranscribeResult,
  ): Promise<boolean> {
    const latest = notesRef.current.find((item) => item.id === noteId);
    if (!latest || busyRef.current) return false;
    busyRef.current = true;
    setSavingNote(true);
    setError('');
    const control = getSaverControl(latest.id);
    control?.pause();
    try {
      let currentTarget = latest;
      if (control) {
        const flushed = await control.flush();
        if (!flushed.ok) {
          if (!flushed.conflict && flushed.error) setError(flushed.error);
          return false;
        }
        if (flushed.note.version >= currentTarget.version) {
          currentTarget = flushed.note;
        }
      }
      const nextMedia = currentTarget.media.map((item) =>
        item.id === mediaId
          ? {
              ...item,
              transcript: result.transcript,
              summary: result.summary,
            }
          : item,
      );
      return await saveNotePatch(
        currentTarget,
        { media: nextMedia },
        TEXT.toastTranscribed,
      );
    } finally {
      control?.resume();
      busyRef.current = false;
      setSavingNote(false);
    }
  }

  function handleExportMarkdown(target: Note) {
    const withDraftTitle =
      selectedNote?.id === target.id && titleValue !== target.title
        ? { ...target, title: titleValue }
        : target;
    const filename = downloadNoteMarkdown(withDraftTitle, { projectSpaces, courses });
    notify(TEXT.toastExported(filename));
  }

  function handlePrintNote() {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  }

  async function saveNotePatch(
    target: Note,
    patch: Partial<Note>,
    successMessage: string,
  ): Promise<boolean> {
    const next: Note = { ...target, ...patch };
    const result = await client.save(next, target.version);
    if (!result.ok) {
      if (result.conflict && result.serverNote) {
        setNotes((current) =>
          current.map((item) =>
            item.id === result.serverNote!.id ? result.serverNote! : item,
          ),
        );
      }
      setError(result.error);
      return false;
    }
    setNotes((current) =>
      current.map((item) => (item.id === result.note.id ? result.note : item)),
    );
    if (successMessage) notify(successMessage);
    return true;
  }

  async function handleUpdateNote(
    target: Note,
    patch: Partial<Note>,
    successMessage: string,
  ): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = true;
    setSavingNote(true);
    setError('');
    const control = getSaverControl(target.id);
    control?.pause();
    try {
      let latest = notesRef.current.find((item) => item.id === target.id) ?? target;
      if (control) {
        const flushed = await control.flush();
        if (!flushed.ok) {
          if (!flushed.conflict && flushed.error) setError(flushed.error);
          return false;
        }
        if (flushed.note.version >= latest.version) latest = flushed.note;
      }
      return await saveNotePatch(latest, patch, successMessage);
    } finally {
      control?.resume();
      busyRef.current = false;
      setSavingNote(false);
    }
  }

  // §5.2: Yüklenen ek nota eklenir. Bileşen art arda dosyalar için güncel notu prop'tan okur;
  // bu yüzden kayıt sonrası liste durumundan en güncel sürüm alınır.
  // Diğer kayıt akışları gibi savingNote kilidini alır ve metin/başlık kaydedicisini duraklatıp boşaltır (409 yarışı önlenir).
  async function saveMediaPatch(
    target: Note,
    buildMedia: (media: Note['media']) => Note['media'] | null,
    successMessage: string,
  ): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = true; // state güncellemesi render'a kadar gecikir; eşzamanlı çağrıyı hemen engelle
    setSavingNote(true);
    setError('');
    const control = getSaverControl(target.id);
    control?.pause();
    try {
      let latest = notesRef.current.find((n) => n.id === target.id) ?? target;
      if (control) {
        const flushed = await control.flush();
        if (!flushed.ok) {
          if (!flushed.conflict && flushed.error) setError(flushed.error);
          return false;
        }
        if (flushed.note.version >= latest.version) latest = flushed.note;
      }
      const media = buildMedia(latest.media);
      if (!media) return true;
      return await saveNotePatch(latest, { media }, successMessage);
    } finally {
      control?.resume();
      busyRef.current = false;
      setSavingNote(false);
    }
  }

  async function handleAttachMedia(target: Note, item: NoteMediaItem): Promise<boolean> {
    return saveMediaPatch(
      target,
      (media) => (media.some((m) => m.id === item.id) ? null : [...media, item]),
      TEXT.toastAttachmentAdded,
    );
  }

  // §9.1: "+ Ekle ▾" → Ses kaydı. VoiceCapture mevcut notu "oluşturulmuş" sayar; yükleme + nota ekleme burada yapılır.
  async function handleAttachVoice(
    target: Note,
    media: Note['media'][number],
    blob: Blob,
  ): Promise<VoiceSaveResult> {
    const latest = notesRef.current.find((item) => item.id === target.id) ?? target;
    if (!latest.media.some((item) => item.id === media.id) && latest.media.length >= MAX_MEDIA_PER_NOTE) {
      return { ok: false, error: TEXT.voiceLimit };
    }
    let item: NoteMediaItem = media;
    // Önizlemede (demo) ağ yok: yükleme atlanır, yalnızca bellek-içi nota eklenir.
    if (!demo) {
      const uploaded = await uploadMedia({
        id: media.id,
        noteId: target.id,
        kind: 'audio',
        name: media.name,
        mime: media.mime,
        blob,
        queueOffline: true,
      });
      if (!uploaded.ok) return { ok: false, error: uploaded.error };
      item = uploaded.item;
    }
    const attached = await handleAttachMedia(target, item);
    if (!attached) {
      // Not kaydı başarısızsa sunucuda yetim medya nesnesi bırakma.
      if (!demo) void deleteMedia(media.id);
      return { ok: false, error: TEXT.voiceAttachFailed };
    }
    return { ok: true };
  }

  function handleAddMenuAction(action: 'file' | 'paste' | 'voice') {
    if (busyRef.current || !selectedNote) return;
    if (action === 'file' || action === 'paste') {
      const handle = attachmentsRef.current;
      if (!handle) return;
      if (handle.disabledReason) {
        notify(handle.disabledReason);
        return;
      }
      if (action === 'paste') handle.paste();
      else handle.pick();
    } else {
      if (demo) {
        notify(TEXT.voiceDemoDisabled);
        return;
      }
      if (selectedNote.media.length >= MAX_MEDIA_PER_NOTE) {
        notify(TEXT.voiceLimit);
        return;
      }
      setVoiceOpenFor(selectedNote.id);
    }
  }

  // Not önce güncellenir, ardından sunucudaki dosya silinir (yetim referans kalmaz).
  async function handleRemoveMedia(target: Note, item: NoteMediaItem): Promise<boolean> {
    const ok = await saveMediaPatch(
      target,
      (media) => media.filter((m) => m.id !== item.id),
      TEXT.toastAttachmentRemoved,
    );
    if (ok && !demo) {
      void deleteMedia(item.id).then((res) => {
        if (!res.ok && (res.retryable || res.status === 401)) {
          void enqueueMediaDelete(item.id, target.id);
        }
      });
    }
    return ok;
  }

  // §4.4 editör: kendi 800 ms debounce'u ile kaydeder; sonuç yalnızca liste durumuna yansıtılır.
  function handleEditorSaved(saved: Note) {
    setNotes((current) => current.map((item) => (item.id === saved.id ? saved : item)));
  }

  // 409 → "Sunucudakini al": sunucu sürümü listeye girer, editör yeniden kurulur (yerel taslak bırakılır).
  async function handleEditorTakeServer(target: Note, serverNote: Note | null): Promise<boolean> {
    if (serverNote) {
      setNotes((current) =>
        current.map((item) => (item.id === serverNote.id ? serverNote : item)),
      );
    } else {
      setNotes((current) => current.filter((item) => item.id !== target.id));
      setSelectedId(null);
    }
    setEditorEpoch((value) => value + 1);
    notify(TEXT.toastServerTaken);
    return true;
  }

  // 409 → "Benimkini kopya olarak sakla": yerel taslak yeni notla kaydedilir; başarısızsa editör çakışmada kalır.
  async function handleEditorKeepCopy(
    target: Note,
    draft: NoteDraft,
    serverNote: Note | null,
  ): Promise<boolean> {
    const base = createEmptyNote({
      kind: target.kind,
      space: target.space,
      inbox: target.inbox,
    });
    const label = draft.title.trim() || target.title.trim() || TEXT.untitled;
    const copy: Note = {
      ...structuredClone(target),
      id: base.id,
      version: 1,
      createdAt: base.createdAt,
      updatedAt: base.updatedAt,
      title: `${label} ${TEXT.copySuffix}`.slice(0, 200),
      doc: draft.doc,
      text: draft.text,
      pinned: false,
      archived: false,
      media: [],
      drawing: null,
    };
    const result = await client.save(copy, 0);
    if (!result.ok) {
      setError(result.error);
      return false;
    }
    setNotes((current) => {
      const rest = serverNote
        ? current.map((item) => (item.id === serverNote.id ? serverNote : item))
        : current.filter((item) => item.id !== target.id);
      return [result.note, ...rest];
    });
    setSelectedId(result.note.id);
    showDetail();
    setFilter((current) => filterRevealingNoteSimple(result.note, current));
    setEditorEpoch((value) => value + 1);
    notify(TEXT.toastCopyKept(result.note.title));
    return true;
  }

  // skipConfirm: ayıklama penceresi kendi onayını gösterir (D/Enter), tarayıcı confirm()'u açılmaz.
  async function handleDeleteNote(target: Note, skipConfirm = false): Promise<boolean> {
    if (busyRef.current) return false;
    const label = noteDisplayTitle(target, TEXT.untitled);
    if (!skipConfirm && typeof confirm === 'function' && !confirm(TEXT.deleteConfirm(label))) return false;
    busyRef.current = true;
    const control = getSaverControl(target.id);
    control?.pause();
    setSavingNote(true);
    setError('');
    let deleted = false;
    try {
      const latest = notesRef.current.find((item) => item.id === target.id) ?? target;
      const result = await client.remove(latest.id, latest.version);
      if (!result.ok) {
        if (result.conflict && result.serverNote) {
          setNotes((current) =>
            current.map((item) =>
              item.id === result.serverNote!.id ? result.serverNote! : item,
            ),
          );
        }
        setError(result.error);
        return false;
      }
      deleted = true;
      control?.discard();
      setNotes((current) => current.filter((item) => item.id !== target.id));
      if (selectedId === target.id) {
        setSelectedId(null);
        showList();
      }
      notify(TEXT.toastDeleted);
      return true;
    } finally {
      if (!deleted) control?.resume();
      busyRef.current = false;
      setSavingNote(false);
    }
  }

  // Çöp kutusu: "Sil" notu kalıcı silmez, trashedAt ile işaretler; birkaç saniye "Geri al" sunulur.
  async function handleTrashNote(target: Note): Promise<boolean> {
    // Bildirim yerine "Geri al" çubuğu gösterilir (aynı mesaj iki kez görünmesin).
    const ok = await handleUpdateNote(target, { trashedAt: Date.now() }, '');
    if (!ok) return false;
    if (selectedId === target.id) showList();
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndoNoteId(target.id);
    undoTimer.current = setTimeout(() => setUndoNoteId(null), 6000);
    return true;
  }

  async function handleRestoreNote(target: Note): Promise<boolean> {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndoNoteId(null);
    return handleUpdateNote(target, { trashedAt: null }, TEXT.toastRestored);
  }

  async function handleUndoTrash() {
    const target = notesRef.current.find((item) => item.id === undoNoteId);
    if (target) await handleRestoreNote(target);
  }

  async function handleEmptyTrash() {
    const trashed = notesRef.current.filter(isTrashed);
    if (trashed.length === 0 || busyRef.current) return;
    if (typeof confirm === 'function' && !confirm(TEXT.emptyTrashConfirm(trashed.length))) return;
    for (const note of trashed) {
      const ok = await handleDeleteNote(note, true);
      if (!ok) return;
    }
    notify(TEXT.toastTrashEmptied);
  }

  function noteActions(note: Note): PopupMenuItem[] {
    if (isTrashed(note)) {
      return [
        {
          id: 'restore',
          label: TEXT.restore,
          icon: <Undo2 size={15} aria-hidden="true" />,
          disabled: busy,
          onSelect: () => void handleRestoreNote(note),
        },
        {
          id: 'delete-forever',
          label: TEXT.deleteForever,
          icon: <Trash2 size={15} aria-hidden="true" />,
          danger: true,
          disabled: busy,
          onSelect: () => void handleDeleteNote(note),
        },
      ];
    }
    return [
      {
        id: 'open',
        label: TEXT.openNote,
        icon: <FileText size={15} aria-hidden="true" />,
        onSelect: () => handleSelectNote(note.id),
      },
      {
        id: 'pin',
        label: note.pinned ? TEXT.unpin : TEXT.pin,
        icon: note.pinned ? <PinOff size={15} aria-hidden="true" /> : <Pin size={15} aria-hidden="true" />,
        disabled: busy,
        onSelect: () =>
          void handleUpdateNote(
            note,
            { pinned: !note.pinned },
            note.pinned ? TEXT.toastUnpinned : TEXT.toastPinned,
          ),
      },
      {
        id: 'archive',
        label: note.archived ? TEXT.unarchive : TEXT.archive,
        icon: note.archived ? <ArchiveRestore size={15} aria-hidden="true" /> : <Archive size={15} aria-hidden="true" />,
        disabled: busy,
        onSelect: () =>
          void handleUpdateNote(
            note,
            { archived: !note.archived },
            note.archived ? TEXT.toastUnarchived : TEXT.toastArchived,
          ),
      },
      {
        id: 'export-md',
        label: TEXT.exportMarkdown,
        icon: <Download size={15} aria-hidden="true" />,
        onSelect: () => handleExportMarkdown(note),
      },
      {
        id: 'trash',
        label: TEXT.deleteNote,
        icon: <Trash2 size={15} aria-hidden="true" />,
        danger: true,
        disabled: busy,
        onSelect: () => void handleTrashNote(note),
      },
    ];
  }

  const menuNote = cardMenu ? notes.find((item) => item.id === cardMenu.noteId) ?? null : null;
  const undoNote = undoNoteId ? notes.find((item) => item.id === undoNoteId && isTrashed(item)) ?? null : null;

  const emptyMessage = hasActiveFilters
    ? TEXT.emptySearch
    : activeSection === 'inbox'
      ? TEXT.emptyInbox
      : activeSection === 'archive'
        ? TEXT.emptyArchive
        : activeSection === 'trash'
          ? TEXT.emptyTrash
          : TEXT.emptyAll;

  const effectiveMobilePane = selectedNote ? mobilePane : 'list';

  // §9.1: sağ üstteki "⋯" menüsü ve alttaki "+ Ekle ▾" menüsü.
  const moreItems: PopupMenuItem[] = selectedNote
    ? [
        {
          id: 'export-md',
          label: TEXT.exportMarkdown,
          icon: <Download size={15} aria-hidden="true" />,
          onSelect: () => handleExportMarkdown(selectedNote),
        },
        {
          id: 'print',
          label: TEXT.printNote,
          icon: <Printer size={15} aria-hidden="true" />,
          onSelect: handlePrintNote,
        },
        {
          id: 'pin',
          label: selectedNote.pinned ? TEXT.unpin : TEXT.pin,
          icon: selectedNote.pinned ? (
            <PinOff size={15} aria-hidden="true" />
          ) : (
            <Pin size={15} aria-hidden="true" />
          ),
          disabled: busy,
          onSelect: () =>
            void handleUpdateNote(
              selectedNote,
              { pinned: !selectedNote.pinned },
              selectedNote.pinned ? TEXT.toastUnpinned : TEXT.toastPinned,
            ),
        },
        {
          id: 'archive',
          label: selectedNote.archived ? TEXT.unarchive : TEXT.archive,
          icon: selectedNote.archived ? (
            <ArchiveRestore size={15} aria-hidden="true" />
          ) : (
            <Archive size={15} aria-hidden="true" />
          ),
          disabled: busy,
          onSelect: () =>
            void handleUpdateNote(
              selectedNote,
              { archived: !selectedNote.archived },
              selectedNote.archived ? TEXT.toastUnarchived : TEXT.toastArchived,
            ),
        },
        ...(isTrashed(selectedNote)
          ? noteActions(selectedNote)
          : [
              {
                id: 'delete',
                label: TEXT.deleteNote,
                icon: <Trash2 size={15} aria-hidden="true" />,
                danger: true,
                disabled: busy,
                onSelect: () => void handleTrashNote(selectedNote),
              },
            ]),
      ]
    : [];

  const addItems: PopupMenuItem[] = [
    {
      id: 'add-file',
      label: TEXT.addPhotoPdf,
      icon: <ImageIcon size={15} aria-hidden="true" />,
      disabled: attachDisabledReason !== null,
      onSelect: () => handleAddMenuAction('file'),
    },
    {
      id: 'add-paste',
      label: TEXT.addPaste,
      icon: <ClipboardPaste size={15} aria-hidden="true" />,
      disabled: attachDisabledReason !== null,
      onSelect: () => handleAddMenuAction('paste'),
    },
    {
      id: 'add-voice',
      label: TEXT.addVoice,
      icon: <Mic size={15} aria-hidden="true" />,
      onSelect: () => handleAddMenuAction('voice'),
    },
  ];

  const detailPanel = (
    <section ref={detailRef} className="card notes-detail-panel" aria-live="polite">
      {selectedNote ? (
        <>
          <div className="notes-detail-nav">
            <button
              type="button"
              className="text-button notes-back-btn"
              data-testid="notes-back-btn"
              onClick={() => showList()}
            >
              <ArrowLeft size={16} aria-hidden="true" />
              {TEXT.detailBack}
            </button>
          </div>
          {isTrashed(selectedNote) && (
            <div className="notes-trash-banner" role="status" data-testid="trash-banner">
              <span>{TEXT.trashBanner}</span>
              <div className="notes-trash-banner-actions">
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() => void handleRestoreNote(selectedNote)}
                >
                  <Undo2 size={14} aria-hidden="true" />
                  {TEXT.restore}
                </button>
                <button
                  type="button"
                  className="text-button danger"
                  disabled={busy}
                  onClick={() => void handleDeleteNote(selectedNote)}
                >
                  {TEXT.deleteForever}
                </button>
              </div>
            </div>
          )}
          <div className="notes-detail-header">
            <div className="notes-detail-heading">
              <WrappingTitle
                wrap={!phone}
                fieldRef={titleInputRef}
                className="notes-detail-title notes-detail-title-input"
                testId="note-title-input"
                label={TEXT.titleLabel}
                placeholder={TEXT.untitled}
                maxLength={NOTE_TITLE_MAX}
                value={titleValue}
                disabled={titleLocked}
                onChange={handleTitleChange}
                onEnter={() => editorRef.current?.focus?.()}
              />
            </div>
            <PopupMenu
              className="notes-detail-actions"
              label={TEXT.moreActions}
              triggerClassName="icon-button note-more-btn"
              trigger={<MoreHorizontal size={18} aria-hidden="true" />}
              items={moreItems}
              testId="note-more-menu"
            />
          </div>

          <div className="notes-detail-layout">
            <div className="notes-detail-main">
              <NoteDetailMeta
                key={`meta:${selectedNote.id}`}
                note={selectedNote}
                projectSpaces={projectSpaces}
                courses={courses}
                busy={busy}
                onChange={(patch, message) => handleUpdateNote(selectedNote, patch, message)}
                onTagClick={toggleTagFilter}
              />
              {/* TipTap kendi DOM'unu yönetir; kardeş bileşenler (çizim paneli) eklenirken React'in
                  insertBefore/removeChild çapası editörün içine düşmesin diye ayrı kapsayıcıda tutulur. */}
              <div className="note-editor-slot">
                <ErrorBoundary scope="note-editor" key={`${selectedNote.id}:${editorEpoch}`}>
                <Suspense
                  fallback={
                    <>
                      <p className="note-editor-loading" role="status">
                        {TEXT.editorLoading}
                      </p>
                      <NoteDocView
                        doc={selectedNote.doc}
                        text={selectedNote.text}
                        emptyLabel={TEXT.noPreview}
                      />
                    </>
                  }
                >
                  <NoteEditor
                    note={selectedNote}
                    client={client}
                    saver={activeSaver ?? undefined}
                    saverState={activeSaverState}
                    paused={editorPaused}
                    handleRef={editorRef}
                    onSaved={handleEditorSaved}
                    onTakeServer={(serverNote) => handleEditorTakeServer(selectedNote, serverNote)}
                    onKeepCopy={(draft, serverNote) =>
                      handleEditorKeepCopy(selectedNote, draft, serverNote)
                    }
                  />
                </Suspense>
                </ErrorBoundary>
              </div>
              {onAddTaskToPlan && !isTrashed(selectedNote) && (() => {
                const openTasks = extractOpenTasks(selectedNote.doc);
                if (openTasks.length === 0) return null;
                const courseId = selectedNote.space?.type === 'course' ? selectedNote.space.id : null;
                return (
                  <div className="note-tasks-plan" data-testid="note-tasks-plan">
                    <span className="note-tasks-plan-title">{t('notes.openTasksTitle')}</span>
                    <ul>
                      {openTasks.map((task) => {
                        const key = `${selectedNote.id}:${task}`;
                        const done = plannedTasks[key] === true;
                        const working = planningTask === key;
                        return (
                          <li key={task}>
                            <span>{task}</span>
                            <button
                              type="button"
                              className="text-button"
                              disabled={working || done}
                              onClick={async () => {
                                setPlanningTask(key);
                                try {
                                  if (await onAddTaskToPlan(task, courseId)) {
                                    setPlannedTasks((prev) => ({ ...prev, [key]: true }));
                                  }
                                } finally {
                                  setPlanningTask(null);
                                }
                              }}
                            >
                              {done ? <Check size={14} aria-hidden="true" /> : <CalendarPlus size={14} aria-hidden="true" />}
                              {done ? t('notes.taskPlanned') : t('notes.addTaskToPlan')}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })()}
              <NoteAttachments
                key={`attachments:${selectedNote.id}`}
                note={selectedNote}
                demo={demo}
                busy={busy}
                controlRef={attachmentsRef}
                onDisabledReasonChange={setAttachDisabledReason}
                onAttachMedia={(item) => handleAttachMedia(selectedNote, item)}
                onRemoveMedia={(item) => handleRemoveMedia(selectedNote, item)}
              />
              <DrawingPanel key={`drawing:${selectedNote.id}`} note={selectedNote} />
              <NoteAudioSection
                note={selectedNote}
                demo={demo}
                busy={busy}
                workersAiAvailable={workersAiAvailable}
                onWorkersAiUnavailable={() => setWorkersAiAvailable(false)}
                onSaveTranscript={(mediaId, result) =>
                  handleSaveTranscript(selectedNote.id, mediaId, result)
                }
                onOpenSettings={onOpenSettings}
              />
              {voiceOpenFor === selectedNote.id && (
                <section className="note-voice-panel" aria-label={TEXT.voiceTitle}>
                  <VoiceCapture
                    key={selectedNote.id}
                    createNote={async () => ({ ok: true as const, note: selectedNote })}
                    attachAudio={(target, media, blob) => handleAttachVoice(target, media, blob)}
                    onDone={() => setVoiceOpenFor(null)}
                    onCancel={() => setVoiceOpenFor(null)}
                  />
                </section>
              )}
              <div className="note-add-row">
                <PopupMenu
                  className="note-add-menu"
                  label={TEXT.addMenuLabel}
                  align="start"
                  disabled={busy}
                  triggerClassName="button secondary note-add-btn"
                  trigger={
                    <>
                      <Plus size={15} aria-hidden="true" />
                      <span>{TEXT.addMenu}</span>
                      <ChevronDown size={14} aria-hidden="true" />
                    </>
                  }
                  items={addItems}
                  testId="note-add-menu"
                />
              </div>
            </div>
          </div>

          {demo && <p className="helper notes-demo-hint">{TEXT.demoHint}</p>}
        </>
      ) : (
        <Empty>{TEXT.selectPrompt}</Empty>
      )}
    </section>
  );

  // Shared by the desktop filter row and the phone "Filter" panel.
  const spacePicker = (
    <SpaceFilterMenu
      projectSpaces={projectSpaces}
      courses={courses}
      spaceCounts={spaceCounts}
      selectedSpaceKey={filter.spaceKey}
      onSelectSpace={handleSelectSpace}
      onManageSpaces={() => setSpacesDialogOpen(true)}
    />
  );
  const prioritySelect = (
    <select
      className="notes-filter-select"
      data-testid="priority-filter"
      aria-label={TEXT.priorityLabel}
      value={filter.priority}
      onChange={(event) => {
        setFilter((current) => ({
          ...current,
          priority: event.target.value as NotesFilter['priority'],
        }));
        showList(false);
      }}
    >
      <option value="all">{TEXT.allPriorities}</option>
      <option value="high">{TEXT.priorities.high}</option>
      <option value="medium">{TEXT.priorities.medium}</option>
      <option value="low">{TEXT.priorities.low}</option>
    </select>
  );
  const linkedProjectRow = selectedProjectSpaceId && (
    <div className="notes-linked-project-row" data-testid="notes-linked-project-row">
      {linkedProject ? (
        <button
          type="button"
          className="text-button"
          data-testid="notes-open-linked-project"
          disabled={!onOpenProject}
          onClick={() => onOpenProject?.(linkedProject.id)}
        >
          <FolderOpen size={14} aria-hidden="true" />
          {TEXT.openLinkedProject(linkedProject.name)}
        </button>
      ) : (
        <button
          type="button"
          className="text-button"
          data-testid="notes-link-project"
          disabled={!onProjectSpaceAction || savingSpaces}
          onClick={() => {
            setSpacesDialogEditId(selectedProjectSpaceId);
            setSpacesDialogOpen(true);
          }}
        >
          <Link2 size={14} aria-hidden="true" />
          {TEXT.linkProject}
        </button>
      )}
    </div>
  );

  return (
    <div className={phone ? 'notes-shell notes-phone' : 'notes-shell'} data-testid="notes-view">
      <div className="notes-header-bar">
        <div className="notes-sections" role="group" aria-label={TEXT.sectionsLabel}>
          {VISIBLE_SECTIONS.map((id) => (
            <button
              key={id}
              type="button"
              className={`notes-section-btn ${activeSection === id ? 'selected' : ''}`}
              aria-pressed={activeSection === id}
              data-section={id}
              aria-label={id === 'trash' ? `${TEXT.sections[id]} (${sectionCounts[id]})` : undefined}
              onClick={() => selectSection(id)}
            >
              {id === 'trash' && <Trash2 size={14} aria-hidden="true" className="notes-section-icon" />}
              <span className={id === 'trash' ? 'notes-section-label' : undefined}>{TEXT.sections[id]}</span>
              <span className="notes-count">{sectionCounts[id]}</span>
            </button>
          ))}
        </div>
        <div className="notes-create-actions">
          {sectionCounts.inbox > 0 && (
            <button
              type="button"
              className="button secondary notes-triage-btn"
              data-testid="triage-open-btn"
              aria-label={TEXT.triageOpenLabel(sectionCounts.inbox)}
              disabled={busy || loading}
              onClick={() => setTriageOpen(true)}
            >
              <ListChecks size={16} aria-hidden="true" />
              {TEXT.triageOpen}
              <span className="notes-count">{sectionCounts.inbox}</span>
            </button>
          )}
          <button
            type="button"
            className="button primary"
            data-testid="new-note-btn"
            disabled={busy || loading}
            onClick={handleCreateNote}
          >
            <Plus size={16} aria-hidden="true" />
            {creating ? TEXT.creating : TEXT.newNote}
          </button>
        </div>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span><LocalText text={error} /></span>
          <div className="notes-error-actions">
            <button
              type="button"
              className="text-button"
              onClick={() => loadNotes()}
            >
              <RefreshCw size={14} aria-hidden="true" />
              {TEXT.retry}
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={TEXT.dismissError}
              onClick={() => setError('')}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {fromCache && (
        <div className="notes-offline" role="status" data-testid="notes-offline">
          <CloudOff size={16} aria-hidden="true" />
          <span>{TEXT.offlineCopy}</span>
          <button type="button" className="text-button" onClick={() => loadNotes()}>
            {TEXT.retry}
          </button>
        </div>
      )}

      {loading ? (
        <section className="card notes-loading" role="status">
          <p>{TEXT.loading}</p>
        </section>
      ) : (
        <div className="notes-workspace" data-mobile-pane={effectiveMobilePane}>
          <section className="card notes-list-pane" aria-label={TEXT.sections[activeSection]}>
            <div className="notes-list-controls">
              <label className="notes-search-box">
                <Search size={15} aria-hidden="true" />
                <input
                  type="search"
                  aria-label={TEXT.searchLabel}
                  placeholder={TEXT.searchPlaceholder}
                  value={filter.query}
                  onChange={(event) =>
                    setFilter((current) => ({ ...current, query: event.target.value }))
                  }
                />
                {filter.query && (
                  <button
                    type="button"
                    className="icon-button notes-search-clear"
                    aria-label={TEXT.clearSearch}
                    onClick={() => setFilter((current) => ({ ...current, query: '' }))}
                  >
                    <X size={14} />
                  </button>
                )}
              </label>

              {phone ? (
                <PhoneNoteFilters
                  picker={spacePicker}
                  activeCount={filter.priority === 'all' ? 0 : 1}
                  buttonRef={filterToggleRef}
                >
                  {prioritySelect}
                  {linkedProjectRow}
                </PhoneNoteFilters>
              ) : (
                <>
                  <div className="notes-filter-row">
                    {spacePicker}
                    {prioritySelect}
                  </div>
                  {linkedProjectRow}
                </>
              )}

              {(filter.tag !== null || hasActiveFilters) && (
                <div className="notes-active-filters">
                  {filter.tag !== null && (
                    <button
                      type="button"
                      className="notes-active-tag-pill"
                      data-testid="active-tag-filter"
                      aria-label={TEXT.removeTagFilter(filter.tag)}
                      onClick={() => toggleTagFilter(filter.tag!)}
                    >
                      <span>#{filter.tag}</span>
                      <X size={12} aria-hidden="true" />
                    </button>
                  )}
                  {phone && filter.priority !== 'all' && (
                    <button
                      type="button"
                      className="notes-active-tag-pill"
                      data-testid="active-priority-filter"
                      aria-label={TEXT.removePriorityFilter(TEXT.priorities[filter.priority])}
                      onClick={() => {
                        setFilter((current) => ({ ...current, priority: 'all' }));
                        // This button disappears: keep keyboard and screen reader focus in the filters.
                        filterToggleRef.current?.focus();
                      }}
                    >
                      <span>{TEXT.priorities[filter.priority]}</span>
                      <X size={12} aria-hidden="true" />
                    </button>
                  )}
                  <span className="notes-list-count">{TEXT.noteCount(visibleNotes.length)}</span>
                  <button type="button" className="text-button" onClick={clearFilters}>
                    {TEXT.clearFilters}
                  </button>
                </div>
              )}
            </div>

            {visibleNotes.length === 0 ? (
              <Empty>{emptyMessage}</Empty>
            ) : (
              <div ref={listRef} className="notes-list">
                {visibleNotes.map((note) => {
                  const space = resolveSpace(note.space, projectSpaces, courses);
                  const active = selectedNote?.id === note.id;
                  const cardTitle = noteDisplayTitle(note, TEXT.untitled);
                  const cardPreview = notePreview(note);
                  const showPriority =
                    note.priority === 'high' || note.priority === 'medium';
                  const hasFooter = Boolean(space || showPriority || note.tags.length > 0);
                  const thumbSrc = drawingPreviewSrc(note);

                  const trashed = isTrashed(note);
                  return (
                    <SwipeNoteCard
                      key={note.id}
                      className={`note-card ${active ? 'active' : ''}`}
                      noteId={note.id}
                      disabled={busy}
                      left={
                        trashed
                          ? null
                          : {
                              label: TEXT.swipeTrash,
                              icon: <Trash2 size={18} aria-hidden="true" />,
                              tone: 'danger',
                              onTrigger: () => void handleTrashNote(note),
                            }
                      }
                      right={
                        trashed
                          ? {
                              label: TEXT.swipeRestore,
                              icon: <Undo2 size={18} aria-hidden="true" />,
                              tone: 'accent',
                              onTrigger: () => void handleRestoreNote(note),
                            }
                          : {
                              label: note.archived ? TEXT.swipeUnarchive : TEXT.swipeArchive,
                              icon: note.archived ? (
                                <ArchiveRestore size={18} aria-hidden="true" />
                              ) : (
                                <Archive size={18} aria-hidden="true" />
                              ),
                              tone: 'accent',
                              onTrigger: () =>
                                void handleUpdateNote(
                                  note,
                                  { archived: !note.archived },
                                  note.archived ? TEXT.toastUnarchived : TEXT.toastArchived,
                                ),
                            }
                      }
                      onMenu={(anchor) => setCardMenu({ noteId: note.id, anchor })}
                    >
                      <button
                        type="button"
                        className="icon-button note-card-more"
                        aria-label={TEXT.cardMore(cardTitle)}
                        aria-haspopup="dialog"
                        onClick={(event) => {
                          const rect = event.currentTarget.getBoundingClientRect();
                          setCardMenu({ noteId: note.id, anchor: { x: rect.right, y: rect.bottom + 4, align: 'end' } });
                        }}
                      >
                        <MoreHorizontal size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="note-card-main"
                        aria-current={active ? 'true' : undefined}
                        onClick={() => handleSelectNote(note.id)}
                      >
                        <div className="note-card-top">
                          <strong className="note-card-title">{cardTitle}</strong>
                          <div className="note-card-flags">
                            {note.pinned && (
                              <span className="note-flag" title={TEXT.pinnedBadge}>
                                <Pin size={12} aria-hidden="true" />
                              </span>
                            )}
                            <time dateTime={new Date(note.updatedAt).toISOString()}>
                              {formatNoteDate(note.updatedAt, intl)}
                            </time>
                          </div>
                        </div>
                        {thumbSrc && (
                          <img
                            className="note-list-drawing"
                            src={thumbSrc}
                            alt={TEXT.drawingThumbAlt}
                            loading="lazy"
                          />
                        )}
                        {cardPreview && <p className="note-card-excerpt">{cardPreview}</p>}
                      </button>

                      {hasFooter && (
                        <div className="note-card-footer">
                          {space && (
                            <span className="note-card-space">
                              <i
                                className="notes-space-dot"
                                style={{ background: space.color }}
                              />
                              <span>{space.code}</span>
                            </span>
                          )}
                          {showPriority && note.priority && (
                            <span
                              className="note-card-priority"
                              data-priority={note.priority}
                            >
                              {TEXT.priorityShort[note.priority]}
                            </span>
                          )}
                          {note.tags.length > 0 && (
                            <div className="note-card-tags">
                              {note.tags.slice(0, 5).map((tag) => (
                                <button
                                  key={tag}
                                  type="button"
                                  className={`note-card-tag ${filter.tag === tag ? 'selected' : ''}`}
                                  aria-pressed={filter.tag === tag}
                                  data-card-tag={tag}
                                  onClick={() => toggleTagFilter(tag)}
                                >
                                  #{tag}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </SwipeNoteCard>
                  );
                })}
              </div>
            )}
            {activeSection === 'trash' && sectionCounts.trash > 0 && (
              <div className="notes-trash-footer">
                <p>{TEXT.trashHint}</p>
                <button
                  type="button"
                  className="text-button notes-empty-trash"
                  data-testid="empty-trash-btn"
                  disabled={busy}
                  onClick={() => void handleEmptyTrash()}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  {TEXT.emptyTrashBtn}
                </button>
              </div>
            )}
          </section>

          {detailPanel}
        </div>
      )}

      {menuNote && cardMenu && (
        <NoteActionSheet
          title={noteDisplayTitle(menuNote, TEXT.untitled)}
          items={noteActions(menuNote)}
          anchor={cardMenu.anchor}
          sheet={phone}
          closeLabel={TEXT.closeMenu}
          onClose={() => setCardMenu(null)}
        />
      )}

      {undoNote && (
        <div className="notes-undo-bar" role="status" data-testid="notes-undo-bar">
          <span>{TEXT.toastTrashed}</span>
          <button type="button" className="text-button notes-undo-btn" disabled={busy} onClick={() => void handleUndoTrash()}>
            <Undo2 size={14} aria-hidden="true" />
            {TEXT.undo}
          </button>
        </div>
      )}

      {triageOpen && (
        <InboxTriage
          notes={notes}
          projectSpaces={projectSpaces}
          courses={courses}
          busy={busy}
          locale={intl}
          onUpdate={handleUpdateNote}
          onDelete={(target) => handleTrashNote(target)}
          onOpen={(noteId) => {
            const target = notesRef.current.find((item) => item.id === noteId);
            setTriageOpen(false);
            if (!target) return;
            setSelectedId(noteId);
            setFilter((current) => filterRevealingNoteSimple(target, current));
            showDetail();
          }}
          onClose={() => setTriageOpen(false)}
        />
      )}

      {spacesDialogOpen && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !savingSpaces) {
              closeSpacesDialog();
            }
          }}
        >
          <div
            ref={spacesDialogRef}
            className="modal notes-spaces-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="notes-spaces-modal-title"
            data-testid="project-spaces-dialog"
          >
            <header>
              <h2 id="notes-spaces-modal-title">{TEXT.manageSpacesTitle}</h2>
              <button
                type="button"
                className="icon-button"
                disabled={savingSpaces}
                aria-label={TEXT.closeDialog}
                onClick={closeSpacesDialog}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </header>
            <ProjectSpaceManager
              projectSpaces={projectSpaces}
              spaceCounts={spaceCounts}
              selectedSpaceKey={filter.spaceKey}
              busy={savingSpaces}
              onSelectSpace={(spaceKey) => {
                handleSelectSpace(spaceKey);
                closeSpacesDialog();
              }}
              onAction={onProjectSpaceAction}
              onEditingChange={onEditingChange}
              projects={projects}
              initialEditSpaceId={spacesDialogEditId}
              onOpenProject={
                onOpenProject
                  ? (projectId) => {
                      closeSpacesDialog();
                      onOpenProject(projectId);
                    }
                  : undefined
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}
