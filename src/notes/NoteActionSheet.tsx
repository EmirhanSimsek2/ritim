import { useRef } from 'react';
import { useDialogTrap } from '../components/useDialogTrap';
import type { PopupMenuItem } from './PopupMenu';

type Props = {
  title: string;
  items: PopupMenuItem[];
  // Masaüstünde menü tıklanan noktada açılır; telefonda alttan çıkan sayfa olarak görünür.
  anchor: { x: number; y: number } | null;
  sheet: boolean;
  closeLabel: string;
  onClose: () => void;
};

const MENU_WIDTH = 240;

export default function NoteActionSheet({ title, items, anchor, sheet, closeLabel, onClose }: Props) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogTrap({ active: true, dialogRef, onClose });

  let style: { left: number; top: number } | undefined;
  if (!sheet && anchor && typeof window !== 'undefined') {
    const height = 52 + items.length * 40;
    style = {
      left: Math.max(8, Math.min(anchor.x, window.innerWidth - MENU_WIDTH - 8)),
      top: Math.max(8, Math.min(anchor.y, window.innerHeight - height - 8)),
    };
  }

  return (
    <div
      className={`note-action-backdrop ${sheet ? 'is-sheet' : 'is-popover'}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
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
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className={`note-action-item ${item.danger ? 'is-danger' : ''}`}
              data-action={item.id}
              disabled={item.disabled}
              onClick={() => {
                onClose();
                item.onSelect();
              }}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
        {sheet && (
          <button type="button" className="note-action-cancel" onClick={onClose}>
            {closeLabel}
          </button>
        )}
      </div>
    </div>
  );
}
