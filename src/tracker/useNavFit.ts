import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** The top menu starts here; below it the phone bottom bar is used (glass.css). */
export const TOP_MENU_QUERY = '(min-width: 721px)';

/** Which names stay in the top menu when not all of them fit. The open page always comes first. */
const PRIORITY = [
  'today', 'planner', 'focus', 'notes', 'school', 'habits', 'review', 'goals', 'projects', 'inventory', 'settings',
];
/** Icon (19 px) and its gap (8 px) in glass.css. */
const ICON_SPACE = 27;

export type NavFit = { icons: boolean; hidden: string[] };

/** Every name with its icon, else every name, else as many names as fit next to the "More" button. */
export function fitNav({
  widths,
  available,
  moreWidth,
  gap,
  active,
}: {
  /** Item widths without the icon, in menu order. */
  widths: ReadonlyMap<string, number>;
  available: number;
  moreWidth: number;
  gap: number;
  active: string;
}): NavFit {
  const ids = [...widths.keys()];
  const total = [...widths.values()].reduce((sum, width) => sum + width, 0) + gap * Math.max(0, ids.length - 1);
  if (total + ids.length * ICON_SPACE <= available) return { icons: true, hidden: [] };
  if (total <= available) return { icons: false, hidden: [] };
  let room = available - moreWidth;
  const shown = new Set<string>();
  for (const id of new Set([active, ...PRIORITY])) {
    const width = widths.get(id);
    if (width === undefined) continue;
    if (width + gap > room) break;
    room -= width + gap;
    shown.add(id);
  }
  return { icons: false, hidden: ids.filter((id) => !shown.has(id)) };
}

const px = (value: string) => Number.parseFloat(value) || 0;

/**
 * Measures the top menu row. Hidden items stay in the DOM out of the flow, so their width is always known.
 * `null` on phones and without layout (tests): every item is shown.
 */
export function useNavFit(barRef: RefObject<HTMLElement | null>, active: string, itemsKey: string): NavFit | null {
  const [fit, setFit] = useState<NavFit | null>(null);
  // The sync text changes on every save. Keeping its largest width stops names from jumping in and out.
  const reserved = useRef({ key: '', width: 0 });
  useLayoutEffect(() => {
    const bar = barRef.current;
    const nav = bar?.querySelector('nav');
    if (!bar || !nav) return;
    const measure = () => {
      if (!bar.clientWidth || !window.matchMedia?.(TOP_MENU_QUERY).matches) {
        setFit(null);
        return;
      }
      const barWidth = bar.clientWidth;
      const key = `${barWidth} ${itemsKey}`;
      const barStyle = getComputedStyle(bar);
      const navStyle = getComputedStyle(nav);
      const beside = Array.from(bar.children)
        .filter((el) => el !== nav)
        .map((el) => (el as HTMLElement).offsetWidth)
        .filter((width) => width > 0);
      const now = beside.reduce((sum, width) => sum + width + px(barStyle.columnGap), 0);
      const besideNav = reserved.current.key === key ? Math.max(reserved.current.width, now) : now;
      reserved.current = { key, width: besideNav };
      const available =
        barWidth - px(barStyle.paddingLeft) - px(barStyle.paddingRight) - besideNav -
        px(navStyle.paddingLeft) - px(navStyle.paddingRight) - px(navStyle.borderLeftWidth) - px(navStyle.borderRightWidth);
      const icon = nav.classList.contains('nav-icons') ? ICON_SPACE : 0;
      // offsetWidth is rounded and ignores the press animation: one extra pixel per item covers the rounding.
      const widths = new Map(
        Array.from(nav.querySelectorAll<HTMLElement>('[data-nav]'), (el) => [el.dataset.nav!, el.offsetWidth - icon + 1]),
      );
      const moreWidth = (nav.querySelector<HTMLElement>('.mobile-more')?.offsetWidth ?? 0) + 1;
      const next = fitNav({ widths, available, moreWidth, gap: px(navStyle.columnGap), active });
      setFit((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    for (const el of [bar, ...bar.children, ...nav.children]) observer.observe(el);
    return () => observer.disconnect();
  }, [barRef, active, itemsKey]);
  return fit;
}
