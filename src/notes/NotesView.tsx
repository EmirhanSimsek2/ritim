import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Download,
  FileText,
  FlaskConical,
  Lightbulb,
  Pin,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import Empty from '../components/Empty';
import ErrorBoundary from '../components/ErrorBoundary';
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
import type { ProjectSpace } from '../lib/model';
import type { Note, NoteKind } from '../lib/notes';
import { deleteMedia, type NoteMediaItem } from '../lib/media';
import { downloadNoteMarkdown } from '../lib/note-export';
import {
  NOTE_TEMPLATES,
  applyNoteTemplate,
  type NoteTemplateId,
} from '../lib/note-templates';
import type { ProjectSpaceAction } from '../lib/project-spaces';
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
import NoteAttachments from './NoteAttachments';
import NoteDetailMeta from './NoteDetailMeta';
import NoteDocView from './NoteDocView';
import DrawingPanel from './DrawingPanel';
import { drawingPreviewSrc, type DrawingScene } from './drawing';
import { noteDisplayTitle, notePreview } from './preview';
import ProjectSpaceManager from './ProjectSpaceManager';
import SpaceFilterMenu from './SpaceFilterMenu';
import '../notes.css';

// §4.4: TipTap + lowlight ilk açılış paketine girmez; Notlar sekmesi bir not gösterince yüklenir.
const NoteEditor = lazy(() => import('./NoteEditor'));

const VISIBLE_SECTIONS: readonly SimpleNotesSection[] = ['all', 'inbox', 'archive'];

function normalizeSimpleSection(section: NotesSection): SimpleNotesSection {
  return section === 'inbox' || section === 'archive' ? section : 'all';
}

const TEXT = {
  editorLoading: 'Editör yükleniyor…',
  copySuffix: '(kopya)',
  toastServerTaken: 'Sunucudaki sürüm yüklendi',
  toastCopyKept: (title: string) => `Değişikliklerin "${title}" olarak kopyalandı`,
  sectionsLabel: 'Not görünümleri',
  sections: {
    all: 'Tümü',
    inbox: 'Gelen Kutusu',
    archive: 'Arşiv',
  } as Record<SimpleNotesSection, string>,
  newNote: 'Yeni not',
  creating: 'Oluşturuluyor…',
  templateBarLabel: 'Şablon ekle',
  templateApplyHint: 'Mevcut içerik korunur; boş değilse sona eklenir.',
  exportMarkdown: '.md indir',
  printNote: 'Yazdır',
  loading: 'Notların yükleniyor…',
  retry: 'Yeniden dene',
  dismissError: 'Uyarıyı kapat',
  searchLabel: 'Notlarda ara',
  searchPlaceholder: 'Notlarda ara…',
  clearSearch: 'Aramayı temizle',
  priorityLabel: 'Öncelik filtresi',
  allPriorities: 'Tüm öncelikler',
  clearFilters: 'Filtreleri temizle',
  removeTagFilter: (tag: string) => `#${tag} etiket filtresini kaldır`,
  manageSpacesTitle: 'Alanları düzenle',
  closeDialog: 'Pencereyi kapat',
  kinds: {
    note: 'Not',
    idea: 'Fikir',
    lab: 'Lab / Ders',
  } as Record<NoteKind, string>,
  priorities: {
    high: 'Yüksek öncelik',
    medium: 'Orta öncelik',
    low: 'Düşük öncelik',
  } as Record<NotePriority, string>,
  priorityShort: {
    high: 'Yüksek',
    medium: 'Orta',
    low: 'Düşük',
  } as Record<NotePriority, string>,
  stages: {
    idea: 'Fikir',
    research: 'Araştırma',
    design: 'Tasarım',
    prototype: 'Prototip',
    done: 'Tamamlandı',
  } as Record<NonNullable<Note['stage']>, string>,
  titleLabel: 'Not başlığı',
  untitled: 'Başlıksız not',
  noPreview: 'Henüz içerik eklenmedi.',
  pinnedBadge: 'Sabit',
  inboxBadge: 'Gelen kutusu',
  archivedBadge: 'Arşivde',
  noteCount: (count: number) => `${count} not`,
  emptySearch: 'Aramana veya seçili filtrelere uyan not bulunamadı.',
  emptyInbox: 'Gelen kutun boş. Yeni bir notla hızlıca başlayabilirsin.',
  emptyAll: 'Henüz not eklemedin. Yeni not düğmesiyle ilk notunu oluştur.',
  emptyArchive: 'Arşivlenmiş not yok.',
  selectPrompt: 'İçeriğini görmek için soldan bir not seç veya yeni bir not oluştur.',
  detailBack: 'Listeye dön',
  pin: 'Sabitle',
  unpin: 'Sabitlemeyi kaldır',
  archive: 'Arşivle',
  unarchive: 'Arşivden çıkar',
  deleteNote: 'Sil',
  deleteConfirm: (title: string) =>
    `"${title}" notu ve bağlı ekleri kalıcı olarak silinsin mi?`,
  demoHint: 'Önizleme modunda değişiklikler yalnızca bu oturumda tutulur; ağ çağrısı yapılmaz.',
  toastCreated: 'Yeni not oluşturuldu',
  toastTemplateApplied: (label: string) => `${label} şablonu nota eklendi`,
  toastExported: (filename: string) => `${filename} indirildi`,
  toastPinned: 'Not sabitlendi',
  toastUnpinned: 'Sabitleme kaldırıldı',
  toastArchived: 'Not arşivlendi',
  toastUnarchived: 'Not arşivden çıkarıldı',
  toastDeleted: 'Not silindi',
  toastAttachmentAdded: 'Ek nota eklendi',
  toastAttachmentRemoved: 'Ek silindi',
  toastTranscribed: 'Ses kaydı yazıya döküldü',
  loadError: 'Notlar yüklenemedi.',
  drawingBusy: 'Başka bir kayıt sürüyor; biraz sonra yeniden dene.',
  drawingSaveError: 'Çizim kaydedilemedi.',
  toastDrawingSaved: 'Çizim kaydedildi',
  drawingThumbAlt: 'Çizim önizlemesi',
};

type Props = {
  demo?: boolean;
  projectSpaces: readonly ProjectSpace[];
  savingSpaces?: boolean;
  resetKey?: number;
  refreshKey?: number;
  focusNote?: { id: string; archived: boolean; nonce: number } | null;
  client?: NotesClient;
  initialNotes?: readonly Note[];
  initialSection?: NotesSection;
  onProjectSpaceAction?: (action: ProjectSpaceAction) => Promise<boolean>;
  onEditingChange?: (editing: boolean) => void;
  onNotice?: (message: string) => void;
  onOpenSettings?: () => void;
};

const IDLE_SAVER_STATE: SaverState = {
  status: 'idle',
  error: '',
  serverNote: null,
};

function formatNoteDate(ms: number): string {
  try {
    return new Date(ms).toLocaleDateString('tr-TR', {
      day: 'numeric',
      month: 'short',
    });
  } catch {
    return '';
  }
}

function KindIcon({ kind }: { kind: NoteKind }) {
  if (kind === 'idea') return <Lightbulb size={15} aria-hidden="true" />;
  if (kind === 'lab') return <FlaskConical size={15} aria-hidden="true" />;
  return <FileText size={15} aria-hidden="true" />;
}

export default function NotesView({
  demo = false,
  projectSpaces,
  savingSpaces = false,
  resetKey = 0,
  refreshKey = 0,
  focusNote = null,
  client: providedClient,
  initialNotes,
  initialSection = 'all',
  onProjectSpaceAction,
  onEditingChange,
  onNotice,
  onOpenSettings,
}: Props) {
  const defaultSection = normalizeSimpleSection(initialSection);
  const client = useMemo(
    () => providedClient ?? (demo ? createMemoryNotesClient() : createApiNotesClient()),
    [providedClient, demo],
  );
  const [notes, setNotes] = useState<Note[]>(() => (initialNotes ? [...initialNotes] : []));
  const [loading, setLoading] = useState(initialNotes === undefined);
  const [creating, setCreating] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<NotesFilter>(() => defaultNotesFilter(defaultSection));
  const [selectedId, setSelectedId] = useState<string | null>(
    () => initialNotes?.[0]?.id ?? null,
  );
  const [mobilePane, setMobilePane] = useState<'list' | 'detail'>('list');
  const [spacesDialogOpen, setSpacesDialogOpen] = useState(false);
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
  const lastResetKey = useRef(resetKey);
  const editorRef = useRef<NoteEditorHandle | null>(null);
  const activeSaverRef = useRef<NoteSaver | null>(null);
  const activeSaverNoteIdRef = useRef<string | null>(null);
  const lastTitleVersionRef = useRef<{ key: string; version: number }>({ key: '', version: 0 });
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const pendingTitleFocusIdRef = useRef<string | null>(null);
  const spacesDialogRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const busy = creating || savingNote;
  const notesRef = useRef<Note[]>(notes);
  notesRef.current = notes;
  // Asenkron çağrılar (ek yükleme sonrası) eski render kapanımını görmesin diye busy'nin güncel kopyası.
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useDialogTrap({
    active: spacesDialogOpen,
    dialogRef: spacesDialogRef,
    onClose: () => setSpacesDialogOpen(false),
    disabled: savingSpaces,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadNotes = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      try {
        const loaded = await client.list(signal);
        if (signal?.aborted) return;
        setNotes(loaded);
      } catch (cause) {
        if (signal?.aborted) return;
        setError(cause instanceof Error ? cause.message : TEXT.loadError);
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
      setMobilePane('list');
    }
    loadNotes(controller.signal);
    return () => controller.abort();
  }, [client, initialNotes, defaultSection, loadNotes, resetKey, refreshKey]);

  useEffect(() => {
    if (!focusNote) return;
    setSelectedId(focusNote.id);
    setFilter(defaultNotesFilter(focusNote.archived ? 'archive' : 'all'));
    setMobilePane('detail');
  }, [focusNote]);

  const sectionCounts = useMemo(() => countBySection(notes), [notes]);
  const spaceCounts = useMemo(() => countBySpace(notes), [notes]);
  const visibleNotes = useMemo(() => filterNotes(notes, filter), [notes, filter]);

  const selectedNote = useMemo(
    () => visibleNotes.find((note) => note.id === selectedId) ?? visibleNotes[0] ?? null,
    [visibleNotes, selectedId],
  );
  const selectedNoteId = selectedNote?.id ?? null;
  const activeKey = selectedNoteId ? `${selectedNoteId}:${editorEpoch}` : '';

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
    activeSaver.setSilent(false);
    setEditorPaused(false);
    const flushNow = () => {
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
      flushNow();
    };
  }, [activeSaver]);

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

  function handleTitleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    editorRef.current?.focus?.();
  }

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
    setMobilePane('list');
  }

  function handleSelectSpace(spaceKey: string | null) {
    setFilter((current) => ({
      ...current,
      section: spaceKey !== null && current.section === 'inbox' ? 'all' : current.section,
      spaceKey,
    }));
    setMobilePane('list');
  }

  function toggleTagFilter(tag: string) {
    setFilter((current) => ({
      ...current,
      tag: current.tag === tag ? null : tag,
    }));
    setMobilePane('list');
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
    setMobilePane('detail');
  }

  function notify(message: string) {
    onNotice?.(demo ? `Önizleme · ${message}` : message);
  }

  const activeCourseId = filter.spaceKey?.startsWith('course:')
    ? filter.spaceKey.slice('course:'.length)
    : null;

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
      setMobilePane('detail');
      setFilter((current) => filterRevealingNoteSimple(result.note, current));
      notify(TEXT.toastCreated);
    } finally {
      setCreating(false);
    }
  }

  async function handleApplyTemplate(target: Note, templateId: NoteTemplateId) {
    if (busyRef.current) return;
    busyRef.current = true;
    setSavingNote(true);
    setError('');
    const control = getSaverControl(target.id);
    control?.pause();
    try {
      let currentTarget = notesRef.current.find((item) => item.id === target.id) ?? target;
      if (control) {
        const flushed = await control.flush();
        if (!flushed.ok) {
          if (!flushed.conflict && flushed.error) setError(flushed.error);
          return;
        }
        if (flushed.note.version >= currentTarget.version) {
          currentTarget = flushed.note;
        }
      }
      const templateMeta = NOTE_TEMPLATES.find((item) => item.id === templateId);
      const next = applyNoteTemplate(currentTarget, templateId, { activeCourseId });
      await saveNotePatch(
        currentTarget,
        {
          kind: next.kind,
          stage: next.stage,
          space: next.space,
          inbox: next.inbox,
          doc: next.doc,
          text: next.text,
          bom: next.bom,
        },
        TEXT.toastTemplateApplied(templateMeta?.label ?? TEXT.newNote),
      );
    } finally {
      control?.resume();
      busyRef.current = false;
      setSavingNote(false);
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
    const filename = downloadNoteMarkdown(withDraftTitle, { projectSpaces });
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
    notify(successMessage);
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

  // Not önce güncellenir, ardından sunucudaki dosya silinir (yetim referans kalmaz).
  async function handleRemoveMedia(target: Note, item: NoteMediaItem): Promise<boolean> {
    const ok = await saveMediaPatch(
      target,
      (media) => media.filter((m) => m.id !== item.id),
      TEXT.toastAttachmentRemoved,
    );
    if (ok) void deleteMedia(item.id);
    return ok;
  }

  // §5.1: çizim = sahne JSON + SVG önizleme; metin/başlık kaydedicisi bekleyen değişikliği önce yazar (409 önlenir).
  async function handleSaveDrawing(
    target: Note,
    scene: DrawingScene,
    svg: string,
  ): Promise<string | null> {
    if (busyRef.current) return TEXT.drawingBusy;
    busyRef.current = true;
    setSavingNote(true);
    setError('');
    const control = getSaverControl(target.id);
    control?.pause();
    try {
      let current = notesRef.current.find((item) => item.id === target.id) ?? target;
      if (control) {
        const flushed = await control.flush();
        if (!flushed.ok) return flushed.error || TEXT.drawingSaveError;
        if (flushed.note.version >= current.version) current = flushed.note;
      }
      const next: Note = { ...current, drawing: { updatedAt: Date.now(), svg } };
      const result = await client.save(next, current.version, scene);
      if (!result.ok) {
        if (result.conflict && result.serverNote) {
          setNotes((list) =>
            list.map((item) => (item.id === result.serverNote!.id ? result.serverNote! : item)),
          );
        }
        return result.error || TEXT.drawingSaveError;
      }
      setNotes((list) => list.map((item) => (item.id === result.note.id ? result.note : item)));
      notify(TEXT.toastDrawingSaved);
      return null;
    } finally {
      control?.resume();
      busyRef.current = false;
      setSavingNote(false);
    }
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
    setMobilePane('detail');
    setFilter((current) => filterRevealingNoteSimple(result.note, current));
    setEditorEpoch((value) => value + 1);
    notify(TEXT.toastCopyKept(result.note.title));
    return true;
  }

  async function handleDeleteNote(target: Note) {
    if (busyRef.current) return;
    const label = noteDisplayTitle(target, TEXT.untitled);
    if (typeof confirm === 'function' && !confirm(TEXT.deleteConfirm(label))) return;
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
        return;
      }
      deleted = true;
      control?.discard();
      setNotes((current) => current.filter((item) => item.id !== target.id));
      if (selectedId === target.id) {
        setSelectedId(null);
        setMobilePane('list');
      }
      notify(TEXT.toastDeleted);
    } finally {
      if (!deleted) control?.resume();
      busyRef.current = false;
      setSavingNote(false);
    }
  }

  const emptyMessage = hasActiveFilters
    ? TEXT.emptySearch
    : activeSection === 'inbox'
      ? TEXT.emptyInbox
      : activeSection === 'archive'
        ? TEXT.emptyArchive
        : TEXT.emptyAll;

  const selectedSpace = selectedNote ? resolveSpace(selectedNote.space, projectSpaces) : null;
  const effectiveMobilePane = selectedNote ? mobilePane : 'list';

  const detailPanel = (
    <section className="card notes-detail-panel" aria-live="polite">
      {selectedNote ? (
        <>
          <div className="notes-detail-nav">
            <button
              type="button"
              className="text-button notes-back-btn"
              data-testid="notes-back-btn"
              onClick={() => setMobilePane('list')}
            >
              <ArrowLeft size={16} aria-hidden="true" />
              {TEXT.detailBack}
            </button>
          </div>
          <div className="notes-detail-header">
            <div className="notes-detail-heading">
              <div className="note-card-meta">
                <span className="note-kind-badge">
                  <KindIcon kind={selectedNote.kind} />
                  {TEXT.kinds[selectedNote.kind]}
                </span>
                {selectedSpace && (
                  <span className="note-space-pill">
                    <i
                      className="notes-space-dot"
                      style={{ background: selectedSpace.color }}
                    />
                    {selectedSpace.name}
                  </span>
                )}
                {selectedNote.inbox && !selectedNote.archived && (
                  <span className="note-meta-pill">{TEXT.inboxBadge}</span>
                )}
                {selectedNote.archived && (
                  <span className="note-meta-pill">{TEXT.archivedBadge}</span>
                )}
                {selectedNote.stage && (
                  <span className="note-meta-pill">{TEXT.stages[selectedNote.stage]}</span>
                )}
                {selectedNote.priority && (
                  <span className="note-meta-pill">{TEXT.priorities[selectedNote.priority]}</span>
                )}
              </div>
              <input
                ref={titleInputRef}
                type="text"
                className="notes-detail-title notes-detail-title-input"
                data-testid="note-title-input"
                aria-label={TEXT.titleLabel}
                placeholder={TEXT.untitled}
                maxLength={NOTE_TITLE_MAX}
                value={titleValue}
                disabled={titleLocked}
                onChange={(event) => handleTitleChange(event.target.value)}
                onKeyDown={handleTitleKeyDown}
              />
            </div>
            <div className="notes-detail-actions">
              <button
                type="button"
                className="button secondary"
                onClick={() => handleExportMarkdown(selectedNote)}
              >
                <Download size={15} aria-hidden="true" />
                {TEXT.exportMarkdown}
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={handlePrintNote}
              >
                <Printer size={15} aria-hidden="true" />
                {TEXT.printNote}
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() =>
                  handleUpdateNote(
                    selectedNote,
                    { pinned: !selectedNote.pinned },
                    selectedNote.pinned ? TEXT.toastUnpinned : TEXT.toastPinned,
                  )
                }
              >
                <Pin size={15} aria-hidden="true" />
                {selectedNote.pinned ? TEXT.unpin : TEXT.pin}
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() =>
                  handleUpdateNote(
                    selectedNote,
                    { archived: !selectedNote.archived },
                    selectedNote.archived ? TEXT.toastUnarchived : TEXT.toastArchived,
                  )
                }
              >
                {selectedNote.archived ? (
                  <ArchiveRestore size={15} aria-hidden="true" />
                ) : (
                  <Archive size={15} aria-hidden="true" />
                )}
                {selectedNote.archived ? TEXT.unarchive : TEXT.archive}
              </button>
              <button
                type="button"
                className="button secondary danger"
                disabled={busy}
                onClick={() => handleDeleteNote(selectedNote)}
              >
                <Trash2 size={15} aria-hidden="true" />
                {TEXT.deleteNote}
              </button>
            </div>
          </div>

          <div className="notes-detail-layout">
            <div className="notes-detail-main">
              <div
                className="notes-template-bar"
                role="group"
                aria-label={TEXT.templateBarLabel}
                title={TEXT.templateApplyHint}
              >
                <span className="notes-template-bar-label">{TEXT.templateBarLabel}:</span>
                {NOTE_TEMPLATES.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    className="button secondary notes-template-btn"
                    data-template-apply={template.id}
                    disabled={busy}
                    title={template.description}
                    onClick={() => handleApplyTemplate(selectedNote, template.id)}
                  >
                    <KindIcon kind={template.kind} />
                    {template.label}
                  </button>
                ))}
              </div>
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
              <DrawingPanel
                key={selectedNote.id}
                note={selectedNote}
                client={client}
                busy={busy}
                onSaveDrawing={handleSaveDrawing}
              />
            </div>
            <div className="notes-detail-side">
              <NoteDetailMeta
                key={selectedNote.id}
                note={selectedNote}
                projectSpaces={projectSpaces}
                busy={busy}
                onChange={(patch, message) => handleUpdateNote(selectedNote, patch, message)}
                onTagClick={toggleTagFilter}
              />
              <NoteAttachments
                key={`attachments:${selectedNote.id}`}
                note={selectedNote}
                demo={demo}
                busy={busy}
                onAttachMedia={(item) => handleAttachMedia(selectedNote, item)}
                onRemoveMedia={(item) => handleRemoveMedia(selectedNote, item)}
              />
            </div>
          </div>

          {demo && <p className="helper notes-demo-hint">{TEXT.demoHint}</p>}
        </>
      ) : (
        <Empty>{TEXT.selectPrompt}</Empty>
      )}
    </section>
  );

  return (
    <div className="notes-shell" data-testid="notes-view">
      <div className="notes-header-bar">
        <div className="notes-sections" role="group" aria-label={TEXT.sectionsLabel}>
          {VISIBLE_SECTIONS.map((id) => (
            <button
              key={id}
              type="button"
              className={`notes-section-btn ${activeSection === id ? 'selected' : ''}`}
              aria-pressed={activeSection === id}
              data-section={id}
              onClick={() => selectSection(id)}
            >
              <span>{TEXT.sections[id]}</span>
              <span className="notes-count">{sectionCounts[id]}</span>
            </button>
          ))}
        </div>
        <div className="notes-create-actions">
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
          <span>{error}</span>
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

              <div className="notes-filter-row">
                <SpaceFilterMenu
                  projectSpaces={projectSpaces}
                  spaceCounts={spaceCounts}
                  selectedSpaceKey={filter.spaceKey}
                  onSelectSpace={handleSelectSpace}
                  onManageSpaces={() => setSpacesDialogOpen(true)}
                />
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
                    setMobilePane('list');
                  }}
                >
                  <option value="all">{TEXT.allPriorities}</option>
                  <option value="high">{TEXT.priorities.high}</option>
                  <option value="medium">{TEXT.priorities.medium}</option>
                  <option value="low">{TEXT.priorities.low}</option>
                </select>
              </div>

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
              <div className="notes-list">
                {visibleNotes.map((note) => {
                  const space = resolveSpace(note.space, projectSpaces);
                  const active = selectedNote?.id === note.id;
                  const cardTitle = noteDisplayTitle(note, TEXT.untitled);
                  const cardPreview = notePreview(note);
                  const showPriority =
                    note.priority === 'high' || note.priority === 'medium';
                  const hasFooter = Boolean(space || showPriority || note.tags.length > 0);
                  const thumbSrc = drawingPreviewSrc(note);

                  return (
                    <article
                      key={note.id}
                      className={`note-card ${active ? 'active' : ''}`}
                      data-note-id={note.id}
                    >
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
                              {formatNoteDate(note.updatedAt)}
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
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {detailPanel}
        </div>
      )}

      {spacesDialogOpen && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !savingSpaces) {
              setSpacesDialogOpen(false);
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
                onClick={() => setSpacesDialogOpen(false)}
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
                setSpacesDialogOpen(false);
              }}
              onAction={onProjectSpaceAction}
              onEditingChange={onEditingChange}
            />
          </div>
        </div>
      )}
    </div>
  );
}
