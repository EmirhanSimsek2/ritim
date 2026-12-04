import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  FileText,
  FlaskConical,
  Inbox,
  Layers,
  Lightbulb,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import Empty from '../components/Empty';
import type { ProjectSpace } from '../lib/model';
import type { Note, NoteKind } from '../lib/notes';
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
  filterNotes,
  listSpaces,
  resolveSpace,
  type NotePriority,
  type NotesFilter,
  type NotesSection,
} from './filter';

const TEXT = {
  sectionsLabel: 'Not görünümleri',
  sections: {
    inbox: 'Gelen Kutusu',
    all: 'Tümü',
    spaces: 'Alanlar',
    archive: 'Arşiv',
  } as Record<NotesSection, string>,
  newNote: 'Yeni not',
  creating: 'Oluşturuluyor…',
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
  projectsHeading: 'Proje alanları',
  allSpaces: 'Tüm alanlar',
  noProjects: 'Henüz proje alanı yok.',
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
  bomHeading: 'Malzeme listesi (BOM)',
  linksHeading: 'Bağlantılar',
  demoHint: 'Önizleme modunda değişiklikler yalnızca bu oturumda tutulur; ağ çağrısı yapılmaz.',
  toastCreated: 'Yeni not oluşturuldu',
  toastPinned: 'Not sabitlendi',
  toastUnpinned: 'Sabitleme kaldırıldı',
  toastArchived: 'Not arşivlendi',
  toastUnarchived: 'Not arşivden çıkarıldı',
  toastDeleted: 'Not silindi',
  loadError: 'Notlar yüklenemedi.',
};

type Props = {
  demo?: boolean;
  projectSpaces: readonly ProjectSpace[];
  resetKey?: number;
  client?: NotesClient;
  initialNotes?: readonly Note[];
  initialSection?: NotesSection;
  onNotice?: (message: string) => void;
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
  resetKey = 0,
  client: providedClient,
  initialNotes,
  initialSection = 'inbox',
  onNotice,
}: Props) {
  const client = useMemo(
    () => providedClient ?? (demo ? createMemoryNotesClient() : createApiNotesClient()),
    [providedClient, demo],
  );
  const [notes, setNotes] = useState<Note[]>(() => (initialNotes ? [...initialNotes] : []));
  const [loading, setLoading] = useState(initialNotes === undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<NotesFilter>(() => defaultNotesFilter(initialSection));
  const [selectedId, setSelectedId] = useState<string | null>(
    () => initialNotes?.[0]?.id ?? null,
  );
  const lastResetKey = useRef(resetKey);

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
  }, [client, initialNotes, initialSection, loadNotes, resetKey]);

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

  const hasActiveFilters =
    filter.query.trim() !== '' ||
    filter.kind !== 'all' ||
    filter.priority !== 'all' ||
    filter.tag !== null;

  function selectSection(section: NotesSection) {
    setFilter((current) => ({
      ...current,
      section,
      spaceKey: section === 'spaces' ? current.spaceKey : null,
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

  async function handleCreateNote() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      let space: Note['space'] = null;
      if (filter.section === 'spaces' && filter.spaceKey) {
        const [type, id] = filter.spaceKey.split(':');
        if ((type === 'course' || type === 'project') && id) {
          space = { type, id };
        }
      }
      const draft = createEmptyNote({
        kind: filter.kind !== 'all' ? filter.kind : 'note',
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
      setNotes((current) => [result.note, ...current]);
      setSelectedId(result.note.id);
      if (filter.section === 'archive') {
        setFilter((current) => ({ ...current, section: space ? 'spaces' : 'inbox' }));
      }
      notify(TEXT.toastCreated);
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateNote(target: Note, patch: Partial<Note>, successMessage: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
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
        return;
      }
      setNotes((current) =>
        current.map((item) => (item.id === result.note.id ? result.note : item)),
      );
      notify(successMessage);
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteNote(target: Note) {
    if (busy) return;
    const label = target.title.trim() || TEXT.untitled;
    if (typeof confirm === 'function' && !confirm(TEXT.deleteConfirm(label))) return;
    setBusy(true);
    setError('');
    try {
      const result = await client.remove(target.id, target.version);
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
      setNotes((current) => current.filter((item) => item.id !== target.id));
      if (selectedId === target.id) setSelectedId(null);
      notify(TEXT.toastDeleted);
    } finally {
      setBusy(false);
    }
  }

  const emptyMessage = hasActiveFilters
    ? TEXT.emptySearch
    : filter.section === 'inbox'
      ? TEXT.emptyInbox
      : filter.section === 'spaces'
        ? TEXT.emptySpaces
        : filter.section === 'archive'
          ? TEXT.emptyArchive
          : TEXT.emptyAll;

  const selectedSpace = selectedNote ? resolveSpace(selectedNote.space, projectSpaces) : null;

  return (
    <div className="notes-shell" data-testid="notes-view">
      <div className="notes-header-bar">
        <div className="notes-sections" role="group" aria-label={TEXT.sectionsLabel}>
          {(
            [
              { id: 'inbox', icon: Inbox },
              { id: 'all', icon: FileText },
              { id: 'spaces', icon: Layers },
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
        <button
          type="button"
          className="button primary"
          disabled={busy || loading}
          onClick={handleCreateNote}
        >
          <Plus size={16} aria-hidden="true" />
          {busy ? TEXT.creating : TEXT.newNote}
        </button>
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
            <div>
              <h3>{TEXT.projectsHeading}</h3>
              {spaces.projects.length > 0 ? (
                <div className="notes-spaces-grid">
                  {spaces.projects.map((space) => (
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
              ) : (
                <p className="muted">{TEXT.noProjects}</p>
              )}
            </div>
          </div>
        </section>
      )}

      {loading ? (
        <section className="card notes-loading" role="status">
          <p>{TEXT.loading}</p>
        </section>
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
                      <strong className="note-card-title">
                        {note.title.trim() || TEXT.untitled}
                      </strong>
                      <p className="note-card-excerpt">
                        {note.text.trim() || TEXT.noPreview}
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

          <section className="card notes-detail-panel" aria-live="polite">
            {selectedNote ? (
              <>
                <div className="notes-detail-header">
                  <div>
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
                        <span className="note-meta-pill">
                          {TEXT.stages[selectedNote.stage]}
                        </span>
                      )}
                      {selectedNote.priority && (
                        <span className="note-meta-pill">
                          {TEXT.priorities[selectedNote.priority]}
                        </span>
                      )}
                    </div>
                    <h2 className="notes-detail-title">
                      {selectedNote.title.trim() || TEXT.untitled}
                    </h2>
                  </div>
                  <div className="notes-detail-actions">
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

                {selectedNote.tags.length > 0 && (
                  <div className="note-card-tags notes-detail-tags">
                    {selectedNote.tags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        className="notes-tag-chip"
                        onClick={() =>
                          setFilter((current) => ({ ...current, tag }))
                        }
                      >
                        #{tag}
                      </button>
                    ))}
                  </div>
                )}

                <div className="notes-detail-body">
                  {selectedNote.text.trim() ? (
                    <p>{selectedNote.text}</p>
                  ) : (
                    <p className="muted">{TEXT.noPreview}</p>
                  )}
                </div>

                {selectedNote.bom.length > 0 && (
                  <div className="notes-detail-block">
                    <h3>{TEXT.bomHeading}</h3>
                    <ul className="notes-bom-preview">
                      {selectedNote.bom.map((item) => (
                        <li key={item.id} className={item.done ? 'done' : ''}>
                          <span>
                            <strong>{item.part}</strong>
                            {item.note && <small>{item.note}</small>}
                          </span>
                          <span className="pill">×{item.qty}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {selectedNote.links.length > 0 && (
                  <div className="notes-detail-block">
                    <h3>{TEXT.linksHeading}</h3>
                    <ul className="notes-links-preview">
                      {selectedNote.links.map((link) => (
                        <li key={link.id}>
                          <a
                            href={link.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-button"
                          >
                            {link.label || link.url}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {demo && <p className="helper notes-demo-hint">{TEXT.demoHint}</p>}
              </>
            ) : (
              <Empty>{TEXT.selectPrompt}</Empty>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
