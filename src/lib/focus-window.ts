// Compact "focus window": the Kıvılcım desktop helper opens MINI_FOCUS_PATH in an Edge app window (global hotkey,
// default Win+Alt+O). It needs its own path: Edge remembers app window size per host + path (the query is ignored),
// so on `/?…` the main Ritim window would reopen at the mini window's size. The helper finds the window by its
// title, so the title must stay fixed and language-independent. Both are kept in sync with FOCUS_WINDOW_PATH /
// FOCUS_WINDOW_TITLE in desktop/quick-note/quicknote.c by tests/focus-window.test.mjs.
export const MINI_FOCUS_PATH = '/odak';
export const MINI_FOCUS_TITLE = 'Ritim Odak';

/** Outer window size while the entry form (opened by "Finish") is shown; the compact size is restored after. */
export const MINI_FOCUS_FORM_SIZE = { width: 480, height: 780 } as const;

/** `/odak` (desktop helper), or the older `?bolum=odak&pencere=mini` (preview route, helpers before the path). */
export function isMiniFocusWindow(pathname: string, search: string): boolean {
  if (pathname.replace(/\/+$/, '') === MINI_FOCUS_PATH) return true;
  const params = new URLSearchParams(search);
  return params.get('bolum') === 'odak' && params.get('pencere') === 'mini';
}

/** `mm:ss`, or `h:mm:ss` from one hour on (the mini window has no room for a minutes-only "95:12"). */
export function formatFocusClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  const rest = `${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}
