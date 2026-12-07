import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildRunKeyScript } from '../scripts/install-desktop-registry.mjs';

// Ö12 (v3 incelemesi): kurulum, Run anahtarındaki diğer açılış kayıtlarını silmemeli ve Görev Yöneticisi'nde
// devre dışı bırakılmış kaydı yeniden açmamalı.
test('install-desktop: Run anahtarı New-Item -Force ile yeniden oluşturulmaz, StartupApproved silinmez', () => {
  const installer = readFileSync(new URL('../scripts/install-desktop.mjs', import.meta.url), 'utf8');
  const script = buildRunKeyScript({ command: '"C:\\x\\ritim-quick-note.exe" --background' });
  for (const source of [installer, script]) {
    assert.doesNotMatch(source, /New-Item[^;`]*-Force/);
    assert.doesNotMatch(source, /Remove-ItemProperty[^;`]*StartupApproved|Remove-ItemProperty -Path \$approvedKey/);
  }
  assert.match(script, /if \(-not \(Test-Path \$runKey\)\) \{ New-Item -Path \$runKey \| Out-Null \}/);
});

test('install-desktop: gerçek kayıt defterinde diğer değerler korunur, devre dışı karar raporlanır', { skip: process.platform !== 'win32' }, () => {
  const base = `HKCU:\\Software\\RitimInstallProbe-${process.pid}-${Date.now()}`;
  const runKey = `${base}\\Run`;
  const approvedKey = `${base}\\Approved`;
  const ps = (cmd) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; ${cmd}`], { encoding: 'utf8' });
  try {
    const prep = ps(
      `New-Item -Path '${runKey}' -Force | Out-Null; Set-ItemProperty -Path '${runKey}' -Name 'OtherApp' -Value 'keep-me'; ` +
        `New-Item -Path '${approvedKey}' -Force | Out-Null; New-ItemProperty -Path '${approvedKey}' -Name 'RitimQuickNote' -PropertyType Binary -Value ([byte[]](3,0,0,0,0,0,0,0,0,0,0,0)) | Out-Null`,
    );
    assert.equal(prep.status, 0, prep.stderr);

    const run = ps(buildRunKeyScript({ runKey, approvedKey, command: '"C:\\x\\q.exe" --background' }));
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /startup:disabled/);

    const check = ps(
      `$r = Get-ItemProperty -Path '${runKey}'; $a = Get-ItemProperty -Path '${approvedKey}'; ` +
        `Write-Output ($r.OtherApp + '|' + $r.RitimQuickNote + '|' + $a.RitimQuickNote[0])`,
    );
    assert.equal(check.status, 0, check.stderr);
    assert.equal(check.stdout.trim(), 'keep-me|"C:\\x\\q.exe" --background|3');

    // Onay kaydı yoksa etkin sayılır.
    const fresh = ps(buildRunKeyScript({ runKey, approvedKey: `${base}\\Missing`, command: 'x' }));
    assert.match(fresh.stdout, /startup:enabled/);
  } finally {
    ps(`if (Test-Path '${base}') { Remove-Item -Path '${base}' -Recurse -Force }`);
  }
});
