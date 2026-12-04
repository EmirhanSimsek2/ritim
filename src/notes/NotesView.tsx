import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  Download,
  FileText,
  FlaskConical,
  Inbox,
  Layers,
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
  createNoteFromTemplate,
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
  collectTags,
  countBySection,
  countBySpace,
  defaultNotesFilter,
  filterRevealingNote,
  filterNotes,
  listSpaces,
  resolveSpace,
  type NotePriority,
  type NotesFilter,
  type NotesSection,
} from './filter';
import type { NoteStage } from './board';
import IdeaBoard from './IdeaBoard';
import NoteAudioSection from './NoteAudioSection';
import NoteAttachments from './NoteAttachments';
import NoteDetailMeta from './NoteDetailMeta';
import NoteDocView from './NoteDocView';
import DrawingPanel from './DrawingPanel';
import { drawingPreviewSrc, type DrawingScene } from './drawing';
import { noteDisplayTitle, notePreview } from './preview';
import ProjectSpaceManager from './ProjectSpaceManager';
import '../notes.css';

// §4.4: TipTap + lowlight ilk açılış paketine girmez; Notlar sekmesi bir not gösterince yüklenir.
const NoteEditor = lazy(() => import('./NoteEditor'));

const TEXT = {
  editorLoading: 'Editör yükleniyor…',
  copySuffix: '(kopya)',
  toastServerTaken: 'Sunucudaki sürüm yüklendi',
  toastCopyKept: (title: string) => `Değişikliklerin "${title}" olarak kopyalandı`,
  sectionsLabel: 'Not görünümleri',
  sections: {
    inbox: 'Gelen Kutusu',
    all: 'Tümü',
    spaces: 'Alanlar',
    board: 'Fikir Panosu',
    archive: 'Arşiv',
  } as Record<NotesSection, string>,
  newNote: 'Yeni not',
  newIdea: 'Yeni fikir',
  creating: 'Oluşturuluyor…',
  templateCreateLabel: 'Şablonla yeni not oluştur',
  templateBarLabel: 'Şablon ekle',
  templateApplyHint: 'Mevcut içerik korunur; boş değilse sona eklenir.',
  exportMarkdown: '.md indir',
  printNote: 'Yazdır',
  loading: 'Notların yükleniyor…',
  retry: 'Yeniden dene',
  dismissError: 'Uyarıyı kapat',
  searchLabel: 'Notlarda ara',
  searchPlaceholder: 'Başlık, metin, #etiket veya malzeme ara…',
  clearSearch: 'Aramayı temizle',
  kindLabel: 'Tür filtresi',
  priorityLabel: 'Öncelik filtresi',
  allKinds: 'Tüm türler',
  allPriorities: 'Tüm öncelikler',
  allTags: 'Tüm etiketler',
  clearFilters: 'Filtreleri temizle',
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
  stages: {
    idea: 'Fikir',
    research: 'Araştırma',
    design: 'Tasarım',
    prototype: 'Prototip',
    done: 'Tamamlandı',
  } as Record<NonNullable<Note['stage']>, string>,
  coursesHeading: 'Ders alanları',
  allSpaces: 'Tüm alanlar',
  titleLabel: 'Not başlığı',
  untitled: 'Başlıksız not',
  noPreview: 'Henüz içerik eklenmedi.',
  pinnedBadge: 'Sabit',
  inboxBadge: 'Gelen kutusu',
  archivedBadge: 'Arşivde',
  bomCount: (done: number, total: number) => `Malzeme ${done}/${total}`,
  linkCount: (count: number) => `${count} bağlantı`,
  noteCount: (count: number) => `${count} not`,
  emptySearch: 'Aramana veya seçili filtrelere uyan not bulunamadı.',
  emptyInbox: 'Gelen kutun boş. Yeni bir notla hızlıca başlayabilirsin.',
  emptyAll: 'Henüz not eklemedin. Yeni not düğmesiyle ilk notunu oluştur.',
  emptySpaces: 'Bu alanda henüz not yok.',
  emptyBoard: 'Henüz proje fikri eklemedin.',
  emptyArchive: 'Arşivlenmiş not yok.',
  selectPrompt: 'İçeriğini görmek için soldan bir not seç veya yeni bir not oluştur.',
  selectIdeaPrompt: 'Ayrıntılarını ve malzeme listesini görmek için panodan bir fikir seç.',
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
  toastTemplateCreated: (label: string) => `${label} şablonuyla not oluşturuldu`,
  toastTemplateApplied: (label: string) => `${label} şablonu nota eklendi`,
  toastExported: (filename: string) => `${filename} indirildi`,
  toastPinned: 'Not sabitlendi',
  toastUnpinned: 'Sabitleme kaldırıldı',
  toastArchived: 'Not arşivlendi',
  toastUnarchived: 'Not arşivden çıkarıldı',
  toastDeleted: 'Not silindi',
  toastAttachmentAdded: 'Ek nota eklendi',
  toastAttachmentRemoved: 'Ek silindi',
  toastStageMoved: (stage: string) => `Aşama "${stage}" olarak güncellendi`,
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
  initialSection = 'inbox',
  onProjectSpaceAction,
  onEditingChange,
  onNotice,
  onOpenSettings,
}: Props) {
  const client = useMemo(
    () => providedClient ?? (demo ? createMemoryNotesClient() : createApiNotesClient()),
    [providedClient, demo],
  );
  const [notes, setNotes] = useState<Note[]>(() => (initialNotes ? [...initialNotes] : []));
  const [loading, setLoading] = useState(initialNotes === undefined);
  const [creating, setCreating] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<NotesFilter>(() => defaultNotesFilter(initialSection));
  const [selectedId, setSelectedId] = useState<string | null>(
    () => initialNotes?.[0]?.id ?? null,
  );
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
  const mountedRef = useRef(true);
  const busy = creating || savingNote;
  const notesRef = useRef<Note[]>(notes);
  notesRef.current = notes;
  // Asenkron çağrılar (ek yükleme sonrası) eski render kapanımını görmesin diye busy'nin güncel kopyası.
  const busyRef = useRef(busy);
  busyRef.current = busy;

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
      setFilter(defaultNotesFilter(initialSection));
      setSelectedId(null);
    }
    loadNotes(controller.signal);
    return () => controller.abort();
  }, [client, initialNotes, initialSection, loadNotes, resetKey, refreshKey]);

  useEffect(() => {
    if (!focusNote) return;
    setSelectedId(focusNote.id);
    setFilter(defaultNotesFilter(focusNote.archived ? 'archive' : 'all'));
  }, [focusNote]);

  const sectionCounts = useMemo(() => countBySection(notes), [notes]);
  const spaceCounts = useMemo(() => countBySpace(notes), [notes]);
  const spaces = useMemo(() => listSpaces(projectSpaces), [projectSpaces]);
  const availableTags = useMemo(
    () => collectTags(notes, filter.section),
    [notes, filter.section],
  );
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
    (filter.section !== 'board' && filter.kind !== 'all') ||
    filter.priority !== 'all' ||
    filter.tag !== null;

  function selectSection(section: NotesSection) {
    setFilter((current) => ({
      ...current,
      section,
      spaceKey: section === 'spaces' ? current.spaceKey : null,
      kind: section === 'board' ? 'all' : current.kind,
      tag: null,
    }));
  }

  function clearFilters() {
    setFilter((current) => ({
      ...current,
      query: '',
      kind: 'all',
      priority: 'all',
      tag: null,
    }));
  }

  function notify(message: string) {
    onNotice?.(demo ? `Önizleme · ${message}` : message);
  }

  const activeCourseId =
    filter.section === 'spaces' && filter.spaceKey?.startsWith('course:')
      ? filter.spaceKey.slice('course:'.length)
      : null;

  async function handleCreateNote() {
    if (busy) return;
    setCreating(true);
    setError('');
    try {
      let space: Note['space'] = null;
      if (filter.section === 'spaces' && filter.spaceKey) {
        const [type, id] = filter.spaceKey.split(':');
        if ((type === 'course' || type === 'project') && id) {
          space = { type, id };
        }
      }
      const kind: NoteKind =
        filter.section === 'board'
          ? 'idea'
          : filter.kind !== 'all'
            ? filter.kind
            : 'note';
      const draft = createEmptyNote({
        kind,
        space,
        inbox: filter.section === 'board' ? false : space === null,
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
      setFilter((current) => filterRevealingNote(result.note, current));
      notify(TEXT.toastCreated);
    } finally {
      setCreating(false);
    }
  }

  async function handleCreateFromTemplate(templateId: NoteTemplateId) {
    if (busy) return;
    setCreating(true);
    setError('');
    try {
      let space: Note['space'] = null;
      if (filter.section === 'spaces' && filter.spaceKey) {
        const [type, id] = filter.spaceKey.split(':');
        if ((type === 'course' || type === 'project') && id) {
          space = { type, id };
        }
      }
      const draft = createNoteFromTemplate(templateId, {
        activeCourseId,
        space: templateId === 'course-lab' && activeCourseId ? null : space,
        inbox:
          templateId === 'project-idea' && filter.section === 'board'
            ? false
            : space === null && !(templateId === 'course-lab' && activeCourseId),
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
      setFilter((current) => filterRevealingNote(result.note, current));
      const templateMeta = NOTE_TEMPLATES.find((item) => item.id === templateId);
      notify(TEXT.toastTemplateCreated(templateMeta?.label ?? TEXT.newNote));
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
    setFilter((current) => filterRevealingNote(result.note, current));
    setEditorEpoch((value) => value + 1);
    notify(TEXT.toastCopyKept(result.note.title));
    return true;
  }

  async function handleMoveIdeaStage(target: Note, nextStage: NoteStage): Promise<boolean> {
    const ok = await handleUpdateNote(
      target,
      { stage: nextStage },
      TEXT.toastStageMoved(TEXT.stages[nextStage]),
    );
    if (ok) setSelectedId(target.id);
    return ok;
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
      if (selectedId === target.id) setSelectedId(null);
      notify(TEXT.toastDeleted);
    } finally {
      if (!deleted) control?.resume();
      busyRef.current = false;
      setSavingNote(false);
    }
  }

  const emptyMessage = hasActiveFilters
    ? TEXT.emptySearch
    : filter.section === 'inbox'
      ? TEXT.emptyInbox
      : filter.section === 'spaces'
        ? TEXT.emptySpaces
        : filter.section === 'board'
          ? TEXT.emptyBoard
          : filter.section === 'archive'
            ? TEXT.emptyArchive
            : TEXT.emptyAll;

  const selectedSpace = selectedNote ? resolveSpace(selectedNote.space, projectSpaces) : null;

  const detailPanel = (
    <section className="card notes-detail-panel" aria-live="polite">
      {selectedNote ? (
        <>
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
                onTagClick={(tag) => setFilter((current) => ({ ...current, tag }))}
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
        <Empty>{filter.section === 'board' ? TEXT.selectIdeaPrompt : TEXT.selectPrompt}</Empty>
      )}
    </section>
  );

  return (
    <div className="notes-shell" data-testid="notes-view">
      <div className="notes-header-bar">
        <div className="notes-sections" role="group" aria-label={TEXT.sectionsLabel}>
          {(
            [
              { id: 'inbox', icon: Inbox },
              { id: 'all', icon: FileText },
              { id: 'spaces', icon: Layers },
              { id: 'board', icon: Lightbulb },
              { id: 'archive', icon: Archive },
            ] as const
          ).map(({ id, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`notes-section-btn ${filter.section === id ? 'selected' : ''}`}
              aria-pressed={filter.section === id}
              data-section={id}
              onClick={() => selectSection(id)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{TEXT.sections[id]}</span>
              <span className="notes-count">{sectionCounts[id]}</span>
            </button>
          ))}
        </div>
        <div className="notes-create-actions" role="group" aria-label={TEXT.templateCreateLabel}>
          {NOTE_TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              className="button secondary"
              data-template-create={template.id}
              disabled={busy || loading}
              title={template.description}
              onClick={() => handleCreateFromTemplate(template.id)}
            >
              <KindIcon kind={template.kind} />
              {template.label}
            </button>
          ))}
          <button
            type="button"
            className="button primary"
            disabled={busy || loading}
            onClick={handleCreateNote}
          >
            <Plus size={16} aria-hidden="true" />
            {creating ? TEXT.creating : filter.section === 'board' ? TEXT.newIdea : TEXT.newNote}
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

      <section className="card notes-controls">
        <div className="notes-search-row">
          <label className="notes-search-box">
            <Search size={16} aria-hidden="true" />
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
                <X size={15} />
              </button>
            )}
          </label>
          <div className="notes-select-filters">
            {filter.section !== 'board' && (
              <select
                aria-label={TEXT.kindLabel}
                value={filter.kind}
                onChange={(event) =>
                  setFilter((current) => ({
                    ...current,
                    kind: event.target.value as NotesFilter['kind'],
                  }))
                }
              >
                <option value="all">{TEXT.allKinds}</option>
                <option value="note">{TEXT.kinds.note}</option>
                <option value="idea">{TEXT.kinds.idea}</option>
                <option value="lab">{TEXT.kinds.lab}</option>
              </select>
            )}
            <select
              aria-label={TEXT.priorityLabel}
              value={filter.priority}
              onChange={(event) =>
                setFilter((current) => ({
                  ...current,
                  priority: event.target.value as NotesFilter['priority'],
                }))
              }
            >
              <option value="all">{TEXT.allPriorities}</option>
              <option value="high">{TEXT.priorities.high}</option>
              <option value="medium">{TEXT.priorities.medium}</option>
              <option value="low">{TEXT.priorities.low}</option>
            </select>
          </div>
        </div>

        {availableTags.length > 0 && (
          <div className="notes-tag-bar" role="group" aria-label={TEXT.allTags}>
            <button
              type="button"
              className={`notes-tag-chip ${filter.tag === null ? 'selected' : ''}`}
              aria-pressed={filter.tag === null}
              onClick={() => setFilter((current) => ({ ...current, tag: null }))}
            >
              {TEXT.allTags}
            </button>
            {availableTags.slice(0, 12).map((tag) => (
              <button
                key={tag}
                type="button"
                className={`notes-tag-chip ${filter.tag === tag ? 'selected' : ''}`}
                aria-pressed={filter.tag === tag}
                onClick={() =>
                  setFilter((current) => ({
                    ...current,
                    tag: current.tag === tag ? null : tag,
                  }))
                }
              >
                #{tag}
              </button>
            ))}
          </div>
        )}
      </section>

      {filter.section === 'spaces' && (
        <section className="card notes-spaces-panel" aria-label={TEXT.sections.spaces}>
          <div className="notes-spaces-header">
            <button
              type="button"
              className={`notes-space-chip ${filter.spaceKey === null ? 'selected' : ''}`}
              aria-pressed={filter.spaceKey === null}
              onClick={() => setFilter((current) => ({ ...current, spaceKey: null }))}
            >
              <span>{TEXT.allSpaces}</span>
              <span className="notes-count">{sectionCounts.spaces}</span>
            </button>
          </div>
          <div className="notes-spaces-groups">
            <div>
              <h3>{TEXT.coursesHeading}</h3>
              <div className="notes-spaces-grid">
                {spaces.courses.map((space) => (
                  <button
                    key={space.key}
                    type="button"
                    className={`notes-space-chip ${filter.spaceKey === space.key ? 'selected' : ''}`}
                    aria-pressed={filter.spaceKey === space.key}
                    onClick={() =>
                      setFilter((current) => ({
                        ...current,
                        spaceKey: current.spaceKey === space.key ? null : space.key,
                      }))
                    }
                  >
                    <i className="notes-space-dot" style={{ background: space.color }} />
                    <span className="notes-space-name">{space.name}</span>
                    <small>{space.code}</small>
                    <span className="notes-count">{spaceCounts[space.key] ?? 0}</span>
                  </button>
                ))}
              </div>
            </div>
            <ProjectSpaceManager
              projectSpaces={projectSpaces}
              spaceCounts={spaceCounts}
              selectedSpaceKey={filter.spaceKey}
              busy={savingSpaces}
              onSelectSpace={(spaceKey) =>
                setFilter((current) => ({ ...current, spaceKey }))
              }
              onAction={onProjectSpaceAction}
              onEditingChange={onEditingChange}
            />
          </div>
        </section>
      )}

      {loading ? (
        <section className="card notes-loading" role="status">
          <p>{TEXT.loading}</p>
        </section>
      ) : filter.section === 'board' ? (
        <div className="notes-board-stack">
          <IdeaBoard
            ideas={visibleNotes}
            totalIdeasCount={sectionCounts.board}
            hasActiveFilters={hasActiveFilters}
            activeTag={filter.tag}
            projectSpaces={projectSpaces}
            selectedNoteId={selectedNote?.id ?? null}
            busy={busy}
            onSelectNote={setSelectedId}
            onMoveStage={handleMoveIdeaStage}
            onTagClick={(tag) =>
              setFilter((current) => ({
                ...current,
                tag: current.tag === tag ? null : tag,
              }))
            }
            onClearFilters={clearFilters}
            onCreateIdea={handleCreateNote}
          />
          {detailPanel}
        </div>
      ) : (
        <div className="notes-workspace">
          <section className="card notes-list-panel" aria-label={TEXT.sections[filter.section]}>
            <div className="card-heading">
              <div>
                <h2>{TEXT.sections[filter.section]}</h2>
                <p>{TEXT.noteCount(visibleNotes.length)}</p>
              </div>
              {hasActiveFilters && (
                <button type="button" className="text-button" onClick={clearFilters}>
                  {TEXT.clearFilters}
                </button>
              )}
            </div>

            {visibleNotes.length === 0 ? (
              <Empty>{emptyMessage}</Empty>
            ) : (
              <div className="notes-list">
                {visibleNotes.map((note) => {
                  const space = resolveSpace(note.space, projectSpaces);
                  const active = selectedNote?.id === note.id;
                  const doneBom = note.bom.filter((item) => item.done).length;
                  const cardTitle = noteDisplayTitle(note, TEXT.untitled);
                  const cardPreview = notePreview(note);
                  return (
                    <button
                      key={note.id}
                      type="button"
                      className={`note-card ${active ? 'active' : ''}`}
                      aria-current={active ? 'true' : undefined}
                      onClick={() => setSelectedId(note.id)}
                    >
                      <div className="note-card-top">
                        <span className="note-kind-badge">
                          <KindIcon kind={note.kind} />
                          {TEXT.kinds[note.kind]}
                        </span>
                        <div className="note-card-flags">
                          {note.pinned && (
                            <span className="note-flag" title={TEXT.pinnedBadge}>
                              <Pin size={13} aria-hidden="true" />
                            </span>
                          )}
                          <time dateTime={new Date(note.updatedAt).toISOString()}>
                            {formatNoteDate(note.updatedAt)}
                          </time>
                        </div>
                      </div>
                      <strong className="note-card-title">{cardTitle}</strong>
                      {drawingPreviewSrc(note) && (
                        <img
                          className="note-list-drawing"
                          src={drawingPreviewSrc(note)!}
                          alt={TEXT.drawingThumbAlt}
                          loading="lazy"
                        />
                      )}
                      <p className="note-card-excerpt">
                        {cardPreview || TEXT.noPreview}
                      </p>
                      <div className="note-card-meta">
                        {space && (
                          <span className="note-space-pill">
                            <i className="notes-space-dot" style={{ background: space.color }} />
                            {space.code}
                          </span>
                        )}
                        {note.stage && (
                          <span className="note-meta-pill">{TEXT.stages[note.stage]}</span>
                        )}
                        {note.priority && (
                          <span className="note-meta-pill">{TEXT.priorities[note.priority]}</span>
                        )}
                        {note.bom.length > 0 && (
                          <span className="note-meta-pill">
                            {TEXT.bomCount(doneBom, note.bom.length)}
                          </span>
                        )}
                        {note.links.length > 0 && (
                          <span className="note-meta-pill">
                            {TEXT.linkCount(note.links.length)}
                          </span>
                        )}
                      </div>
                      {note.tags.length > 0 && (
                        <div className="note-card-tags">
                          {note.tags.slice(0, 5).map((tag) => (
                            <span key={tag}>#{tag}</span>
                          ))}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {detailPanel}
        </div>
      )}
    </div>
  );
}
