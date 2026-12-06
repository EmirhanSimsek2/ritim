import { NOTE_STAGES, isTrashed, type Note } from '../lib/notes.ts';
import { sortNotes } from './filter.ts';

export type NoteStage = (typeof NOTE_STAGES)[number];

export const IDEA_STAGES: readonly NoteStage[] = NOTE_STAGES;

export const IDEA_STAGE_LABELS: Record<NoteStage, string> = {
  idea: 'Fikir',
  research: 'Araştırma',
  design: 'Tasarım',
  prototype: 'Prototip',
  done: 'Tamamlandı',
};

export const IDEA_DRAG_MIME = 'application/x-ritim-note-id';

// Aşaması boş bırakılmış fikir notları panoda kaybolmasın diye ilk sütunda gösterilir.
export function resolveIdeaStage(stage: Note['stage']): NoteStage {
  return stage ?? 'idea';
}

export function groupIdeasByStage(notes: readonly Note[]): Record<NoteStage, Note[]> {
  const columns: Record<NoteStage, Note[]> = {
    idea: [],
    research: [],
    design: [],
    prototype: [],
    done: [],
  };
  for (const note of sortNotes(notes)) {
    if (note.archived || isTrashed(note) || note.kind !== 'idea') continue;
    columns[resolveIdeaStage(note.stage)].push(note);
  }
  return columns;
}

export function adjacentStage(
  current: Note['stage'],
  direction: 'prev' | 'next',
): NoteStage | null {
  const index = IDEA_STAGES.indexOf(resolveIdeaStage(current));
  const nextIndex = direction === 'prev' ? index - 1 : index + 1;
  return nextIndex >= 0 && nextIndex < IDEA_STAGES.length ? IDEA_STAGES[nextIndex] : null;
}

export function stageForKey(current: Note['stage'], key: string): NoteStage | null {
  if (key === 'ArrowLeft') return adjacentStage(current, 'prev');
  if (key === 'ArrowRight') return adjacentStage(current, 'next');
  if (key === 'Home') {
    const first = IDEA_STAGES[0];
    return resolveIdeaStage(current) === first && current === first ? null : first;
  }
  if (key === 'End') {
    const last = IDEA_STAGES[IDEA_STAGES.length - 1];
    return resolveIdeaStage(current) === last && current === last ? null : last;
  }
  return null;
}

export function canMoveIdeaToStage(
  note: Pick<Note, 'kind' | 'stage'>,
  target: NoteStage,
): boolean {
  return note.kind === 'idea' && note.stage !== target;
}

export function readDraggedNoteId(
  transfer: Pick<DataTransfer, 'getData'> | null | undefined,
): string | null {
  if (!transfer) return null;
  const custom = transfer.getData(IDEA_DRAG_MIME).trim();
  if (custom) return custom;
  const plain = transfer.getData('text/plain').trim();
  return plain || null;
}
