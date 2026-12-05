// §7.4: Manifest kısayolları için 96×96 PNG ikon üretici ve bağımlılıksız Vite eklentisi.
// Ek paket (sharp vb.) gerektirmeden Node yerleşik `node:zlib` ile deterministik RGBA PNG üretir;
// `vite build` sırasında `dist/` içine yazılır (`serviceWorkerPlugin` closeBundle'da otomatik önbelleğe alır).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';

export const SHORTCUT_ICON_SIZE = 96;

export const SHORTCUT_ICONS = [
  {
    kind: 'note',
    name: 'shortcut-note-96.png',
    svg: 'shortcut-note.svg',
    size: SHORTCUT_ICON_SIZE,
  },
  {
    kind: 'voice',
    name: 'shortcut-voice-96.png',
    svg: 'shortcut-voice.svg',
    size: SHORTCUT_ICON_SIZE,
  },
  {
    kind: 'drawing',
    name: 'shortcut-drawing-96.png',
    svg: 'shortcut-drawing.svg',
    size: SHORTCUT_ICON_SIZE,
  },
];

// Mevcut `icon-192.png` / `favicon.svg` obsidian paletiyle uyumlu zemin ve ikon rengi.
const BG_RGB = [0x21, 0x21, 0x21];
const FG_RGB = [0xf1, 0xf1, 0xf1];
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SUPERSAMPLE = 4;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const lenBytes = Buffer.alloc(4);
  lenBytes.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBytes = Buffer.alloc(4);
  crcBytes.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBytes, typeBytes, data, crcBytes]);
}

function distSegment(x, y, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  const t =
    lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / lenSq));
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

function sdRoundedRect(x, y, cx, cy, halfW, halfH, radius) {
  const qx = Math.abs(x - cx) - (halfW - radius);
  const qy = Math.abs(y - cy) - (halfH - radius);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

function isGlyphPixel(kind, x, y) {
  if (kind === 'note') {
    if (Math.abs(sdRoundedRect(x, y, 48, 48, 20, 25, 6)) <= 2.3) return true;
    if (distSegment(x, y, 37, 38, 59, 38) <= 2.2) return true;
    if (distSegment(x, y, 37, 48, 59, 48) <= 2.2) return true;
    if (distSegment(x, y, 37, 58, 51, 58) <= 2.2) return true;
    return false;
  }

  if (kind === 'voice') {
    // Mikrofon kapsülü (dolu)
    if (distSegment(x, y, 48, 29, 48, 44) <= 7.5) return true;
    // Alt yay (U şekli) + yuvarlak uçlar
    if (y >= 44 && Math.abs(Math.hypot(x - 48, y - 44) - 14.5) <= 2.3) return true;
    if (Math.hypot(x - 33.5, y - 44) <= 2.3 || Math.hypot(x - 62.5, y - 44) <= 2.3) return true;
    // Gövde ve taban çizgisi
    if (distSegment(x, y, 48, 58.5, 48, 70) <= 2.3) return true;
    if (distSegment(x, y, 37, 70, 59, 70) <= 2.3) return true;
    return false;
  }

  if (kind === 'drawing') {
    // Çapraz kalem gövdesi + uç + alt çizim çizgisi
    if (distSegment(x, y, 30.2, 56.2, 59.2, 27.2) <= 2.2) return true;
    if (distSegment(x, y, 39.8, 65.8, 68.8, 36.8) <= 2.2) return true;
    if (distSegment(x, y, 59.2, 27.2, 68.8, 36.8) <= 2.2) return true;
    if (distSegment(x, y, 52.5, 33.9, 62.1, 43.5) <= 2.1) return true;
    if (distSegment(x, y, 30.2, 56.2, 26, 70) <= 2.2) return true;
    if (distSegment(x, y, 39.8, 65.8, 26, 70) <= 2.2) return true;
    if (distSegment(x, y, 44, 70, 69, 70) <= 2.2) return true;
    return false;
  }

  throw new Error(`Bilinmeyen kısayol ikonu türü: ${kind}`);
}

/**
 * Verilen kısayol türü için 4×4 süper örneklemeli (yumuşatılmış) RGBA PNG tamponu üretir.
 */
export function renderShortcutIconPng(kind, size = SHORTCUT_ICON_SIZE) {
  if (!Number.isSafeInteger(size) || size < 16 || size > 512) {
    throw new Error(`Geçersiz ikon boyutu: ${size}`);
  }

  const rowStride = 1 + size * 4;
  const raw = Buffer.alloc(size * rowStride);
  const scale = 96 / size;
  const samples = SUPERSAMPLE * SUPERSAMPLE;

  for (let py = 0; py < size; py++) {
    const rowOffset = py * rowStride;
    raw[rowOffset] = 0; // Filter type: None
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        const y = (py + (sy + 0.5) / SUPERSAMPLE) * scale;
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const x = (px + (sx + 0.5) / SUPERSAMPLE) * scale;
          if (isGlyphPixel(kind, x, y)) hits++;
        }
      }
      const alpha = hits / samples;
      const idx = rowOffset + 1 + px * 4;
      raw[idx] = Math.round(BG_RGB[0] + (FG_RGB[0] - BG_RGB[0]) * alpha);
      raw[idx + 1] = Math.round(BG_RGB[1] + (FG_RGB[1] - BG_RGB[1]) * alpha);
      raw[idx + 2] = Math.round(BG_RGB[2] + (FG_RGB[2] - BG_RGB[2]) * alpha);
      raw[idx + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // Bit depth: 8
  ihdr[9] = 6; // Color type: RGBA
  ihdr[10] = 0; // Compression: deflate
  ihdr[11] = 0; // Filter: adaptive
  ihdr[12] = 0; // Interlace: none

  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Tüm kısayol 96×96 PNG ikonlarını hedef dizine yazar.
 * `overwrite: false` iken hedef dosya (ör. `public/` üzerinden kopyalanan) zaten varsa üzerine yazmaz.
 */
export function writeShortcutIcons(outDir, { overwrite = false } = {}) {
  const dir = resolve(outDir);
  mkdirSync(dir, { recursive: true });
  const written = [];
  for (const icon of SHORTCUT_ICONS) {
    const targetPath = join(dir, icon.name);
    if (!overwrite && existsSync(targetPath)) continue;
    writeFileSync(targetPath, renderShortcutIconPng(icon.kind, icon.size));
    written.push(targetPath);
  }
  return written;
}

/**
 * Vite eklentisi:
 * - `vite build` (SSR hariç) `writeBundle` aşamasında (SW eklentisinin `closeBundle`'ından önce)
 *   `dist/shortcut-*-96.png` dosyalarını üretir.
 * - `vite dev` sırasında aynı yolları bellekten `image/png` olarak sunar.
 */
export function shortcutIconsPlugin() {
  let active = false;
  let rootDir = process.cwd();
  let outDir = 'dist';
  let cache = null;

  function getCachedMap() {
    if (!cache) {
      cache = new Map(
        SHORTCUT_ICONS.map((icon) => ['/' + icon.name, renderShortcutIconPng(icon.kind, icon.size)]),
      );
    }
    return cache;
  }

  return {
    name: 'ritim-shortcut-icons',
    configResolved(config) {
      active = config.command === 'build' && !config.build?.ssr;
      rootDir = config.root || process.cwd();
      outDir = config.build?.outDir || 'dist';
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url || '').split('?')[0];
        const png = getCachedMap().get(pathname);
        if (!png) {
          next();
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.end(png);
      });
    },
    writeBundle() {
      if (!active) return;
      writeShortcutIcons(resolve(rootDir, outDir), { overwrite: false });
    },
  };
}

const isMain =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  const outIdx = process.argv.indexOf('--out');
  const outArg = outIdx !== -1 ? process.argv[outIdx + 1] : undefined;
  const targetDir = outArg
    ? resolve(outArg)
    : fileURLToPath(new URL('../public/', import.meta.url));
  const files = writeShortcutIcons(targetDir, { overwrite: true });
  for (const file of files) {
    console.log(`[ritim] Kısayol ikonu üretildi: ${file}`);
  }
}
