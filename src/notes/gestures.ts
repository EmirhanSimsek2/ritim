// Not kartı dokunma hareketleri (telefon): basılı tutma → seçenekler, yana kaydırma → hızlı işlem.
// Saf mantık burada; bileşen (SwipeNoteCard) yalnızca işaretçi olaylarını bu fonksiyonlara iletir.

export const LONG_PRESS_MS = 450;
// Parmak bu kadar oynarsa basılı tutma iptal olur (kaydırma ya da sayfa kaydırması başlamıştır).
export const MOVE_TOLERANCE_PX = 10;
// Yatay hareket bu eşiği geçip dikeyden baskınsa kart kaymaya başlar.
export const SWIPE_START_PX = 14;
// Bırakınca işlemin çalışması için gereken mesafe: kart genişliğinin %35'i, en az 90 px, en çok 160 px.
export function swipeThreshold(width: number): number {
  return Math.min(160, Math.max(90, Math.round(width * 0.35)));
}

export type SwipeDirection = 'left' | 'right';

export function isHorizontalSwipe(dx: number, dy: number): boolean {
  return Math.abs(dx) >= SWIPE_START_PX && Math.abs(dx) > Math.abs(dy) * 1.4;
}

export function exceedsTolerance(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) > MOVE_TOLERANCE_PX;
}

/** Kartın görünen kayması: izin verilmeyen yöne gidilmez, eşikten sonra direnç uygulanır. */
export function swipeOffset(
  dx: number,
  width: number,
  allowed: { left: boolean; right: boolean },
): number {
  if ((dx < 0 && !allowed.left) || (dx > 0 && !allowed.right)) return 0;
  const limit = swipeThreshold(width);
  const abs = Math.abs(dx);
  const eased = abs <= limit ? abs : limit + (abs - limit) * 0.35;
  return Math.sign(dx) * Math.min(eased, width);
}

/** Bırakıldığında hangi işlem çalışmalı? */
export function swipeDecision(
  dx: number,
  width: number,
  allowed: { left: boolean; right: boolean },
): SwipeDirection | null {
  if (Math.abs(dx) < swipeThreshold(width)) return null;
  if (dx < 0) return allowed.left ? 'left' : null;
  return allowed.right ? 'right' : null;
}
