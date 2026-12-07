import {
  useMemo,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { useT } from '../i18n/index.ts';
import { ChevronLeft, ChevronRight, Pin, Plus } from 'lucide-react';
import Empty from '../components/Empty';
import type { Course, ProjectSpace } from '../lib/model';
import type { Note } from '../lib/notes';
import { resolveSpace, type NotePriority } from './filter';
import {
  adjacentStage,
  canMoveIdeaToStage,
  groupIdeasByStage,
  IDEA_DRAG_MIME,
  IDEA_STAGES,
  readDraggedNoteId,
  resolveIdeaStage,
  stageForKey,
  type NoteStage,
} from './board';

// Metinler i18n anahtarlarından (idea.*) seçili dilde üretilir.
function useText() {
  const t = useT();
  return useMemo(
    () => ({
      heading: t('idea.heading'),
      ideaCount: (count: number) => t('idea.count', { count }),
      hint: t('idea.hint'),
      clearFilters: t('idea.clearFilters'),
      newIdea: t('idea.newIdea'),
      emptyNoIdeas: t('idea.emptyNoIdeas'),
      emptyFiltered: t('idea.emptyFiltered'),
      columnLabel: (stage: string, count: number) => t('idea.columnLabel', { stage, count }),
      emptyColumn: t('idea.emptyColumn'),
      dropHere: t('idea.dropHere'),
      untitled: t('idea.untitled'),
      unstagedBadge: t('idea.unstaged'),
      pinnedBadge: t('idea.pinned'),
      bomCount: (done: number, total: number) => t('idea.bomCount', { done, total }),
      linkCount: (count: number) => t('idea.linkCount', { count }),
      priorities: {
        high: t('notes.priorityHigh'),
        medium: t('notes.priorityMedium'),
        low: t('notes.priorityLow'),
      } as Record<NotePriority, string>,
      movePrev: (title: string, stage: string) => t('idea.movePrev', { title, stage }),
      moveNext: (title: string, stage: string) => t('idea.moveNext', { title, stage }),
      firstStage: t('idea.firstStage'),
      lastStage: t('idea.lastStage'),
      stageSelect: (title: string) => t('idea.stageSelect', { title }),
      movedAnnouncement: (title: string, stage: string) => t('idea.moved', { title, stage }),
      stageLabels: {
        idea: t('idea.stage.idea'),
        research: t('idea.stage.research'),
        design: t('idea.stage.design'),
        prototype: t('idea.stage.prototype'),
        done: t('idea.stage.done'),
      } as Record<NoteStage, string>,
    }),
    [t],
  );
}

type Props = {
  ideas: readonly Note[];
  totalIdeasCount: number;
  hasActiveFilters: boolean;
  activeTag?: string | null;
  projectSpaces: readonly ProjectSpace[];
  courses?: readonly Course[];
  selectedNoteId: string | null;
  busy: boolean;
  onSelectNote: (id: string) => void;
  onMoveStage: (note: Note, stage: NoteStage) => Promise<boolean>;
  onTagClick?: (tag: string) => void;
  onClearFilters?: () => void;
  onCreateIdea?: () => void;
};

export default function IdeaBoard({
  ideas,
  totalIdeasCount,
  hasActiveFilters,
  activeTag = null,
  projectSpaces,
  courses,
  selectedNoteId,
  busy,
  onSelectNote,
  onMoveStage,
  onTagClick,
  onClearFilters,
  onCreateIdea,
}: Props) {
  const TEXT = useText();
  const IDEA_STAGE_LABELS = TEXT.stageLabels;
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<NoteStage | null>(null);
  const [announcement, setAnnouncement] = useState('');

  const columns = useMemo(() => groupIdeasByStage(ideas), [ideas]);

  async function moveNote(note: Note, target: NoteStage) {
    if (busy || !canMoveIdeaToStage(note, target)) return;
    const ok = await onMoveStage(note, target);
    if (ok) {
      const title = note.title.trim() || TEXT.untitled;
      setAnnouncement(TEXT.movedAnnouncement(title, IDEA_STAGE_LABELS[target]));
    }
  }

  function handleDragStart(event: DragEvent<HTMLElement>, note: Note) {
    if (busy) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(IDEA_DRAG_MIME, note.id);
    event.dataTransfer.setData('text/plain', note.id);
    event.dataTransfer.effectAllowed = 'move';
    setDraggingId(note.id);
  }

  function handleDragEnd() {
    setDraggingId(null);
    setDragOverStage(null);
  }

  function handleColumnDragOver(event: DragEvent<HTMLElement>, stage: NoteStage) {
    if (busy) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dragOverStage !== stage) setDragOverStage(stage);
  }

  function handleColumnDragLeave(event: DragEvent<HTMLElement>, stage: NoteStage) {
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    setDragOverStage((current) => (current === stage ? null : current));
  }

  function handleColumnDrop(event: DragEvent<HTMLElement>, stage: NoteStage) {
    event.preventDefault();
    const droppedId = draggingId ?? readDraggedNoteId(event.dataTransfer);
    setDraggingId(null);
    setDragOverStage(null);
    if (!droppedId || busy) return;
    const found = ideas.find((item) => item.id === droppedId);
    if (!found || !canMoveIdeaToStage(found, stage)) return;
    void moveNote(found, stage);
  }

  function handleCardKeyDown(event: KeyboardEvent<HTMLElement>, note: Note) {
    if (busy || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
    ) {
      return;
    }
    const nextStage = stageForKey(note.stage, event.key);
    if (!nextStage || !canMoveIdeaToStage(note, nextStage)) return;
    event.preventDefault();
    void moveNote(note, nextStage);
  }

  return (
    <section className="card idea-board-panel" aria-label={TEXT.heading} data-testid="idea-board">
      <div className="card-heading idea-board-heading">
        <div>
          <h2>{TEXT.heading}</h2>
          <p>
            {TEXT.ideaCount(ideas.length)} · {TEXT.hint}
          </p>
        </div>
        {hasActiveFilters && onClearFilters && (
          <button type="button" className="text-button" onClick={onClearFilters}>
            {TEXT.clearFilters}
          </button>
        )}
      </div>

      <span className="notes-sr-only" role="status" aria-live="polite">
        {announcement}
      </span>

      {ideas.length === 0 ? (
        <div className="idea-board-empty">
          <Empty>{hasActiveFilters ? TEXT.emptyFiltered : TEXT.emptyNoIdeas}</Empty>
          {hasActiveFilters && onClearFilters ? (
            <button type="button" className="button secondary" onClick={onClearFilters}>
              {TEXT.clearFilters}
            </button>
          ) : (
            totalIdeasCount === 0 &&
            onCreateIdea && (
              <button
                type="button"
                className="button primary"
                disabled={busy}
                onClick={onCreateIdea}
              >
                <Plus size={15} aria-hidden="true" />
                {TEXT.newIdea}
              </button>
            )
          )}
        </div>
      ) : (
        <div className="idea-board-columns">
          {IDEA_STAGES.map((stage, stageIndex) => {
            const items = columns[stage];
            const label = IDEA_STAGE_LABELS[stage];
            const isOver = dragOverStage === stage;
            return (
              <section
                key={stage}
                className={isOver ? 'idea-board-column drag-over' : 'idea-board-column'}
                data-stage={stage}
                aria-label={TEXT.columnLabel(label, items.length)}
                onDragOver={(event) => handleColumnDragOver(event, stage)}
                onDragLeave={(event) => handleColumnDragLeave(event, stage)}
                onDrop={(event) => handleColumnDrop(event, stage)}
              >
                <header className="idea-column-header">
                  <div className="idea-column-title">
                    <span className="idea-stage-step" aria-hidden="true">
                      {stageIndex + 1}
                    </span>
                    <h3>{label}</h3>
                  </div>
                  <span className="notes-count">{items.length}</span>
                </header>

                <div className="idea-column-cards">
                  {items.length === 0 ? (
                    <p className="idea-column-empty">
                      {isOver ? TEXT.dropHere : TEXT.emptyColumn}
                    </p>
                  ) : (
                    items.map((note) => {
                      const title = note.title.trim() || TEXT.untitled;
                      const active = selectedNoteId === note.id;
                      const dragging = draggingId === note.id;
                      const space = resolveSpace(note.space, projectSpaces, courses);
                      const doneBom = note.bom.filter((item) => item.done).length;
                      const currentStage = resolveIdeaStage(note.stage);
                      const prevStage = adjacentStage(note.stage, 'prev');
                      const nextStage = adjacentStage(note.stage, 'next');

                      return (
                        <article
                          key={note.id}
                          className={`idea-card ${active ? 'active' : ''} ${dragging ? 'dragging' : ''}`}
                          data-note-id={note.id}
                          data-stage={currentStage}
                          draggable={!busy}
                          onDragStart={(event) => handleDragStart(event, note)}
                          onDragEnd={handleDragEnd}
                          onKeyDown={(event) => handleCardKeyDown(event, note)}
                        >
                          <button
                            type="button"
                            className="idea-card-select"
                            aria-current={active ? 'true' : undefined}
                            onClick={() => onSelectNote(note.id)}
                          >
                            <div className="idea-card-top">
                              <strong className="idea-card-title">{title}</strong>
                              {note.pinned && (
                                <span className="note-flag" title={TEXT.pinnedBadge}>
                                  <Pin size={13} aria-hidden="true" />
                                </span>
                              )}
                            </div>

                            <div className="note-card-meta">
                              {space && (
                                <span className="note-space-pill">
                                  <i
                                    className="notes-space-dot"
                                    style={{ background: space.color }}
                                  />
                                  {space.code}
                                </span>
                              )}
                              {note.priority && (
                                <span
                                  className="note-meta-pill idea-priority-badge"
                                  data-priority={note.priority}
                                >
                                  {TEXT.priorities[note.priority]}
                                </span>
                              )}
                              {note.stage === null && (
                                <span className="note-meta-pill">{TEXT.unstagedBadge}</span>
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
                          </button>

                          {note.tags.length > 0 && (
                            <div className="idea-card-tags">
                              {note.tags.slice(0, 4).map((tag) =>
                                onTagClick ? (
                                  <button
                                    key={tag}
                                    type="button"
                                    className={`idea-card-tag ${activeTag === tag ? 'selected' : ''}`}
                                    aria-pressed={activeTag === tag}
                                    onClick={() => onTagClick(tag)}
                                  >
                                    #{tag}
                                  </button>
                                ) : (
                                  <span key={tag} className="idea-card-tag">
                                    #{tag}
                                  </span>
                                ),
                              )}
                            </div>
                          )}

                          <div className="idea-card-stage-controls">
                            <button
                              type="button"
                              className="icon-button idea-stage-btn"
                              disabled={busy || !prevStage}
                              aria-label={
                                prevStage
                                  ? TEXT.movePrev(title, IDEA_STAGE_LABELS[prevStage])
                                  : TEXT.firstStage
                              }
                              title={
                                prevStage
                                  ? TEXT.movePrev(title, IDEA_STAGE_LABELS[prevStage])
                                  : TEXT.firstStage
                              }
                              onClick={() => prevStage && void moveNote(note, prevStage)}
                            >
                              <ChevronLeft size={15} aria-hidden="true" />
                            </button>

                            <select
                              className="idea-stage-select"
                              aria-label={TEXT.stageSelect(title)}
                              disabled={busy}
                              value={currentStage}
                              onChange={(event) =>
                                void moveNote(note, event.target.value as NoteStage)
                              }
                            >
                              {IDEA_STAGES.map((optionStage) => (
                                <option key={optionStage} value={optionStage}>
                                  {IDEA_STAGE_LABELS[optionStage]}
                                </option>
                              ))}
                            </select>

                            <button
                              type="button"
                              className="icon-button idea-stage-btn"
                              disabled={busy || !nextStage}
                              aria-label={
                                nextStage
                                  ? TEXT.moveNext(title, IDEA_STAGE_LABELS[nextStage])
                                  : TEXT.lastStage
                              }
                              title={
                                nextStage
                                  ? TEXT.moveNext(title, IDEA_STAGE_LABELS[nextStage])
                                  : TEXT.lastStage
                              }
                              onClick={() => nextStage && void moveNote(note, nextStage)}
                            >
                              <ChevronRight size={15} aria-hidden="true" />
                            </button>
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
