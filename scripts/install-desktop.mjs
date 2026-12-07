// §11.2: Masaüstü Hızlı Not yardımcısını derler ve %LOCALAPPDATA%\Programs\Ritim\ içine kurar/günceller.
// Çalışan kopya `--quit` ile nazikçe kapatılır (yarım taslak diske yazılır, yeni sürüm açılınca geri gelir),
// exe değiştirilir ve yeni sürüm arka planda başlatılır. Bağlantı ve ayarlar (%LOCALAPPDATA%\Ritim\) korunur.
// Ağdan exe indirme yoktur: güncelleme her zaman bu depodan, yerel derlemeyle yapılır.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') {
  console.error('Masaüstü yardımcısı yalnızca Windows\'ta kurulur.');
  process.exit(1);
}

const root = fileURLToPath(new URL('..', import.meta.url));
const built = join(root, 'desktop', 'quick-note', 'build', 'ritim-quick-note.exe');
const build = spawnSync(process.execPath, [join(root, 'scripts', 'build-desktop.mjs')], { stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);

const dir = join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Ritim');
const target = join(dir, 'ritim-quick-note.exe');
// Test kipindeki veri klasörü (RITIM_QN_HOME) kurulu kopyaya sızmasın.
const env = { ...process.env };
delete env.RITIM_QN_HOME;

mkdirSync(dir, { recursive: true });
// Kapatma komutunu yeni derlenen exe gönderir: kurulu eski sürüm `--quit`'i tanımayabilir.
// Çalışan kopya veri klasörüne göre bulunur, hangi konumdan başlatıldığı önemli değildir.
const quit = spawnSync(built, ['--quit'], { encoding: 'utf8', env });
const state = (quit.stdout ?? '').trim();
if (quit.status !== 0) {
  console.error(`Çalışan yardımcı kapanmadı (${state || quit.status}). Tepsi menüsünden "Çıkış" deyip yeniden dene.`);
  process.exit(1);
}
console.log(state === 'stopped' ? 'Çalışan yardımcı kapatıldı (yarım taslak korunur).' : 'Yardımcı çalışmıyordu.');

// Süreç yeni kapandıysa Windows dosyayı kısa süre kilitli tutabilir.
for (let i = 0; ; i++) {
  try {
    copyFileSync(built, target);
    break;
  } catch (e) {
    if (i >= 10 || !['EBUSY', 'EPERM'].includes(e.code)) throw e;
    await new Promise((r) => setTimeout(r, 300));
  }
}
const noLaunch = process.argv.includes('--no-launch');
const version = spawnSync(target, ['--version'], { encoding: 'utf8', env }).stdout?.trim();

// Windows açılış kaydı (HKCU\...\Run\RitimQuickNote) ve masaüstü kısayolu (mevcut PID Spark.lnk varsa onu korur)
const psEscape = (s) => s.replace(/'/g, "''");
const runCmd = `"${target}" --background`;
const psSetup = [
  `$ErrorActionPreference = 'Stop'`,
  `$runKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'`,
  `New-Item -Path $runKey -Force | Out-Null`,
  `Set-ItemProperty -Path $runKey -Name 'RitimQuickNote' -Value '${psEscape(runCmd)}'`,
  `$approvedKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'`,
  `if (Test-Path $approvedKey) { Remove-ItemProperty -Path $approvedKey -Name 'RitimQuickNote' -ErrorAction SilentlyContinue }`,
  `$desktop = [Environment]::GetFolderPath('Desktop')`,
  `$sparkLnk = Join-Path $desktop 'PID Spark.lnk'`,
  `$lnkPath = if (Test-Path $sparkLnk) { $sparkLnk } else { Join-Path $desktop 'PID Kıvılcım.lnk' }`,
  `$ws = New-Object -ComObject WScript.Shell`,
  `$sc = $ws.CreateShortcut($lnkPath)`,
  `$sc.TargetPath = '${psEscape(target)}'`,
  `$sc.WorkingDirectory = '${psEscape(dir)}'`,
  `$sc.Description = 'PID Kıvılcım - Hızlı Not (Win+Alt+N)'`,
  `$sc.Save()`,
  `Write-Output $lnkPath`,
].join('; ');
const setup = spawnSync(
  'powershell.exe',
  ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psSetup],
  { encoding: 'utf8', env },
);
if (setup.status !== 0) {
  console.error(`Başlangıç kaydı veya kısayol oluşturulamadı: ${(setup.stderr || setup.stdout || '').trim()}`);
  process.exit(setup.status ?? 1);
}
const shortcutPath = (setup.stdout ?? '').trim();

if (!noLaunch) {
  spawn(target, ['--background'], { detached: true, stdio: 'ignore', env }).unref();
}
console.log(`Kuruldu: ${target} (sürüm ${version}).`);
console.log(`Windows ile otomatik başlatma açıldı (Run\\RitimQuickNote).`);
console.log(`Masaüstü kısayolu güncellendi: ${shortcutPath}`);
if (!noLaunch) console.log('Yardımcı arka planda başlatıldı.');
