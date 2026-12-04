import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

export type PopupMenuItem = {
  id: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
};

type Props = {
  // Düğmenin erişilebilir adı (ekran okuyucu) ve menünün adı.
  label: string;
  // Düğmenin görünen içeriği (ikon ve/veya metin).
  trigger: ReactNode;
  items: readonly PopupMenuItem[];
  align?: 'start' | 'end';
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  testId?: string;
};

const ITEM_SELECTOR = '[role="menuitem"]:not([disabled])';

// §9.1: "⋯" ve "+ Ekle ▾" menüleri için ortak, klavye ve ekran okuyucu erişilebilir açılır menü.
// Enter/Space/↓ ile açılır, ↑/↓/Home/End ile gezilir, Esc ve dış tıklama kapatır, odak düğmeye döner.
export default function PopupMenu({
  label,
  trigger,
  items,
  align = 'end',
  disabled = false,
  className = '',
  triggerClassName = '',
  testId,
}: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const focusLastRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const menuItems = menuRef.current?.querySelectorAll<HTMLButtonElement>(ITEM_SELECTOR);
    if (menuItems && menuItems.length > 0) {
      (focusLastRef.current ? menuItems[menuItems.length - 1] : menuItems[0]).focus();
    }
    focusLastRef.current = false;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      focusLastRef.current = event.key === 'ArrowUp';
      setOpen(true);
    }
  }

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    const list = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>(ITEM_SELECTOR) ?? []);
    if (list.length === 0) return;
    const current = list.indexOf(document.activeElement as HTMLButtonElement);
    let next: number | null = null;
    if (event.key === 'ArrowDown') next = (current + 1) % list.length;
    else if (event.key === 'ArrowUp') next = (current - 1 + list.length) % list.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = list.length - 1;
    if (next !== null) {
      event.preventDefault();
      list[next].focus();
    }
  }

  return (
    <div
      ref={rootRef}
      className={`popup-menu ${className}`.trim()}
      data-testid={testId}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`popup-menu-trigger ${triggerClassName}`.trim()}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={handleTriggerKeyDown}
      >
        {trigger}
      </button>
      {open && (
        <div
          ref={menuRef}
          className={`popup-menu-list align-${align}`}
          role="menu"
          aria-label={label}
          onKeyDown={handleMenuKeyDown}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className={`popup-menu-item${item.danger ? ' danger' : ''}`}
              data-menu-action={item.id}
              disabled={item.disabled}
              onClick={() => {
                close(true);
                item.onSelect();
              }}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
