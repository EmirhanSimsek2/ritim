import { demoNotes } from './demo.ts';
import { noteSchema, type Note, type NoteKind } from './notes.ts';

export type SaveNoteResult =
  | { ok: true; note: Note }
  | { ok: false; conflict: true; serverNote: Note | null; error: string }
  | { ok: false; conflict: false; error: string; status?: number };

export type DeleteNoteResult =
  | { ok: true }
  | { ok: false; conflict: true; serverNote: Note | null; error: string }
  | { ok: false; conflict: false; error: string; status?: number };

export interface NotesClient {
  list(signal?: AbortSignal): Promise<Note[]>;
  getScene(id: string, signal?: AbortSignal): Promise<unknown>;
  save(note: Note, baseVersion: number, scene?: unknown): Promise<SaveNoteResult>;
  remove(id: string, baseVersion: number): Promise<DeleteNoteResult>;
  reset?(): void;
}

const TEXT = {
  loadError: 'Notlar yüklenemedi.',
  sceneError: 'Çizim sahnesi yüklenemedi.',
  saveError: 'Not kaydedilemedi.',
  deleteError: 'Not silinemedi.',
  conflict: 'Not başka bir cihazda değişti. Güncel sürüm yüklendi.',
  sessionExpired: 'Oturumun sona erdi. Yeniden giriş yap.',
  tooLarge: 'Gönderilen veri boyutu sınırı aşıyor.',
  serverError: 'Sunucuya şu anda ulaşılamıyor. Biraz sonra yeniden dene.',
  networkError: 'Bağlantını kontrol edip yeniden dene.',
  timeoutError: 'Sunucu zamanında yanıt vermedi. Bağlantını kontrol edip yeniden dene.',
  invalidResponse: 'Sunucudan geçerli bir yanıt alınamadı. Yeniden dene.',
  notFound: 'Not bulunamadı.',
  invalidNote: 'Notu kontrol et.',
  invalidVersion: 'Geçersiz not sürümü.',
};

const MAX_LIST_PAGES = 1000;
const DEFAULT_TIMEOUT_MS = 15_000;

function notifySessionExpired() {
  if (typeof window !== 'undefined' && typeof Event !== 'undefined') {
    window.dispatchEvent(new Event('ritim-session-expired'));
  }
}

function statusFallback(status: number, fallback: string): string {
  if (status === 401) return TEXT.sessionExpired;
  if (status === 409) return TEXT.conflict;
  if (status === 413) return `${fallback} ${TEXT.tooLarge}`;
  if (status >= 500) return `${fallback} ${TEXT.serverError}`;
  return fallback;
}

function parseServerNote(value: unknown): Note | null {
  if (!value || typeof value !== 'object') return null;
  const parsed = noteSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export type NotesFetcher = (input: string, init?: RequestInit) => Promise<Response>;

export async function requestJson(
  fetcher: NotesFetcher,
  path: string,
  options: RequestInit,
  fallback: string,
  timeoutMs: number,
): Promise<{ status: number; ok: boolean; body: Record<string, unknown> }> {
  const external = options.signal;
  const hasTimeout = timeoutMs > 0;
  const controller = external || hasTimeout ? new AbortController() : null;
  const onAbort = () => controller?.abort();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  if (controller) {
    if (external?.aborted) controller.abort();
    else external?.addEventListener('abort', onAbort, { once: true });
    if (hasTimeout) {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }
  }

  try {
    let response: Response;
    try {
      response = await fetcher(
        path,
        controller ? { ...options, signal: controller.signal } : options,
      );
    } catch {
      throw Error(timedOut ? `${fallback} ${TEXT.timeoutError}` : `${fallback} ${TEXT.networkError}`);
    }

    if (response.status === 401) notifySessionExpired();

    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      if (timedOut) throw Error(`${fallback} ${TEXT.timeoutError}`);
      if (external?.aborted) throw Error(`${fallback} ${TEXT.networkError}`);
      if (response.ok) throw Error(`${fallback} ${TEXT.invalidResponse}`);
    }

    const isObject = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
    const body = isObject ? (parsed as Record<string, unknown>) : {};
    if (!response.ok) {
      const serverMessage = typeof body.error === 'string' && body.error.trim() ? body.error : null;
      return {
        status: response.status,
        ok: false,
        body: { ...body, error: serverMessage ?? statusFallback(response.status, fallback) },
      };
    }
    if (!isObject) throw Error(`${fallback} ${TEXT.invalidResponse}`);
    return { status: response.status, ok: true, body };
  } finally {
    if (timer !== null) clearTimeout(timer);
    external?.removeEventListener('abort', onAbort);
  }
}

export function createApiNotesClient(options?: {
  fetch?: NotesFetcher;
  timeoutMs?: number;
}): NotesClient {
  const fetcher: NotesFetcher = options?.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async list(signal) {
      const byId = new Map<string, Note>();
      let since = 0;
      let afterId: string | null = null;
      for (let page = 0; page < MAX_LIST_PAGES; page++) {
        const query =
          afterId === null
            ? `/api/notes?since=${since}`
            : `/api/notes?since=${since}&afterId=${encodeURIComponent(afterId)}`;
        const { ok, body } = await requestJson(
          fetcher,
          query,
          { cache: 'no-store', signal },
          TEXT.loadError,
          timeoutMs,
        );
        if (!ok) throw Error(String(body.error ?? TEXT.loadError));
        if (!Array.isArray(body.notes)) throw Error(`${TEXT.loadError} ${TEXT.invalidResponse}`);
        for (const raw of body.notes) {
          const parsed = noteSchema.safeParse(raw);
          if (parsed.success) byId.set(parsed.data.id, parsed.data);
        }
        if (!body.more) break;
        const nextCursor = body.cursor;
        if (typeof nextCursor !== 'number' || !Number.isSafeInteger(nextCursor) || nextCursor < 0) {
          throw Error(`${TEXT.loadError} ${TEXT.invalidResponse}`);
        }
        since = nextCursor;
        afterId = typeof body.cursorId === 'string' && body.cursorId ? body.cursorId : null;
      }
      return Array.from(byId.values());
    },

    async getScene(id, signal) {
      const { status, ok, body } = await requestJson(
        fetcher,
        `/api/notes/${encodeURIComponent(id)}/scene`,
        { cache: 'no-store', signal },
        TEXT.sceneError,
        timeoutMs,
      );
      if (status === 404) return null;
      if (!ok) throw Error(String(body.error ?? TEXT.sceneError));
      return body.scene ?? null;
    },

    async save(note, baseVersion, scene) {
      try {
        const payload =
          scene !== undefined ? { baseVersion, note, scene } : { baseVersion, note };
        const { status, ok, body } = await requestJson(
          fetcher,
          `/api/notes/${encodeURIComponent(note.id)}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          },
          TEXT.saveError,
          timeoutMs,
        );
        if (status === 409) {
          return {
            ok: false,
            conflict: true,
            serverNote: parseServerNote(body.note),
            error: String(body.error ?? TEXT.conflict),
          };
        }
        if (!ok) return { ok: false, conflict: false, error: String(body.error ?? TEXT.saveError), status };
        const version = body.version;
        const updatedAt = body.updatedAt;
        if (
          typeof version !== 'number' ||
          !Number.isSafeInteger(version) ||
          typeof updatedAt !== 'number' ||
          !Number.isFinite(updatedAt)
        ) {
          return { ok: false, conflict: false, error: `${TEXT.saveError} ${TEXT.invalidResponse}` };
        }
        return { ok: true, note: { ...note, version, updatedAt } };
      } catch (cause) {
        return {
          ok: false,
          conflict: false,
          error: cause instanceof Error ? cause.message : TEXT.saveError,
        };
      }
    },

    async remove(id, baseVersion) {
      try {
        const { status, ok, body } = await requestJson(
          fetcher,
          `/api/notes/${encodeURIComponent(id)}?baseVersion=${encodeURIComponent(String(baseVersion))}`,
          { method: 'DELETE' },
          TEXT.deleteError,
          timeoutMs,
        );
        if (status === 409) {
          return {
            ok: false,
            conflict: true,
            serverNote: parseServerNote(body.note),
            error: String(body.error ?? TEXT.conflict),
          };
        }
        if (!ok) {
          return { ok: false, conflict: false, error: String(body.error ?? TEXT.deleteError), status };
        }
        return { ok: true };
      } catch (cause) {
        return {
          ok: false,
          conflict: false,
          error: cause instanceof Error ? cause.message : TEXT.deleteError,
        };
      }
    },
  };
}

// /onizleme için bellek-içi uyarlayıcı (§3.3 / §4.2): ağ çağrısı yapmaz, sürüm kilidi kurallarını uygular.
export function createMemoryNotesClient(seed: () => Note[] = () => demoNotes()): NotesClient {
  const notes = new Map<string, Note>();
  const scenes = new Map<string, unknown>();

  function loadSeed() {
    notes.clear();
    scenes.clear();
    for (const item of seed()) {
      notes.set(item.id, structuredClone(item));
    }
  }
  loadSeed();

  return {
    async list() {
      return Array.from(notes.values(), (note) => structuredClone(note));
    },

    async getScene(id) {
      return scenes.has(id) ? structuredClone(scenes.get(id)) : null;
    },

    async save(note, baseVersion, scene) {
      if (!Number.isSafeInteger(baseVersion) || baseVersion < 0) {
        return { ok: false, conflict: false, error: TEXT.invalidVersion };
      }
      const parsed = noteSchema.safeParse(note);
      if (!parsed.success) {
        return {
          ok: false,
          conflict: false,
          error: parsed.error.issues[0]?.message ?? TEXT.invalidNote,
        };
      }
      const existing = notes.get(parsed.data.id) ?? null;
      if (baseVersion === 0) {
        if (existing) {
          return {
            ok: false,
            conflict: true,
            serverNote: structuredClone(existing),
            error: TEXT.conflict,
          };
        }
      } else if (!existing || existing.version !== baseVersion) {
        return {
          ok: false,
          conflict: true,
          serverNote: existing ? structuredClone(existing) : null,
          error: TEXT.conflict,
        };
      }
      const saved: Note = {
        ...structuredClone(parsed.data),
        version: baseVersion + 1,
        updatedAt: Date.now(),
      };
      notes.set(saved.id, saved);
      if (scene !== undefined) {
        if (scene === null) scenes.delete(saved.id);
        else scenes.set(saved.id, structuredClone(scene));
      }
      return { ok: true, note: structuredClone(saved) };
    },

    async remove(id, baseVersion) {
      if (!Number.isSafeInteger(baseVersion) || baseVersion < 1) {
        return { ok: false, conflict: false, error: TEXT.invalidVersion };
      }
      const existing = notes.get(id) ?? null;
      if (!existing) return { ok: false, conflict: false, error: TEXT.notFound };
      if (existing.version !== baseVersion) {
        return {
          ok: false,
          conflict: true,
          serverNote: structuredClone(existing),
          error: TEXT.conflict,
        };
      }
      notes.delete(id);
      scenes.delete(id);
      return { ok: true };
    },

    reset() {
      loadSeed();
    },
  };
}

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
