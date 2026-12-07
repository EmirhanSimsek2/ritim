// install-desktop.mjs için Windows açılış kaydı PowerShell parçası (test edilebilsin diye ayrı).
// Dikkat: kayıt defterinde `New-Item -Force` var olan anahtarı yeniden oluşturur ve içindeki TÜM değerleri
// siler; Run anahtarında bu, kullanıcının diğer otomatik başlatma kayıtlarının silinmesi demektir.
// Bu yüzden anahtar yalnızca yoksa oluşturulur. Görev Yöneticisi'nde "Devre dışı" bırakılmış kayıt
// (StartupApproved\Run, ilk bayt tekse kapalı) kullanıcı kararıdır; silinmez, yalnızca raporlanır.
export const psEscape = (s) => String(s).replace(/'/g, "''");

export function buildRunKeyScript({
  runKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
  approvedKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run',
  name = 'RitimQuickNote',
  command,
}) {
  return [
    `$runKey = '${psEscape(runKey)}'`,
    `if (-not (Test-Path $runKey)) { New-Item -Path $runKey | Out-Null }`,
    `Set-ItemProperty -Path $runKey -Name '${psEscape(name)}' -Value '${psEscape(command)}'`,
    `$approvedKey = '${psEscape(approvedKey)}'`,
    `$approved = if (Test-Path $approvedKey) { (Get-ItemProperty -Path $approvedKey -Name '${psEscape(name)}' -ErrorAction SilentlyContinue).'${psEscape(name)}' } else { $null }`,
    `if ($approved -and ($approved[0] -band 1)) { Write-Output 'startup:disabled' } else { Write-Output 'startup:enabled' }`,
  ].join('; ');
}
