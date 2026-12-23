import { useEffect, useRef } from 'react';
import { placeFromSearch, urlForPlace, type Place } from './tab-url';

/**
 * Keeps the open page in the address, so reload and Back work. `mayLeave` runs on Back: false keeps the page (an
 * open form with unsaved changes) and puts its address back.
 */
export function useTabHistory({
  place,
  enabled,
  mayLeave,
  onOpen,
}: {
  place: Place;
  enabled: boolean;
  mayLeave: () => boolean;
  onOpen: (place: Place) => void;
}) {
  const shown = useRef(place);
  useEffect(() => {
    if (shown.current === place) return;
    shown.current = place;
    // After Back the address already names this page.
    if (!enabled || placeFromSearch(location.search) === place) return;
    history.pushState(null, '', urlForPlace(place, location.pathname, location.search));
  }, [place, enabled]);

  const handlers = useRef({ mayLeave, onOpen });
  handlers.current = { mayLeave, onOpen };
  useEffect(() => {
    if (!enabled) return;
    const onPopState = () => {
      const next = placeFromSearch(location.search);
      if (next === shown.current) return;
      if (handlers.current.mayLeave()) handlers.current.onOpen(next);
      else history.pushState(null, '', urlForPlace(shown.current, location.pathname, location.search));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [enabled]);
}
