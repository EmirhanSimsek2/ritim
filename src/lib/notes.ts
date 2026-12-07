import { z } from 'zod';
import { COURSES } from './model.ts';

const MAX_DOC_BYTES = 400_000;
const MAX_SVG_CHARS = 300_000;
const MAX_TEXT = 200_000;
const MAX_TAGS = 30;
const MAX_TAG_LENGTH = 40;

export const NOTE_KINDS = ['note', 'idea', 'lab'] as const;
export const NOTE_STAGES = ['idea', 'research', 'design', 'prototype', 'done'] as const;
export const NOTE_PRIORITIES = ['low', 'medium', 'high'] as const;

const id = z.string().min(1).max(100);
// Not kimliği URL yolunda (/api/notes/:id) kullanıldığı için Worker rotasıyla aynı karakter kümesiyle sınırlı.
const noteId = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9_-]+$/, 'Geçersiz not kimliği.');
const timestamp = z.number().finite().nonnegative();

// TipTap JSON is opaque to the server; only its serialized size is bounded.
const docSchema = z.unknown().refine((value) => {
  try {
    const json = JSON.stringify(value);
    return json !== undefined && new TextEncoder().encode(json).length <= MAX_DOC_BYTES;
  } catch {
    return false;
  }
}, 'Not içeriği çok büyük.');

const tagSchema = z
  .string()
  .min(1)
  .max(MAX_TAG_LENGTH)
  .refine((tag) => !tag.includes('#') && tag === tag.toLocaleLowerCase('tr'), 'Etiket küçük harf olmalı ve # içermemeli.');

const httpsUrl = z
  .string()
  .max(500)
  .refine((value) => {
    try {
      return new URL(value).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Yalnızca https bağlantıları desteklenir.');

// Ders kimliğinin biçimi (`academics.ts` COURSE_ID_RE ile aynı); döngüsel içe aktarmayı önlemek için burada tekrarlanır.
const courseIdFormat = z.string().regex(/^[A-Za-z0-9_-]{1,60}$/, 'Bilinmeyen ders.');

/**
 * `validCourseIds`:
 * - verilmezse eski 6 sabit ders (`COURSES`),
 * - dizi verilirse yalnızca o dersler (Worker yazma anında dinamik ders listesiyle),
 * - `null` verilirse ders kimliği yalnızca biçimce doğrulanır (sunucudan/yedekten okunan notlar; v3 dinamik dersler).
 */
export function createNoteSpaceSchema(validCourseIds?: readonly string[] | null) {
  if (validCourseIds === null) {
    return z.union([
      z.object({ type: z.literal('course'), id: courseIdFormat }),
      z.object({ type: z.literal('project'), id: id }),
    ]);
  }
  const allowed = validCourseIds ?? COURSES.map((course) => course.id);
  return z.union([
    z.object({
      type: z.literal('course'),
      id: z.string().refine((value) => allowed.includes(value), 'Bilinmeyen ders.'),
    }),
    z.object({ type: z.literal('project'), id: id }),
  ]);
}

export const noteSpaceSchema = createNoteSpaceSchema();

export const bomItemSchema = z.object({
  id,
  part: z.string().min(1).max(120),
  qty: z.number().int().min(1).max(100000),
  done: z.boolean(),
  note: z.string().max(200),
});

export const noteLinkSchema = z.object({
  id,
  label: z.string().max(120),
  url: httpsUrl,
  kind: z.enum(['datasheet', 'github', 'other']),
});

export const noteMediaSchema = z.object({
  id,
  kind: z.enum(['audio', 'image', 'pdf']),
  mime: z.string().min(1).max(100),
  bytes: z.number().int().nonnegative(),
  name: z.string().max(120),
  createdAt: timestamp,
  transcript: z.string().max(50000).optional(),
  summary: z.array(z.string().max(300)).max(5).optional(),
});

export const noteDrawingSchema = z.object({
  updatedAt: timestamp,
  svg: z
    .string()
    .max(MAX_SVG_CHARS)
    .refine((svg) => /^\s*<svg[\s>]/i.test(svg) && /<\/svg>\s*$/i.test(svg), 'Çizim yalnızca <svg> kökü içermeli.'),
});

export function createNoteSchema(validCourseIds?: readonly string[] | null) {
  const spaceSchema = validCourseIds === undefined ? noteSpaceSchema : createNoteSpaceSchema(validCourseIds);
  return z
    .object({
      id: noteId,
      version: z.number().int().min(1),
      createdAt: timestamp,
      updatedAt: timestamp,
      kind: z.enum(NOTE_KINDS),
      title: z.string().max(200),
      doc: docSchema,
      text: z.string().max(MAX_TEXT),
      space: spaceSchema.nullable(),
      inbox: z.boolean(),
      tags: z
        .array(tagSchema)
        .max(MAX_TAGS)
        .refine((tags) => new Set(tags).size === tags.length, 'Etiketler tekrar edemez.'),
      stage: z.enum(NOTE_STAGES).nullable(),
      priority: z.enum(NOTE_PRIORITIES).nullable(),
      pinned: z.boolean(),
      archived: z.boolean(),
      bom: z.array(bomItemSchema).max(200),
      links: z.array(noteLinkSchema).max(50),
      media: z.array(noteMediaSchema).max(50),
      drawing: noteDrawingSchema.nullable(),
      // Çöp kutusu: silinen not burada bekler, geri yüklenebilir. Eski kayıtlarda alan yoktur (= çöpte değil).
      trashedAt: timestamp.nullable().optional(),
    })
    .refine((note) => note.kind === 'idea' || note.stage === null, {
      message: 'Aşama yalnızca fikir notlarında olabilir.',
      path: ['stage'],
    });
}

export const noteSchema = createNoteSchema();

/**
 * Sunucudan, yerel önbellekten veya yedekten OKUNAN notlar için şema: ders alanı yalnızca biçimce doğrulanır.
 * Kullanıcının eklediği dersteki (Kıvılcım, MCP) notlar sessizce düşmesin ve yedek geri yüklemesi kırılmasın diye.
 * Yazma anında Worker (`PUT /api/notes/:id`) dersi güncel ders listesine göre ayrıca denetler.
 */
export const storedNoteSchema = createNoteSchema(null);

export type Note = z.infer<typeof noteSchema>;

export function isTrashed(note: Pick<Note, 'trashedAt'>): boolean {
  return typeof note.trashedAt === 'number';
}
export type NoteKind = (typeof NOTE_KINDS)[number];

// "#etiket" — letters (incl. Turkish), digits, "_" and "-". Must not follow a word
// character, so "a#b", "&#39;" and URL fragments ("/page#top") are ignored.
const TAG_RE = /(?<![\p{L}\p{N}_&/#-])#([\p{L}\p{N}_-]+)/gu;

export function parseInlineTags(text: string): string[] {
  // Drop fenced and inline code first so things like `#include` are not tags.
  const withoutCode = text
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ');
  const tags: string[] = [];
  for (const match of withoutCode.matchAll(TAG_RE)) {
    const tag = match[1].toLocaleLowerCase('tr').slice(0, MAX_TAG_LENGTH);
    if (!tags.includes(tag)) tags.push(tag);
    if (tags.length === MAX_TAGS) break;
  }
  return tags;
}

const INLINE_TYPES = new Set(['text', 'hardBreak', 'mention', 'emoji']);
const MAX_DEPTH = 100;

type DocNode = {
  type?: unknown;
  text?: unknown;
  content?: unknown;
  marks?: unknown;
};

function hasCodeMark(node: DocNode) {
  return (
    Array.isArray(node.marks) &&
    node.marks.some((mark) => (mark as { type?: unknown } | null)?.type === 'code')
  );
}

function nodeText(value: unknown, skipCode: boolean, depth: number): string {
  if (!value || typeof value !== 'object' || depth > MAX_DEPTH) return '';
  const node = value as DocNode;
  if (node.type === 'text') {
    if (typeof node.text !== 'string') return '';
    return skipCode && hasCodeMark(node) ? '' : node.text;
  }
  if (node.type === 'hardBreak') return '\n';
  if (skipCode && node.type === 'codeBlock') return '';
  if (!Array.isArray(node.content)) return '';
  const children = node.content as unknown[];
  const inline = children.every((child) => {
    const type = child && typeof child === 'object' ? (child as DocNode).type : undefined;
    return typeof type === 'string' && INLINE_TYPES.has(type);
  });
  const parts = children.map((child) => nodeText(child, skipCode, depth + 1));
  // Inline runs concatenate; block children are separated by newlines (empty blocks dropped).
  return inline ? parts.join('') : parts.filter((part) => part !== '').join('\n');
}

// Pure: TipTap JSON → plain text for search/summaries. `skipCode` leaves out code blocks/marks.
export function noteText(doc: unknown, options: { skipCode?: boolean } = {}): string {
  return nodeText(doc, options.skipCode === true, 0).trim().slice(0, MAX_TEXT);
}

const BLANK_BLOCKS = new Set(['paragraph', 'heading']);

/**
 * "Yeni not"a basılıp hiçbir şey yazılmadan bırakılan not mu? Başlık, metin, etiket, ek, çizim, bağlantı, parça
 * listesi ve işaret (sabit, arşiv, öncelik) yoksa ve belgede yalnızca boş paragraf/başlık varsa boştur.
 * Boş görev listesi, kod bloğu, çizgi gibi biçimlendirme de içerik sayılır: emin olunmayan not silinmez.
 */
export function isBlankNote(note: Note): boolean {
  const blocks = (note.doc as { content?: unknown } | null)?.content;
  const docBlank =
    blocks === undefined ||
    (Array.isArray(blocks) &&
      blocks.every((block) => {
        const type = block && typeof block === 'object' ? (block as DocNode).type : undefined;
        return typeof type === 'string' && BLANK_BLOCKS.has(type) && nodeText(block, false, 0).trim() === '';
      }));
  return (
    docBlank &&
    note.title.trim() === '' &&
    note.text.trim() === '' &&
    note.tags.length === 0 &&
    note.bom.length === 0 &&
    note.links.length === 0 &&
    note.media.length === 0 &&
    note.drawing === null &&
    !note.pinned &&
    !note.archived &&
    note.priority === null &&
    !isTrashed(note)
  );
}

const MAX_QUICK_TITLE_LENGTH = 120;

export function createEmptyNote(
  options: {
    id?: string;
    kind?: NoteKind;
    space?: Note['space'];
    inbox?: boolean;
    now?: number;
  } = {},
): Note {
  const now = options.now ?? Date.now();
  const kind = options.kind ?? 'note';
  const space = options.space ?? null;
  return {
    id: options.id ?? crypto.randomUUID(),
    version: 1,
    createdAt: now,
    updatedAt: now,
    kind,
    title: '',
    doc: { type: 'doc', content: [{ type: 'paragraph' }] },
    text: '',
    space,
    inbox: options.inbox ?? space === null,
    tags: [],
    stage: kind === 'idea' ? 'idea' : null,
    priority: null,
    pinned: false,
    archived: false,
    bom: [],
    links: [],
    media: [],
    drawing: null,
  };
}

// §4.3: Tek alanlı metin yakalama → TipTap JSON + düz metin + #etiket (alan seçiliyse alana, yoksa Gelen Kutusu'na).
export function buildQuickTextNote(
  rawText: string,
  options: { id?: string; now?: number; space?: Note['space'] } = {},
): Note | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const lines = trimmed.split(/\r?\n/);
  const content = lines.map((line) =>
    line.length > 0
      ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
      : { type: 'paragraph' },
  );
  const doc = { type: 'doc', content };
  const text = noteText(doc);
  const tags = parseInlineTags(trimmed);
  const firstLine = lines.find((line) => line.trim().length > 0)?.trim() ?? '';
  const title = firstLine.slice(0, MAX_QUICK_TITLE_LENGTH);
  const space = options.space ?? null;

  const base = createEmptyNote({
    id: options.id,
    kind: 'note',
    space,
    inbox: space === null,
    now: options.now,
  });

  const candidate: Note = {
    ...base,
    title,
    doc,
    text,
    tags,
    inbox: space === null,
  };

  // Ders alanı burada yalnızca biçimce doğrulanır: alanın var olup olmadığını çağıran (Worker hızlı not ucu,
  // MCP `add_note`) güncel ders listesiyle denetler. Eski sabit liste, kullanıcının eklediği derse giden notu
  // "boş not" diye reddediyordu.
  const parsed = storedNoteSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}
