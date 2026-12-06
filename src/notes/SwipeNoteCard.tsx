import { useEffect, useRef, useState, type ReactNode, type PointerEvent, type MouseEvent } from 'react';
import {
  LONG_PRESS_MS,
  exceedsTolerance,
  isHorizontalSwipe,
  swipeDecision,
  swipeOffset,
} from './gestures';

export type SwipeAction = {
  label: string;
  icon: ReactNode;
  tone: 'danger' | 'accent';
  onTrigger: () => void;
};

type Props = {
  className: string;
  noteId: string;
  // Sola kaydırınca (kartın sağında görünür) ve sağa kaydırınca (solda görünür) çalışan işlemler.
  left?: SwipeAction | null;
  right?: SwipeAction | null;
  // Basılı tutma (dokunmatik) veya sağ tık (fare) → seçenekler menüsü.
  onMenu: (anchor: { x: number; y: number }) => void;
  disabled?: boolean;
  children: ReactNode;
};

type Track = {
  id: number;
  type: string;
  x: number;
  y: number;
  dx: number;
  swiping: boolean;
  width: number;
};

export default function SwipeNoteCard({ className, noteId, left, right, onMenu, disabled = false, children }: Props) {
  const [offset, setOffset] = useState(0);
  const [settling, setSettling] = useState(false);
  // Basılı tutarken kart yavaşça sıkışır; menü açılınca su damlası gibi esneyerek geri yaylanır.
  const [pressing, setPressing] = useState(false);
  const [popped, setPopped] = useState(false);
  const popTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const track = useRef<Track | null>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);
  const suppressClick = useRef(false);
  const outTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const allowed = { left: Boolean(left) && !disabled, right: Boolean(right) && !disabled };

  useEffect(
    () => () => {
      if (pressTimer.current) clearTimeout(pressTimer.current);
      if (outTimer.current) clearTimeout(outTimer.current);
      if (popTimer.current) clearTimeout(popTimer.current);
    },
    [],
  );

  function clearPress() {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
    setPressing(false);
  }

  function pop() {
    setPopped(true);
    if (popTimer.current) clearTimeout(popTimer.current);
    // animationend gelmezse (ör. hareket azaltma açık) yine de temizlenir.
    popTimer.current = setTimeout(() => {
      popTimer.current = null;
      setPopped(false);
    }, 700);
  }

  function reset() {
    track.current = null;
    clearPress();
    setSettling(true);
    setOffset(0);
  }

  function handlePointerDown(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0 || disabled) return;
    longPressed.current = false;
    setSettling(false);
    track.current = {
      id: event.pointerId,
      type: event.pointerType,
      x: event.clientX,
      y: event.clientY,
      dx: 0,
      swiping: false,
      width: event.currentTarget.getBoundingClientRect().width || 320,
    };
    if (event.pointerType === 'mouse') return;
    const { clientX, clientY } = event;
    clearPress();
    setPopped(false);
    setPressing(true);
    pressTimer.current = setTimeout(() => {
      pressTimer.current = null;
      setPressing(false);
      if (!track.current || track.current.swiping) return;
      longPressed.current = true;
      suppressClick.current = true;
      track.current = null;
      try {
        navigator.vibrate?.(12);
      } catch {
        // Titreşim desteklenmiyorsa sessizce geç.
      }
      pop();
      onMenu({ x: clientX, y: clientY });
    }, LONG_PRESS_MS);
  }

  function handlePointerMove(event: PointerEvent<HTMLElement>) {
    const t = track.current;
    if (!t || t.id !== event.pointerId) return;
    const dx = event.clientX - t.x;
    const dy = event.clientY - t.y;
    if (!t.swiping) {
      if (exceedsTolerance(dx, dy)) clearPress();
      // Fare ile kaydırma yok: masaüstünde metin seçimi ve tıklama bozulmasın.
      if (t.type === 'mouse' || !isHorizontalSwipe(dx, dy)) return;
      if ((dx < 0 && !allowed.left) || (dx > 0 && !allowed.right)) return;
      t.swiping = true;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Yakalama desteklenmiyorsa hareket yine izlenir.
      }
    }
    t.dx = dx;
    setOffset(swipeOffset(dx, t.width, allowed));
  }

  function handlePointerUp(event: PointerEvent<HTMLElement>) {
    const t = track.current;
    clearPress();
    if (!t || t.id !== event.pointerId) return;
    track.current = null;
    if (!t.swiping) return;
    suppressClick.current = true;
    const decision = swipeDecision(t.dx, t.width, allowed);
    const action = decision === 'left' ? left : decision === 'right' ? right : null;
    setSettling(true);
    if (!action) {
      setOffset(0);
      return;
    }
    setOffset(decision === 'left' ? -t.width : t.width);
    outTimer.current = setTimeout(() => {
      outTimer.current = null;
      action.onTrigger();
      // Not listede kalırsa (ör. işlem başarısız) kart yerine döner.
      setOffset(0);
    }, 170);
  }

  function handleClickCapture(event: MouseEvent<HTMLElement>) {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  }

  function handleContextMenu(event: MouseEvent<HTMLElement>) {
    event.preventDefault();
    if (disabled) return;
    // Android'de basılı tutma ayrıca contextmenu üretir: menü ikinci kez açılmaz.
    if (longPressed.current) return;
    clearPress();
    track.current = null;
    onMenu({ x: event.clientX, y: event.clientY });
  }

  const reveal = offset < 0 ? left : offset > 0 ? right : null;
  return (
    <div
      className="note-swipe"
      data-swipe-active={offset !== 0 ? 'true' : undefined}
      data-pressing={pressing && offset === 0 ? 'true' : undefined}
      data-popped={popped ? 'true' : undefined}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) setPopped(false);
      }}
    >
      {reveal && (
        <div
          className={`note-swipe-bg ${offset < 0 ? 'to-left' : 'to-right'}`}
          data-tone={reveal.tone}
          aria-hidden="true"
        >
          {reveal.icon}
          <span>{reveal.label}</span>
        </div>
      )}
      <article
        className={className}
        data-note-id={noteId}
        style={offset !== 0 || settling ? { transform: `translateX(${offset}px)` } : undefined}
        data-settling={settling ? 'true' : undefined}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={reset}
        onClickCapture={handleClickCapture}
        onContextMenu={handleContextMenu}
        onTransitionEnd={() => setSettling(false)}
      >
        {children}
      </article>
    </div>
  );
}
