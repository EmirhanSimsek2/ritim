import { COURSES } from './model.ts';
import { noteText, type Note, type NoteKind } from './notes.ts';
import { createEmptyNote } from './notes-api.ts';

export type NoteTemplateId = 'project-idea' | 'course-lab';

export type NoteTemplateMeta = {
  id: NoteTemplateId;
  label: string;
  description: string;
  kind: NoteKind;
};

export const NOTE_TEMPLATES: readonly NoteTemplateMeta[] = [
  {
    id: 'project-idea',
    label: 'Proje Fikri',
    description: 'Amaç, MCU/Platform, Güç, 5 BOM kalemi, linkler ve riskler',
    kind: 'idea',
  },
  {
    id: 'course-lab',
    label: 'Ders / Lab Notu',
    description: 'Hafta/Konu, Özet, Formüller ve Ödevler görev listesi',
    kind: 'lab',
  },
];

export type TipTapNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TipTapNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
};

export type TipTapDoc = {
  type: 'doc';
  content: TipTapNode[];
};

const MAX_BOM = 200;
const PROJECT_IDEA_BOM_COUNT = 5;

const headingNode = (level: number, text: string): TipTapNode => ({
  type: 'heading',
  attrs: { level },
  content: [{ type: 'text', text }],
});

const emptyParagraphNode = (): TipTapNode => ({ type: 'paragraph' });

const textParagraphNode = (text: string): TipTapNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

const taskListNode = (items: readonly string[]): TipTapNode => ({
  type: 'taskList',
  content: items.map((text) => ({
    type: 'taskItem',
    attrs: { checked: false },
    content: [textParagraphNode(text)],
  })),
});

function buildTemplateNodes(templateId: NoteTemplateId): TipTapNode[] {
  if (templateId === 'project-idea') {
    return [
      headingNode(2, 'Amaç'),
      emptyParagraphNode(),
      headingNode(2, 'MCU/Platform'),
      emptyParagraphNode(),
      headingNode(2, 'Güç'),
      emptyParagraphNode(),
      headingNode(2, 'Malzeme'),
      emptyParagraphNode(),
      headingNode(2, 'Datasheet/GitHub linkleri'),
      emptyParagraphNode(),
      headingNode(2, 'Riskler'),
      emptyParagraphNode(),
    ];
  }
  return [
    headingNode(2, 'Hafta/Konu'),
    emptyParagraphNode(),
    headingNode(2, 'Özet'),
    emptyParagraphNode(),
    headingNode(2, 'Formüller'),
    emptyParagraphNode(),
    headingNode(2, 'Ödevler'),
    taskListNode(['Ödev / lab görevi 1', 'Ödev / lab görevi 2']),
  ];
}

function isNodeBlank(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== 'object' || depth > 50) return true;
  const node = value as { type?: unknown; text?: unknown; content?: unknown };
  if (node.type === 'text') {
    return typeof node.text !== 'string' || node.text.trim() === '';
  }
  if (node.type === 'hardBreak') return true;
  if (node.type === 'horizontalRule' || node.type === 'codeBlock' || node.type === 'taskItem') {
    return false;
  }
  if (!Array.isArray(node.content) || node.content.length === 0) {
    return node.type === 'doc' || node.type === 'paragraph';
  }
  return node.content.every((child) => isNodeBlank(child, depth + 1));
}

export function isNoteContentEmpty(note: Pick<Note, 'doc' | 'text'>): boolean {
  if (note.text.trim() !== '') return false;
  return isNodeBlank(note.doc);
}

function extractExistingNodes(note: Pick<Note, 'doc' | 'text'>): TipTapNode[] {
  const doc = note.doc as { type?: unknown; content?: unknown } | null;
  if (doc && typeof doc === 'object' && doc.type === 'doc' && Array.isArray(doc.content)) {
    const valid = doc.content.filter(
      (item): item is TipTapNode =>
        Boolean(item) && typeof item === 'object' && typeof (item as { type?: unknown }).type === 'string',
    );
    if (valid.length > 0 && !isNodeBlank({ type: 'doc', content: valid })) {
      return structuredClone(valid);
    }
  }
  const fallback = note.text.trim();
  if (!fallback) return [];
  return fallback.split(/\n+/).map((line) => textParagraphNode(line));
}

function isKnownCourseId(
  courseId: string | null | undefined,
  courses: readonly { id: string }[] = COURSES,
): courseId is string {
  return typeof courseId === 'string' && courses.some((course) => course.id === courseId);
}

function buildBlankBomItems(
  existingCount: number,
  createId: () => string,
): Note['bom'] {
  const room = Math.max(0, MAX_BOM - existingCount);
  const count = Math.min(PROJECT_IDEA_BOM_COUNT, room);
  return Array.from({ length: count }, (_, index) => ({
    id: `bom-${createId()}`,
    part: `Malzeme ${existingCount + index + 1}`,
    qty: 1,
    done: false,
    note: '',
  }));
}

export type ApplyTemplateOptions = {
  activeCourseId?: string | null;
  /** Kullanıcının ders listesi (dinamik dersler); verilmezse eski 6 sabit ders. */
  courses?: readonly { id: string }[];
  createId?: () => string;
};

// §4.5: Şablon mevcut içeriğin üzerine yazmaz; boş değilse sona ekler.
export function applyNoteTemplate(
  note: Note,
  templateId: NoteTemplateId,
  options: ApplyTemplateOptions = {},
): Note {
  const createId = options.createId ?? (() => crypto.randomUUID());
  const templateNodes = buildTemplateNodes(templateId);
  const nextContent = isNoteContentEmpty(note)
    ? templateNodes
    : [...extractExistingNodes(note), ...templateNodes];
  const nextDoc: TipTapDoc = { type: 'doc', content: nextContent };
  const nextText = noteText(nextDoc);

  if (templateId === 'project-idea') {
    const addedBom = buildBlankBomItems(note.bom.length, createId);
    return {
      ...note,
      kind: 'idea',
      stage: note.stage ?? 'idea',
      doc: nextDoc,
      text: nextText,
      bom: [...note.bom, ...addedBom],
    };
  }

  const shouldAssignCourse = note.space === null && isKnownCourseId(options.activeCourseId, options.courses);
  return {
    ...note,
    kind: 'lab',
    stage: null,
    space: shouldAssignCourse ? { type: 'course', id: options.activeCourseId! } : note.space,
    inbox: shouldAssignCourse ? false : note.inbox,
    doc: nextDoc,
    text: nextText,
  };
}

export type CreateTemplateNoteOptions = ApplyTemplateOptions & {
  id?: string;
  title?: string;
  space?: Note['space'];
  inbox?: boolean;
  now?: number;
};

// Tek tıkla şablonlu yeni not üretir (normal not createEmptyNote ile boş açılır).
export function createNoteFromTemplate(
  templateId: NoteTemplateId,
  options: CreateTemplateNoteOptions = {},
): Note {
  const activeCourseSpace: Note['space'] =
    templateId === 'course-lab' && !options.space && isKnownCourseId(options.activeCourseId, options.courses)
      ? { type: 'course', id: options.activeCourseId }
      : (options.space ?? null);

  const empty = createEmptyNote({
    id: options.id,
    kind: templateId === 'project-idea' ? 'idea' : 'lab',
    space: activeCourseSpace,
    inbox: options.inbox ?? activeCourseSpace === null,
    now: options.now,
  });

  const templated = applyNoteTemplate(empty, templateId, {
    activeCourseId: options.activeCourseId,
    courses: options.courses,
    createId: options.createId,
  });

  return options.title !== undefined ? { ...templated, title: options.title } : templated;
}
