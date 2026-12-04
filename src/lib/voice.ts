import { noteMediaSchema, noteSchema, type Note } from './notes.ts';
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

// Sesli not: başlık + gelen kutusu; medya yüklenince `attachMediaToNote` ile eklenir.
export function buildVoiceNote(options: { id?: string; now?: number } = {}): Note {
  const now = options.now ?? Date.now();
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  const title = `Sesli not ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return {
    ...createEmptyNote({ id: options.id, kind: 'note', space: null, inbox: true, now }),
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
  const parsed = noteSchema.safeParse({ ...note, media: [...note.media, media] });
  return parsed.success ? parsed.data : null;
}

export function mediaUrl(id: string): string {
  return `/api/media/${encodeURIComponent(id)}`;
}

export type UploadMediaResult = { ok: true } | { ok: false; error: string };
export type UploadFetcher = (input: string, init?: RequestInit) => Promise<Response>;

const UPLOAD_TEXT = {
  failed: 'Ses yüklenemedi.',
  network: 'Bağlantını kontrol edip yeniden dene.',
  unavailable: 'Medya depolama bu kurulumda etkin değil.',
  tooLarge: 'Kayıt 25 MB sınırını aşıyor.',
  session: 'Oturumun sona erdi. Yeniden giriş yap.',
};

// Tüm medya yüklemeleri tek noktadan geçer (Faz 4'te IndexedDB outbox bu fonksiyona bağlanacak).
// Aynı id ile yeniden deneme sunucuda idempotenttir (§2.3).
export async function uploadMedia(
  input: { id: string; noteId: string; kind: 'audio' | 'image' | 'pdf'; name: string; mime: string; blob: Blob },
  fetcher: UploadFetcher = (url, init) => fetch(url, init),
): Promise<UploadMediaResult> {
  const query = new URLSearchParams({ note: input.noteId, kind: input.kind, name: input.name });
  let response: Response;
  try {
    response = await fetcher(`${mediaUrl(input.id)}?${query.toString()}`, {
      method: 'PUT',
      headers: { 'Content-Type': input.mime },
      body: input.blob,
    });
  } catch {
    return { ok: false, error: `${UPLOAD_TEXT.failed} ${UPLOAD_TEXT.network}` };
  }
  if (response.ok) return { ok: true };
  if (response.status === 401 && typeof window !== 'undefined') {
    window.dispatchEvent(new Event('ritim-session-expired'));
  }
  if (response.status === 401) return { ok: false, error: UPLOAD_TEXT.session };
  if (response.status === 413) return { ok: false, error: UPLOAD_TEXT.tooLarge };
  if (response.status === 503) return { ok: false, error: UPLOAD_TEXT.unavailable };
  return { ok: false, error: UPLOAD_TEXT.failed };
}
