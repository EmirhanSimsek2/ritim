import type { CourseSyllabus } from '../lib/syllabus-schema';

// Unsaved syllabus edits per Ritim course id, kept in memory for the page session. The panel unmounts when the user
// switches to the Grades view or another tab, so drafts live outside the component: nothing typed is lost before
// the user saves or discards it. While any draft exists, closing or reloading the page asks for confirmation.

export type SyllabusDrafts = ReadonlyMap<string, CourseSyllabus>;

let drafts: SyllabusDrafts = new Map();
const listeners = new Set<() => void>();

// preventDefault() is enough for current Chromium (incl. the Edge app window), Firefox and Safari.
const warnBeforeUnload = (event: Event) => event.preventDefault();

function publish(next: Map<string, CourseSyllabus>) {
  const hadDrafts = drafts.size > 0;
  drafts = next;
  if (typeof window !== 'undefined' && hadDrafts !== next.size > 0) {
    if (next.size > 0) window.addEventListener('beforeunload', warnBeforeUnload);
    else window.removeEventListener('beforeunload', warnBeforeUnload);
  }
  for (const listener of listeners) listener();
}

export function subscribeSyllabusDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getSyllabusDrafts = (): SyllabusDrafts => drafts;

/** Apply `update` to the course's draft, or to `base` (the saved syllabus) when there is no draft yet. */
export function updateSyllabusDraft(
  courseId: string,
  base: CourseSyllabus,
  update: (prev: CourseSyllabus) => CourseSyllabus,
) {
  const next = new Map(drafts);
  next.set(courseId, update(drafts.get(courseId) ?? base));
  publish(next);
}

export function clearSyllabusDraft(courseId: string) {
  if (!drafts.has(courseId)) return;
  const next = new Map(drafts);
  next.delete(courseId);
  publish(next);
}

/** Test helper: drop every draft (and the unload warning). */
export function resetSyllabusDrafts() {
  if (drafts.size) publish(new Map());
}
