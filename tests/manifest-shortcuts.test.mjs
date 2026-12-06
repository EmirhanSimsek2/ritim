import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import {
  SHORTCUT_ICONS,
  SHORTCUT_ICON_SIZE,
  renderShortcutIconPng,
  shortcutIconsPlugin,
  writeShortcutIcons,
} from '../scripts/shortcut-icons.mjs';
import { serviceWorkerPlugin } from '../scripts/sw-plugin.mjs';
import {
  PENDING_QUICK_CAPTURE_KEY,
  QUICK_CAPTURE_LABELS,
  clearPendingQuickCapture,
  parseQuickCaptureParam,
  preserveQuickCaptureOnAuth,
  readPendingQuickCapture,
  resolveQuickCaptureIntent,
  savePendingQuickCapture,
} from '../src/lib/quick-capture.ts';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function parsePngChunks(buffer) {
  assert.ok(buffer.subarray(0, 8).equals(PNG_MAGIC), 'Geçerli PNG imzası olmalı');
  const chunks = [];
  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    chunks.push({ type, data });
    offset += 12 + length;
  }
  return chunks;
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

test('manifest.webmanifest §7.4 kısayollarını (Hızlı not / Sesli not / Çizim) ve 96×96 ikonları tanımlar', () => {
  const raw = readFileSync(join(PUBLIC_DIR, 'manifest.webmanifest'), 'utf8');
  const manifest = JSON.parse(raw);
  assert.equal(manifest.name, 'PID · Kişisel takip');
  assert.equal(manifest.short_name, 'PID');

  assert.ok(Array.isArray(manifest.shortcuts), 'shortcuts dizisi tanımlı olmalı');
  assert.equal(manifest.shortcuts.length, 3);

  const expected = [
    { name: 'Kıvılcım', url: '/?hizli=not', mode: 'note', iconPath: '/shortcut-note-96.png' },
    { name: 'Sesli not', url: '/?hizli=ses', mode: 'voice', iconPath: '/shortcut-voice-96.png' },
    { name: 'Çizim', url: '/?hizli=cizim', mode: 'drawing', iconPath: '/shortcut-drawing-96.png' },
  ];

  manifest.shortcuts.forEach((shortcut, idx) => {
    const exp = expected[idx];
    assert.equal(shortcut.name, exp.name);
    assert.equal(shortcut.url, exp.url);
    assert.equal(parseQuickCaptureParam(new URL(shortcut.url, 'https://ritim.example').search), exp.mode);
    assert.ok(Array.isArray(shortcut.icons) && shortcut.icons.length >= 1, `${exp.name} ikonu tanımlı olmalı`);

    const icon96 = shortcut.icons.find((item) => item.sizes === '96x96');
    assert.ok(icon96, `${exp.name} için 96x96 ikon bulunmalı`);
    assert.equal(icon96.type, 'image/png');
    assert.equal(new URL(icon96.src, 'https://ritim.example').pathname, exp.iconPath);
  });

  // Kaynak SVG dosyaları public/ içinde mevcut ve 96×96 viewBox'a sahip olmalı.
  for (const icon of SHORTCUT_ICONS) {
    const svgPath = join(PUBLIC_DIR, icon.svg);
    assert.equal(existsSync(svgPath), true, `${icon.svg} bulunamadı`);
    const svg = readFileSync(svgPath, 'utf8');
    assert.match(svg, /viewBox="0 0 96 96"/);
  }
});

test('renderShortcutIconPng: her kısayol için geçerli 96×96 RGBA PNG üretir', () => {
  for (const icon of SHORTCUT_ICONS) {
    const png = renderShortcutIconPng(icon.kind, SHORTCUT_ICON_SIZE);
    const chunks = parsePngChunks(png);
    const ihdr = chunks.find((c) => c.type === 'IHDR');
    const idat = chunks.filter((c) => c.type === 'IDAT');
    const iend = chunks.at(-1);

    assert.ok(ihdr, `${icon.name} IHDR parçası içermeli`);
    assert.equal(ihdr.data.readUInt32BE(0), 96);
    assert.equal(ihdr.data.readUInt32BE(4), 96);
    assert.equal(ihdr.data[8], 8, 'bit derinliği 8 olmalı');
    assert.equal(ihdr.data[9], 6, 'renk türü RGBA (6) olmalı');
    assert.equal(iend?.type, 'IEND');
    assert.ok(idat.length > 0, 'IDAT verisi olmalı');

    const raw = inflateSync(Buffer.concat(idat.map((c) => c.data)));
    assert.equal(raw.length, 96 * (1 + 96 * 4));

    // Hem koyu zemin (#212121) hem açık ikon (#f1f1f1) pikselleri bulunmalı (boş/tek renk değil).
    let darkPixels = 0;
    let lightPixels = 0;
    for (let y = 0; y < 96; y++) {
      const rowStart = y * (1 + 96 * 4) + 1;
      for (let x = 0; x < 96; x++) {
        const r = raw[rowStart + x * 4];
        const a = raw[rowStart + x * 4 + 3];
        assert.equal(a, 255);
        if (r === 0x21) darkPixels++;
        if (r >= 0xd0) lightPixels++;
      }
    }
    assert.ok(darkPixels > 4000, `${icon.name} zemin pikselleri beklenenden az`);
    assert.ok(lightPixels > 200, `${icon.name} ikon pikselleri beklenenden az`);
  }
});

test('shortcutIconsPlugin: build sırasında dist/ içine 96×96 PNG yazar, SW önbelleğine girer, SSR/serve\'de yazmaz', () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'ritim-shortcut-icons-'));
  try {
    const publicDir = join(tmpRoot, 'public');
    const distDir = join(tmpRoot, 'dist');
    mkdirSync(publicDir, { recursive: true });
    mkdirSync(distDir, { recursive: true });
    writeFileSync(join(publicDir, 'sw.js'), readFileSync(join(PUBLIC_DIR, 'sw.js'), 'utf8'));
    writeFileSync(join(distDir, 'index.html'), '<html></html>');
    writeFileSync(join(distDir, 'manifest.webmanifest'), readFileSync(join(PUBLIC_DIR, 'manifest.webmanifest'), 'utf8'));

    const iconPlugin = shortcutIconsPlugin();
    iconPlugin.configResolved({ command: 'build', root: tmpRoot, build: { outDir: 'dist', ssr: false } });
    iconPlugin.writeBundle();

    for (const icon of SHORTCUT_ICONS) {
      const pngPath = join(distDir, icon.name);
      assert.equal(existsSync(pngPath), true, `${icon.name} dist/ içine yazılmalı`);
      const chunks = parsePngChunks(readFileSync(pngPath));
      assert.equal(chunks[0].data.readUInt32BE(0), 96);
    }

    // serviceWorkerPlugin closeBundle çalıştığında kısayol PNG'leri precache listesine girer.
    const swPlugin = serviceWorkerPlugin();
    swPlugin.configResolved({ command: 'build', root: tmpRoot, build: { outDir: 'dist', ssr: false } });
    swPlugin.closeBundle();

    const swCode = readFileSync(join(distDir, 'sw.js'), 'utf8');
    const assetsMatch = swCode.match(/const PRECACHE_ASSETS = (\[[\s\S]*?\]);/);
    assert.ok(assetsMatch);
    const assets = JSON.parse(assetsMatch[1]);
    assert.ok(assets.includes('/shortcut-note-96.png'));
    assert.ok(assets.includes('/shortcut-voice-96.png'));
    assert.ok(assets.includes('/shortcut-drawing-96.png'));

    // Dev sunucu middleware'i sorgu dizeli PNG isteğine image/png döner, bilinmeyen yolu next()'e bırakır.
    let middleware = null;
    iconPlugin.configureServer({ middlewares: { use(fn) { middleware = fn; } } });
    assert.equal(typeof middleware, 'function');

    const headers = {};
    let body = null;
    let statusCode = 0;
    let nextCalled = false;
    middleware(
      { url: '/shortcut-voice-96.png?v=obsidian-1' },
      {
        set statusCode(v) { statusCode = v; },
        get statusCode() { return statusCode; },
        setHeader(k, v) { headers[k.toLowerCase()] = v; },
        end(buf) { body = buf; },
      },
      () => { nextCalled = true; },
    );
    assert.equal(nextCalled, false);
    assert.equal(statusCode, 200);
    assert.equal(headers['content-type'], 'image/png');
    assert.ok(Buffer.isBuffer(body) && body.subarray(0, 8).equals(PNG_MAGIC));

    middleware({ url: '/index.html' }, {}, () => { nextCalled = true; });
    assert.equal(nextCalled, true);

    // SSR build ve serve modlarında dosya yazmaz.
    const ssrOut = join(tmpRoot, 'ssr-out');
    const ssrPlugin = shortcutIconsPlugin();
    ssrPlugin.configResolved({ command: 'build', root: tmpRoot, build: { outDir: 'ssr-out', ssr: true } });
    ssrPlugin.writeBundle();
    assert.equal(existsSync(ssrOut), false);

    // overwrite=false mevcut özel PNG dosyasının üzerine yazmaz.
    const customDir = join(tmpRoot, 'custom');
    mkdirSync(customDir, { recursive: true });
    writeFileSync(join(customDir, 'shortcut-note-96.png'), 'CUSTOM');
    writeShortcutIcons(customDir, { overwrite: false });
    assert.equal(readFileSync(join(customDir, 'shortcut-note-96.png'), 'utf8'), 'CUSTOM');
    assert.equal(existsSync(join(customDir, 'shortcut-voice-96.png')), true);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('?hizli= giriş ekranında sekme oturumunda korunur, geçersiz/temizlenmiş durumlarda güvenli davranır', () => {
  const storage = createMemoryStorage();

  // Giriş öncesi URL'deki ?hizli=not sekme oturumuna kaydedilir.
  assert.equal(preserveQuickCaptureOnAuth('?hizli=not', storage), 'note');
  assert.equal(storage.getItem(PENDING_QUICK_CAPTURE_KEY), 'note');
  assert.equal(QUICK_CAPTURE_LABELS.note, 'Kıvılcım');
  assert.equal(QUICK_CAPTURE_LABELS.voice, 'Sesli not');
  assert.equal(QUICK_CAPTURE_LABELS.drawing, 'Çizim');

  // Yönlendirme veya yenileme sırasında sorgu kaybolsa bile bekleyen niyet okunur.
  assert.equal(resolveQuickCaptureIntent('', storage), 'note');
  assert.equal(preserveQuickCaptureOnAuth('', storage), 'note');

  // Yeni bir ?hizli= parametresi önceki saklı değeri ezer.
  assert.equal(preserveQuickCaptureOnAuth('?hizli=cizim', storage), 'drawing');
  assert.equal(readPendingQuickCapture(storage), 'drawing');

  // Geçersiz ?hizli= değeri eski bekleyen niyeti açmaz ve temizler.
  assert.equal(preserveQuickCaptureOnAuth('?hizli=gecersiz', storage), null);
  assert.equal(readPendingQuickCapture(storage), null);

  // Tüketildikten sonra temizlenir.
  savePendingQuickCapture('voice', storage);
  assert.equal(readPendingQuickCapture(storage), 'voice');
  clearPendingQuickCapture(storage);
  assert.equal(readPendingQuickCapture(storage), null);
  assert.equal(resolveQuickCaptureIntent('', storage), null);

  // Depolama hata fırlatsa bile (özel mod vb.) istisna atmaz, URL parametresi çalışır.
  const brokenStorage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); },
    removeItem() { throw new Error('SecurityError'); },
  };
  assert.equal(preserveQuickCaptureOnAuth('?hizli=ses', brokenStorage), 'voice');
  assert.equal(readPendingQuickCapture(brokenStorage), null);
  assert.doesNotThrow(() => clearPendingQuickCapture(brokenStorage));
});
