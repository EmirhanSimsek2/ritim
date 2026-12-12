// §10 Faz B: Masaüstü Hızlı Not yardımcısını derler ve öz-testini çalıştırır.
// `npm run build`'e bağlı değildir (CI'da gcc yok). Gerekenler: MSYS2 UCRT64 gcc
//   (PATH'te `gcc`, ya da C:\msys64\ucrt64\bin\gcc.exe, ya da RITIM_GCC ortam değişkeni).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generate } from './gen-desktop-palette.mjs';
import { renderShortcutIconPng } from './shortcut-icons.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const src = join(root, 'desktop', 'quick-note');
const outDir = join(src, 'build');
const exe = join(outDir, 'ritim-quick-note.exe');

if (process.platform !== 'win32') {
  console.error('Masaüstü yardımcısı yalnızca Windows\'ta derlenir.');
  process.exit(1);
}

// Renkler src/palettes.css'ten üretilir (tek doğruluk kaynağı).
const header = join(src, 'palette.gen.h');
const next = generate(join(root, 'src', 'palettes.css'));
const current = existsSync(header) ? readFileSync(header, 'utf8').replace(/\r\n/g, '\n') : '';
if (current !== next) {
  writeFileSync(header, next);
  console.log('palette.gen.h güncellendi.');
}

function findGcc() {
  if (process.env.RITIM_GCC) return process.env.RITIM_GCC;
  const probe = spawnSync('where', ['gcc'], { encoding: 'utf8' });
  if (probe.status === 0) return probe.stdout.split(/\r?\n/)[0].trim();
  const msys = 'C:\\msys64\\ucrt64\\bin\\gcc.exe';
  if (existsSync(msys)) return msys;
  return null;
}

const gcc = findGcc();
if (!gcc) {
  console.error('gcc bulunamadı. MSYS2 kur (https://www.msys2.org) ve `pacman -S mingw-w64-ucrt-x86_64-gcc` çalıştır,');
  console.error('ya da RITIM_GCC ortam değişkenine gcc.exe yolunu yaz.');
  process.exit(1);
}

// Sürüm: package.json + git kısa özeti (değişiklik varsa "-dirty"); tepsi menüsünde ve --version'da görünür.
function versionString() {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const rev = git(['rev-parse', '--short', 'HEAD']);
  if (rev.status !== 0) return pkg.version;
  const dirty = (git(['status', '--porcelain']).stdout ?? '').trim() !== '';
  return `${pkg.version}+${rev.stdout.trim()}${dirty ? '-dirty' : ''}`;
}
export const version = versionString();

mkdirSync(outDir, { recursive: true });
const env = { ...process.env, PATH: `${dirname(gcc)};${process.env.PATH ?? ''}` };

/** Multi-size ICO (PNG entries, Vista+): Explorer, the taskbar and Alt+Tab each pick the closest size. */
export function buildIco(pngs) {
  const header = Buffer.alloc(6 + 16 * pngs.length);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(pngs.length, 4);
  let offset = header.length;
  pngs.forEach((png, i) => {
    const e = 6 + 16 * i, size = png.readUInt32BE(16);
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt16LE(1, e + 4); // colour planes
    header.writeUInt16LE(32, e + 6); // bits per pixel
    header.writeUInt32LE(png.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...pngs]);
}

// Program icon (the Kıvılcım note glyph the PWA shortcut uses), embedded as a resource so the desktop
// shortcut no longer shows Windows' generic "no icon" picture.
writeFileSync(join(outDir, 'quicknote.ico'), buildIco([16, 24, 32, 48, 64, 256].map((n) => renderShortcutIconPng('note', n))));
writeFileSync(join(outDir, 'quicknote.rc'), '1 ICON "quicknote.ico"\n');
const resObj = join(outDir, 'quicknote-res.o');
const windres = join(dirname(gcc), 'windres.exe');
const res = spawnSync(windres, ['quicknote.rc', '-O', 'coff', '-o', 'quicknote-res.o'], { cwd: outDir, env, stdio: 'inherit' });
if (res.status !== 0) {
  console.error(`Simge kaynağı derlenemedi (${windres}).`);
  process.exit(res.status ?? 1);
}
const args = [
  '-std=c11', '-O2', '-s', '-municode', '-mwindows', '-static',
  '-Wall', '-Wextra', '-Werror', '-Wno-cast-function-type',
  `-DQN_VERSION="${version}"`,
  '-o', exe, join(src, 'quicknote.c'), resObj,
  '-lwinhttp', '-lcrypt32', '-ldwmapi', '-lshcore', '-lbcrypt', '-liphlpapi', '-lgdi32', '-lshell32', '-ladvapi32',
];
console.log(`Derleniyor: ${gcc}`);
const build = spawnSync(gcc, args, { env, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);
console.log(`Çıktı: ${exe} (${Math.round(statSync(exe).size / 1024)} KB, sürüm ${version})`);

// Öz-test: bağlantı kodu, JSON kaçışı, UUID, kısayol ve DPAPI mantığı (ağ yok, pencere yok).
const test = spawnSync(exe, ['--selftest'], { encoding: 'utf8' });
process.stdout.write(test.stdout ?? '');
if (test.status !== 0) {
  console.error('Öz-test başarısız.');
  process.exit(test.status ?? 1);
}
