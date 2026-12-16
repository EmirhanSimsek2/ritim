import { CanvasError, type CanvasClient } from './canvas-client.ts';

// Read-only Canvas LMS module & file queries and file classification helpers.
// Never exposes Canvas download URLs (which contain a capability verifier) in outputs or errors.

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB for pdf / office / pptx
export const MAX_TEXT_BYTES = 2 * 1024 * 1024; // 2 MiB for text / html

export type FileKind = 'pdf' | 'office' | 'pptx' | 'text' | 'html' | 'unsupported';

export type CanvasFile = {
  id: number;
  display_name?: string;
  filename?: string;
  'content-type'?: string;
  content_type?: string;
  size?: number;
  updated_at?: string | null;
  modified_at?: string | null;
  created_at?: string | null;
  folder_id?: number | null;
  /** Capability download URL (contains `verifier`) — never echo in tool output or errors. */
  url?: string | null;
  html_url?: string | null;
  locked?: boolean;
  locked_for_user?: boolean;
  hidden?: boolean;
  hidden_for_user?: boolean;
  lock_explanation?: string | null;
};

export type CanvasModuleItem = {
  id: number;
  module_id?: number;
  position?: number;
  title?: string;
  type?: string;
  content_id?: number;
  html_url?: string | null;
  external_url?: string | null;
  url?: string | null;
  locked_for_user?: boolean;
};

export type CanvasModule = {
  id: number;
  name?: string;
  position?: number;
  items_count?: number;
  items?: CanvasModuleItem[];
};

const UNSUPPORTED_EXTS = new Set([
  'ppt',
  'doc',
  'xls',
  'zip',
  'rar',
  '7z',
  'tar',
  'gz',
  'tgz',
  'bz2',
  'xz',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'ico',
  'tiff',
  'tif',
  'mp3',
  'mp4',
  'mov',
  'avi',
  'mkv',
  'wav',
  'flac',
  'm4a',
  'ogg',
  'exe',
  'dll',
  'bin',
  'dmg',
  'iso',
  'class',
  'pyc',
  'o',
  'obj',
]);

const LEGACY_OFFICE_EXTS = new Set(['ppt', 'doc', 'xls']);
const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz']);
const OFFICE_EXTS = new Set(['docx', 'xlsx', 'odt', 'ods']);
const HTML_EXTS = new Set(['html', 'htm']);
const TEXT_EXTS = new Set([
  'txt',
  'md',
  'markdown',
  'csv',
  'tsv',
  'json',
  'xml',
  'yaml',
  'yml',
  'toml',
  'ini',
  'cfg',
  'log',
  'tex',
  'bib',
  'py',
  'm',
  'c',
  'cpp',
  'cc',
  'cxx',
  'h',
  'hpp',
  'java',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'css',
  'sql',
  'sh',
  'bash',
  'rs',
  'go',
  'rb',
  'r',
  'vhd',
  'vhdl',
  'v',
  'sv',
]);

const OFFICE_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
]);

const UNSUPPORTED_MIMES = new Set([
  'application/vnd.ms-powerpoint',
  'application/msword',
  'application/vnd.ms-excel',
  'application/zip',
  'application/x-zip-compressed',
  'application/x-rar-compressed',
  'application/x-7z-compressed',
  'application/gzip',
]);

const TEXT_MIMES = new Set([
  'application/json',
  'application/xml',
  'application/javascript',
  'application/x-javascript',
  'application/typescript',
]);

function fileExtension(name: string): string {
  const base = name.trim().split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

function normalizeMime(contentType: string | null | undefined): string {
  if (!contentType) return '';
  return contentType.split(';')[0].trim().toLowerCase();
}

/** Classifies a Canvas file by filename extension and MIME type. */
export function classifyFile(name: string, contentType?: string | null): FileKind {
  const ext = fileExtension(name);
  const mime = normalizeMime(contentType);

  if (ext && UNSUPPORTED_EXTS.has(ext)) return 'unsupported';
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (
    ext === 'pptx' ||
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ) {
    return 'pptx';
  }
  if ((ext && OFFICE_EXTS.has(ext)) || OFFICE_MIMES.has(mime)) return 'office';
  if ((ext && HTML_EXTS.has(ext)) || mime === 'text/html' || mime === 'application/xhtml+xml') {
    return 'html';
  }
  if (ext && TEXT_EXTS.has(ext)) return 'text';
  if (mime && UNSUPPORTED_MIMES.has(mime)) return 'unsupported';
  if (mime && (mime.startsWith('text/') || TEXT_MIMES.has(mime))) return 'text';
  return 'unsupported';
}

export function maxBytesForKind(kind: FileKind): number {
  if (kind === 'text' || kind === 'html') return MAX_TEXT_BYTES;
  if (kind === 'pdf' || kind === 'office' || kind === 'pptx') return MAX_FILE_BYTES;
  return 0;
}

/** Returns a user-facing Turkish explanation when a file format cannot be read as text. */
export function unsupportedFileMessage(name: string, contentType?: string | null): string {
  const ext = fileExtension(name);
  const mime = normalizeMime(contentType);
  if (
    LEGACY_OFFICE_EXTS.has(ext) ||
    mime === 'application/vnd.ms-powerpoint' ||
    mime === 'application/msword' ||
    mime === 'application/vnd.ms-excel'
  ) {
    return `Eski Office biçimi (.${ext || 'office'}) doğrudan okunamıyor; ders dosyalarında PDF veya güncel (.pptx/.docx/.xlsx) sürümü olup olmadığına bakabilirsin.`;
  }
  if (ARCHIVE_EXTS.has(ext) || mime.includes('zip') || mime.includes('rar') || mime.includes('tar')) {
    return `Arşiv dosyaları (.${ext || 'arşiv'}) doğrudan okunamıyor; derste ayrı PDF veya metin sürümü olup olmadığına bakabilirsin.`;
  }
  return `Bu dosya biçimi (${ext ? `.${ext}` : mime || 'bilinmiyor'}) metin olarak okunamıyor; varsa PDF sürümünü dene.`;
}

/**
 * Fetches course modules (max 2 pages). If a module has `items_count > 0` without inline `items`,
 * fetches `/modules/:mid/items` while the subrequest budget permits; otherwise marks `partial`.
 */
export async function courseModules(
  client: CanvasClient,
  courseId: number,
): Promise<{ modules: CanvasModule[]; partial: boolean; errors: string[] }> {
  const listed = await client.list<CanvasModule>(
    `/api/v1/courses/${courseId}/modules?include[]=items&per_page=50`,
    2,
  );
  let partial = listed.partial;
  const errors: string[] = [];
  const modules: CanvasModule[] = [];

  for (const mod of listed.items) {
    const hasInline = Array.isArray(mod.items) && mod.items.length > 0;
    const needsFetch = !hasInline && (mod.items_count ?? 0) > 0;
    if (!needsFetch) {
      modules.push(mod);
      continue;
    }
    if (client.remaining <= 0) {
      partial = true;
      modules.push({ ...mod, items: [] });
      continue;
    }
    try {
      const itemsRes = await client.list<CanvasModuleItem>(
        `/api/v1/courses/${courseId}/modules/${mod.id}/items?per_page=100`,
        1,
      );
      if (itemsRes.partial) partial = true;
      modules.push({ ...mod, items: itemsRes.items });
    } catch (cause) {
      if (!(cause instanceof CanvasError)) throw cause;
      partial = true;
      errors.push(`Modül öğeleri alınamadı (${mod.name ?? mod.id}): ${cause.message}`);
      modules.push({ ...mod, items: [] });
    }
  }

  return { modules, partial, errors };
}

/**
 * Fetches course files (max 2 pages). Canvas rejects `search_term` shorter than 2 chars,
 * so shorter queries are omitted from the API call and filtered client-side by the caller.
 * 401/403 is returned as a structured `inaccessible` note rather than throwing.
 */
export async function courseFiles(
  client: CanvasClient,
  courseId: number,
  options: { query?: string } = {},
): Promise<{ files: CanvasFile[]; partial: boolean; inaccessible: boolean; note?: string }> {
  const trimmed = options.query?.trim() ?? '';
  const searchParam = trimmed.length >= 2 ? `&search_term=${encodeURIComponent(trimmed)}` : '';
  const path = `/api/v1/courses/${courseId}/files?per_page=100&sort=updated_at&order=desc${searchParam}`;
  try {
    const { items, partial } = await client.list<CanvasFile>(path, 2);
    return { files: items, partial, inaccessible: false };
  } catch (cause) {
    if (cause instanceof CanvasError && (cause.status === 401 || cause.status === 403)) {
      return {
        files: [],
        partial: false,
        inaccessible: true,
        note: 'Dersin Dosyalar (Files) sekmesi öğrenci erişimine kapalı (401/403); yalnızca modüllerdeki dosyalar listelendi.',
      };
    }
    throw cause;
  }
}

/** Fetches metadata for a single Canvas file, preferring the course-scoped route when courseId is provided. */
export async function fileMeta(
  client: CanvasClient,
  fileId: number,
  courseId?: number | null,
): Promise<CanvasFile> {
  const path = courseId != null ? `/api/v1/courses/${courseId}/files/${fileId}` : `/api/v1/files/${fileId}`;
  return client.get<CanvasFile>(path);
}
