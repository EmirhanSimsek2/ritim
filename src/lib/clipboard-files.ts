// Panodan dosya (görsel/PDF) yapıştırma — PID'de görsel kabul eden her yer bunu kullanır.
// İki yol var: masaüstünde Ctrl+V (paste olayı) ve telefonda "Panodan yapıştır" düğmesi (navigator.clipboard.read;
// iOS'ta paste olayı yalnızca metin kutusunda tetiklenir, düğme şart).
// Tek bir pencere dinleyicisi, yapıştırmayı en son kaydolan ve görünür olan hedefe verir; açık bir modal varsa
// yalnızca o modalın içindeki hedef alır (ör. Notlar açıkken Hızlı ekle penceresine yapıştırılan görsel nota eklenmez).

export type FileAccept = (mime: string) => boolean;
export const acceptImages: FileAccept = (mime) => mime.startsWith('image/');
export const acceptImagesAndPdf: FileAccept = (mime) => mime.startsWith('image/') || mime === 'application/pdf';

const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
};

/** Ekran görüntüsü gibi adsız (ya da tarayıcının verdiği "image.png") pano dosyasına tarihli ad verir. */
export function namePastedFile(blob: Blob, index = 0, now = Date.now()): File {
  const ext = EXT[blob.type] ?? 'png';
  const stamp = new Date(now).toISOString().slice(0, 19).replace(/[-:T]/g, '');
  return new File([blob], `pano-${stamp}${index > 0 ? `-${index + 1}` : ''}.${ext}`, {
    type: blob.type,
    lastModified: now,
  });
}

function keepOrRename(file: File, index: number): File {
  return !file.name || /^image\.\w+$/i.test(file.name) ? namePastedFile(file, index) : file;
}

type ClipboardDataLike = Pick<DataTransfer, 'files' | 'items' | 'types'>;

/** paste olayındaki uygun dosyalar; `files` boşsa `items` üzerinden okunur (bazı tarayıcılar yalnızca birini doldurur). */
export function filesFromClipboardData(data: ClipboardDataLike | null | undefined, accept: FileAccept): File[] {
  if (!data) return [];
  const direct = Array.from(data.files ?? []).filter((file) => accept(file.type));
  if (direct.length > 0) return direct.map(keepOrRename);
  const out: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== 'file' || !accept(item.type)) continue;
    const file = item.getAsFile();
    if (file) out.push(keepOrRename(file, out.length));
  }
  return out;
}

export type ClipboardReadResult =
  | { ok: true; files: File[] }
  | { ok: false; reason: 'unsupported' | 'denied' | 'empty' };

type ClipboardLike = { read?: () => Promise<{ types: readonly string[]; getType: (type: string) => Promise<Blob> }[]> };

/** "Panodan yapıştır" düğmesi için: tıklama içinde çağrılmalı (iOS "Yapıştır" onayı ister). */
export async function readClipboardFiles(
  accept: FileAccept,
  clipboard: ClipboardLike | undefined = typeof navigator === 'undefined' ? undefined : navigator.clipboard,
  now = Date.now(),
): Promise<ClipboardReadResult> {
  if (!clipboard || typeof clipboard.read !== 'function') return { ok: false, reason: 'unsupported' };
  let items: Awaited<ReturnType<NonNullable<ClipboardLike['read']>>>;
  try {
    items = await clipboard.read();
  } catch {
    return { ok: false, reason: 'denied' };
  }
  const files: File[] = [];
  for (const item of items) {
    const type = item.types.find(accept);
    if (!type) continue;
    try {
      const blob = await item.getType(type);
      files.push(namePastedFile(blob.type ? blob : new Blob([blob], { type }), files.length, now));
    } catch {
      // Okunamayan pano öğesi atlanır.
    }
  }
  return files.length > 0 ? { ok: true, files } : { ok: false, reason: 'empty' };
}

export type PasteTarget = {
  accept: FileAccept;
  /** Hedefin kökü; DOM'da değilse ya da açık modalın dışındaysa yapıştırma almaz. */
  scope: () => Element | null;
  onFiles: (files: File[]) => void;
};

const targets: PasteTarget[] = [];
let installed = false;

function asElement(target: EventTarget | null): Element | null {
  return target && typeof (target as Element).closest === 'function' ? (target as Element) : null;
}

function isEditable(element: Element | null): boolean {
  if (!element) return false;
  if (element.tagName === 'TEXTAREA') return true;
  if (element.tagName === 'INPUT')
    return !['checkbox', 'radio', 'button', 'file'].includes((element as HTMLInputElement).type);
  return !!element.closest('[contenteditable="true"], [contenteditable=""]');
}

export function handlePasteEvent(event: Pick<ClipboardEvent, 'target' | 'clipboardData' | 'preventDefault' | 'stopPropagation'>): boolean {
  const origin = asElement(event.target);
  // Excalidraw kendi görsel yapıştırmasını yönetir.
  if (origin?.closest('.excalidraw')) return false;
  const data = event.clipboardData;
  // Metin kutusuna metin yapıştırılıyorsa (Word'den kopyalanan metin + görsel gibi) metin kazanır.
  if (isEditable(origin) && data?.types?.includes('text/plain')) return false;
  const modals = typeof document === 'undefined' ? [] : Array.from(document.querySelectorAll('[aria-modal="true"]'));
  const topModal = modals[modals.length - 1] ?? null;
  for (let i = targets.length - 1; i >= 0; i--) {
    const target = targets[i];
    const scope = target.scope();
    if (!scope || !scope.isConnected) continue;
    if (topModal && !topModal.contains(scope)) continue;
    const files = filesFromClipboardData(data, target.accept);
    if (files.length === 0) return false;
    event.preventDefault();
    event.stopPropagation();
    target.onFiles(files);
    return true;
  }
  return false;
}

export function registerPasteTarget(target: PasteTarget): () => void {
  targets.push(target);
  if (!installed && typeof window !== 'undefined') {
    // Yakalama aşamasında dinlenir: TipTap gibi editörler görseli yutmadan önce ek olarak alınır.
    window.addEventListener('paste', (event) => void handlePasteEvent(event), true);
    installed = true;
  }
  return () => {
    const index = targets.indexOf(target);
    if (index >= 0) targets.splice(index, 1);
  };
}
