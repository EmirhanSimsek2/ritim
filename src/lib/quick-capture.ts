import { createEmptyNote } from './notes-api.ts';
import { noteSchema, noteText, parseInlineTags, type Note } from './notes.ts';
import { foldTr, matchesQuery } from './search.ts';

export type QuickCaptureMode = 'note' | 'voice' | 'drawing';
export type GlobalShortcut = 'quick-note' | 'command-palette';

export type ShortcutEventLike = {
  key: string;
  code?: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  target?: unknown;
};

const QUICK_PARAM_NAME = 'hizli';
const MAX_QUICK_TITLE_LENGTH = 120;

export function parseQuickCaptureParam(search: string): QuickCaptureMode | null {
  const raw = new URLSearchParams(search).get(QUICK_PARAM_NAME);
  if (!raw) return null;
  const normalized = foldTr(raw);
  if (normalized === 'not') return 'note';
  if (normalized === 'ses') return 'voice';
  if (normalized === 'cizim') return 'drawing';
  return null;
}

export function hasQuickCaptureParam(search: string): boolean {
  return new URLSearchParams(search).has(QUICK_PARAM_NAME);
}

export function stripQuickCaptureParam(
  pathname: string,
  search: string,
  hash = '',
): string {
  const params = new URLSearchParams(search);
  params.delete(QUICK_PARAM_NAME);
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ''}${hash}`;
}

export function isEditableTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    getAttribute?: (name: string) => string | null;
    closest?: (selector: string) => unknown;
  };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable === true) return true;
  const editableAttr =
    typeof el.getAttribute === 'function' ? el.getAttribute('contenteditable') : null;
  if (
    editableAttr === '' ||
    editableAttr === 'true' ||
    editableAttr === 'plaintext-only'
  ) {
    return true;
  }
  if (
    typeof el.closest === 'function' &&
    el.closest('[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]')
  ) {
    return true;
  }
  return false;
}

// §4.3: Ctrl+K / ⌘K metin alanında da çalışır; Alt+N metin alanında tetiklenmez.
export function matchGlobalShortcut(event: ShortcutEventLike): GlobalShortcut | null {
  if (event.isComposing) return null;
  const key = event.key.toLowerCase();
  const ctrlOrMeta = Boolean(event.ctrlKey || event.metaKey);

  if (
    ctrlOrMeta &&
    !event.altKey &&
    !event.shiftKey &&
    (key === 'k' || event.code === 'KeyK')
  ) {
    return 'command-palette';
  }

  if (isEditableTarget(event.target)) return null;

  if (
    event.altKey &&
    !ctrlOrMeta &&
    !event.shiftKey &&
    (key === 'n' || event.code === 'KeyN')
  ) {
    return 'quick-note';
  }

  return null;
}

// Ctrl+K: açık (doldurulmuş olabilecek) modal varsa palet açılmaz, form kaybolmaz.
export function nextOverlayOnPaletteShortcut<T extends { type: string } | null>(
  current: T,
  modalOpen: boolean,
): { type: 'palette' } | T | null {
  if (modalOpen) return current;
  return current?.type === 'palette' ? null : { type: 'palette' };
}

// Hızlı yakalama kaydı bittiğinde yalnızca kendi penceresini kapatır; sonradan açılan paleti değil.
export function closeCaptureOverlay<T extends { type: string } | null>(current: T): T | null {
  return current?.type === 'capture' ? null : current;
}

// §4.3: Tek alanlı metin yakalama → TipTap JSON + düz metin + #etiket + inbox=true.
export function buildQuickTextNote(
  rawText: string,
  options: { id?: string; now?: number } = {},
): Note | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const lines = trimmed.split(/\r?\n/);
  const content = lines.map((line) =>
    line.length > 0
      ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
      : { type: 'paragraph' },
  );
  const doc = { type: 'doc', content };
  const text = noteText(doc);
  const tags = parseInlineTags(trimmed);
  const firstLine = lines.find((line) => line.trim().length > 0)?.trim() ?? '';
  const title = firstLine.slice(0, MAX_QUICK_TITLE_LENGTH);

  const base = createEmptyNote({
    id: options.id,
    kind: 'note',
    space: null,
    inbox: true,
    now: options.now,
  });

  const candidate: Note = {
    ...base,
    title,
    doc,
    text,
    tags,
    inbox: true,
  };

  const parsed = noteSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export function matchesCommandText(
  label: string,
  keywords: readonly string[],
  query: string,
): boolean {
  const words = foldTr(query).split(' ').filter(Boolean);
  if (words.length === 0) return true;
  const haystack = foldTr([label, ...keywords].join(' '));
  return words.every((word) => haystack.includes(word));
}

export function searchPaletteNotes(
  notes: readonly Note[],
  query: string,
  limit = 8,
): Note[] {
  const sorted = [...notes].sort((a, b) => {
    if (a.archived !== b.archived) return a.archived ? 1 : -1;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
    return a.id.localeCompare(b.id);
  });
  const trimmed = query.trim();
  if (!trimmed) {
    return sorted.filter((note) => !note.archived).slice(0, limit);
  }
  return sorted.filter((note) => matchesQuery(note, trimmed)).slice(0, limit);
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    if (typeof el.closest === 'function' && el.closest('[hidden]')) return false;
    if (typeof getComputedStyle === 'function') {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  });
}

// Odak tuzağı: Tab/Shift+Tab sınıra ulaştığında veya odak dışarıdaysa hedef elemanı döner.
export function nextFocusTrapTarget(
  elements: readonly HTMLElement[],
  activeElement: Element | null,
  shiftKey: boolean,
): HTMLElement | null {
  if (elements.length === 0) return null;
  const index = activeElement ? elements.indexOf(activeElement as HTMLElement) : -1;
  if (shiftKey) {
    return index <= 0 ? elements[elements.length - 1] : null;
  }
  if (index === -1 || index >= elements.length - 1) {
    return elements[0];
  }
  return null;
}
