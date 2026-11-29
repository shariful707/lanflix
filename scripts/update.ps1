#Requires -Version 5.1
<#
  LANFlix updater (run through UPDATE.bat):
  git pull -> reinstall dependencies -> rebuild -> migrate DB -> restart.
  data\ (database, images, settings) and cache\ are never touched.
#>
param([switch]$NoRestart)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $Root
$env:CI = 'true'

$svc = Get-Service -Name 'lanflix.exe' -ErrorAction SilentlyContinue
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if ($svc -and -not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host 'LANFlix runs as a service, so the updater needs administrator rights to restart it...'
  $p = Start-Process powershell.exe -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"") -Wait -PassThru
  exit $p.ExitCode
}

$LogDir = Join-Path $Root 'data\logs'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$Log = Join-Path $LogDir ('update-{0}.log' -f (Get-Date -Format 'yyyy-MM-dd_HH-mm-ss'))
Start-Transcript -Path $Log -Append | Out-Null

function Fail([string]$what, [string]$hint) {
  Write-Host "  X $what" -ForegroundColor Red
  if ($hint) { Write-Host "    How to fix: $hint" -ForegroundColor Yellow }
  Write-Host "  Log: $Log"
  Stop-Transcript | Out-Null
  exit 1
}
function Run([string]$what, [scriptblock]$b, [string]$hint) {
  Write-Host "  - $what" -ForegroundColor Cyan
  & $b
  if ($LASTEXITCODE -ne 0) { Fail "$what failed" $hint }
}
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')

Write-Host ''
Write-Host '  Updating LANFlix...' -ForegroundColor White
if (Test-Path (Join-Path $Root '.git')) {
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Fail 'Git is not installed.' 'Run INSTALL.bat (it installs Git), then UPDATE.bat.' }
  $before = (git rev-parse HEAD).Trim()
  Run 'Downloading the latest version (git pull)' { git pull --ff-only } 'You changed files in this folder. Run "git status", undo the changes, and try again.'
  $after = (git rev-parse HEAD).Trim()
  if ($before -eq $after) { Write-Host '  Already up to date - rebuilding anyway.' }
}
else {
  # not a git checkout (ZIP download / copied folder): rebuild whatever files are in this folder now
  Write-Host '  This folder is not a Git checkout - rebuilding the files that are here.' -ForegroundColor Yellow
  Write-Host '  (For a newer version, extract the newest ZIP over this folder first; data\ is kept.)'
}

# stop the running server so files are not locked
if ($svc -and $svc.Status -eq 'Running') {
  Write-Host '  - Stopping the LANFlix service' -ForegroundColor Cyan
  Stop-Service $svc.Name -Force
}
else {
  $conn = Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) {
    $proc = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -eq 'node') {
      Write-Host '  - Stopping the running LANFlix server' -ForegroundColor Cyan
      Stop-Process -Id $proc.Id -Force
      Start-Sleep -Seconds 2
    }
  }
}

Run 'Installing dependencies' { pnpm install --frozen-lockfile } 'Check your internet connection and run UPDATE.bat again.'
Run 'Building' { pnpm build } 'See the error above.'
Run 'Updating the database' { node apps\server\dist\index.js --migrate } 'Make sure no other LANFlix window is open.'

if (-not $NoRestart) {
  if ($svc) {
    Write-Host '  - Starting the LANFlix service' -ForegroundColor Cyan
    Start-Service $svc.Name
    $startup = [Environment]::GetFolderPath('Startup')
    $trayLnk = Join-Path $startup 'LANFlix tray.lnk'
    if (-not (Test-Path $trayLnk)) {
      Write-Host '  - Adding the tray icon to Windows startup' -ForegroundColor Cyan
      $s = (New-Object -ComObject WScript.Shell).CreateShortcut($trayLnk)
      $s.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
      $s.Arguments = "`"$(Join-Path $Root 'scripts\tray-hidden.vbs')`""
      $s.WorkingDirectory = $Root
      $ico = Join-Path $Root 'apps\web\public\favicon.ico'
      if (Test-Path $ico) { $s.IconLocation = $ico }
      $s.Save()
    }
    # restart the tray so it runs the new code; explorer launches it as you, not as administrator
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.CommandLine -like '*tray.cjs*--attach*' } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Process explorer.exe "`"$trayLnk`""
  }
  else {
    Write-Host '  - Starting LANFlix' -ForegroundColor Cyan
    Start-Process -FilePath (Join-Path $Root 'START.bat') -WorkingDirectory $Root -WindowStyle Minimized
  }
}
Write-Host ''
Write-Host '  LANFlix is up to date. Your library, profiles and settings were kept.' -ForegroundColor Green
Stop-Transcript | Out-Null
exit 0
