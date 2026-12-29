import { useEffect, useState } from 'react';
import { suggestionFromSearch } from './tab-url';

/** The suggestion card to open and highlight; `nonce` makes asking for the same card twice work. */
export type SuggestionFocus = { id: string; nonce: number };

/**
 * Starts with the card named in the address (a tapped push), then takes the name out of the address: a reload must not
 * jump back to it, and a later tap on the same push must change the address again.
 */
export function useSuggestionFocus(openedSearch: string) {
  const [focus, setFocus] = useState<SuggestionFocus | null>(() => {
    const id = suggestionFromSearch(openedSearch);
    return id ? { id, nonce: 0 } : null;
  });
  useEffect(() => {
    const url = new URL(location.href);
    if (!url.searchParams.has('oneri')) return;
    url.searchParams.delete('oneri');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }, []);
  return {
    suggestionFocus: focus,
    focusSuggestion: (id: string) => setFocus((current) => ({ id, nonce: (current?.nonce ?? 0) + 1 })),
    clearSuggestionFocus: () => setFocus(null),
  };
}
