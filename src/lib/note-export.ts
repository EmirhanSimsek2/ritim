import { COURSES, type Course, type ProjectSpace } from './model.ts';
import type { Note, NoteKind } from './notes.ts';
import { foldTr } from './search.ts';

const MAX_DEPTH = 100;
const MAX_SLUG_LENGTH = 60;

const KIND_LABELS: Record<NoteKind, string> = {
  note: 'Not',
  idea: 'Proje Fikri',
  lab: 'Ders / Lab Notu',
};

const STAGE_LABELS: Record<NonNullable<Note['stage']>, string> = {
  idea: 'Fikir',
  research: 'Araştırma',
  design: 'Tasarım',
  prototype: 'Prototip',
  done: 'Tamamlandı',
};

const PRIORITY_LABELS: Record<NonNullable<Note['priority']>, string> = {
  high: 'Yüksek',
  medium: 'Orta',
  low: 'Düşük',
};

const LINK_KIND_LABELS: Record<Note['links'][number]['kind'], string> = {
  datasheet: 'Datasheet',
  github: 'GitHub',
  other: 'Diğer',
};

type DocMark = {
  type?: unknown;
  attrs?: Record<string, unknown>;
};

type DocNode = {
  type?: unknown;
  attrs?: Record<string, unknown>;
  content?: unknown;
  text?: unknown;
  marks?: unknown;
};

export type NoteMarkdownOptions = {
  projectSpaces?: readonly ProjectSpace[];
  /** Kullanıcının ders listesi; verilmezse eski 6 sabit ders. */
  courses?: readonly Course[];
  spaceName?: string | null;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function formatInlineCode(text: string): string {
  const longest = Math.max(
    0,
    ...Array.from(text.matchAll(/`+/g), (match) => match[0].length),
  );
  const fence = '`'.repeat(longest + 1);
  const needsPad = text.startsWith('`') || text.endsWith('`');
  return needsPad ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

function escapeLinkLabel(label: string): string {
  return label.replace(/[\[\]]/g, (ch) => `\\${ch}`);
}

function escapeTableCell(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

function renderMarks(text: string, marks: unknown): string {
  if (!Array.isArray(marks) || marks.length === 0) return text;
  const list = marks.filter(isObject) as DocMark[];

  const codeMark = list.find((m) => m.type === 'code');
  let out = codeMark ? formatInlineCode(text) : text;

  for (const mark of list) {
    if (mark.type === 'code') continue;
    if (mark.type === 'bold' || mark.type === 'strong') {
      out = `**${out}**`;
    } else if (mark.type === 'italic' || mark.type === 'em') {
      out = `*${out}*`;
    } else if (mark.type === 'strike') {
      out = `~~${out}~~`;
    } else if (mark.type === 'link') {
      const href = typeof mark.attrs?.href === 'string' ? mark.attrs.href.trim() : '';
      if (/^https?:\/\//i.test(href)) {
        out = `[${escapeLinkLabel(out)}](${href})`;
      }
    }
  }
  return out;
}

function renderInline(nodes: unknown, depth: number): string {
  if (!Array.isArray(nodes) || depth > MAX_DEPTH) return '';
  let result = '';
  for (const child of nodes) {
    if (!isObject(child)) continue;
    const node = child as DocNode;
    if (node.type === 'text') {
      if (typeof node.text === 'string') {
        result += renderMarks(node.text, node.marks);
      }
    } else if (node.type === 'hardBreak') {
      result += '  \n';
    } else if (Array.isArray(node.content)) {
      result += renderInline(node.content, depth + 1);
    }
  }
  return result;
}

function indentLines(text: string, prefix: string): string {
  return text
    .split('\n')
    .map((line) => (line === '' ? '' : `${prefix}${line}`))
    .join('\n');
}

function renderCodeBlock(node: DocNode, depth: number): string {
  const rawLang = typeof node.attrs?.language === 'string' ? node.attrs.language.trim() : '';
  const lang = rawLang.replace(/[^a-zA-Z0-9_+#.-]/g, '');
  const code = Array.isArray(node.content)
    ? node.content
        .map((child) =>
          isObject(child) && typeof (child as DocNode).text === 'string'
            ? String((child as DocNode).text)
            : '',
        )
        .join('')
    : '';
  const longestBackticks = Math.max(
    2,
    ...Array.from(code.matchAll(/`{3,}/g), (match) => match[0].length),
  );
  const fence = '`'.repeat(longestBackticks + 1);
  // depth kept for symmetry with block renderers
  void depth;
  return `${fence}${lang}\n${code}\n${fence}`;
}

function renderListItem(item: DocNode, marker: string, depth: number): string {
  const children = Array.isArray(item.content) ? item.content : [];
  if (children.length === 0) return marker.trimEnd();

  const indent = ' '.repeat(marker.length);
  const blocks: string[] = [];

  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (!isObject(child)) continue;
    const childNode = child as DocNode;
    const rendered = renderBlock(childNode, depth + 1);
    if (rendered === '' && i === 0) {
      blocks.push('');
      continue;
    }
    if (rendered === '') continue;
    if (i === 0 && childNode.type === 'paragraph') {
      const [firstLine, ...restLines] = rendered.split('\n');
      const rest = restLines.length ? '\n' + indentLines(restLines.join('\n'), indent) : '';
      blocks.push(`${firstLine}${rest}`);
    } else {
      blocks.push(indentLines(rendered, indent));
    }
  }

  if (blocks.length === 0) return marker.trimEnd();
  const [first, ...tail] = blocks;
  const head = first === '' ? marker.trimEnd() : `${marker}${first}`;
  return tail.length > 0 ? `${head}\n${tail.join('\n')}` : head;
}

function renderList(node: DocNode, depth: number): string {
  if (!Array.isArray(node.content)) return '';
  const items = node.content.filter(isObject) as DocNode[];
  const lines: string[] = [];
  const startRaw = typeof node.attrs?.start === 'number' ? Math.trunc(node.attrs.start) : 1;
  const start = Number.isFinite(startRaw) && startRaw > 0 ? startRaw : 1;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    let marker = '- ';
    if (node.type === 'orderedList') {
      marker = `${start + i}. `;
    } else if (node.type === 'taskList' || item.type === 'taskItem') {
      const checked = item.attrs?.checked === true;
      marker = checked ? '- [x] ' : '- [ ] ';
    }
    lines.push(renderListItem(item, marker, depth + 1));
  }
  return lines.join('\n');
}

function renderBlock(node: DocNode, depth: number): string {
  if (depth > MAX_DEPTH) return '';
  const type = node.type;

  if (type === 'heading') {
    const rawLevel = typeof node.attrs?.level === 'number' ? Math.trunc(node.attrs.level) : 2;
    const level = Math.min(6, Math.max(1, rawLevel));
    const text = renderInline(node.content, depth + 1).trim();
    return text ? `${'#'.repeat(level)} ${text}` : '';
  }

  if (type === 'paragraph') {
    return renderInline(node.content, depth + 1).trimEnd();
  }

  if (type === 'bulletList' || type === 'orderedList' || type === 'taskList') {
    return renderList(node, depth);
  }

  if (type === 'codeBlock') {
    return renderCodeBlock(node, depth);
  }

  if (type === 'blockquote') {
    const inner = renderBlocks(node.content, depth + 1);
    if (!inner) return '';
    return inner
      .split('\n')
      .map((line) => (line ? `> ${line}` : '>'))
      .join('\n');
  }

  if (type === 'horizontalRule') {
    return '---';
  }

  if (Array.isArray(node.content)) {
    return renderBlocks(node.content, depth + 1);
  }
  return '';
}

function renderBlocks(nodes: unknown, depth: number): string {
  if (!Array.isArray(nodes) || depth > MAX_DEPTH) return '';
  const parts: string[] = [];
  for (const child of nodes) {
    if (!isObject(child)) continue;
    const rendered = renderBlock(child as DocNode, depth + 1);
    if (rendered !== '') parts.push(rendered);
  }
  return parts.join('\n\n');
}

export function docToMarkdown(doc: unknown): string {
  if (!isObject(doc)) return '';
  const node = doc as DocNode;
  if (node.type === 'doc') {
    return renderBlocks(node.content, 0).trim();
  }
  return renderBlock(node, 0).trim();
}

function resolveSpaceLabel(note: Note, options: NoteMarkdownOptions): string | null {
  if (options.spaceName && options.spaceName.trim()) {
    return options.spaceName.trim();
  }
  if (!note.space) {
    return note.inbox ? 'Gelen Kutusu' : null;
  }
  if (note.space.type === 'course') {
    const found = (options.courses ?? COURSES).find((course) => course.id === note.space?.id);
    return found ? `${found.name} (${found.code})` : note.space.id;
  }
  const project = options.projectSpaces?.find((space) => space.id === note.space?.id);
  return project ? `${project.name} (${project.code})` : note.space.id;
}

export function slugifyTitle(title: string): string {
  const folded = foldTr(title);
  const slug = folded
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, '');
  return slug || 'basliksiz';
}

export function noteMarkdownFilename(note: Pick<Note, 'title'> | string): string {
  const title = typeof note === 'string' ? note : note.title;
  return `ritim-not-${slugifyTitle(title)}.md`;
}

// §4.6: Saf fonksiyon — başlık, ön bilgi, gövde, BOM tablosu, linkler ve transkriptler.
export function noteToMarkdown(note: Note, options: NoteMarkdownOptions = {}): string {
  const sections: string[] = [];

  const title = note.title.trim() || 'Başlıksız not';
  sections.push(`# ${title}`);

  const metaLines: string[] = [];
  metaLines.push(`- **Tür:** ${KIND_LABELS[note.kind]}`);
  const spaceLabel = resolveSpaceLabel(note, options);
  if (spaceLabel) metaLines.push(`- **Alan:** ${spaceLabel}`);
  if (note.stage) metaLines.push(`- **Aşama:** ${STAGE_LABELS[note.stage]}`);
  if (note.priority) metaLines.push(`- **Öncelik:** ${PRIORITY_LABELS[note.priority]}`);
  if (note.tags.length > 0) {
    metaLines.push(`- **Etiketler:** ${note.tags.map((tag) => `#${tag}`).join(', ')}`);
  }
  if (note.archived) metaLines.push('- **Durum:** Arşivde');
  sections.push(metaLines.join('\n'));

  const bodyFromDoc = docToMarkdown(note.doc);
  const body = bodyFromDoc || note.text.trim();
  if (body) {
    sections.push(body);
  }

  if (note.bom.length > 0) {
    const bomLines = [
      '## Malzeme Listesi (BOM)',
      '',
      '| Durum | Parça | Adet | Not |',
      '| --- | --- | ---: | --- |',
      ...note.bom.map((item) => {
        const status = item.done ? '[x]' : '[ ]';
        const part = escapeTableCell(item.part);
        const noteCell = escapeTableCell(item.note) || '—';
        return `| ${status} | ${part} | ${item.qty} | ${noteCell} |`;
      }),
    ];
    sections.push(bomLines.join('\n'));
  }

  if (note.links.length > 0) {
    const linkLines = [
      '## Bağlantılar',
      '',
      ...note.links.map((link) => {
        const label = escapeLinkLabel(link.label.trim() || link.url);
        const kindLabel = LINK_KIND_LABELS[link.kind];
        return `- [${label}](${link.url}) (${kindLabel})`;
      }),
    ];
    sections.push(linkLines.join('\n'));
  }

  const transcribed = note.media.filter(
    (item) =>
      (typeof item.transcript === 'string' && item.transcript.trim() !== '') ||
      (Array.isArray(item.summary) && item.summary.some((line) => line.trim() !== '')),
  );

  if (transcribed.length > 0) {
    const transcriptBlocks: string[] = ['## Sesli Not Transkriptleri'];
    transcribed.forEach((item, index) => {
      const heading = item.name.trim() || `Ses kaydı ${index + 1}`;
      const blockParts = [`### ${heading}`];
      const summaryLines = (item.summary ?? []).map((line) => line.trim()).filter(Boolean);
      if (summaryLines.length > 0) {
        blockParts.push(
          ['**Özet:**', ...summaryLines.map((line) => `- ${line}`)].join('\n'),
        );
      }
      if (item.transcript && item.transcript.trim()) {
        blockParts.push(item.transcript.trim());
      }
      transcriptBlocks.push(blockParts.join('\n\n'));
    });
    sections.push(transcriptBlocks.join('\n\n'));
  }

  return `${sections.join('\n\n')}\n`;
}

export function downloadNoteMarkdown(note: Note, options: NoteMarkdownOptions = {}): string {
  const markdown = noteToMarkdown(note, options);
  const filename = noteMarkdownFilename(note);
  const url = URL.createObjectURL(
    new Blob([markdown], { type: 'text/markdown;charset=utf-8' }),
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
