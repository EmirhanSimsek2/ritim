// v3.1 Paket 1: Edge App modu masaüstü kısayolu — saf yardımcılar (gerçek masaüstüne/kayıt defterine yazmaz).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_APP_URL,
  appPaths,
  buildEdgeArgs,
  buildIcoFromPng,
  buildShortcutScript,
  edgeCandidates,
  parseInstallArgs,
} from '../scripts/desktop-app-shortcut.mjs';

test('parseInstallArgs: varsayılan canlı adres; https ve yerel http kabul, diğerleri ve bilinmeyen argüman red', () => {
  assert.deepEqual(parseInstallArgs([]), { url: DEFAULT_APP_URL, noLaunch: false });
  assert.deepEqual(parseInstallArgs(['--url=https://ornek.dev/onizleme?x=1', '--no-launch']), {
    url: 'https://ornek.dev/',
    noLaunch: true,
  });
  assert.equal(parseInstallArgs(['--url=http://localhost:5174']).url, 'http://localhost:5174/');
  assert.throws(() => parseInstallArgs(['--url=http://ornek.dev']), /https/);
  assert.throws(() => parseInstallArgs(['--url=javascript:alert(1)']), /https/);
  assert.throws(() => parseInstallArgs(['--url=nope']), /Geçersiz adres/);
  assert.throws(() => parseInstallArgs(['--url=https://a:b@ornek.dev']), /parola/);
  assert.throws(() => parseInstallArgs(['--class=PIDApp']), /Bilinmeyen/);
});

test('Edge yolları ve izole profil: sistem geneli önce, kullanıcı kurulumu sonra; profil %LOCALAPPDATA%\\Ritim\\web-profile', () => {
  const env = {
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    ProgramFiles: 'C:\\Program Files\\',
    LOCALAPPDATA: 'C:\\Users\\Emir Han\\AppData\\Local',
  };
  assert.deepEqual(edgeCandidates(env), [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Users\\Emir Han\\AppData\\Local\\Microsoft\\Edge\\Application\\msedge.exe',
  ]);
  assert.deepEqual(edgeCandidates({}), []);
  assert.deepEqual(appPaths(env), {
    profileDir: 'C:\\Users\\Emir Han\\AppData\\Local\\Ritim\\web-profile',
    iconDir: 'C:\\Users\\Emir Han\\AppData\\Local\\Programs\\Ritim',
    iconPath: 'C:\\Users\\Emir Han\\AppData\\Local\\Programs\\Ritim\\ritim.ico',
  });
});

test('buildEdgeArgs: --app + tırnaklı izole profil; Windows\'ta etkisiz --class yok; tırnak/satır sonu reddedilir', () => {
  const args = buildEdgeArgs({ url: DEFAULT_APP_URL, profileDir: 'C:\\Users\\Emir Han\\AppData\\Local\\Ritim\\web-profile' });
  assert.equal(
    args,
    `--app=${DEFAULT_APP_URL} --user-data-dir="C:\\Users\\Emir Han\\AppData\\Local\\Ritim\\web-profile" --no-first-run`,
  );
  assert.doesNotMatch(args, /--class/);
  assert.throws(() => buildEdgeArgs({ url: DEFAULT_APP_URL, profileDir: 'C:\\a"b' }));
  assert.throws(() => buildEdgeArgs({ url: 'https://x.dev/\n', profileDir: 'C:\\p' }));
});

test('buildShortcutScript: Masaüstü + Başlat menüsünde Ritim.lnk; eski PID.lnk silinmeden yeniden adlandırılır; kesme işareti kaçışı; Kıvılcım kısayoluna dokunmaz', () => {
  const script = buildShortcutScript({
    edgePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    args: '--app=https://x.dev/ --user-data-dir="C:\\Users\\O\'Brien\\AppData\\Local\\Ritim\\web-profile" --no-first-run',
    iconPath: "C:\\Users\\O'Brien\\AppData\\Local\\Programs\\Ritim\\ritim.ico",
    workingDir: "C:\\Users\\O'Brien\\AppData\\Local\\Programs\\Ritim",
  });
  assert.match(script, /GetFolderPath\('Desktop'\), \[Environment\]::GetFolderPath\('Programs'\)/);
  assert.match(script, /\$lnkPath = Join-Path \$dir 'Ritim\.lnk'/);
  assert.match(script, /\$legacyPath = Join-Path \$dir 'PID\.lnk'/);
  assert.match(script, /-not \(Test-Path -LiteralPath \$lnkPath\)\) \{ Rename-Item -LiteralPath \$legacyPath -NewName 'Ritim\.lnk' \}/);
  assert.match(script, /\$sc\.TargetPath = 'C:\\Program Files \(x86\)\\Microsoft\\Edge\\Application\\msedge\.exe'/);
  assert.match(script, /O''Brien/, 'PowerShell tek tırnak kaçışı');
  assert.doesNotMatch(script, /O'Brien/);
  assert.match(script, /IconLocation = '.*ritim\.ico,0'/);
  assert.doesNotMatch(script, /Kıvılcım|Spark|zen\.exe|Remove-Item/);
});

test('buildIcoFromPng: tek girdili PNG gömülü ICO başlığı; geçersiz veri reddedilir', () => {
  const png = readFileSync(new URL('../public/icon-192.png', import.meta.url));
  const ico = buildIcoFromPng(png);
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 1);
  assert.equal(ico.readUInt8(6), 192);
  assert.equal(ico.readUInt8(7), 192);
  assert.equal(ico.readUInt16LE(12), 32);
  assert.equal(ico.readUInt32LE(14), png.length);
  assert.equal(ico.readUInt32LE(18), 22);
  assert.ok(ico.subarray(22).equals(png));
  const big = buildIcoFromPng(readFileSync(new URL('../public/icon-512.png', import.meta.url)));
  assert.equal(big.readUInt8(6), 0, '256 px ve üstü 0 yazılır');
  assert.throws(() => buildIcoFromPng(Buffer.from('not a png at all, definitely')), /PNG/);
});

test('package.json install:app betiği ve kurulum betiği uzak komut çalıştırmaz', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.scripts['install:app'], 'node scripts/install-desktop-app.mjs');
  const installer = readFileSync(new URL('../scripts/install-desktop-app.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(installer, /wrangler|fetch\(|https\.request/);
  assert.match(installer, /process\.platform !== 'win32'/);
});
