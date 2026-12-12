// Compact "focus window": the Kıvılcım desktop helper opens `/?bolum=odak&pencere=mini` in an Edge app window
// (global hotkey, default Win+Alt+F). The helper finds that window again by its title, so the title must stay
// fixed and language-independent: keep MINI_FOCUS_TITLE in sync with FOCUS_WINDOW_TITLE in
// desktop/quick-note/quicknote.c.
export const MINI_FOCUS_TITLE = 'Ritim Odak';

export function isMiniFocusWindow(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.get('bolum') === 'odak' && params.get('pencere') === 'mini';
}
