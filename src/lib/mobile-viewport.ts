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
