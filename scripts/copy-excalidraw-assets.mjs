import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(SCRIPT_DIR, '..');

/**
 * §5.1: Excalidraw font/asset dosyalarını CDN yerine kendi alan adımızdan
 * (`/excalidraw-assets/`) sunmak için build çıktısına kopyalar.
 */
export function copyExcalidrawAssets({
  rootDir = DEFAULT_ROOT,
  sourceFontsDir,
  targetAssetsDir,
} = {}) {
  const pkgProdDir = resolve(
    rootDir,
    'node_modules',
    '@excalidraw',
    'excalidraw',
    'dist',
    'prod',
  );
  const srcFonts = sourceFontsDir ?? resolve(pkgProdDir, 'fonts');
  const destRoot = targetAssetsDir ?? resolve(rootDir, 'dist', 'excalidraw-assets');
  const destFonts = resolve(destRoot, 'fonts');

  if (!existsSync(srcFonts)) {
    throw new Error(
      `Excalidraw font dizini bulunamadı: ${srcFonts}. Önce npm install çalıştırılmalı.`,
    );
  }

  rmSync(destRoot, { recursive: true, force: true });
  mkdirSync(destRoot, { recursive: true });
  cpSync(srcFonts, destFonts, { recursive: true });

  return { srcFonts, destFonts };
}

const isMain =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  const { destFonts } = copyExcalidrawAssets();
  console.log(`[ritim] Excalidraw fontları kopyalandı: ${destFonts}`);
}
