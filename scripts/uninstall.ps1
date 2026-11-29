#Requires -Version 5.1
<# LANFlix uninstaller (run through UNINSTALL.bat as administrator). #>
param([switch]$NoPrompt)
$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $Root
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')

function Ask([string]$q) {
  if ($NoPrompt) { return $false }
  $a = Read-Host "  $q (Y/N) [N]"
  return ($a -match '^[Yy]')
}

Write-Host ''
Write-Host '  Removing LANFlix...' -ForegroundColor White

# 1. service
if (Get-Service -Name 'lanflix.exe' -ErrorAction SilentlyContinue) {
  Write-Host '  - Removing the Windows service'
  Stop-Service 'lanflix.exe' -Force -ErrorAction SilentlyContinue
  node (Join-Path $Root 'scripts\uninstall-service.cjs')
}

# 2. any server still running from START.bat
$conn = Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($conn) {
  $proc = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
  if ($proc -and $proc.ProcessName -eq 'node') { Stop-Process -Id $proc.Id -Force }
}

# 3. firewall
Write-Host '  - Removing the firewall rule'
Get-NetFirewallRule -DisplayName 'LANFlix*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule

# 4. shortcuts
Write-Host '  - Removing shortcuts'
$desktop = [Environment]::GetFolderPath('Desktop')
Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $desktop 'LANFlix.lnk'), (Join-Path $desktop 'LANFlix Admin.lnk')
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path ([Environment]::GetFolderPath('Programs')) 'LANFlix')
Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path ([Environment]::GetFolderPath('Startup')) 'LANFlix tray.lnk')
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*tray.cjs*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue 'HKCU:\Software\Classes\AppUserModelId\LANFlix.Tray'

# 5. data (asks first)
$data = Join-Path $Root 'data'
$cache = Join-Path $Root 'cache'
if ((Test-Path $data) -and (Ask 'Delete your LANFlix library database, posters and settings (data folder)?')) {
  Remove-Item -Recurse -Force $data
  Write-Host '    data folder deleted.'
}
if ((Test-Path $cache) -and (Ask 'Delete the transcode/thumbnail cache (cache folder)?')) {
  Remove-Item -Recurse -Force $cache
  Write-Host '    cache folder deleted.'
}

Write-Host ''
Write-Host '  LANFlix was removed. Your movie files were not touched.' -ForegroundColor Green
Write-Host '  You can now delete this folder if you no longer need it.'
