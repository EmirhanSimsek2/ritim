import type { Note } from '../lib/notes.ts';

// src/lib/notes.ts MAX_SVG_CHARS ile aynı sınır.
export const SVG_LIMIT_CHARS = 300_000;

// <img src> olarak gösterilen SVG betik çalıştıramaz; yine de yalnızca <svg> kökü kabul edilir.
export function isValidSvg(svg: string): boolean {
  return (
    svg.length <= SVG_LIMIT_CHARS && /^\s*<svg[\s>]/i.test(svg) && /<\/svg>\s*$/i.test(svg)
  );
}

export function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Eski notlarda kayıtlı çizimler için salt-okunur SVG önizleme veri URI'si. */
export function drawingPreviewSrc(note: Pick<Note, 'drawing'>): string | null {
  const svg = note.drawing?.svg;
  return svg && isValidSvg(svg) ? svgToDataUri(svg) : null;
}
