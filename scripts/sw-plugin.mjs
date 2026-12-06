// §7.1: Build sonunda (closeBundle) dist/ içindeki uygulama kabuğu varlıklarını tarayıp
// içerik hash'iyle dist/sw.js dosyasını üreten bağımlılıksız Vite eklentisi.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';

export const SW_CACHE_PLACEHOLDER = '__RITIM_SW_CACHE__';
export const SW_ASSETS_PLACEHOLDER = '/*__RITIM_SW_ASSETS__*/ []';
export const SW_CACHE_PREFIX = 'ritim-shell-';

const PRECACHE_EXTENSIONS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.webmanifest',
]);

const EXCLUDED_FILES = new Set(['/sw.js', '/_headers', '/_redirects', '/_routes.json']);
const EXCLUDED_PREFIXES = ['/api/', '/excalidraw-assets/'];

function toPosixUrl(relPath) {
  return '/' + relPath.split('\\').join('/');
}

function shouldPrecache(urlPath) {
  if (EXCLUDED_FILES.has(urlPath)) return false;
  if (urlPath === '/api' || EXCLUDED_PREFIXES.some((prefix) => urlPath.startsWith(prefix))) {
    return false;
  }
  const segments = urlPath.split('/').filter(Boolean);
  if (segments.some((seg) => seg.startsWith('.'))) return false;
  return PRECACHE_EXTENSIONS.has(extname(urlPath).toLowerCase());
}

const HEAVY_LAZY_ENTRY_RE = /(?:^|[/\\])DrawingEditor(?:\.[tj]sx?|-[^/\\]+\.(?:js|css))$/i;

/**
 * Vite bundle grafiğinden yalnızca DrawingEditor (Excalidraw/Mermaid/KaTeX/yabancı dil paketleri)
 * üzerinden erişilen ağır tembel parça ve CSS yollarını toplar. Bu dosyalar precache dışı kalır,
 * kullanıcı Çizim açtığında isteğe bağlı (runtime) olarak indirilir ve önbelleklenir.
 */
export function collectHeavyLazyPaths(bundle) {
  const excluded = new Set();
  if (!bundle || typeof bundle !== 'object') return excluded;

  const chunks = new Map();
  for (const [fileName, item] of Object.entries(bundle)) {
    if (item && item.type === 'chunk') chunks.set(fileName, item);
  }
  const isHeavyRoot = (fileName, chunk) =>
    HEAVY_LAZY_ENTRY_RE.test(fileName) ||
    (typeof chunk?.facadeModuleId === 'string' && HEAVY_LAZY_ENTRY_RE.test(chunk.facadeModuleId));

  const reachableCore = new Set();
  const queue = [];
  for (const [fileName, chunk] of chunks.entries()) {
    if (chunk.isEntry && !isHeavyRoot(fileName, chunk)) {
      reachableCore.add(fileName);
      queue.push(fileName);
    }
  }
  if (queue.length === 0) return excluded;

  const coreCss = new Set();
  while (queue.length > 0) {
    const fileName = queue.shift();
    const chunk = chunks.get(fileName);
    if (!chunk) continue;
    for (const css of chunk.viteMetadata?.importedCss ?? []) coreCss.add(css);
    for (const dep of [...(chunk.imports ?? []), ...(chunk.dynamicImports ?? [])]) {
      if (reachableCore.has(dep)) continue;
      const depChunk = chunks.get(dep);
      if (depChunk && isHeavyRoot(dep, depChunk)) continue;
      reachableCore.add(dep);
      queue.push(dep);
    }
  }

  for (const [fileName, chunk] of chunks.entries()) {
    if (!reachableCore.has(fileName)) {
      excluded.add(toPosixUrl(fileName));
      for (const css of chunk.viteMetadata?.importedCss ?? []) {
        if (!coreCss.has(css)) excluded.add(toPosixUrl(css));
      }
    }
  }
  for (const [fileName, item] of Object.entries(bundle)) {
    if (item && item.type === 'asset' && HEAVY_LAZY_ENTRY_RE.test(fileName) && !coreCss.has(fileName)) {
      excluded.add(toPosixUrl(fileName));
    }
  }
  return excluded;
}

/**
 * Verilen derleme dizinindeki (`dist/`) önbelleklenecek statik varlık yollarını
 * deterministik (alfabetik) sırada toplar.
 */
export function collectPrecacheAssets(outDir, { exclude = null } = {}) {
  const root = resolve(outDir);
  if (!existsSync(root)) return [];

  const found = [];
  function walk(dir) {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const urlPath = toPosixUrl(relative(root, fullPath));
        if (shouldPrecache(urlPath) && !exclude?.has(urlPath)) found.push(urlPath);
      }
    }
  }
  walk(root);
  return found.sort();
}

/**
 * Önbellek adı için varlık yolları, dosya içerikleri ve SW şablonundan deterministik
 * SHA-256 içerik özeti (12 hex karakter) üretir.
 */
export function computeBuildHash(outDir, assets, templateSource = '') {
  const root = resolve(outDir);
  const hash = createHash('sha256');
  hash.update(templateSource);
  hash.update('\0');
  for (const asset of assets) {
    const filePath = join(root, asset.replace(/^\/+/, ''));
    hash.update(asset);
    hash.update('\0');
    hash.update(readFileSync(filePath));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}

/**
 * Şablondaki yer tutucuları önbellek adı ve varlık listesiyle değiştirir.
 */
export function buildServiceWorkerSource(templateSource, cacheName, assets) {
  if (!templateSource.includes(SW_CACHE_PLACEHOLDER)) {
    throw new Error(`Service Worker şablonunda ${SW_CACHE_PLACEHOLDER} yer tutucusu bulunamadı.`);
  }
  if (!templateSource.includes(SW_ASSETS_PLACEHOLDER)) {
    throw new Error(`Service Worker şablonunda ${SW_ASSETS_PLACEHOLDER} yer tutucusu bulunamadı.`);
  }
  return templateSource
    .replace(SW_CACHE_PLACEHOLDER, () => cacheName)
    .replace(SW_ASSETS_PLACEHOLDER, () => JSON.stringify(assets, null, 2));
}

/**
 * Verilen `outDir` için `sw.js` dosyasını üretir ve yazar.
 */
export function generateServiceWorker({
  outDir,
  templatePath,
  outFile = 'sw.js',
  exclude = null,
}) {
  const resolvedOutDir = resolve(outDir);
  const resolvedTemplate = resolve(templatePath);
  const templateSource = readFileSync(resolvedTemplate, 'utf8');
  const assets = collectPrecacheAssets(resolvedOutDir, { exclude });
  const buildHash = computeBuildHash(resolvedOutDir, assets, templateSource);
  const cacheName = `${SW_CACHE_PREFIX}${buildHash}`;
  const outputSource = buildServiceWorkerSource(templateSource, cacheName, assets);
  const targetPath = join(resolvedOutDir, outFile);
  writeFileSync(targetPath, outputSource, 'utf8');
  return { targetPath, cacheName, assets, buildHash };
}

/**
 * Vite eklentisi: yalnızca istemci üretim build'inde (`command === 'build'` ve `!ssr`)
 * `closeBundle` aşamasında `dist/sw.js` dosyasını gerçek asset listesiyle üretir.
 */
export function serviceWorkerPlugin(options = {}) {
  let active = false;
  let rootDir = process.cwd();
  let outDir = 'dist';
  let excludedPaths = new Set();

  return {
    name: 'ritim-service-worker',
    configResolved(config) {
      active = config.command === 'build' && !config.build?.ssr;
      rootDir = config.root || process.cwd();
      outDir = config.build?.outDir || 'dist';
      excludedPaths = new Set();
    },
    generateBundle(_options, bundle) {
      if (!active) return;
      excludedPaths = collectHeavyLazyPaths(bundle);
    },
    closeBundle() {
      if (!active) return;
      const resolvedOutDir = resolve(rootDir, outDir);
      const templatePath = options.templatePath
        ? resolve(rootDir, options.templatePath)
        : resolve(rootDir, 'public', 'sw.js');
      if (!existsSync(templatePath)) {
        throw new Error(`Service Worker şablonu bulunamadı: ${templatePath}`);
      }
      generateServiceWorker({
        outDir: resolvedOutDir,
        templatePath,
        outFile: options.outFile || 'sw.js',
        exclude: excludedPaths,
      });
    },
  };
}
