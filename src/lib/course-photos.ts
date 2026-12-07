import { z } from 'zod';
import {
  academicWeekForDate,
  activeCourses,
  activeSlotAt,
  activeTerm,
} from './academics.ts';
import { dateSchema, today, weekStart, type TrackerState } from './model.ts';

export const COURSE_PHOTO_ID_RE = /^[a-z0-9-]{8,64}$/;
export const MAX_PHOTO_CAPTION = 200;
export const MAX_PHOTO_BATCH = 50;

export const coursePhotoSchema = z.object({
  id: z.string().regex(COURSE_PHOTO_ID_RE),
  courseId: z.string().min(1).max(60),
  termId: z.string().min(1).max(60),
  week: z.number().int().min(1).max(30),
  takenDate: dateSchema,
  takenAt: z.number().int().nonnegative(),
  mime: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  bytes: z.number().int().min(1).max(10 * 1024 * 1024),
  caption: z.string().max(MAX_PHOTO_CAPTION),
  createdAt: z.number().int().nonnegative(),
});

export type CoursePhoto = z.infer<typeof coursePhotoSchema>;

export function coursePhotoFileUrl(id: string): string {
  return `/api/course-photos/${encodeURIComponent(id)}/file`;
}

export type ExifTimestamp = {
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  ms: number;
};

/**
 * Bağımlılıksız JPEG EXIF DateTimeOriginal (0x9003) / DateTime (0x0132) okuyucu.
 * Canvas sıkıştırması EXIF'i sildiği için dosya küçültülmeden önce çağrılmalıdır.
 */
export function readJpegExifTimestamp(bytes: Uint8Array): ExifTimestamp | null {
  if (bytes.length < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const len = view.getUint16(offset + 2, false);
    if (len < 2 || offset + 2 + len > bytes.length) break;
    if (marker === 0xe1 && len >= 16) {
      const segStart = offset + 4;
      // "Exif\0\0"
      if (
        bytes[segStart] === 0x45 &&
        bytes[segStart + 1] === 0x78 &&
        bytes[segStart + 2] === 0x69 &&
        bytes[segStart + 3] === 0x66 &&
        bytes[segStart + 4] === 0x00 &&
        bytes[segStart + 5] === 0x00
      ) {
        const tiff = segStart + 6;
        const tiffEnd = offset + 2 + len;
        if (tiff + 8 > tiffEnd) return null;
        const little = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49;
        const big = bytes[tiff] === 0x4d && bytes[tiff + 1] === 0x4d;
        if (!little && !big) return null;
        const firstIfd = tiff + view.getUint32(tiff + 4, little);
        const found = scanIfdForDate(bytes, view, tiff, tiffEnd, firstIfd, little);
        if (found) return parseExifDateString(found);
      }
    }
    offset += 2 + len;
  }
  return null;
}

function readAscii(bytes: Uint8Array, start: number, count: number, end: number): string | null {
  if (start < 0 || start + count > end) return null;
  let s = '';
  for (let i = 0; i < count; i++) {
    const ch = bytes[start + i];
    if (ch === 0) break;
    s += String.fromCharCode(ch);
  }
  return s;
}

function scanIfdForDate(
  bytes: Uint8Array,
  view: DataView,
  tiff: number,
  tiffEnd: number,
  ifdOffset: number,
  little: boolean,
): string | null {
  if (ifdOffset < tiff || ifdOffset + 2 > tiffEnd) return null;
  const entries = view.getUint16(ifdOffset, little);
  let fallbackDate: string | null = null;
  let exifSubIfd = 0;
  for (let i = 0; i < entries; i++) {
    const entry = ifdOffset + 2 + i * 12;
    if (entry + 12 > tiffEnd) break;
    const tag = view.getUint16(entry, little);
    const count = view.getUint32(entry + 4, little);
    const valOffset = view.getUint32(entry + 8, little);
    if (tag === 0x8769) {
      exifSubIfd = tiff + valOffset;
    } else if (tag === 0x0132 && count >= 19) {
      fallbackDate = readAscii(bytes, tiff + valOffset, count, tiffEnd);
    }
  }
  if (exifSubIfd >= tiff && exifSubIfd + 2 <= tiffEnd) {
    const subEntries = view.getUint16(exifSubIfd, little);
    for (let i = 0; i < subEntries; i++) {
      const entry = exifSubIfd + 2 + i * 12;
      if (entry + 12 > tiffEnd) break;
      const tag = view.getUint16(entry, little);
      const count = view.getUint32(entry + 4, little);
      const valOffset = view.getUint32(entry + 8, little);
      if ((tag === 0x9003 || tag === 0x9004) && count >= 19) {
        const dt = readAscii(bytes, tiff + valOffset, count, tiffEnd);
        if (dt) return dt;
      }
    }
  }
  return fallbackDate;
}

export function parseExifDateString(raw: string): ExifTimestamp | null {
  const m = /^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?/.exec(raw.trim());
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (!dateSchema.safeParse(date).success) return null;
  const time = `${m[4]}:${m[5]}`;
  const sec = m[6] ?? '00';
  const ms = Date.parse(`${date}T${time}:${sec}+03:00`);
  if (!Number.isFinite(ms)) return null;
  return { date, time, ms };
}

export function timestampToIstanbul(ms: number): ExifTimestamp {
  const d = new Date(ms);
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Istanbul',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
  return { date, time, ms };
}

export type PhotoSuggestion = {
  courseId: string;
  termId: string;
  week: number;
  takenDate: string;
  takenAt: number;
  matchedFromSchedule: boolean;
};

/**
 * Çekim tarih/saatine göre aktif akademik dönemden haftayı ve haftalık programdan aktif dersi önerir.
 */
export function suggestPhotoClassification(
  state: Pick<TrackerState, 'courses' | 'terms' | 'scheduleSlots' | 'scheduleWeekSkips'>,
  timestamp: ExifTimestamp,
): PhotoSuggestion {
  const term = activeTerm(state);
  const weekInfo = academicWeekForDate(term, timestamp.date);
  const week = weekInfo.week ?? 1;
  const wkStart = weekStart(timestamp.date);
  const matched = activeSlotAt(
    state.scheduleSlots ?? [],
    timestamp.date,
    timestamp.time,
    wkStart,
    state.scheduleWeekSkips,
  );
  const fallbackCourse = activeCourses(state)[0]?.id ?? 'de';
  return {
    courseId: matched?.courseId ?? fallbackCourse,
    termId: term.id,
    week,
    takenDate: timestamp.date <= today() ? timestamp.date : today(),
    takenAt: timestamp.ms,
    matchedFromSchedule: Boolean(matched),
  };
}

// --- Bağımlılıksız STORE ZIP üretici (JPEG/WebP zaten sıkıştırılmış; Google Drive OAuth yerine tek tıkla arşiv) ---
const ZIP_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = ZIP_CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export type ZipEntryInput = {
  name: string;
  data: Uint8Array;
};

/**
 * ZIP'i tek dev dizide birleştirmeden parçalar halinde döner: `new Blob(parts)` fotoğraf baytlarını
 * yeniden kopyalamaz, yüzlerce fotoğrafta bellek iki katına çıkmaz. ZIP64 yoktur; 4 GB / 65 535 kayıt
 * sınırı aşılırsa bozuk arşiv yerine hata verir.
 */
export function buildStoreZipParts(entries: readonly ZipEntryInput[]): Uint8Array[] {
  if (entries.length > 0xffff) throw new Error('zip_too_many_entries');
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const safeName = entry.name.replace(/^\/+/, '').replace(/\.\.+/g, '_');
    const nameBytes = enc.encode(safeName);
    const data = entry.data;
    const crc = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // STORE
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    localParts.push(local, data);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length + data.length;
    if (offset > 0xffffffff) throw new Error('zip_too_large');
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  return [...localParts, ...centralParts, eocd];
}

export function buildStoreZip(entries: readonly ZipEntryInput[]): Uint8Array {
  const parts = buildStoreZipParts(entries);
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let cursor = 0;
  for (const part of parts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

/** Sayfalı `GET /api/course-photos` yanıtlarının hepsini toplar (en çok `maxPages` sayfa). */
export async function fetchAllCoursePhotos(
  fetcher: (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>,
  maxPages = 40,
): Promise<CoursePhoto[]> {
  const all: CoursePhoto[] = [];
  let offset = 0;
  for (let page = 0; page < maxPages; page++) {
    const res = await fetcher(offset ? `/api/course-photos?offset=${offset}` : '/api/course-photos');
    if (!res.ok) throw new Error('load');
    const data = (await res.json()) as { photos?: CoursePhoto[]; nextOffset?: number };
    all.push(...(data.photos ?? []));
    if (typeof data.nextOffset !== 'number' || data.nextOffset <= offset) break;
    offset = data.nextOffset;
  }
  return all;
}
