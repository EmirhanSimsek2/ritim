import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useDialogTrap } from '../components/useDialogTrap';
import type { PopupMenuItem } from './PopupMenu';

type Props = {
  title: string;
  items: PopupMenuItem[];
  // Masaüstünde menü tıklanan noktada açılır; telefonda alttan çıkan sayfa olarak görünür.
  // align 'end': menünün sağ kenarı noktaya hizalanır ("⋯" düğmesi).
  anchor: { x: number; y: number; align?: 'start' | 'end' } | null;
  sheet: boolean;
  closeLabel: string;
  onClose: () => void;
};

const MENU_WIDTH = 240;
// Kapanış animasyonu (damla geri çekilir) bitince menü kaldırılır; CSS süresiyle aynı tutulmalı.
export const ACTION_SHEET_EXIT_MS = 170;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : true;
}

export default function NoteActionSheet({ title, items, anchor, sheet, closeLabel, onClose }: Props) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [closing, setClosing] = useState(false);
  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (exitTimer.current) clearTimeout(exitTimer.current);
    },
    [],
  );

  // Kapanırken önce damla geri çekilir, sonra menü kaldırılır ve (varsa) seçilen işlem çalışır.
  function requestClose(after?: () => void) {
    if (exitTimer.current) return;
    const finish = () => {
      onClose();
      after?.();
    };
    if (prefersReducedMotion()) {
      finish();
      return;
    }
    setClosing(true);
    exitTimer.current = setTimeout(finish, ACTION_SHEET_EXIT_MS);
  }

  useDialogTrap({ active: true, dialogRef, onClose: () => requestClose() });

  let style: CSSProperties | undefined;
  if (!sheet && anchor && typeof window !== 'undefined') {
    const height = 52 + items.length * 40;
    const wantedLeft = anchor.align === 'end' ? anchor.x - MENU_WIDTH : anchor.x;
    const left = Math.max(8, Math.min(wantedLeft, window.innerWidth - MENU_WIDTH - 8));
    const top = Math.max(8, Math.min(anchor.y, window.innerHeight - height - 8));
    // Damla, dokunulan/tıklanan noktadan büyüyerek açılır.
    const originX = Math.max(0, Math.min(MENU_WIDTH, anchor.x - left));
    const originY = Math.max(0, Math.min(height, anchor.y - top));
    style = { left, top, transformOrigin: `${originX}px ${originY}px` };
  }

  return (
    <div
      className={`note-action-backdrop ${sheet ? 'is-sheet' : 'is-popover'}${closing ? ' is-closing' : ''}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div
        ref={dialogRef}
        className="note-action-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="note-action-sheet"
        style={style}
      >
        <p className="note-action-title">{title}</p>
        <div className="note-action-items" role="menu">
          {items.map((item, index) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className={`note-action-item ${item.danger ? 'is-danger' : ''}`}
              data-action={item.id}
              disabled={item.disabled || closing}
              style={{ '--i': index } as CSSProperties}
              onClick={() => requestClose(item.onSelect)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
        {sheet && (
          <button type="button" className="note-action-cancel" disabled={closing} onClick={() => requestClose()}>
            {closeLabel}
          </button>
        )}
      </div>
    </div>
  );
}
