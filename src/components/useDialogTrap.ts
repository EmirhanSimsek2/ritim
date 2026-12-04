import { useEffect, useRef, type RefObject } from 'react';
import { getFocusableElements, nextFocusTrapTarget } from '../lib/quick-capture';

type Options = {
  active: boolean;
  dialogRef: RefObject<HTMLElement | null>;
  initialFocusRef?: RefObject<HTMLElement | null>;
  focusKey?: string | number | null;
  onClose: () => void;
  disabled?: boolean;
  // false: Esc yakalanmaz (ör. Excalidraw kendi Esc davranışını yönetir; kapatma düğmeyle yapılır).
  closeOnEscape?: boolean;
  // false: Tab hapsedilmez (ör. Excalidraw portalları document.body altında olduğundan odak dışarı çekilmemeli).
  trapFocus?: boolean;
};

// Erişilebilir diyalog odak tuzağı (§4.3): açılışta odaklar, Tab'ı hapseder, Esc ile kapatır ve odağı geri verir.
export function useDialogTrap({
  active,
  dialogRef,
  initialFocusRef,
  focusKey = null,
  onClose,
  disabled = false,
  closeOnEscape = true,
  trapFocus = true,
}: Options) {
  const closeOnEscapeRef = useRef(closeOnEscape);
  closeOnEscapeRef.current = closeOnEscape;
  const trapFocusRef = useRef(trapFocus);
  trapFocusRef.current = trapFocus;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const initialFocus = useRef(initialFocusRef);
  initialFocus.current = initialFocusRef;

  useEffect(() => {
    if (!active) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (disabledRef.current || !closeOnEscapeRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key === 'Tab') {
        // Odak tuzağı kapalıysa veya başka bir bileşen Tab'ı zaten ele aldıysa karışma.
        if (!trapFocusRef.current || event.defaultPrevented) return;
        const focusable = getFocusableElements(dialogRef.current);
        const target = nextFocusTrapTarget(focusable, document.activeElement, event.shiftKey);
        if (target) {
          event.preventDefault();
          target.focus();
        }
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, [active, dialogRef]);

  useEffect(() => {
    if (!active) return;
    const target =
      initialFocus.current?.current ?? getFocusableElements(dialogRef.current)[0] ?? null;
    target?.focus();
  }, [active, dialogRef, focusKey]);
}
