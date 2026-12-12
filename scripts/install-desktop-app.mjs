// v3.1 Paket 1: Ritim'i Zen Browser'dan bağımsız masaüstü uygulaması olarak kurar (`npm run install:app`).
// Microsoft Edge `--app` (çerçevesiz, adres çubuksuz pencere) + izole profil `%LOCALAPPDATA%\Ritim\web-profile`;
// Masaüstü ve Başlat menüsüne `Ritim.lnk` yazar (eski `PID.lnk` yeniden adlandırılır). Uzak sunucuya hiçbir şey göndermez; yalnızca yerel kısayol kurar.
// Seçenekler: --url=https://… (varsayılan canlı adres), --no-launch (kurulumdan sonra açma).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  appPaths,
  buildEdgeArgs,
  buildIcoFromPng,
  buildShortcutScript,
  edgeCandidates,
  parseInstallArgs,
} from './desktop-app-shortcut.mjs';

if (process.platform !== 'win32') {
  console.error("Ritim masaüstü uygulaması yalnızca Windows'ta kurulur.");
  process.exit(1);
}

let options;
try {
  options = parseInstallArgs(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const edgePath = edgeCandidates(process.env).find((candidate) => existsSync(candidate));
if (!edgePath) {
  console.error('Microsoft Edge bulunamadı (Program Files / LOCALAPPDATA altında msedge.exe yok).');
  process.exit(1);
}

const { profileDir, iconDir, iconPath } = appPaths(process.env);
mkdirSync(profileDir, { recursive: true });
mkdirSync(iconDir, { recursive: true });
// Mevcut ritim.ico korunur (eski pid.ico "p." simgesini taşır, kullanılmaz); yoksa uygulamanın kendi PNG ikonundan üretilir.
if (!existsSync(iconPath)) {
  const png = readFileSync(fileURLToPath(new URL('../public/icon-192.png', import.meta.url)));
  writeFileSync(iconPath, buildIcoFromPng(png));
  console.log(`Simge oluşturuldu: ${iconPath}`);
}

const args = buildEdgeArgs({ url: options.url, profileDir });
const script = buildShortcutScript({ edgePath, args, iconPath, workingDir: iconDir });
const setup = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
  encoding: 'utf8',
});
if (setup.status !== 0) {
  console.error(`Kısayol oluşturulamadı: ${(setup.stderr || setup.stdout || '').trim()}`);
  process.exit(setup.status ?? 1);
}
for (const line of (setup.stdout ?? '').trim().split(/\r?\n/).filter(Boolean)) console.log(`Kısayol: ${line}`);

if (!options.noLaunch) {
  spawn(edgePath, [`--app=${options.url}`, `--user-data-dir=${profileDir}`, '--no-first-run'], {
    detached: true,
    stdio: 'ignore',
  }).unref();
}

console.log(`Ritim → ${options.url} (Edge uygulama penceresi, izole profil: ${profileDir})`);
console.log('- İlk açılışta giriş anahtarını bir kez gir: bu profil Zen ve normal Edge çerezlerini paylaşmaz.');
console.log('- Görev çubuğuna sabitlemek için açık pencerenin simgesine sağ tıkla → "Görev çubuğuna sabitle".');
console.log('- Bildirimler pencere kapalıyken de gelsin istersen bu pencerede edge://settings/system →');
console.log('  "Microsoft Edge kapatıldığında arka plan uzantıları ve uygulamalarını çalıştırmaya devam et" açık olmalı.');
console.log('- Alternatif: bu pencerede ⋯ → Uygulamalar → "Bu siteyi uygulama olarak yükle" (görev çubuğu gruplaması en temiz yol).');
