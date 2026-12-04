import type { Note } from '../lib/notes.ts';
import type { NotesClient } from '../lib/notes-api.ts';

// §4.4: 800 ms debounce, sayfa gizlenince anında kaydet, 409'da yerel taslağı koru (veri kaybı yok).
export const SAVE_DEBOUNCE_MS = 800;
export const RETRY_DELAY_MS = 5000;

export type SaverStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';

export type SaverState = {
  status: SaverStatus;
  error: string;
  serverNote: Note | null;
};

export type NoteDraft = { doc: unknown; text: string };

export type FlushResult =
  | { ok: true; note: Note }
  | { ok: false; conflict: boolean; error: string; serverNote: Note | null };

export type NoteEditorHandle = {
  noteId: string;
  flush: () => Promise<FlushResult>;
  pause: () => void;
  resume: () => void;
  discard: () => void;
};

type SaverOptions = {
  client: Pick<NotesClient, 'save'>;
  base: Note;
  onSaved: (note: Note) => void;
  onState: (state: SaverState) => void;
  delayMs?: number;
  retryMs?: number;
};

export type NoteSaver = ReturnType<typeof createNoteSaver>;

export function createNoteSaver(options: SaverOptions) {
  const delayMs = options.delayMs ?? SAVE_DEBOUNCE_MS;
  const retryMs = options.retryMs ?? RETRY_DELAY_MS;
  let base = options.base;
  let pending: NoteDraft | null = null;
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

  async function run(): Promise<void> {
    while (pending && !conflict && !discarded) {
      const snapshot = pending;
      pending = null;
      set({ status: 'saving', error: '', serverNote: null });
      const result = await options.client.save(
        { ...base, doc: snapshot.doc, text: snapshot.text },
        base.version,
      );
      if (discarded) return;
      if (result.ok) {
        base = result.note;
        options.onSaved(result.note);
        if (!pending) set({ status: 'saved', error: '', serverNote: null });
        continue;
      }
      // Başarısız: yerel taslak asla düşmez; daha yeni düzenleme varsa o kalır.
      pending = pending ?? snapshot;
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
      pending = { doc, text };
      if (conflict) return;
      set({ status: 'dirty', error: '', serverNote: null });
      schedule(delayMs);
    },
    flush,
    hasPending: () => !discarded && (pending !== null || inflight !== null),
    getState: () => state,
    // Üst bileşen notu başka yolla (sabitle, şablon…) güncellediğinde taban sürümü yükseltir.
    // Dönüş: true ise bekleyen yerel düzenleme yok ve editör içeriği yeni doc ile yenilenebilir.
    syncBase(note: Note): boolean {
      if (discarded || note.version <= base.version) return false;
      base = note;
      return pending === null && inflight === null && !conflict;
    },
    getDraft: (): NoteDraft | null => (discarded ? null : pending),
    // Çakışma çözümü: yerel taslak bırakılır (kopya zaten saklandıysa) ve kaydedici yeniden açılır.
    resolveConflict() {
      if (discarded) return;
      pending = null;
      conflict = false;
      clearTimer();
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
