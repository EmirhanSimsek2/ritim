// On phones the scroll container is `.app-shell > .main` (see src/mobile-shell.css), not the document.
const SHELL_MAIN = '.app-shell > .main';

function shellMain(): HTMLElement | null {
  return typeof document === 'undefined' ? null : document.querySelector<HTMLElement>(SHELL_MAIN);
}

/** Scrolls both the document (desktop) and the mobile shell scroller back to the top. */
export function scrollPageToTop() {
  if (typeof window === 'undefined') return;
  window.scrollTo({ top: 0 });
  const main = shellMain();
  if (main) main.scrollTop = 0;
}

function shellActive(): boolean {
  return !!shellMain() && getComputedStyle(document.documentElement).overflowY === 'hidden';
}

// iOS may leave the locked document scrolled after the keyboard or a native picker closes,
// which shifts fixed bars; snap it back once the visual viewport settles.
function resetDocumentScroll() {
  if (shellActive() && (window.scrollY !== 0 || window.scrollX !== 0)) window.scrollTo(0, 0);
}

export function installMobileViewportFix(): () => void {
  if (typeof window === 'undefined') return () => {};
  let frame = 0;
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(resetDocumentScroll);
  };
  const vv = window.visualViewport;
  document.addEventListener('focusout', schedule);
  vv?.addEventListener('resize', schedule);
  return () => {
    cancelAnimationFrame(frame);
    document.removeEventListener('focusout', schedule);
    vv?.removeEventListener('resize', schedule);
  };
}

export type ScrollHideState = { anchor: number; hidden: boolean };

const NEAR_TOP = 48;
const NEAR_END = 24;
const JITTER = 8;

/**
 * Should a floating button step aside? Hidden on scroll down; shown on scroll up, near the top and at the end.
 * `anchor` moves only after a real move, so slow scrolling adds up while jitter does not.
 */
export function nextScrollHide(prev: ScrollHideState, scrollTop: number, maxScroll: number): ScrollHideState {
  const max = Math.max(0, maxScroll);
  // iOS overscroll reports values below 0 and above the maximum.
  const top = Math.min(max, Math.max(0, scrollTop));
  if (top <= NEAR_TOP || top >= max - NEAR_END) return { anchor: top, hidden: false };
  if (Math.abs(top - prev.anchor) < JITTER) return prev;
  return { anchor: top, hidden: top > prev.anchor };
}

/** Follows the phone shell scroller and reports only changes. On desktop the document scrolls, so nothing is reported. */
export function watchShellScroll(onChange: (hidden: boolean) => void): () => void {
  if (typeof document === 'undefined') return () => {};
  let state: ScrollHideState = { anchor: 0, hidden: false };
  const onScroll = (event: Event) => {
    const main = shellMain();
    if (!main || event.target !== main) return;
    const next = nextScrollHide(state, main.scrollTop, main.scrollHeight - main.clientHeight);
    if (next.hidden !== state.hidden) onChange(next.hidden);
    state = next;
  };
  // Scroll events do not bubble; capturing on the document also survives a remount of `.main`.
  const options = { capture: true, passive: true } as const;
  document.addEventListener('scroll', onScroll, options);
  return () => document.removeEventListener('scroll', onScroll, options);
}
