// Minimal zero-dependency PDF page-image extractor for scanned PDF OCR fallback.
//
// Feasibility note (Cloudflare Workers Free: 10 ms CPU, 3 MB compressed script limit):
// Full PDF rendering (pdf.js + Canvas, or WASM PDFium/MuPDF) is not viable on Free.
// Instead, this module extracts embedded page raster images directly from PDF XObjects:
// - /DCTDecode (JPEG) streams are returned verbatim with zero decoding or re-encoding.
// - /FlateDecode 8-bit DeviceGray/DeviceRGB streams are wrapped into PNG using native Web Streams.
// Limitation: PDFs whose handwriting is vector ink (GoodNotes/Notability/OneNote vector exports)
// contain no page raster image and are reported as `no_raster_image`.

const latin1 = new TextDecoder('latin1');

export const MAX_PDF_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MiB per extracted page image
export const MAX_PDF_PAGES_WALKED = 60;
export const MAX_PDF_TREE_DEPTH = 32;
export const MAX_PDF_TREE_NODES = 500;
const MAX_XREF_SECTIONS = 32;
const MAX_FORM_DEPTH = 2;
const MAX_XOBJECTS_PER_PAGE = 64;
const MAX_OBJ_HEADER_WINDOW = 65_536;
const MAX_OBJSTM_INFLATED_BYTES = 4 * 1024 * 1024;
const MAX_FLATE_IMAGE_RAW_BYTES = 16 * 1024 * 1024;
const MAX_LINEAR_SCAN_OBJECTS = 20_000;
const ENDSTREAM_SEARCH_WINDOW = MAX_PDF_IMAGE_BYTES + 65_536;

export class PdfError extends Error {}

export type PdfPageImageStatus =
  | 'ok'
  | 'no_raster_image'
  | 'unsupported_filter'
  | 'too_large'
  | 'parse_error';

export type PdfExtractedImage = {
  bytes: Uint8Array;
  mimeType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  filter: string;
  cmyk?: boolean;
};

export type PdfPageImageResult = {
  page: number; // 1-based
  status: PdfPageImageStatus;
  image?: PdfExtractedImage;
  filter?: string;
  imageBytes?: number;
  width?: number;
  height?: number;
  note?: string;
};

export type PdfImagesExtraction = {
  totalPages: number;
  degraded: boolean;
  pages: PdfPageImageResult[];
};

export type PdfImageDiagnostic = {
  name: string;
  objNum: number | null;
  filter: string;
  width: number;
  height: number;
  streamBytes: number;
  colorSpace: string;
  bitsPerComponent: number | null;
  imageMask: boolean;
  insideForm: boolean;
};

export type PdfPageDiagnostic = {
  page: number;
  contentStreamBytes: number;
  images: PdfImageDiagnostic[];
};

export type PdfExtractOptions = {
  /** 1-based page numbers to extract. Defaults to all walked pages. */
  pages?: readonly number[];
  maxImageBytes?: number;
  maxPagesWalked?: number;
  maxTreeDepth?: number;
  maxTreeNodes?: number;
};

// --- Internal PDF value types ---

type PdfRef = { kind: 'ref'; num: number; gen: number };
type PdfName = { kind: 'name'; value: string };
type PdfDict = { kind: 'dict'; map: Map<string, PdfVal> };
type PdfArray = { kind: 'array'; items: PdfVal[] };
type PdfVal = PdfRef | PdfName | PdfDict | PdfArray | number | boolean | null | string;

type XrefEntry =
  | { type: 1; offset: number; gen: number }
  | { type: 2; streamObj: number; index: number };

type StreamObject = {
  dict: PdfDict;
  streamStart: number;
  streamLength: number | null;
};

// --- Byte-level helpers (never convert entire PDF to a string) ---

function indexOfAscii(bytes: Uint8Array, needle: string, from: number, to = bytes.byteLength): number {
  const nLen = needle.length;
  const end = Math.min(bytes.byteLength, to) - nLen;
  if (nLen === 0 || from > end) return -1;
  const first = needle.charCodeAt(0);
  outer: for (let i = Math.max(0, from); i <= end; i++) {
    if (bytes[i] !== first) continue;
    for (let j = 1; j < nLen; j++) {
      if (bytes[i + j] !== needle.charCodeAt(j)) continue outer;
    }
    return i;
  }
  return -1;
}

function lastIndexOfAscii(bytes: Uint8Array, needle: string, from: number, to = bytes.byteLength): number {
  const nLen = needle.length;
  const start = Math.max(0, from);
  const end = Math.min(bytes.byteLength, to) - nLen;
  if (nLen === 0 || start > end) return -1;
  const first = needle.charCodeAt(0);
  outer: for (let i = end; i >= start; i--) {
    if (bytes[i] !== first) continue;
    for (let j = 1; j < nLen; j++) {
      if (bytes[i + j] !== needle.charCodeAt(j)) continue outer;
    }
    return i;
  }
  return -1;
}

function decodeWindow(bytes: Uint8Array, start: number, length: number): string {
  const s = Math.max(0, Math.min(bytes.byteLength, start));
  const e = Math.max(s, Math.min(bytes.byteLength, s + length));
  return latin1.decode(bytes.subarray(s, e));
}

function isPdfWhitespace(ch: number): boolean {
  return ch === 0 || ch === 9 || ch === 10 || ch === 12 || ch === 13 || ch === 32;
}

function isPdfDelimiter(ch: number): boolean {
  return (
    ch === 40 || // (
    ch === 41 || // )
    ch === 60 || // <
    ch === 62 || // >
    ch === 91 || // [
    ch === 93 || // ]
    ch === 123 || // {
    ch === 125 || // }
    ch === 47 || // /
    ch === 37 // %
  );
}

// --- Lightweight recursive-descent parser on small latin1 strings ---

class PdfParser {
  readonly src: string;
  pos: number;

  constructor(src: string, pos = 0) {
    this.src = src;
    this.pos = pos;
  }

  skipWs(): void {
    const s = this.src;
    const len = s.length;
    while (this.pos < len) {
      const c = s.charCodeAt(this.pos);
      if (isPdfWhitespace(c)) {
        this.pos++;
      } else if (c === 37) {
        // % comment until CR/LF
        this.pos++;
        while (this.pos < len) {
          const k = s.charCodeAt(this.pos++);
          if (k === 10 || k === 13) break;
        }
      } else {
        break;
      }
    }
  }

  parseValue(depth = 0): PdfVal | undefined {
    if (depth > 32) return undefined;
    this.skipWs();
    const s = this.src;
    if (this.pos >= s.length) return undefined;
    const c = s.charCodeAt(this.pos);

    if (c === 47) return this.parseName(); // /
    if (c === 60) {
      if (s.charCodeAt(this.pos + 1) === 60) return this.parseDict(depth + 1);
      return this.parseHexString();
    }
    if (c === 91) return this.parseArray(depth + 1); // [
    if (c === 40) return this.parseLiteralString(); // (
    if (c === 62 || c === 93) return undefined; // unexpected >> or ]

    // Word / number / ref
    const start = this.pos;
    while (this.pos < s.length) {
      const k = s.charCodeAt(this.pos);
      if (isPdfWhitespace(k) || isPdfDelimiter(k)) break;
      this.pos++;
    }
    const token = s.slice(start, this.pos);
    if (!token) return undefined;
    if (token === 'true') return true;
    if (token === 'false') return false;
    if (token === 'null') return null;

    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(token)) {
      const num = Number(token);
      // Look ahead for indirect reference: "<int> <int> R"
      if (Number.isInteger(num) && num >= 0 && !token.includes('.') && !token.startsWith('+') && !token.startsWith('-')) {
        const saved = this.pos;
        this.skipWs();
        const genStart = this.pos;
        while (this.pos < s.length) {
          const k = s.charCodeAt(this.pos);
          if (k < 48 || k > 57) break;
          this.pos++;
        }
        if (this.pos > genStart) {
          const gen = Number(s.slice(genStart, this.pos));
          this.skipWs();
          if (
            s.charCodeAt(this.pos) === 82 && // 'R'
            (this.pos + 1 >= s.length ||
              isPdfWhitespace(s.charCodeAt(this.pos + 1)) ||
              isPdfDelimiter(s.charCodeAt(this.pos + 1)))
          ) {
            this.pos++;
            return { kind: 'ref', num, gen };
          }
        }
        this.pos = saved;
      }
      return num;
    }

    return token;
  }

  parseName(): PdfName {
    this.pos++; // skip '/'
    const s = this.src;
    let out = '';
    while (this.pos < s.length) {
      const c = s.charCodeAt(this.pos);
      if (isPdfWhitespace(c) || isPdfDelimiter(c)) break;
      if (c === 35 && this.pos + 2 < s.length) {
        const hex = s.slice(this.pos + 1, this.pos + 3);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          out += String.fromCharCode(Number.parseInt(hex, 16));
          this.pos += 3;
          continue;
        }
      }
      out += s[this.pos++];
    }
    return { kind: 'name', value: out };
  }

  parseDict(depth: number): PdfDict {
    this.pos += 2; // skip '<<'
    const map = new Map<string, PdfVal>();
    const s = this.src;
    let guard = 0;
    while (this.pos < s.length && guard++ < 512) {
      this.skipWs();
      if (s.charCodeAt(this.pos) === 62 && s.charCodeAt(this.pos + 1) === 62) {
        this.pos += 2;
        break;
      }
      if (s.charCodeAt(this.pos) !== 47) break;
      const key = this.parseName().value;
      const val = this.parseValue(depth);
      if (val === undefined) break;
      map.set(key, val);
    }
    return { kind: 'dict', map };
  }

  parseArray(depth: number): PdfArray {
    this.pos++; // skip '['
    const items: PdfVal[] = [];
    const s = this.src;
    let guard = 0;
    while (this.pos < s.length && guard++ < 4096) {
      this.skipWs();
      if (s.charCodeAt(this.pos) === 93) {
        this.pos++;
        break;
      }
      const val = this.parseValue(depth);
      if (val === undefined) break;
      items.push(val);
    }
    return { kind: 'array', items };
  }

  parseLiteralString(): string {
    this.pos++; // skip '('
    const s = this.src;
    let depth = 1;
    const start = this.pos;
    while (this.pos < s.length && depth > 0) {
      const c = s.charCodeAt(this.pos++);
      if (c === 92) {
        // backslash escape
        if (this.pos < s.length) this.pos++;
      } else if (c === 40) {
        depth++;
      } else if (c === 41) {
        depth--;
      }
    }
    return s.slice(start, Math.max(start, this.pos - 1));
  }

  parseHexString(): string {
    this.pos++; // skip '<'
    const s = this.src;
    const start = this.pos;
    while (this.pos < s.length && s.charCodeAt(this.pos) !== 62) this.pos++;
    const content = s.slice(start, this.pos);
    if (this.pos < s.length) this.pos++;
    return content;
  }
}

function asDict(v: PdfVal | undefined): PdfDict | null {
  return v && typeof v === 'object' && v.kind === 'dict' ? v : null;
}

function asArray(v: PdfVal | undefined): PdfArray | null {
  return v && typeof v === 'object' && v.kind === 'array' ? v : null;
}

function asName(v: PdfVal | undefined): string | null {
  return v && typeof v === 'object' && v.kind === 'name' ? v.value : null;
}

function asRef(v: PdfVal | undefined): PdfRef | null {
  return v && typeof v === 'object' && v.kind === 'ref' ? v : null;
}

function asNumber(v: PdfVal | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

// --- Native Web Streams zlib inflate/deflate ---

async function inflateZlibBounded(compressed: Uint8Array, maxBytes: number): Promise<Uint8Array | null> {
  const ds = new DecompressionStream('deflate');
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
        return null;
      }
      chunks.push(value);
    }
  } catch {
    cancelled = true;
    await writer.abort().catch(() => {});
    return null;
  } finally {
    await writePromise;
  }

  if (writeFailed && !cancelled) return null;

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function deflateZlib(raw: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  const reader = cs.readable.getReader();

  const writePromise = (async () => {
    await writer.write(raw as BufferSource);
    await writer.close();
  })();

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    chunks.push(value);
  }
  await writePromise;

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

// --- PNG unfiltering (for PDF XRef streams with /Predictor 10..15) ---

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilterPngRows(data: Uint8Array, rowBytes: number, bpp = 1): Uint8Array | null {
  const stride = rowBytes + 1;
  if (rowBytes <= 0 || data.byteLength === 0 || data.byteLength % stride !== 0) return null;
  const rows = data.byteLength / stride;
  const out = new Uint8Array(rows * rowBytes);

  for (let r = 0; r < rows; r++) {
    const filter = data[r * stride];
    const srcOff = r * stride + 1;
    const dstOff = r * rowBytes;
    const prevOff = (r - 1) * rowBytes;

    for (let x = 0; x < rowBytes; x++) {
      const raw = data[srcOff + x];
      const left = x >= bpp ? out[dstOff + x - bpp] : 0;
      const up = r > 0 ? out[prevOff + x] : 0;
      const upLeft = r > 0 && x >= bpp ? out[prevOff + x - bpp] : 0;

      let val: number;
      if (filter === 0) val = raw;
      else if (filter === 1) val = (raw + left) & 0xff;
      else if (filter === 2) val = (raw + up) & 0xff;
      else if (filter === 3) val = (raw + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) val = (raw + paethPredictor(left, up, upLeft)) & 0xff;
      else return null;
      out[dstOff + x] = val;
    }
  }
  return out;
}

// --- PNG encoding (for FlateDecode 8-bit DeviceGray / DeviceRGB images) ---

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(typeBytes: Uint8Array, data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < typeBytes.byteLength; i++) {
    c = CRC32_TABLE[(c ^ typeBytes[i]) & 0xff] ^ (c >>> 8);
  }
  for (let i = 0; i < data.byteLength; i++) {
    c = CRC32_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.byteLength, false);
  const typeBytes = out.subarray(4, 8);
  for (let i = 0; i < 4; i++) typeBytes[i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.byteLength, crc32(typeBytes, data), false);
  return out;
}

function buildPngFromIdat(width: number, height: number, colorType: 0 | 2, idatZlib: Uint8Array): Uint8Array {
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = new Uint8Array(13);
  const ihdrView = new DataView(ihdrData.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = colorType; // 0 = Grayscale, 2 = RGB
  ihdrData[10] = 0; // compression: deflate
  ihdrData[11] = 0; // filter: adaptive
  ihdrData[12] = 0; // interlace: none

  const ihdr = pngChunk('IHDR', ihdrData);
  const idat = pngChunk('IDAT', idatZlib);
  const iend = pngChunk('IEND', new Uint8Array(0));

  const out = new Uint8Array(sig.byteLength + ihdr.byteLength + idat.byteLength + iend.byteLength);
  let off = 0;
  for (const part of [sig, ihdr, idat, iend]) {
    out.set(part, off);
    off += part.byteLength;
  }
  return out;
}

// --- Core PDF document reader ---

function readBigEndianInt(bytes: Uint8Array, offset: number, width: number): number {
  let val = 0;
  for (let i = 0; i < width; i++) {
    val = val * 256 + bytes[offset + i];
  }
  return val;
}

class PdfDoc {
  readonly bytes: Uint8Array;
  readonly xref = new Map<number, XrefEntry>();
  rootRef: PdfRef | null = null;
  degraded = false;
  private objStmCache = new Map<number, Map<number, string>>();

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  async init(): Promise<void> {
    if (this.bytes.byteLength < 16) {
      throw new PdfError('Geçersiz veya boş PDF dosyası.');
    }
    const headerPos = indexOfAscii(this.bytes, '%PDF-', 0, Math.min(1024, this.bytes.byteLength));
    if (headerPos < 0) {
      throw new PdfError('Geçersiz PDF başlığı (%PDF- bulunamadı).');
    }

    const parsedXref = await this.parseXrefChain();
    if (!parsedXref || !this.rootRef) {
      this.linearScanFallback();
      this.degraded = true;
    }

    if (!this.rootRef) {
      throw new PdfError('PDF kök nesnesi (/Root) bulunamadı; dosya bozuk olabilir.');
    }
  }

  private findStartXref(): number | null {
    const tailStart = Math.max(0, this.bytes.byteLength - 4096);
    const pos = lastIndexOfAscii(this.bytes, 'startxref', tailStart, this.bytes.byteLength);
    if (pos < 0) return null;
    const tail = decodeWindow(this.bytes, pos + 9, Math.min(128, this.bytes.byteLength - pos - 9));
    const m = tail.match(/^\s*(\d+)/);
    if (!m) return null;
    const offset = Number(m[1]);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= this.bytes.byteLength) return null;
    return offset;
  }

  private async parseXrefChain(): Promise<boolean> {
    let nextOffset = this.findStartXref();
    if (nextOffset === null) return false;

    const visited = new Set<number>();
    let sections = 0;
    let parsedAny = false;

    while (nextOffset !== null && sections < MAX_XREF_SECTIONS) {
      if (visited.has(nextOffset) || nextOffset < 0 || nextOffset >= this.bytes.byteLength) break;
      visited.add(nextOffset);
      sections++;

      const probe = decodeWindow(this.bytes, nextOffset, 32).trimStart();
      if (probe.startsWith('xref')) {
        const res = await this.parseClassicXref(nextOffset);
        if (!res) break;
        parsedAny = true;
        if (!this.rootRef && res.root) this.rootRef = res.root;
        // Hybrid-reference PDF: classic trailer may also reference an XRef stream via /XRefStm.
        if (res.xrefStm !== null && !visited.has(res.xrefStm) && sections < MAX_XREF_SECTIONS) {
          visited.add(res.xrefStm);
          sections++;
          const stm = await this.parseXrefStream(res.xrefStm);
          if (stm && !this.rootRef && stm.root) this.rootRef = stm.root;
        }
        nextOffset = res.prev;
      } else {
        const res = await this.parseXrefStream(nextOffset);
        if (!res) break;
        parsedAny = true;
        if (!this.rootRef && res.root) this.rootRef = res.root;
        nextOffset = res.prev;
      }
    }

    return parsedAny;
  }

  private async parseClassicXref(
    offset: number,
  ): Promise<{ root: PdfRef | null; prev: number | null; xrefStm: number | null } | null> {
    // Classic xref tables can span several KB; locate 'trailer' within a bounded window (2 MB max).
    const maxTableWindow = Math.min(this.bytes.byteLength - offset, 2 * 1024 * 1024);
    const trailerIdx = indexOfAscii(this.bytes, 'trailer', offset, offset + maxTableWindow);
    if (trailerIdx < 0) return null;

    const tableText = decodeWindow(this.bytes, offset, trailerIdx - offset);
    const lines = tableText.split(/\r\n|\r|\n/);
    let lineIdx = 0;
    while (lineIdx < lines.length && !lines[lineIdx].trim().startsWith('xref')) lineIdx++;
    if (lineIdx >= lines.length) return null;

    // Handle optional inline content after 'xref' keyword on the same line
    const firstRemainder = lines[lineIdx].trim().slice(4).trim();
    if (firstRemainder) {
      lines[lineIdx] = firstRemainder;
    } else {
      lineIdx++;
    }

    while (lineIdx < lines.length) {
      const header = lines[lineIdx].trim();
      if (!header) {
        lineIdx++;
        continue;
      }
      const hm = header.match(/^(\d+)\s+(\d+)$/);
      if (!hm) break;
      const startObj = Number(hm[1]);
      const count = Number(hm[2]);
      lineIdx++;
      for (let i = 0; i < count && lineIdx < lines.length; i++, lineIdx++) {
        const entryLine = lines[lineIdx].trim();
        const em = entryLine.match(/^(\d{1,10})\s+(\d{1,5})\s+([nf])/);
        if (!em) continue;
        if (em[3] === 'n') {
          const objNum = startObj + i;
          if (!this.xref.has(objNum)) {
            this.xref.set(objNum, { type: 1, offset: Number(em[1]), gen: Number(em[2]) });
          }
        }
      }
    }

    const trailerWin = decodeWindow(this.bytes, trailerIdx + 7, Math.min(16_384, this.bytes.byteLength - trailerIdx - 7));
    const parser = new PdfParser(trailerWin);
    const dict = asDict(parser.parseValue());
    if (!dict) return null;

    return {
      root: asRef(dict.map.get('Root')),
      prev: asNumber(dict.map.get('Prev')),
      xrefStm: asNumber(dict.map.get('XRefStm')),
    };
  }

  private async parseXrefStream(
    offset: number,
  ): Promise<{ root: PdfRef | null; prev: number | null } | null> {
    const obj = this.readIndirectObjectAtOffset(offset);
    if (!obj || !obj.stream) return null;
    const dict = obj.stream.dict;
    if (asName(dict.map.get('Type')) !== 'XRef') return null;

    const wArr = asArray(dict.map.get('W'));
    if (!wArr || wArr.items.length < 3) return null;
    const w0 = asNumber(wArr.items[0]);
    const w1 = asNumber(wArr.items[1]);
    const w2 = asNumber(wArr.items[2]);
    if (w0 === null || w1 === null || w2 === null || w0 < 0 || w1 < 0 || w2 < 0) return null;
    const entrySize = w0 + w1 + w2;
    if (entrySize <= 0 || entrySize > 24) return null;

    const rawStream = await this.readStreamBytes(obj.stream, MAX_OBJSTM_INFLATED_BYTES);
    if (!rawStream) return null;

    // Decode FlateDecode + optional PNG Predictor if compressed
    let decoded = rawStream;
    const filter = this.resolveFilterNames(dict);
    if (filter.length === 1 && filter[0] === 'FlateDecode') {
      const inflated = await inflateZlibBounded(rawStream, MAX_OBJSTM_INFLATED_BYTES);
      if (!inflated) return null;
      decoded = inflated;

      const decodeParms = asDict(await this.deref(dict.map.get('DecodeParms')));
      const predictor = asNumber(decodeParms?.map.get('Predictor')) ?? 1;
      if (predictor >= 10) {
        const columns = asNumber(decodeParms?.map.get('Columns')) ?? entrySize;
        const un = unfilterPngRows(decoded, columns, 1);
        if (!un) return null;
        decoded = un;
      }
    } else if (filter.length > 0) {
      return null;
    }

    const size = asNumber(dict.map.get('Size')) ?? 0;
    const indexArr = asArray(dict.map.get('Index'));
    const pairs: [number, number][] = [];
    if (indexArr && indexArr.items.length >= 2) {
      for (let i = 0; i + 1 < indexArr.items.length; i += 2) {
        const first = asNumber(indexArr.items[i]);
        const count = asNumber(indexArr.items[i + 1]);
        if (first !== null && count !== null && count >= 0) pairs.push([first, count]);
      }
    } else if (size > 0) {
      pairs.push([0, size]);
    }

    let pos = 0;
    for (const [firstObj, count] of pairs) {
      for (let i = 0; i < count; i++) {
        if (pos + entrySize > decoded.byteLength) break;
        const type = w0 === 0 ? 1 : readBigEndianInt(decoded, pos, w0);
        const f2 = w1 === 0 ? 0 : readBigEndianInt(decoded, pos + w0, w1);
        const f3 = w2 === 0 ? 0 : readBigEndianInt(decoded, pos + w0 + w1, w2);
        pos += entrySize;

        const objNum = firstObj + i;
        if (this.xref.has(objNum)) continue;
        if (type === 1) {
          this.xref.set(objNum, { type: 1, offset: f2, gen: f3 });
        } else if (type === 2) {
          this.xref.set(objNum, { type: 2, streamObj: f2, index: f3 });
        }
      }
    }

    return {
      root: asRef(dict.map.get('Root')),
      prev: asNumber(dict.map.get('Prev')),
    };
  }

  private linearScanFallback(): void {
    // Bounded byte scan for "<num> <gen> obj" without converting the entire file to a string.
    const bytes = this.bytes;
    const len = bytes.byteLength;
    let found = 0;
    let i = 0;

    while (i < len && found < MAX_LINEAR_SCAN_OBJECTS) {
      const idx = indexOfAscii(bytes, ' obj', i, len);
      if (idx < 0) break;
      const after = idx + 4;
      const nextCh = after < len ? bytes[after] : 10;
      if (isPdfWhitespace(nextCh) || isPdfDelimiter(nextCh)) {
        // Walk backwards up to 24 bytes to read "<num> <gen>"
        const backStart = Math.max(0, idx - 24);
        const prefix = decodeWindow(bytes, backStart, idx - backStart);
        const m = prefix.match(/(?:^|[\r\n\s])(\d{1,10})\s+(\d{1,5})$/);
        if (m) {
          const objNum = Number(m[1]);
          const gen = Number(m[2]);
          const objStart = idx - m[0].length + (m[0].length - `${m[1]} ${m[2]}`.length);
          this.xref.set(objNum, { type: 1, offset: objStart, gen });
          found++;

          // Check if this object is the Catalog when /Root is still missing
          if (!this.rootRef) {
            const snippet = decodeWindow(bytes, after, Math.min(512, len - after));
            if (snippet.includes('/Catalog') && /\/Type\s*\/Catalog\b/.test(snippet)) {
              this.rootRef = { kind: 'ref', num: objNum, gen };
            }
          }
        }
      }
      i = after;
    }

    // Also look for a trailer /Root near the end if Catalog wasn't found directly
    if (!this.rootRef) {
      const tailStart = Math.max(0, len - 8192);
      const trailerPos = lastIndexOfAscii(bytes, 'trailer', tailStart, len);
      if (trailerPos >= 0) {
        const win = decodeWindow(bytes, trailerPos + 7, Math.min(4096, len - trailerPos - 7));
        const dict = asDict(new PdfParser(win).parseValue());
        const root = asRef(dict?.map.get('Root'));
        if (root) this.rootRef = root;
      }
    }
  }

  private readIndirectObjectAtOffset(
    offset: number,
  ): { val: PdfVal | undefined; stream?: StreamObject } | null {
    if (offset < 0 || offset >= this.bytes.byteLength) return null;
    const avail = this.bytes.byteLength - offset;
    const tryWindow = (size: number) => {
      const winLen = Math.min(size, avail);
      const win = decodeWindow(this.bytes, offset, winLen);
      const headerMatch = win.match(/^\s*\d+\s+\d+\s+obj\b/);
      if (!headerMatch) return { parsed: null, complete: true };

      const parser = new PdfParser(win, headerMatch[0].length);
      const val = parser.parseValue();
      parser.skipWs();

      // If parser hit the end of a truncated small window without seeing `stream` or `endobj`,
      // retry with the larger header window.
      if (winLen < avail && parser.pos + 8 >= win.length) {
        return { parsed: null, complete: false };
      }

      const dict = asDict(val);
      if (dict && win.startsWith('stream', parser.pos)) {
        let sPos = parser.pos + 6;
        if (win.charCodeAt(sPos) === 13 && win.charCodeAt(sPos + 1) === 10) sPos += 2;
        else if (win.charCodeAt(sPos) === 10 || win.charCodeAt(sPos) === 13) sPos += 1;
        const streamStart = offset + sPos;
        const directLen = asNumber(dict.map.get('Length'));
        return {
          complete: true,
          parsed: {
            val: dict,
            stream: {
              dict,
              streamStart,
              streamLength: directLen !== null && directLen >= 0 ? directLen : null,
            },
          },
        };
      }

      return { complete: true, parsed: { val } };
    };

    const fast = tryWindow(2048);
    if (fast.complete) return fast.parsed;
    return tryWindow(MAX_OBJ_HEADER_WINDOW).parsed;
  }

  private async loadObjectStream(streamObjNum: number): Promise<Map<number, string> | null> {
    const cached = this.objStmCache.get(streamObjNum);
    if (cached) return cached;

    const entry = this.xref.get(streamObjNum);
    if (!entry || entry.type !== 1) return null;
    const obj = this.readIndirectObjectAtOffset(entry.offset);
    if (!obj?.stream) return null;

    const dict = obj.stream.dict;
    const n = asNumber(dict.map.get('N'));
    const first = asNumber(dict.map.get('First'));
    if (n === null || first === null || n <= 0 || n > 10_000 || first < 0) return null;

    const raw = await this.readStreamBytes(obj.stream, MAX_OBJSTM_INFLATED_BYTES);
    if (!raw) return null;

    const filters = this.resolveFilterNames(dict);
    let data = raw;
    if (filters.length === 1 && filters[0] === 'FlateDecode') {
      const inflated = await inflateZlibBounded(raw, MAX_OBJSTM_INFLATED_BYTES);
      if (!inflated) return null;
      data = inflated;
    } else if (filters.length > 0) {
      return null;
    }

    if (first > data.byteLength) return null;
    const headerStr = latin1.decode(data.subarray(0, first));
    const nums = headerStr.trim().split(/\s+/).map(Number);
    const items: { objNum: number; relOffset: number }[] = [];
    for (let i = 0; i < n && i * 2 + 1 < nums.length; i++) {
      const objNum = nums[i * 2];
      const relOffset = nums[i * 2 + 1];
      if (!Number.isFinite(objNum) || !Number.isFinite(relOffset) || relOffset < 0) continue;
      items.push({ objNum, relOffset });
    }

    const map = new Map<number, string>();
    for (let i = 0; i < items.length; i++) {
      const start = first + items[i].relOffset;
      const end = i + 1 < items.length ? first + items[i + 1].relOffset : data.byteLength;
      if (start < first || start > data.byteLength || end < start) continue;
      map.set(items[i].objNum, latin1.decode(data.subarray(start, Math.min(end, data.byteLength))));
    }

    // Cap cache size to avoid unbounded memory growth on huge files.
    if (this.objStmCache.size > 64) this.objStmCache.clear();
    this.objStmCache.set(streamObjNum, map);
    return map;
  }

  async resolveObject(objNum: number): Promise<{ val: PdfVal | undefined; stream?: StreamObject } | null> {
    const entry = this.xref.get(objNum);
    if (!entry) return null;
    if (entry.type === 1) {
      return this.readIndirectObjectAtOffset(entry.offset);
    }
    const objMap = await this.loadObjectStream(entry.streamObj);
    const text = objMap?.get(objNum);
    if (text === undefined) return null;
    return { val: new PdfParser(text).parseValue() };
  }

  async deref(val: PdfVal | undefined, depth = 0): Promise<PdfVal | undefined> {
    if (depth > 8) return undefined;
    const ref = asRef(val);
    if (!ref) return val;
    const resolved = await this.resolveObject(ref.num);
    if (!resolved) return undefined;
    if (asRef(resolved.val)) return this.deref(resolved.val, depth + 1);
    return resolved.val;
  }

  async resolveStream(val: PdfVal | undefined): Promise<{ objNum: number | null; stream: StreamObject } | null> {
    const ref = asRef(val);
    if (!ref) return null;
    const resolved = await this.resolveObject(ref.num);
    if (!resolved?.stream) return null;
    return { objNum: ref.num, stream: resolved.stream };
  }

  async resolveStreamLength(stream: StreamObject, maxWindow = ENDSTREAM_SEARCH_WINDOW): Promise<number | null> {
    if (stream.streamLength !== null) {
      return stream.streamStart + stream.streamLength <= this.bytes.byteLength ? stream.streamLength : null;
    }
    const lenVal = stream.dict.map.get('Length');
    if (asRef(lenVal)) {
      const resolved = asNumber(await this.deref(lenVal));
      if (resolved !== null && resolved >= 0 && stream.streamStart + resolved <= this.bytes.byteLength) {
        return resolved;
      }
    }
    // Last resort: search for `endstream` within a bounded window.
    const endIdx = indexOfAscii(
      this.bytes,
      'endstream',
      stream.streamStart,
      Math.min(this.bytes.byteLength, stream.streamStart + maxWindow),
    );
    if (endIdx < 0) return null;
    let end = endIdx;
    if (end > stream.streamStart && this.bytes[end - 1] === 10) end--;
    if (end > stream.streamStart && this.bytes[end - 1] === 13) end--;
    return Math.max(0, end - stream.streamStart);
  }

  async readStreamBytes(stream: StreamObject, maxBytes: number): Promise<Uint8Array | null> {
    const len = await this.resolveStreamLength(stream, Math.min(ENDSTREAM_SEARCH_WINDOW, maxBytes + 65_536));
    if (len === null || len > maxBytes || stream.streamStart + len > this.bytes.byteLength) return null;
    return this.bytes.subarray(stream.streamStart, stream.streamStart + len);
  }

  resolveFilterNames(dict: PdfDict): string[] {
    const f = dict.map.get('Filter');
    const single = asName(f);
    if (single) return [single];
    const arr = asArray(f);
    if (!arr) return [];
    const out: string[] = [];
    for (const item of arr.items) {
      const name = asName(item);
      if (name) out.push(name);
    }
    return out;
  }

  async resolveColorSpaceInfo(
    csVal: PdfVal | undefined,
  ): Promise<{ label: string; kind: 'gray' | 'rgb' | 'cmyk' | 'other' }> {
    const resolved = await this.deref(csVal);
    const name = asName(resolved);
    if (name === 'DeviceGray' || name === 'G') return { label: 'DeviceGray', kind: 'gray' };
    if (name === 'DeviceRGB' || name === 'RGB') return { label: 'DeviceRGB', kind: 'rgb' };
    if (name === 'DeviceCMYK' || name === 'CMYK') return { label: 'DeviceCMYK', kind: 'cmyk' };
    if (name) return { label: name, kind: 'other' };

    const arr = asArray(resolved);
    if (arr && arr.items.length > 0) {
      const head = asName(await this.deref(arr.items[0])) ?? 'Array';
      if (head === 'DeviceGray') return { label: 'DeviceGray', kind: 'gray' };
      if (head === 'DeviceRGB') return { label: 'DeviceRGB', kind: 'rgb' };
      if (head === 'DeviceCMYK') return { label: 'DeviceCMYK', kind: 'cmyk' };
      if (head === 'CalGray') return { label: 'CalGray', kind: 'gray' };
      if (head === 'CalRGB') return { label: 'CalRGB', kind: 'rgb' };
      if (head === 'ICCBased' && arr.items.length >= 2) {
        const iccStream = await this.resolveStream(arr.items[1]);
        const n = asNumber(iccStream?.stream.dict.map.get('N'));
        if (n === 1) return { label: 'ICCBased(1)', kind: 'gray' };
        if (n === 3) return { label: 'ICCBased(3)', kind: 'rgb' };
        if (n === 4) return { label: 'ICCBased(4)', kind: 'cmyk' };
        return { label: `ICCBased(${n ?? '?'})`, kind: 'other' };
      }
      if (head === 'DeviceN' && arr.items.length >= 2) {
        const names = asArray(await this.deref(arr.items[1]));
        if (names?.items.length === 4) return { label: 'DeviceN(4)', kind: 'cmyk' };
      }
      return { label: head, kind: 'other' };
    }
    return { label: 'unknown', kind: 'other' };
  }

  async walkPages(limits: {
    maxPagesWalked: number;
    maxTreeDepth: number;
    maxTreeNodes: number;
  }): Promise<{
    totalPages: number;
    pages: Array<{ page: number; dict: PdfDict; resourcesVal: PdfVal | undefined }>;
  }> {
    const catalog = asDict(await this.deref(this.rootRef ?? undefined));
    if (!catalog) throw new PdfError('PDF katalog nesnesi okunamadı.');
    const pagesRef = catalog.map.get('Pages');
    const pagesRoot = asDict(await this.deref(pagesRef));
    if (!pagesRoot) throw new PdfError('PDF sayfa ağacı (/Pages) bulunamadı.');

    const declaredCount = asNumber(pagesRoot.map.get('Count'));
    const pages: Array<{ page: number; dict: PdfDict; resourcesVal: PdfVal | undefined }> = [];
    const visitedNodes = new Set<number>();
    let nodesVisited = 0;

    const walk = async (
      nodeVal: PdfVal | undefined,
      inheritedResources: PdfVal | undefined,
      depth: number,
    ): Promise<void> => {
      if (depth > limits.maxTreeDepth) return;
      if (pages.length >= limits.maxPagesWalked) return;
      if (nodesVisited >= limits.maxTreeNodes) return;

      const ref = asRef(nodeVal);
      if (ref) {
        if (visitedNodes.has(ref.num)) return;
        visitedNodes.add(ref.num);
      }
      nodesVisited++;

      const dict = asDict(await this.deref(nodeVal));
      if (!dict) return;

      const resources = dict.map.has('Resources') ? dict.map.get('Resources') : inheritedResources;
      const type = asName(dict.map.get('Type'));

      if (type === 'Page' || (!type && !dict.map.has('Kids'))) {
        pages.push({ page: pages.length + 1, dict, resourcesVal: resources });
        return;
      }

      const kidsVal = await this.deref(dict.map.get('Kids'));
      const kids = asArray(kidsVal);
      if (!kids) return;

      for (const kid of kids.items) {
        if (pages.length >= limits.maxPagesWalked || nodesVisited >= limits.maxTreeNodes) break;
        await walk(kid, resources, depth + 1);
      }
    };

    await walk(pagesRef, undefined, 0);

    const totalPages =
      declaredCount !== null && declaredCount >= pages.length ? Math.floor(declaredCount) : pages.length;
    return { totalPages, pages };
  }

  async collectPageImages(
    resourcesVal: PdfVal | undefined,
  ): Promise<
    Array<{
      name: string;
      objNum: number | null;
      stream: StreamObject;
      width: number;
      height: number;
      filters: string[];
      bitsPerComponent: number | null;
      imageMask: boolean;
      colorSpace: { label: string; kind: 'gray' | 'rgb' | 'cmyk' | 'other' };
      insideForm: boolean;
    }>
  > {
    const out: Array<{
      name: string;
      objNum: number | null;
      stream: StreamObject;
      width: number;
      height: number;
      filters: string[];
      bitsPerComponent: number | null;
      imageMask: boolean;
      colorSpace: { label: string; kind: 'gray' | 'rgb' | 'cmyk' | 'other' };
      insideForm: boolean;
    }> = [];

    const visitedForms = new Set<number>();
    let inspected = 0;

    const visitResources = async (resVal: PdfVal | undefined, formDepth: number): Promise<void> => {
      if (inspected >= MAX_XOBJECTS_PER_PAGE) return;
      const resDict = asDict(await this.deref(resVal));
      if (!resDict) return;
      const xobjDict = asDict(await this.deref(resDict.map.get('XObject')));
      if (!xobjDict) return;

      for (const [name, entryVal] of xobjDict.map.entries()) {
        if (inspected >= MAX_XOBJECTS_PER_PAGE) break;
        inspected++;

        const resolved = await this.resolveStream(entryVal);
        if (!resolved) continue;
        const subtype = asName(resolved.stream.dict.map.get('Subtype'));

        if (subtype === 'Image') {
          const d = resolved.stream.dict;
          const width = asNumber(await this.deref(d.map.get('Width'))) ?? 0;
          const height = asNumber(await this.deref(d.map.get('Height'))) ?? 0;
          const bpc = asNumber(await this.deref(d.map.get('BitsPerComponent')));
          const imageMask = (await this.deref(d.map.get('ImageMask'))) === true;
          const filters = this.resolveFilterNames(d);
          const colorSpace = await this.resolveColorSpaceInfo(d.map.get('ColorSpace'));
          out.push({
            name,
            objNum: resolved.objNum,
            stream: resolved.stream,
            width,
            height,
            filters,
            bitsPerComponent: bpc,
            imageMask,
            colorSpace,
            insideForm: formDepth > 0,
          });
        } else if (subtype === 'Form' && formDepth < MAX_FORM_DEPTH) {
          if (resolved.objNum !== null) {
            if (visitedForms.has(resolved.objNum)) continue;
            visitedForms.add(resolved.objNum);
          }
          const formRes = resolved.stream.dict.map.get('Resources');
          if (formRes) {
            await visitResources(formRes, formDepth + 1);
          }
        }
      }
    };

    await visitResources(resourcesVal, 0);
    return out;
  }

  async pageContentStreamBytes(pageDict: PdfDict): Promise<number> {
    const contents = pageDict.map.get('Contents');
    if (!contents) return 0;
    if (asRef(contents)) {
      const s = await this.resolveStream(contents);
      if (s) return (await this.resolveStreamLength(s.stream)) ?? 0;
      const arr = asArray(await this.deref(contents));
      if (!arr) return 0;
      let total = 0;
      for (const item of arr.items) {
        const part = await this.resolveStream(item);
        if (part) total += (await this.resolveStreamLength(part.stream)) ?? 0;
      }
      return total;
    }
    const arr = asArray(contents);
    if (!arr) return 0;
    let total = 0;
    for (const item of arr.items) {
      const part = await this.resolveStream(item);
      if (part) total += (await this.resolveStreamLength(part.stream)) ?? 0;
    }
    return total;
  }
}

// --- Public API ---

/**
 * Extracts the largest embedded raster image per requested page from a PDF buffer.
 * Never renders vector paths; pages without raster images return `no_raster_image`.
 */
export async function extractPdfPageImages(
  bytes: Uint8Array,
  options: PdfExtractOptions = {},
): Promise<PdfImagesExtraction> {
  const maxImageBytes = options.maxImageBytes ?? MAX_PDF_IMAGE_BYTES;
  const maxPagesWalked = options.maxPagesWalked ?? MAX_PDF_PAGES_WALKED;
  const maxTreeDepth = options.maxTreeDepth ?? MAX_PDF_TREE_DEPTH;
  const maxTreeNodes = options.maxTreeNodes ?? MAX_PDF_TREE_NODES;

  const doc = new PdfDoc(bytes);
  await doc.init();

  const { totalPages, pages: walked } = await doc.walkPages({
    maxPagesWalked,
    maxTreeDepth,
    maxTreeNodes,
  });

  const requestedSet = options.pages ? new Set(options.pages) : null;
  const results: PdfPageImageResult[] = [];

  for (const p of walked) {
    if (requestedSet && !requestedSet.has(p.page)) continue;

    let candidates;
    try {
      candidates = await doc.collectPageImages(p.resourcesVal);
    } catch {
      results.push({ page: p.page, status: 'parse_error' });
      continue;
    }

    if (candidates.length === 0) {
      results.push({ page: p.page, status: 'no_raster_image' });
      continue;
    }

    // Pick largest image by pixel area (width * height); tie-break by stream length.
    let best = candidates[0];
    let bestArea = best.width * best.height;
    for (let i = 1; i < candidates.length; i++) {
      const area = candidates[i].width * candidates[i].height;
      if (area > bestArea) {
        best = candidates[i];
        bestArea = area;
      }
    }

    const streamLen = await doc.resolveStreamLength(best.stream);
    const filterLabel = best.filters.length > 0 ? best.filters.join('+') : 'raw';
    const dims =
      best.width > 0 && best.height > 0 ? { width: best.width, height: best.height } : {};

    if (best.imageMask) {
      results.push({
        page: p.page,
        status: 'unsupported_filter',
        filter: 'ImageMask',
        ...dims,
        ...(streamLen !== null ? { imageBytes: streamLen } : {}),
        note: 'Görüntü maskesi (ImageMask) desteklenmiyor.',
      });
      continue;
    }

    if (best.bitsPerComponent !== null && best.bitsPerComponent < 8) {
      results.push({
        page: p.page,
        status: 'unsupported_filter',
        filter: `${filterLabel} (${best.bitsPerComponent}-bpc)`,
        ...dims,
        ...(streamLen !== null ? { imageBytes: streamLen } : {}),
        note: `Desteklenmeyen bit derinliği (${best.bitsPerComponent} bpc, ${filterLabel}).`,
      });
      continue;
    }

    // 1. JPEG (/DCTDecode) -> verbatim bytes, zero decoding or re-encoding.
    if (best.filters.length === 1 && best.filters[0] === 'DCTDecode') {
      if (streamLen === null) {
        results.push({ page: p.page, status: 'parse_error', ...dims });
        continue;
      }
      if (streamLen > maxImageBytes) {
        results.push({
          page: p.page,
          status: 'too_large',
          imageBytes: streamLen,
          ...dims,
          filter: 'DCTDecode',
        });
        continue;
      }
      const imgBytes = bytes.subarray(best.stream.streamStart, best.stream.streamStart + streamLen);
      const cmyk = best.colorSpace.kind === 'cmyk';
      results.push({
        page: p.page,
        status: 'ok',
        imageBytes: imgBytes.byteLength,
        ...dims,
        image: {
          bytes: imgBytes,
          mimeType: 'image/jpeg',
          width: best.width,
          height: best.height,
          filter: 'DCTDecode',
          ...(cmyk ? { cmyk: true } : {}),
        },
        ...(cmyk ? { note: 'CMYK JPEG görseli renk tersine dönmüş olabilir.' } : {}),
      });
      continue;
    }

    // 2. Stretch: FlateDecode 8-bit DeviceGray / DeviceRGB -> wrap into PNG.
    if (
      best.filters.length === 1 &&
      best.filters[0] === 'FlateDecode' &&
      (best.colorSpace.kind === 'gray' || best.colorSpace.kind === 'rgb') &&
      best.width > 0 &&
      best.height > 0 &&
      (best.bitsPerComponent === null || best.bitsPerComponent === 8)
    ) {
      if (streamLen === null) {
        results.push({ page: p.page, status: 'parse_error', ...dims });
        continue;
      }
      const channels = best.colorSpace.kind === 'rgb' ? 3 : 1;
      const colorType: 0 | 2 = channels === 3 ? 2 : 0;
      const rowBytes = best.width * channels;
      const expectedRaw = rowBytes * best.height;

      const decodeParms = asDict(await doc.deref(best.stream.dict.map.get('DecodeParms')));
      const predictor = asNumber(decodeParms?.map.get('Predictor')) ?? 1;

      if (predictor >= 10 && streamLen <= maxImageBytes) {
        // Zlib stream already includes per-scanline PNG filter bytes -> becomes PNG IDAT verbatim.
        const rawStream = bytes.subarray(best.stream.streamStart, best.stream.streamStart + streamLen);
        const png = buildPngFromIdat(best.width, best.height, colorType, rawStream);
        if (png.byteLength > maxImageBytes) {
          results.push({ page: p.page, status: 'too_large', imageBytes: png.byteLength, ...dims, filter: 'FlateDecode' });
          continue;
        }
        results.push({
          page: p.page,
          status: 'ok',
          imageBytes: png.byteLength,
          ...dims,
          image: {
            bytes: png,
            mimeType: 'image/png',
            width: best.width,
            height: best.height,
            filter: 'FlateDecode',
          },
        });
        continue;
      }

      if (predictor === 1 && expectedRaw <= MAX_FLATE_IMAGE_RAW_BYTES && streamLen <= MAX_FLATE_IMAGE_RAW_BYTES) {
        const rawStream = bytes.subarray(best.stream.streamStart, best.stream.streamStart + streamLen);
        const inflated = await inflateZlibBounded(rawStream, MAX_FLATE_IMAGE_RAW_BYTES);
        if (!inflated || inflated.byteLength < expectedRaw) {
          results.push({ page: p.page, status: 'parse_error', ...dims, filter: 'FlateDecode' });
          continue;
        }
        const scanlined = new Uint8Array(best.height * (rowBytes + 1));
        for (let r = 0; r < best.height; r++) {
          const dst = r * (rowBytes + 1);
          scanlined[dst] = 0; // PNG filter type 0 (None)
          scanlined.set(inflated.subarray(r * rowBytes, (r + 1) * rowBytes), dst + 1);
        }
        const idat = await deflateZlib(scanlined);
        const png = buildPngFromIdat(best.width, best.height, colorType, idat);
        if (png.byteLength > maxImageBytes) {
          results.push({ page: p.page, status: 'too_large', imageBytes: png.byteLength, ...dims, filter: 'FlateDecode' });
          continue;
        }
        results.push({
          page: p.page,
          status: 'ok',
          imageBytes: png.byteLength,
          ...dims,
          image: {
            bytes: png,
            mimeType: 'image/png',
            width: best.width,
            height: best.height,
            filter: 'FlateDecode',
          },
        });
        continue;
      }

      if (expectedRaw > MAX_FLATE_IMAGE_RAW_BYTES || streamLen > maxImageBytes) {
        results.push({ page: p.page, status: 'too_large', imageBytes: streamLen, ...dims, filter: 'FlateDecode' });
        continue;
      }
    }

    // 3. Everything else (CCITTFaxDecode, JBIG2Decode, JPXDecode, chained filters, Indexed, etc.)
    results.push({
      page: p.page,
      status: 'unsupported_filter',
      filter: filterLabel,
      ...dims,
      ...(streamLen !== null ? { imageBytes: streamLen } : {}),
      note: `Desteklenmeyen görüntü sıkıştırması: ${filterLabel}.`,
    });
  }

  return { totalPages, degraded: doc.degraded, pages: results };
}

/**
 * Diagnostic helper (used for offline inspection of real PDFs): lists every image XObject
 * and the content stream byte size for each walked page.
 */
export async function inspectPdfPages(
  bytes: Uint8Array,
  maxPagesWalked = MAX_PDF_PAGES_WALKED,
): Promise<{ totalPages: number; degraded: boolean; pages: PdfPageDiagnostic[] }> {
  const doc = new PdfDoc(bytes);
  await doc.init();
  const { totalPages, pages: walked } = await doc.walkPages({
    maxPagesWalked,
    maxTreeDepth: MAX_PDF_TREE_DEPTH,
    maxTreeNodes: MAX_PDF_TREE_NODES,
  });

  const out: PdfPageDiagnostic[] = [];
  for (const p of walked) {
    const imgs = await doc.collectPageImages(p.resourcesVal);
    const contentStreamBytes = await doc.pageContentStreamBytes(p.dict);
    const diagImages: PdfImageDiagnostic[] = [];
    for (const im of imgs) {
      const streamBytes = (await doc.resolveStreamLength(im.stream)) ?? 0;
      diagImages.push({
        name: im.name,
        objNum: im.objNum,
        filter: im.filters.length > 0 ? im.filters.join('+') : 'raw',
        width: im.width,
        height: im.height,
        streamBytes,
        colorSpace: im.colorSpace.label,
        bitsPerComponent: im.bitsPerComponent,
        imageMask: im.imageMask,
        insideForm: im.insideForm,
      });
    }
    out.push({ page: p.page, contentStreamBytes, images: diagImages });
  }
  return { totalPages, degraded: doc.degraded, pages: out };
}
