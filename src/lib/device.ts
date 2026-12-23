import { useSyncExternalStore } from 'react';

// Telefon boyutlu ekran: dar pencere ya da yatay tutulmuş dokunmatik telefon.
// Çizim (Excalidraw) gibi tam ekran araçlar telefonda kapatılır; tablet ve masaüstü etkilenmez.
export const PHONE_MEDIA_QUERY = '(max-width: 760px), (pointer: coarse) and (max-height: 520px)';

function query(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  try {
    return window.matchMedia(PHONE_MEDIA_QUERY);
  } catch {
    return null;
  }
}

export function isPhoneViewport(): boolean {
  return query()?.matches ?? false;
}

function subscribe(onChange: () => void): () => void {
  const list = query();
  if (!list) return () => {};
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}

// Sunucu tarafı/test render'ında (window yok) masaüstü varsayılır.
export function usePhoneViewport(): boolean {
  return useSyncExternalStore(subscribe, isPhoneViewport, () => false);
}

/** Follows one media query. Without `window` (server render, tests) it returns `fallback`. */
export function useMediaQuery(media: string, fallback = false): boolean {
  const list = () =>
    typeof window === 'undefined' || typeof window.matchMedia !== 'function' ? null : window.matchMedia(media);
  return useSyncExternalStore(
    (onChange) => {
      const current = list();
      current?.addEventListener('change', onChange);
      return () => current?.removeEventListener('change', onChange);
    },
    () => list()?.matches ?? fallback,
    () => fallback,
  );
}
