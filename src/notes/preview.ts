import { noteText, type Note } from '../lib/notes.ts';

// §9.1: Eski şablonların boş bırakılmış başlıkları liste önizlemesinde gürültü üretmesin.
const TEMPLATE_HEADINGS = new Set([
  'amaç',
  'mcu/platform',
  'güç',
  'malzeme',
  'datasheet/github linkleri',
  'riskler',
  'hafta/konu',
  'özet',
  'formüller',
  'ödevler',
]);

const MARKDOWN_HEADING_RE = /^#{1,6}\s+/;
const MAX_DEPTH = 100;

type DocNode = {
  type?: unknown;
  text?: unknown;
  content?: unknown;
};

type NoteSummaryInput = Pick<Note, 'title' | 'text' | 'doc'>;

function normalizeHeadingKey(line: string): string {
  return line
    .trim()
    .replace(MARKDOWN_HEADING_RE, '')
    .replace(/:+$/, '')
    .trim()
    .toLocaleLowerCase('tr');
}

function isTemplateHeadingLine(line: string): boolean {
  const key = normalizeHeadingKey(line);
  return key !== '' && TEMPLATE_HEADINGS.has(key);
}

function isMarkdownHeadingLine(line: string): boolean {
  return MARKDOWN_HEADING_RE.test(line.trim());
}

function stripMarkdownHeadingPrefix(line: string): string {
  return line.trim().replace(MARKDOWN_HEADING_RE, '').trim();
}

function splitNonEmptyLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

// TipTap JSON içinden yalnızca gövde satırlarını çıkarır; `heading` düğümlerini tamamen atlar.
function collectBodyLinesFromDoc(value: unknown, out: string[], depth: number): void {
  if (!value || typeof value !== 'object' || depth > MAX_DEPTH) return;
  const node = value as DocNode;
  if (node.type === 'heading') return;

  if (node.type === 'paragraph' || node.type === 'codeBlock') {
    const text = noteText(node);
    if (text) out.push(...splitNonEmptyLines(text));
    return;
  }

  if (!Array.isArray(node.content)) return;
  for (const child of node.content) {
    collectBodyLinesFromDoc(child, out, depth + 1);
  }
}

function isValidDocWithContent(doc: unknown): boolean {
  if (!doc || typeof doc !== 'object') return false;
  const root = doc as DocNode;
  return root.type === 'doc' && Array.isArray(root.content) && noteText(doc) !== '';
}

function deriveTitleFromBody(note: NoteSummaryInput): string | null {
  const source = note.text.trim() !== '' ? note.text : noteText(note.doc);
  const lines = splitNonEmptyLines(source);
  for (const line of lines) {
    if (isTemplateHeadingLine(line)) continue;
    const cleaned = stripMarkdownHeadingPrefix(line);
    if (cleaned) return cleaned;
  }
  return null;
}

// §9.1: Liste kartı başlığı — açık başlık yoksa metnin ilk satırı, o da yoksa "Başlıksız not".
export function noteDisplayTitle(
  note: NoteSummaryInput,
  fallback = 'Başlıksız not',
): string {
  const explicit = note.title.trim();
  if (explicit) return explicit;
  return deriveTitleFromBody(note) ?? fallback;
}

// §9.1: Liste kartı tek satır düz metin önizlemesi — başlık satırlarını ve boş şablon başlıklarını atlar;
// başlığı olmayan notta kart başlığı olarak kullanılan ilk satırı tekrar etmez.
export function notePreview(note: NoteSummaryInput): string {
  const hasExplicitTitle = note.title.trim() !== '';
  const fallbackTitle = hasExplicitTitle ? null : deriveTitleFromBody(note);

  let rawLines: string[];
  if (isValidDocWithContent(note.doc)) {
    rawLines = [];
    collectBodyLinesFromDoc(note.doc, rawLines, 0);
  } else {
    rawLines = splitNonEmptyLines(note.text);
  }

  const filtered: string[] = [];
  let skippedFallbackTitle = false;

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (isMarkdownHeadingLine(trimmed)) continue;
    if (isTemplateHeadingLine(trimmed)) continue;
    if (!skippedFallbackTitle && fallbackTitle !== null && trimmed === fallbackTitle) {
      skippedFallbackTitle = true;
      continue;
    }
    filtered.push(trimmed);
  }

  return filtered.join(' ').replace(/\s+/g, ' ').trim();
}
