import { useEffect, type RefObject } from 'react';

/**
 * Modal açıkken: sayfa kaydırmasını kilitler, ilk odaklanabilir öğeye odaklanır, Tab'ı diyalog içinde tutar,
 * Escape ile kapatır (kayıt sürerken değil) ve kapanınca odağı önceki öğeye geri verir.
 */
export function useModalFocusTrap(open: object | null, onClose: () => void, busy: RefObject<boolean>) {
  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    const items = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary',
        ) ?? [],
      ).filter((el) => el.getClientRects().length > 0);
    items()[0]?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy.current) {
        onClose();
        return;
      }
      if (e.key === 'Tab') {
        const list = items(),
          first = list[0],
          last = list[list.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', key);
      previousFocus?.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, onClose]);
}
