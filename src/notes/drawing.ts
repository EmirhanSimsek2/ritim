import type { Note } from '../lib/notes.ts';

// worker/notes.ts MAX_SCENE_BYTES ve src/lib/notes.ts MAX_SVG_CHARS ile aynı sınırlar.
export const SCENE_LIMIT_BYTES = 1_500_000;
export const SVG_LIMIT_CHARS = 300_000;
export const EXCALIDRAW_ASSET_PATH = '/excalidraw-assets/';

export type DrawingScene = Record<string, unknown>;

export function sceneBytes(scene: unknown): number {
  return new TextEncoder().encode(JSON.stringify(scene ?? null)).length;
}

export function sceneExceedsLimit(scene: unknown): boolean {
  return sceneBytes(scene) > SCENE_LIMIT_BYTES;
}

// <img src> olarak gösterilen SVG betik çalıştıramaz; yine de yalnızca <svg> kökü kabul edilir.
export function isValidSvg(svg: string): boolean {
  return (
    svg.length <= SVG_LIMIT_CHARS && /^\s*<svg[\s>]/i.test(svg) && /<\/svg>\s*$/i.test(svg)
  );
}

export function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function drawingPreviewSrc(note: Pick<Note, 'drawing'>): string | null {
  const svg = note.drawing?.svg;
  return svg && isValidSvg(svg) ? svgToDataUri(svg) : null;
}

export function isSceneObject(value: unknown): value is DrawingScene {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Excalidraw sahnesi (kalıcı alanlar) — silinmiş öğeler ve geçici appState atılır.
export function buildScene(
  elements: readonly { isDeleted?: boolean }[],
  backgroundColor: string | undefined,
  files: Record<string, unknown>,
): DrawingScene {
  const live = elements.filter((element) => !element.isDeleted);
  const usedFileIds = new Set(
    live.map((element) => (element as { fileId?: string }).fileId).filter(Boolean),
  );
  const keptFiles: Record<string, unknown> = {};
  for (const [key, file] of Object.entries(files)) if (usedFileIds.has(key)) keptFiles[key] = file;
  return {
    type: 'excalidraw',
    version: 2,
    source: 'ritim',
    elements: live,
    appState: { viewBackgroundColor: backgroundColor ?? '#ffffff' },
    files: keptFiles,
  };
}

export type DrawingSaveCheck =
  | { ok: true }
  | { ok: false; error: string };

export const DRAWING_TEXT = {
  sceneTooLarge:
    'Çizim 1,5 MB sınırını aşıyor (gömülü görseller olabilir). Görselleri çizime gömmek yerine nota Ek olarak ekle.',
  svgTooLarge: 'Çizim önizlemesi çok büyük. Çizimi sadeleştirip yeniden dene.',
  empty: 'Kaydedilecek bir çizim yok.',
};

export function checkDrawingSave(scene: DrawingScene, svg: string): DrawingSaveCheck {
  if ((scene.elements as unknown[] | undefined)?.length === 0) {
    return { ok: false, error: DRAWING_TEXT.empty };
  }
  // Sunucu 1,5 MB üstünü 413 ile reddeder; kullanıcı kaydetmeden önce uyarılır.
  if (sceneExceedsLimit(scene)) return { ok: false, error: DRAWING_TEXT.sceneTooLarge };
  if (!isValidSvg(svg)) return { ok: false, error: DRAWING_TEXT.svgTooLarge };
  return { ok: true };
}

// Hızlı çizim: gelen kutusuna düşen, başlığı tarihli yeni not.
export function drawingNoteFields(
  svg: string,
  now: number,
  locale = 'tr-TR',
  prefix = 'Çizim',
): Pick<Note, 'drawing' | 'title' | 'inbox'> {
  const date = new Date(now).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  return { drawing: { updatedAt: now, svg }, title: `${prefix} · ${date}`, inbox: true };
}
