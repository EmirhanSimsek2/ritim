import { noteMediaSchema, storedNoteSchema, type Note } from './notes.ts';
import { createEmptyNote } from './notes-api.ts';

// §5.3: MIME sırası — tarayıcının desteklediği ilk biçim seçilir (Safari → audio/mp4).
export const VOICE_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/ogg;codecs=opus',
  'audio/mp4',
] as const;

export const MAX_VOICE_MS = 15 * 60 * 1000;
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export function pickRecorderMime(
  isTypeSupported?: ((mime: string) => boolean) | null,
): string | null {
  if (typeof isTypeSupported !== 'function') return null;
  for (const mime of VOICE_MIME_CANDIDATES) {
    try {
      if (isTypeSupported(mime)) return mime;
    } catch {
      /* desteklenmiyor say */
    }
  }
  return null;
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function voiceFileName(mime: string, now = Date.now()): string {
  const base = mime.split(';')[0].trim().toLowerCase();
  const ext = base === 'audio/mp4' ? 'm4a' : base === 'audio/ogg' ? 'ogg' : 'webm';
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `ses-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.${ext}`;
}

// Sesli not: başlık + seçili alan (yoksa gelen kutusu); medya yüklenince `attachMediaToNote` ile eklenir.
export function buildVoiceNote(
  options: { id?: string; now?: number; space?: Note['space'] } = {},
): Note {
  const space = options.space ?? null;
  const now = options.now ?? Date.now();
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  const title = `Sesli not ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return {
    ...createEmptyNote({ id: options.id, kind: 'note', space, inbox: space === null, now }),
    title,
  };
}

export function buildAudioMedia(options: {
  id?: string;
  mime: string;
  bytes: number;
  now?: number;
}) {
  const now = options.now ?? Date.now();
  return noteMediaSchema.parse({
    id: options.id ?? crypto.randomUUID(),
    kind: 'audio',
    mime: options.mime,
    bytes: options.bytes,
    name: voiceFileName(options.mime, now),
    createdAt: now,
  });
}

export function attachMediaToNote(
  note: Note,
  media: Note['media'][number],
): Note | null {
  if (note.media.some((item) => item.id === media.id)) return note;
  const parsed = storedNoteSchema.safeParse({ ...note, media: [...note.media, media] });
  return parsed.success ? parsed.data : null;
}

export function mediaUrl(id: string): string {
  return `/api/media/${encodeURIComponent(id)}`;
}

// Yükleme: §5.3 gereği tüm medya (ses dahil) `src/lib/media.ts` içindeki `uploadMedia` ile yüklenir.
