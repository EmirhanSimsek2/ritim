import { COURSES, type Course, type ProjectSpace } from '../lib/model.ts';
import {
  bomItemSchema,
  noteLinkSchema,
  NOTE_PRIORITIES,
  NOTE_STAGES,
  type Note,
  type NoteKind,
} from '../lib/notes.ts';

const MAX_TAGS = 30;
const MAX_TAG_LENGTH = 40;
const MAX_BOM = 200;
const MAX_LINKS = 50;

export type NoteLinkKind = Note['links'][number]['kind'];
export type NoteStage = NonNullable<Note['stage']>;
export type NotePriority = NonNullable<Note['priority']>;

export type MutationResult<T> = { ok: true; value: T } | { ok: false; error: string };

export const SPACE_VALUE_INBOX = 'inbox';
export const SPACE_VALUE_NONE = 'none';

export function formatSpaceSelection(note: Pick<Note, 'space' | 'inbox'>): string {
  if (note.space) return `${note.space.type}:${note.space.id}`;
  return note.inbox ? SPACE_VALUE_INBOX : SPACE_VALUE_NONE;
}

export function parseSpaceSelection(
  value: string,
  projectSpaces: readonly ProjectSpace[],
  allCourses: readonly Course[] = COURSES,
): MutationResult<Pick<Note, 'space' | 'inbox'>> {
  if (value === SPACE_VALUE_INBOX) return { ok: true, value: { space: null, inbox: true } };
  if (value === SPACE_VALUE_NONE) return { ok: true, value: { space: null, inbox: false } };

  const separator = value.indexOf(':');
  if (separator <= 0) return { ok: false, error: 'Geçerli bir alan seç.' };

  const type = value.slice(0, separator);
  const id = value.slice(separator + 1);
  if (type === 'course') {
    if (!allCourses.some((course) => course.id === id)) {
      return { ok: false, error: 'Bilinmeyen ders alanı.' };
    }
    return { ok: true, value: { space: { type: 'course', id }, inbox: false } };
  }
  if (type === 'project') {
    if (!id || !projectSpaces.some((space) => space.id === id)) {
      return { ok: false, error: 'Bilinmeyen proje alanı.' };
    }
    return { ok: true, value: { space: { type: 'project', id }, inbox: false } };
  }
  return { ok: false, error: 'Geçerli bir alan seç.' };
}

// §1.1: Aşama yalnızca kind='idea' notlarında bulunur.
export function changeNoteKind(note: Pick<Note, 'stage'>, kind: NoteKind): Pick<Note, 'kind' | 'stage'> {
  return kind === 'idea'
    ? { kind, stage: note.stage ?? 'idea' }
    : { kind, stage: null };
}

export function parseStageSelection(value: string): Note['stage'] {
  if (value === '') return null;
  return (NOTE_STAGES as readonly string[]).includes(value) ? (value as NoteStage) : null;
}

export function parsePrioritySelection(value: string): Note['priority'] {
  if (value === '') return null;
  return (NOTE_PRIORITIES as readonly string[]).includes(value) ? (value as NotePriority) : null;
}

export function addNoteTags(
  current: readonly string[],
  rawInput: string,
): MutationResult<string[]> {
  const tokens = rawInput
    .split(/[\s,]+/)
    .map((part) => part.trim().replace(/^#+/, '').toLocaleLowerCase('tr'))
    .filter(Boolean);

  if (tokens.length === 0) {
    return { ok: false, error: 'Eklemek için en az bir etiket yaz.' };
  }

  const next = [...current];
  let added = 0;

  for (const token of tokens) {
    if (token.includes('#')) {
      return { ok: false, error: 'Etiket # işareti içeremez.' };
    }
    if (token.length > MAX_TAG_LENGTH) {
      return { ok: false, error: `Bir etiket en fazla ${MAX_TAG_LENGTH} karakter olabilir.` };
    }
    if (next.includes(token)) continue;
    if (next.length >= MAX_TAGS) {
      return { ok: false, error: `Bir notta en fazla ${MAX_TAGS} etiket olabilir.` };
    }
    next.push(token);
    added++;
  }

  if (added === 0) {
    return { ok: false, error: 'Bu etiket zaten ekli.' };
  }
  return { ok: true, value: next };
}

export function removeNoteTag(current: readonly string[], tag: string): string[] {
  return current.filter((item) => item !== tag);
}

/** Extracts text of unchecked TipTap `taskItem` nodes for quick handoff to Today's Day Plan. */
export function extractOpenTasks(doc: unknown, limit = 10): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const collectText = (node: unknown, depth: number): string => {
    if (!node || typeof node !== 'object' || depth > 25) return '';
    const n = node as { type?: unknown; text?: unknown; content?: unknown };
    if (n.type === 'text' && typeof n.text === 'string') return n.text;
    if (n.type === 'hardBreak') return ' ';
    if (!Array.isArray(n.content)) return '';
    // Stop before nested taskLists so parent item text stays focused on itself.
    return n.content
      .filter((child) => !(child && typeof child === 'object' && (child as { type?: unknown }).type === 'taskList'))
      .map((child) => collectText(child, depth + 1))
      .join(' ');
  };
  const walk = (node: unknown, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 25 || out.length >= limit) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    const n = node as { type?: unknown; attrs?: Record<string, unknown>; content?: unknown };
    if (n.type === 'taskItem' && n.attrs?.checked !== true) {
      const text = collectText(n, depth).replace(/\s+/g, ' ').trim().slice(0, 120);
      if (text && !seen.has(text)) {
        seen.add(text);
        out.push(text);
      }
    }
    if (Array.isArray(n.content)) walk(n.content, depth + 1);
  };
  walk(doc, 0);
  return out;
}

export function addBomItem(
  current: Note['bom'],
  draft: { part: string; qty: number | string; note?: string; id?: string },
): MutationResult<Note['bom']> {
  if (current.length >= MAX_BOM) {
    return { ok: false, error: `En fazla ${MAX_BOM} malzeme satırı ekleyebilirsin.` };
  }
  const part = draft.part.trim();
  const note = (draft.note ?? '').trim();
  const qtyNum = typeof draft.qty === 'number' ? draft.qty : Number(draft.qty);
  if (!part) return { ok: false, error: 'Parça adını yaz.' };
  if (!Number.isInteger(qtyNum) || qtyNum < 1 || qtyNum > 100000) {
    return { ok: false, error: 'Adet 1 ile 100000 arasında tam sayı olmalı.' };
  }

  const parsed = bomItemSchema.safeParse({
    id: draft.id ?? `bom-${crypto.randomUUID()}`,
    part,
    qty: qtyNum,
    done: false,
    note,
  });
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    if (field === 'part') return { ok: false, error: 'Parça adı en fazla 120 karakter olabilir.' };
    if (field === 'note') return { ok: false, error: 'Malzeme notu en fazla 200 karakter olabilir.' };
    return { ok: false, error: 'Malzeme bilgisini kontrol et.' };
  }
  return { ok: true, value: [...current, parsed.data] };
}

export function toggleBomItem(current: Note['bom'], id: string): Note['bom'] {
  return current.map((item) => (item.id === id ? { ...item, done: !item.done } : item));
}

export function updateBomItemQty(
  current: Note['bom'],
  id: string,
  qty: number,
): MutationResult<Note['bom']> {
  if (!Number.isInteger(qty) || qty < 1 || qty > 100000) {
    return { ok: false, error: 'Adet 1 ile 100000 arasında tam sayı olmalı.' };
  }
  return {
    ok: true,
    value: current.map((item) => (item.id === id ? { ...item, qty } : item)),
  };
}

export function removeBomItem(current: Note['bom'], id: string): Note['bom'] {
  return current.filter((item) => item.id !== id);
}

export function isSafeHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

export function addNoteLink(
  current: Note['links'],
  draft: { url: string; label?: string; kind: NoteLinkKind; id?: string },
): MutationResult<Note['links']> {
  if (current.length >= MAX_LINKS) {
    return { ok: false, error: `En fazla ${MAX_LINKS} bağlantı ekleyebilirsin.` };
  }
  const url = draft.url.trim();
  const label = (draft.label ?? '').trim();
  if (!url) return { ok: false, error: 'Bağlantı adresini yaz.' };
  if (!isSafeHttpsUrl(url)) {
    return { ok: false, error: 'Yalnızca https:// ile başlayan geçerli bağlantılar eklenebilir.' };
  }

  const parsed = noteLinkSchema.safeParse({
    id: draft.id ?? `link-${crypto.randomUUID()}`,
    label,
    url,
    kind: draft.kind,
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue?.path[0] === 'label') {
      return { ok: false, error: 'Bağlantı başlığı en fazla 120 karakter olabilir.' };
    }
    if (issue?.path[0] === 'url') {
      return { ok: false, error: 'Bağlantı adresi en fazla 500 karakter olabilir.' };
    }
    return { ok: false, error: issue?.message ?? 'Bağlantıyı kontrol et.' };
  }
  return { ok: true, value: [...current, parsed.data] };
}

export function removeNoteLink(current: Note['links'], id: string): Note['links'] {
  return current.filter((item) => item.id !== id);
}
