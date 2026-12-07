import { COURSES, type Course, type ProjectSpace } from '../lib/model.ts';
import { isTrashed, type Note, type NoteKind } from '../lib/notes.ts';
import { matchesQuery } from '../lib/search.ts';

export type NotesSection = 'inbox' | 'all' | 'spaces' | 'board' | 'archive' | 'trash';
export type NotePriority = NonNullable<Note['priority']>;

export type NotesFilter = {
  section: NotesSection;
  query: string;
  spaceKey: string | null;
  kind: NoteKind | 'all';
  priority: NotePriority | 'all';
  tag: string | null;
};

export type ResolvedSpace = {
  key: string;
  type: 'course' | 'project';
  id: string;
  name: string;
  code: string;
  color: string;
  archived: boolean;
};

export type SimpleNotesSection = 'all' | 'inbox' | 'archive' | 'trash';

export function defaultNotesFilter(section: NotesSection = 'all'): NotesFilter {
  return {
    section,
    query: '',
    spaceKey: null,
    kind: 'all',
    priority: 'all',
    tag: null,
  };
}

// §9.1: Yeni oluşan notu sade görünümlerden (Tümü · Gelen Kutusu · Arşiv) görünür olana taşır.
export function filterRevealingNoteSimple(note: Note, current: NotesFilter): NotesFilter {
  if (filterNotes([note], current).length > 0) return current;
  const section: SimpleNotesSection = isTrashed(note)
    ? 'trash'
    : note.archived
    ? 'archive'
    : note.inbox && !note.space
      ? 'inbox'
      : 'all';
  return defaultNotesFilter(section);
}

// Yeni oluşan notun mevcut görünümde görünmemesi (ör. Arşiv'de kopya) durumunda,
// notun bulunduğu listeye geçen filtreyi döner; zaten görünürse filtre aynen kalır.
export function filterRevealingNote(note: Note, current: NotesFilter): NotesFilter {
  if (filterNotes([note], current).length > 0) return current;
  const section: NotesSection = isTrashed(note)
    ? 'trash'
    : note.archived
    ? 'archive'
    : note.space
      ? 'spaces'
      : note.inbox
        ? 'inbox'
        : 'all';
  return defaultNotesFilter(section);
}

export function noteSpaceKey(space: Note['space']): string | null {
  return space ? `${space.type}:${space.id}` : null;
}

/** `courses`: kullanıcının ders listesi (`resolveCourses(state)`); verilmezse eski 6 sabit ders. */
export function listSpaces(
  projectSpaces: readonly ProjectSpace[],
  allCourses: readonly Course[] = COURSES,
): {
  courses: ResolvedSpace[];
  projects: ResolvedSpace[];
} {
  const courses: ResolvedSpace[] = allCourses.filter((course) => !course.archived).map((course) => ({
    key: `course:${course.id}`,
    type: 'course',
    id: course.id,
    name: course.name,
    code: course.code,
    color: course.color,
    archived: false,
  }));
  const projects: ResolvedSpace[] = projectSpaces
    .filter((space) => !space.archived)
    .map((space) => ({
      key: `project:${space.id}`,
      type: 'project',
      id: space.id,
      name: space.name,
      code: space.code,
      color: space.color,
      archived: space.archived,
    }));
  return { courses, projects };
}

export function resolveSpace(
  space: Note['space'],
  projectSpaces: readonly ProjectSpace[],
  allCourses: readonly Course[] = COURSES,
): ResolvedSpace | null {
  if (!space) return null;
  if (space.type === 'course') {
    // Arşivlenmiş derse ait not da adıyla görünür (eskiden yalnızca sabit 6 ders tanınıyordu).
    const found = allCourses.find((course) => course.id === space.id);
    if (!found) return null;
    return {
      key: `course:${found.id}`,
      type: 'course',
      id: found.id,
      name: found.name,
      code: found.code,
      color: found.color,
      archived: found.archived ?? false,
    };
  }
  const project = projectSpaces.find((item) => item.id === space.id);
  if (!project) return null;
  return {
    key: `project:${project.id}`,
    type: 'project',
    id: project.id,
    name: project.name,
    code: project.code,
    color: project.color,
    archived: project.archived,
  };
}

export function countBySection(notes: readonly Note[]): Record<NotesSection, number> {
  const counts: Record<NotesSection, number> = {
    inbox: 0,
    all: 0,
    spaces: 0,
    board: 0,
    archive: 0,
    trash: 0,
  };
  for (const note of notes) {
    if (isTrashed(note)) {
      counts.trash++;
      continue;
    }
    if (note.archived) {
      counts.archive++;
      continue;
    }
    counts.all++;
    if (note.inbox) counts.inbox++;
    if (note.space !== null) counts.spaces++;
    if (note.kind === 'idea') counts.board++;
  }
  return counts;
}

export function countBySpace(notes: readonly Note[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const note of notes) {
    if (note.archived || !note.space || isTrashed(note)) continue;
    const key = noteSpaceKey(note.space);
    if (key) counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export function collectTags(notes: readonly Note[], section: NotesSection): string[] {
  const counts = new Map<string, number>();
  for (const note of notes) {
    if (section === 'trash' ? !isTrashed(note) : isTrashed(note)) continue;
    if (section !== 'trash' && (section === 'archive' ? !note.archived : note.archived)) continue;
    if (section === 'board' && note.kind !== 'idea') continue;
    for (const tag of note.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'tr'))
    .map(([tag]) => tag);
}

export function sortNotes(notes: readonly Note[]): Note[] {
  return [...notes].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
    return a.id.localeCompare(b.id);
  });
}

export function filterNotes(notes: readonly Note[], filter: NotesFilter): Note[] {
  const query = filter.query.trim();
  const matched = notes.filter((note) => {
    if (filter.section === 'trash') {
      if (!isTrashed(note)) return false;
    } else if (isTrashed(note)) {
      return false;
    } else if (filter.section === 'archive') {
      if (!note.archived) return false;
    } else {
      if (note.archived) return false;
      if (filter.section === 'inbox' && !note.inbox) return false;
      if (filter.section === 'board' && note.kind !== 'idea') return false;
      if (filter.section === 'spaces' && filter.spaceKey === null && note.space === null) {
        return false;
      }
    }
    if (filter.spaceKey !== null && noteSpaceKey(note.space) !== filter.spaceKey) {
      return false;
    }
    if (filter.section !== 'board' && filter.kind !== 'all' && note.kind !== filter.kind) {
      return false;
    }
    if (filter.priority !== 'all' && note.priority !== filter.priority) return false;
    if (filter.tag !== null && !note.tags.includes(filter.tag)) return false;
    if (query && !matchesQuery(note, query)) return false;
    return true;
  });
  return sortNotes(matched);
}
