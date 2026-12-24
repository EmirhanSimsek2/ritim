import type { Note } from '../lib/notes.ts';
import type { NotesClient } from '../lib/notes-api.ts';

// §4.4 + §9.1: 800 ms debounce, başlık + gövde tek kaydedicide, sayfa gizlenince anında kaydet, 409'da yerel taslağı koru.
export const SAVE_DEBOUNCE_MS = 800;
export const RETRY_DELAY_MS = 5000;
export const DRAFT_DELAY_MS = 250;
export const NOTE_TITLE_MAX = 200;

export type SaverStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';

export type SaverState = {
  status: SaverStatus;
  error: string;
  serverNote: Note | null;
  /** Saved on this device only; the queue sends it when the connection is back. */
  queued?: boolean;
};

export type NoteDraft = { title: string; doc: unknown; text: string };

type PendingPatch = {
  title?: string;
  doc?: unknown;
  text?: string;
};

export type FlushResult =
  | { ok: true; note: Note }
  | { ok: false; conflict: boolean; error: string; serverNote: Note | null };

export type NoteEditorHandle = {
  noteId: string;
  flush: () => Promise<FlushResult>;
  pause: () => void;
  resume: () => void;
  discard: () => void;
  focus?: () => void;
};

type SaverOptions = {
  client: Pick<NotesClient, 'save'>;
  base: Note;
  onSaved: (note: Note) => void;
  onState: (state: SaverState) => void;
  delayMs?: number;
  retryMs?: number;
  /** Keeps unsent text on the device while it is being typed (survives a crash or a closed app). */
  drafts?: { write: (note: Note, baseVersion: number) => unknown; clear: (id: string) => unknown };
};

export type NoteSaver = ReturnType<typeof createNoteSaver>;

export function createNoteSaver(options: SaverOptions) {
  const delayMs = options.delayMs ?? SAVE_DEBOUNCE_MS;
  const retryMs = options.retryMs ?? RETRY_DELAY_MS;
  let base = options.base;
  let pending: PendingPatch | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight: Promise<void> | null = null;
  let conflict = false;
  let silent = false;
  let discarded = false;
  let paused = false;
  let state: SaverState = { status: 'idle', error: '', serverNote: null };

  function set(next: SaverState) {
    state = next;
    if (!silent) options.onState(next);
  }

  let draftTimer: ReturnType<typeof setTimeout> | null = null;

  function mergePending(patch: PendingPatch): Note {
    return {
      ...base,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.doc !== undefined ? { doc: patch.doc } : {}),
      ...(patch.text !== undefined ? { text: patch.text } : {}),
    };
  }
  /** Writes the newest unsent text to the device now. */
  function saveDraft(patch = pending) {
    if (draftTimer !== null) clearTimeout(draftTimer);
    draftTimer = null;
    if (patch && !discarded) void options.drafts?.write(mergePending(patch), base.version);
  }
  function scheduleDraft() {
    if (options.drafts && draftTimer === null) draftTimer = setTimeout(() => saveDraft(), DRAFT_DELAY_MS);
  }
  function clearDraft() {
    if (draftTimer !== null) clearTimeout(draftTimer);
    draftTimer = null;
    void options.drafts?.clear(base.id);
  }

  function clearTimer() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function schedule(ms: number) {
    clearTimer();
    if (silent || discarded || paused) return;
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, ms);
  }

  function getPending(): PendingPatch | null {
    return pending;
  }

  async function run(): Promise<void> {
    while (pending && !conflict && !discarded) {
      clearTimer();
      const snapshot = pending;
      pending = null;
      set({ status: 'saving', error: '', serverNote: null });
      const nextNote = mergePending(snapshot);
      if (options.drafts) saveDraft(snapshot);
      const result = await options.client.save(nextNote, base.version);
      if (discarded) return;
      if (result.ok) {
        base = result.note;
        options.onSaved(result.note);
        if (!getPending()) {
          clearDraft();
          set({ status: 'saved', error: '', serverNote: null, ...(result.queued ? { queued: true } : {}) });
        }
        continue;
      }
      // Başarısız: yerel taslak asla düşmez; uçuş sırasında yapılan daha yeni alan değişiklikleri birleştirilir.
      const newer = getPending();
      pending = newer ? { ...snapshot, ...newer } : snapshot;
      if (result.conflict) {
        conflict = true;
        clearTimer();
        set({ status: 'conflict', error: result.error, serverNote: result.serverNote });
      } else {
        set({ status: 'error', error: result.error, serverNote: null });
        if (!silent) schedule(retryMs);
      }
      return;
    }
  }

  async function flush(): Promise<FlushResult> {
    clearTimer();
    if (discarded) return { ok: false, conflict: false, error: '', serverNote: null };
    if (conflict) {
      return { ok: false, conflict: true, error: state.error, serverNote: state.serverNote };
    }
    if (inflight) {
      await inflight;
    } else if (pending) {
      inflight = run().finally(() => {
        inflight = null;
      });
      await inflight;
    }
    if (pending && !conflict && !discarded && state.status !== 'error') {
      return flush();
    }
    if (discarded) return { ok: false, conflict: false, error: '', serverNote: null };
    if (conflict) {
      return { ok: false, conflict: true, error: state.error, serverNote: state.serverNote };
    }
    if (pending || state.status === 'error') {
      return { ok: false, conflict: false, error: state.error, serverNote: null };
    }
    return { ok: true, note: base };
  }

  return {
    edit(doc: unknown, text: string) {
      if (discarded) return;
      pending = { ...(pending ?? {}), doc, text };
      if (conflict) return;
      set({ status: 'dirty', error: '', serverNote: null });
      schedule(delayMs);
      scheduleDraft();
    },
    editTitle(title: string) {
      if (discarded) return;
      const next = title.replace(/[\r\n]+/g, ' ').slice(0, NOTE_TITLE_MAX);
      const currentTitle =
        pending?.title !== undefined ? pending.title : inflight ? null : base.title;
      if (currentTitle !== null && next === currentTitle) return;
      pending = { ...(pending ?? {}), title: next };
      if (conflict) return;
      set({ status: 'dirty', error: '', serverNote: null });
      schedule(delayMs);
      scheduleDraft();
    },
    flush,
    /** Called when the page is being hidden: the device copy must not wait for the network. */
    saveDraft: () => saveDraft(),
    /** The queue has sent the last locally kept edit. */
    markSent() {
      if (state.status === 'saved' && state.queued) set({ status: 'saved', error: '', serverNote: null });
    },
    hasPending: () => !discarded && (pending !== null || inflight !== null),
    getState: () => state,
    // Üst bileşen notu başka yolla (sabitle, şablon…) güncellediğinde taban sürümü yükseltir.
    // Dönüş: true ise bekleyen yerel düzenleme yok ve editör içeriği yeni doc ile yenilenebilir.
    syncBase(note: Note): boolean {
      if (discarded || note.version <= base.version) return false;
      base = note;
      return pending === null && inflight === null && !conflict;
    },
    getDraft: (): NoteDraft | null => {
      if (discarded || !pending) return null;
      return {
        title: pending.title ?? base.title,
        doc: pending.doc !== undefined ? pending.doc : base.doc,
        text: pending.text !== undefined ? pending.text : base.text,
      };
    },
    // Çakışma çözümü: yerel taslak bırakılır (kopya zaten saklandıysa) ve kaydedici yeniden açılır.
    resolveConflict() {
      if (discarded) return;
      pending = null;
      conflict = false;
      clearTimer();
      clearDraft();
      set({ status: 'idle', error: '', serverNote: null });
    },
    // Silme gibi kritik işlemler sürerken debounce zamanlayıcısını geçici durdurur (taslak korunur).
    // Kalıcı bayrak: resume() çağrılana dek yeni düzenlemeler zamanlayıcı kurmaz (flush yine çalışır).
    pause() {
      paused = true;
      clearTimer();
    },
    // Silme/şablon iptal veya başarısız olursa bekleyen taslak için zamanlayıcıyı yeniden kurar.
    resume() {
      paused = false;
      if (!discarded && !silent && !conflict && pending && !inflight && timer === null) {
        schedule(delayMs);
      }
    },
    // Not silindiğinde bekleyen taslağı ve zamanlayıcıyı temizler; sökülürken PUT atılmasını engeller.
    discard() {
      discarded = true;
      clearDraft();
      pending = null;
      conflict = false;
      clearTimer();
    },
    // Bileşen sökülürken sessize alınır (arayüz ve yeni zamanlayıcılar durur); tek son flush yapılabilir.
    setSilent(value: boolean) {
      silent = value;
      if (value) clearTimer();
    },
  };
}
