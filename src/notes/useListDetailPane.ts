import { useCallback, useLayoutEffect, useState } from 'react';
import { scrollPageToTop } from '../lib/mobile-viewport';

// List + detail screens (Notes, Projects). From 961px both panes are visible and scroll on their own (CSS);
// from 761 to 960px they take turns in one column and the page scroll moves with them. Phones are left alone.
export const SINGLE_COLUMN_QUERY = '(min-width: 761px) and (max-width: 960px)';
export const TWO_COLUMN_QUERY = '(min-width: 961px)';

export type PaneState = {
  pane: 'list' | 'detail';
  /** Page scroll of the list at the moment the detail opened. */
  listTop: number;
  /** Where the page goes after the last move. */
  target: number;
  /** Grows with every move, so opening another item from the detail also goes to the top. */
  moves: number;
};

export function openDetailPane(state: PaneState, scrollY: number): PaneState {
  return {
    pane: 'detail',
    listTop: state.pane === 'list' ? scrollY : state.listTop,
    target: 0,
    moves: state.moves + 1,
  };
}

/** `restore: false` is for a changed list (another filter or section): the old position means nothing there. */
export function openListPane(state: PaneState, restore: boolean): PaneState {
  if (state.pane === 'list') return state;
  return { ...state, pane: 'list', target: restore ? state.listTop : 0, moves: state.moves + 1 };
}

export function useListDetailPane(initial: 'list' | 'detail', moveScroll: boolean) {
  const [state, setState] = useState<PaneState>({ pane: initial, listTop: 0, target: 0, moves: 0 });

  const showDetail = useCallback(() => {
    // Read now: once the list is hidden the page is shorter and the browser clamps the position.
    const scrollY = window.scrollY;
    setState((current) => openDetailPane(current, scrollY));
  }, []);
  const showList = useCallback((restore = true) => setState((current) => openListPane(current, restore)), []);

  useLayoutEffect(() => {
    if (!moveScroll || state.moves === 0) return;
    if (state.target === 0) scrollPageToTop();
    else window.scrollTo({ top: state.target });
    // Only a move scrolls; resizing the window does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.moves]);

  return { pane: state.pane, showDetail, showList };
}

/** Scroll position that shows the item. An item that is already (partly) visible never moves the list. */
export function scrollTopToReveal(
  list: { top: number; height: number; scrollTop: number },
  item: { top: number; height: number },
): number {
  const offset = item.top - list.top;
  if (offset + item.height > 0 && offset < list.height) return list.scrollTop;
  return Math.max(0, list.scrollTop + offset - Math.max(0, (list.height - item.height) / 2));
}

/** Scrolls only the list pane, never the page. Does nothing where the list has no scroll of its own. */
export function revealInList(list: HTMLElement | null, selector: string) {
  const item = list?.querySelector<HTMLElement>(selector);
  if (!list || !item || list.scrollHeight <= list.clientHeight) return;
  const listRect = list.getBoundingClientRect();
  const itemRect = item.getBoundingClientRect();
  const next = scrollTopToReveal(
    { top: listRect.top, height: listRect.height, scrollTop: list.scrollTop },
    { top: itemRect.top, height: itemRect.height },
  );
  if (next !== list.scrollTop) list.scrollTop = next;
}
