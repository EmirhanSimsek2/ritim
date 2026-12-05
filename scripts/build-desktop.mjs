// §10 Faz B: Masaüstü Hızlı Not yardımcısını derler ve öz-testini çalıştırır.
// `npm run build`'e bağlı değildir (CI'da gcc yok). Gerekenler: MSYS2 UCRT64 gcc
//   (PATH'te `gcc`, ya da C:\msys64\ucrt64\bin\gcc.exe, ya da RITIM_GCC ortam değişkeni).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generate } from './gen-desktop-palette.mjs';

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
const args = [
  '-std=c11', '-O2', '-s', '-municode', '-mwindows', '-static',
  '-Wall', '-Wextra', '-Werror', '-Wno-cast-function-type',
  `-DQN_VERSION="${version}"`,
  '-o', exe, join(src, 'quicknote.c'),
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
