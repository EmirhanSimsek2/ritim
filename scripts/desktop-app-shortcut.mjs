// v3.1 Paket 1: install-desktop-app.mjs için saf (yan etkisiz) yardımcılar — test edilebilsin diye ayrı.
// Ritim'i Zen'den bağımsız, çerçevesiz bir masaüstü uygulaması gibi açar: Microsoft Edge `--app` kipi + izole
// `--user-data-dir` profili (normal Edge oturumundan ve Zen'den tamamen ayrı çerezler/Service Worker/IndexedDB).
import { psEscape } from './install-desktop-registry.mjs';

export const DEFAULT_APP_URL = 'https://ritim-habit-tracker.sotm-proje-merkezi.workers.dev/';
export const SHORTCUT_NAME = 'Ritim';
/** Name used while the app was called PID: an existing shortcut is renamed (never deleted) to SHORTCUT_NAME. */
export const LEGACY_SHORTCUT_NAME = 'PID';

/** `--url=<adres>` ve `--no-launch`. Yalnızca https (yerel denemede http://localhost) kabul edilir. */
export function parseInstallArgs(argv) {
  let url = DEFAULT_APP_URL;
  let noLaunch = false;
  for (const arg of argv) {
    if (arg === '--no-launch') noLaunch = true;
    else if (arg.startsWith('--url=')) url = arg.slice('--url='.length);
    else throw new Error(`Bilinmeyen argüman: ${arg}`);
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Geçersiz adres: ${url}`);
  }
  const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) {
    throw new Error('Adres https:// ile başlamalı (yerel deneme için http://localhost).');
  }
  if (parsed.username || parsed.password) throw new Error('Adreste kullanıcı adı/parola olamaz.');
  return { url: `${parsed.origin}/`, noLaunch };
}

/** Windows'ta Edge'in olağan kurulum yerleri (sistem geneli önce, kullanıcı kurulumu sonra). */
export function edgeCandidates(env) {
  const tail = ['Microsoft', 'Edge', 'Application', 'msedge.exe'];
  return [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA]
    .filter(Boolean)
    .map((base) => [base.replace(/[\\/]+$/, ''), ...tail].join('\\'));
}

export function appPaths(env) {
  const local = (env.LOCALAPPDATA ?? '').replace(/[\\/]+$/, '');
  return {
    profileDir: `${local}\\Ritim\\web-profile`,
    iconDir: `${local}\\Programs\\Ritim`,
    iconPath: `${local}\\Programs\\Ritim\\ritim.ico`,
  };
}

/**
 * Kısayol argümanları. `--class` yalnızca Linux'ta (X11 WM_CLASS) işe yarar; Windows'ta etkisiz olduğu için
 * kullanılmaz. Profil yolu boşluk içerebileceği için tırnaklanır.
 */
export function buildEdgeArgs({ url, profileDir }) {
  if (/["\r\n]/.test(url) || /["\r\n]/.test(profileDir)) throw new Error('Adres veya profil yolu geçersiz karakter içeriyor.');
  return `--app=${url} --user-data-dir="${profileDir}" --no-first-run`;
}

/**
 * Masaüstü ve Başlat menüsünde `Ritim.lnk` oluşturan/güncelleyen PowerShell. Eski adlı `PID.lnk` varsa (ve `Ritim.lnk`
 * yoksa) silinmeden `Ritim.lnk` olarak yeniden adlandırılıp güncellenir; masaüstü hızlı not yardımcısının kısayoluna dokunulmaz.
 */
export function buildShortcutScript({ edgePath, args, iconPath, workingDir, description = 'Ritim - Kişisel takip' }) {
  const lines = [
    `$ErrorActionPreference = 'Stop'`,
    `$ws = New-Object -ComObject WScript.Shell`,
    `$targets = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))`,
    `foreach ($dir in $targets) {`,
    `  if (-not $dir) { continue }`,
    `  $lnkPath = Join-Path $dir '${psEscape(SHORTCUT_NAME)}.lnk'`,
    `  $legacyPath = Join-Path $dir '${psEscape(LEGACY_SHORTCUT_NAME)}.lnk'`,
    `  if ((Test-Path -LiteralPath $legacyPath) -and -not (Test-Path -LiteralPath $lnkPath)) { Rename-Item -LiteralPath $legacyPath -NewName '${psEscape(SHORTCUT_NAME)}.lnk' }`,
    `  $sc = $ws.CreateShortcut($lnkPath)`,
    `  $sc.TargetPath = '${psEscape(edgePath)}'`,
    `  $sc.Arguments = '${psEscape(args)}'`,
    `  $sc.WorkingDirectory = '${psEscape(workingDir)}'`,
    `  $sc.IconLocation = '${psEscape(iconPath)},0'`,
    `  $sc.Description = '${psEscape(description)}'`,
    `  $sc.Save()`,
    `  Write-Output $lnkPath`,
    `}`,
  ];
  return lines.join('\n');
}

/**
 * Bağımlılıksız PNG → ICO: Windows Vista'dan beri ICO girdisi doğrudan PNG verisi taşıyabilir.
 * Tek girdili ICO başlığı (6 bayt) + dizin girdisi (16 bayt) + PNG. 256 px ve üstü boyut 0 ile yazılır.
 */
export function buildIcoFromPng(png) {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.length < 24 || signature.some((b, i) => png[i] !== b)) throw new Error('Geçerli bir PNG değil.');
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0); // ayrılmış
  header.writeUInt16LE(1, 2); // tür: simge
  header.writeUInt16LE(1, 4); // girdi sayısı
  header.writeUInt8(width >= 256 ? 0 : width, 6);
  header.writeUInt8(height >= 256 ? 0 : height, 7);
  header.writeUInt8(0, 8); // palet yok
  header.writeUInt8(0, 9); // ayrılmış
  header.writeUInt16LE(1, 10); // renk düzlemi
  header.writeUInt16LE(32, 12); // bit derinliği
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(22, 18); // veri başlangıcı
  return Buffer.concat([header, png]);
}
