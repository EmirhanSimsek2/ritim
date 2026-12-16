// Minimal ZIP reader and PPTX slide / speaker-notes text extractor.
// Uses native DecompressionStream('deflate-raw') to keep JS CPU usage minimal on Workers Free plan.
// Enforces zip-bomb bounds on entry count, per-entry inflated bytes, and total inflated bytes.

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

export const MAX_ZIP_ENTRIES = 300;
export const MAX_ENTRY_INFLATED_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_TOTAL_INFLATED_BYTES = 20 * 1024 * 1024; // 20 MB

const SLIDE_RE = /^ppt\/slides\/slide(\d+)\.xml$/i;
const SLIDE_RELS_RE = /^ppt\/slides\/_rels\/slide(\d+)\.xml\.rels$/i;
const NOTES_RE = /^ppt\/notesSlides\/notesSlide(\d+)\.xml$/i;
const REL_TAG_RE = /<Relationship\b[^>]*>/gi;
const TYPE_ATTR_RE = /\bType=["']([^"']+)["']/i;
const TARGET_ATTR_RE = /\bTarget=["']([^"']+)["']/i;

export class PptxError extends Error {}

export type PptxLimits = {
  maxEntries?: number;
  maxEntryBytes?: number;
  maxTotalBytes?: number;
};

type ZipEntry = {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
};

const utf8 = new TextDecoder('utf-8');

function findEocd(bytes: Uint8Array, view: DataView): number {
  if (bytes.byteLength < 22) throw new PptxError('Geçersiz veya bozuk PPTX (ZIP) dosyası.');
  const minPos = Math.max(0, bytes.byteLength - 22 - 65535);
  for (let pos = bytes.byteLength - 22; pos >= minPos; pos--) {
    if (view.getUint32(pos, true) !== EOCD_SIG) continue;
    const commentLen = view.getUint16(pos + 20, true);
    if (pos + 22 + commentLen === bytes.byteLength) return pos;
  }
  throw new PptxError('Geçersiz veya bozuk PPTX (ZIP) dosyası.');
}

function readCentralDirectory(bytes: Uint8Array, maxEntries: number): { entries: ZipEntry[]; truncated: boolean } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdPos = findEocd(bytes, view);

  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdSize = view.getUint32(eocdPos + 12, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);

  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new PptxError('ZIP64 biçimindeki PPTX dosyaları desteklenmiyor.');
  }
  if (cdOffset + cdSize > eocdPos) {
    throw new PptxError('Bozuk PPTX dizin yapısı.');
  }

  const entries: ZipEntry[] = [];
  let truncated = false;
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let i = 0; i < totalEntries && pos < cdEnd; i++) {
    if (entries.length >= maxEntries) {
      truncated = true;
      break;
    }
    if (pos + 46 > cdEnd || view.getUint32(pos, true) !== CD_SIG) {
      throw new PptxError('Bozuk PPTX dizin girişi.');
    }
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);

    const headerEnd = pos + 46 + nameLen + extraLen + commentLen;
    if (headerEnd > cdEnd) throw new PptxError('Bozuk PPTX dizin girişi.');

    const name = utf8.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    entries.push({ name, method, compressedSize, uncompressedSize, localOffset });
    pos = headerEnd;
  }

  if (totalEntries > maxEntries) truncated = true;
  return { entries, truncated };
}

async function inflateBounded(
  compressed: Uint8Array,
  maxBytes: number,
): Promise<{ data: Uint8Array; exceeded: false } | { exceeded: true }> {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  let cancelled = false;
  let writeFailed = false;

  const writePromise = (async () => {
    try {
      await writer.write(compressed as BufferSource);
      await writer.close();
    } catch {
      writeFailed = true;
    }
  })();

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        cancelled = true;
        await reader.cancel().catch(() => {});
        await writer.abort().catch(() => {});
        return { exceeded: true };
      }
      chunks.push(value);
    }
  } catch {
    cancelled = true;
    await writer.abort().catch(() => {});
    throw new PptxError('PPTX içeriği açılamadı (bozuk sıkıştırma).');
  } finally {
    await writePromise;
  }

  if (writeFailed && !cancelled) {
    throw new PptxError('PPTX içeriği açılamadı (bozuk sıkıştırma).');
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { data: out, exceeded: false };
}

async function extractEntryBytes(
  bytes: Uint8Array,
  view: DataView,
  entry: ZipEntry,
  maxBytes: number,
): Promise<{ data: Uint8Array; exceeded: false } | { exceeded: true }> {
  if (entry.uncompressedSize > maxBytes) return { exceeded: true };
  const off = entry.localOffset;
  if (off + 30 > bytes.byteLength || view.getUint32(off, true) !== LFH_SIG) {
    throw new PptxError('Bozuk PPTX yerel dosya başlığı.');
  }
  const nameLen = view.getUint16(off + 26, true);
  const extraLen = view.getUint16(off + 28, true);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.byteLength) {
    throw new PptxError('Bozuk PPTX veri aralığı.');
  }
  const raw = bytes.subarray(dataStart, dataEnd);

  if (entry.method === 0) {
    if (raw.byteLength > maxBytes) return { exceeded: true };
    return { data: raw, exceeded: false };
  }
  if (entry.method === 8) {
    return inflateBounded(raw, maxBytes);
  }
  throw new PptxError(`Desteklenmeyen PPTX sıkıştırma yöntemi (${entry.method}).`);
}

/** Decodes XML predefined and numeric character references in a single linear pass. */
export function decodeXmlEntities(input: string): string {
  return input.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (entity) => {
    if (entity === '&amp;') return '&';
    if (entity === '&lt;') return '<';
    if (entity === '&gt;') return '>';
    if (entity === '&quot;') return '"';
    if (entity === '&apos;') return "'";
    const isHex = entity[2] === 'x' || entity[2] === 'X';
    const num = Number.parseInt(entity.slice(isHex ? 3 : 2, -1), isHex ? 16 : 10);
    if (!Number.isFinite(num) || num <= 0 || num > 0x10ffff) return '';
    try {
      return String.fromCodePoint(num);
    } catch {
      return '';
    }
  });
}

// Single-pass linear token matcher for DrawingML paragraphs and text runs (no nested quantifiers).
const XML_TOKEN_RE = /<\/a:p>|<a:br\b[^>]*\/>|<a:tab\b[^>]*\/>|<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>/g;

/** Extracts plain text paragraphs from a DrawingML slide or notes XML document. */
export function extractDrawingMlText(xml: string): string {
  const paragraphs: string[] = [];
  let current = '';

  XML_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = XML_TOKEN_RE.exec(xml)) !== null) {
    const token = match[0];
    if (token === '</a:p>') {
      const cleaned = current.replace(/[ \t]+\n/g, '\n').trim();
      if (cleaned) paragraphs.push(cleaned);
      current = '';
    } else if (token.startsWith('<a:br')) {
      current += '\n';
    } else if (token.startsWith('<a:tab')) {
      current += '\t';
    } else if (match[1] !== undefined) {
      current += decodeXmlEntities(match[1]);
    }
  }
  const tail = current.replace(/[ \t]+\n/g, '\n').trim();
  if (tail) paragraphs.push(tail);
  return paragraphs.join('\n');
}

function findNotesTargetPath(relsXml: string): string | null {
  REL_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = REL_TAG_RE.exec(relsXml)) !== null) {
    const tag = match[0];
    const typeMatch = tag.match(TYPE_ATTR_RE);
    if (!typeMatch || !typeMatch[1].toLowerCase().endsWith('/notesslide')) continue;
    const targetMatch = tag.match(TARGET_ATTR_RE);
    if (!targetMatch) continue;
    try {
      return new URL(targetMatch[1], 'https://pptx.local/ppt/slides/').pathname.replace(/^\/+/, '').toLowerCase();
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Extracts ordered slide text (and optional speaker notes) from a PPTX buffer.
 * Resolves speaker notes via `ppt/slides/_rels/slideN.xml.rels` when present, falling back to `notesSlideN.xml`.
 * Returns `{ text, slideCount, truncated }`.
 */
export async function extractPptxText(
  bytes: Uint8Array,
  limits: PptxLimits = {},
): Promise<{ text: string; slideCount: number; truncated: boolean }> {
  const maxEntries = limits.maxEntries ?? MAX_ZIP_ENTRIES;
  const maxEntryBytes = limits.maxEntryBytes ?? MAX_ENTRY_INFLATED_BYTES;
  const maxTotalBytes = limits.maxTotalBytes ?? MAX_TOTAL_INFLATED_BYTES;

  const { entries, truncated: dirTruncated } = readCentralDirectory(bytes, maxEntries);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const slides: { num: number; entry: ZipEntry }[] = [];
  const relsBySlideNum = new Map<number, ZipEntry>();
  const notesByNum = new Map<number, ZipEntry>();
  const notesByPath = new Map<string, ZipEntry>();

  for (const entry of entries) {
    const slideMatch = entry.name.match(SLIDE_RE);
    if (slideMatch) {
      slides.push({ num: Number(slideMatch[1]), entry });
      continue;
    }
    const relsMatch = entry.name.match(SLIDE_RELS_RE);
    if (relsMatch) {
      relsBySlideNum.set(Number(relsMatch[1]), entry);
      continue;
    }
    const notesMatch = entry.name.match(NOTES_RE);
    if (notesMatch) {
      notesByNum.set(Number(notesMatch[1]), entry);
      notesByPath.set(entry.name.toLowerCase(), entry);
    }
  }

  slides.sort((a, b) => a.num - b.num);

  let truncated = dirTruncated;
  let totalInflated = 0;
  const blocks: string[] = [];

  for (const slide of slides) {
    const remaining = maxTotalBytes - totalInflated;
    if (remaining <= 0) {
      truncated = true;
      break;
    }
    const slideCap = Math.min(maxEntryBytes, remaining);
    const slideRes = await extractEntryBytes(bytes, view, slide.entry, slideCap);
    if (slideRes.exceeded) {
      truncated = true;
      break;
    }
    totalInflated += slideRes.data.byteLength;
    const slideText = extractDrawingMlText(utf8.decode(slideRes.data));

    let notesText = '';
    let notesOverflow = false;
    let notesEntry: ZipEntry | undefined;
    const relsEntry = relsBySlideNum.get(slide.num);

    if (relsEntry) {
      const relsRemaining = maxTotalBytes - totalInflated;
      if (relsRemaining <= 0) {
        truncated = true;
        notesOverflow = true;
      } else {
        const relsRes = await extractEntryBytes(bytes, view, relsEntry, Math.min(maxEntryBytes, relsRemaining));
        if (relsRes.exceeded) {
          truncated = true;
          notesOverflow = true;
        } else {
          totalInflated += relsRes.data.byteLength;
          const targetPath = findNotesTargetPath(utf8.decode(relsRes.data));
          if (targetPath) notesEntry = notesByPath.get(targetPath);
        }
      }
    } else {
      notesEntry = notesByNum.get(slide.num);
    }

    if (!notesOverflow && notesEntry) {
      const notesRemaining = maxTotalBytes - totalInflated;
      if (notesRemaining <= 0) {
        truncated = true;
        notesOverflow = true;
      } else {
        const notesRes = await extractEntryBytes(bytes, view, notesEntry, Math.min(maxEntryBytes, notesRemaining));
        if (notesRes.exceeded) {
          truncated = true;
          notesOverflow = true;
        } else {
          totalInflated += notesRes.data.byteLength;
          notesText = extractDrawingMlText(utf8.decode(notesRes.data));
        }
      }
    }

    const parts = [`--- Slide ${slide.num} ---`];
    if (slideText) parts.push(slideText);
    if (notesText) parts.push(`Notes:\n${notesText}`);
    blocks.push(parts.join('\n'));
    if (notesOverflow) break;
  }

  return { text: blocks.join('\n\n'), slideCount: slides.length, truncated };
}
