#Requires -Version 5.1
<#
  LANFlix one-click installer (run through INSTALL.bat).
  Safe to run again: every step checks what is already there first.
  Log: data\logs\install-<date>.log
#>
param(
  [switch]$NoPrompt,   # accept defaults for every question (used by CI / unattended installs)
  [int]$Port = 8080
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $Root
$env:CI = 'true'   # no interactive prompts from pnpm

# ---------------------------------------------------------------- self-elevate
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host 'LANFlix needs administrator rights once (firewall rule, service, installs).'
  $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-Port', $Port)
  if ($NoPrompt) { $argList += '-NoPrompt' }
  $p = Start-Process powershell.exe -Verb RunAs -ArgumentList $argList -Wait -PassThru
  exit $p.ExitCode
}

# ---------------------------------------------------------------- logging + helpers
$LogDir = Join-Path $Root 'data\logs'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$Log = Join-Path $LogDir ('install-{0}.log' -f (Get-Date -Format 'yyyy-MM-dd_HH-mm-ss'))
Start-Transcript -Path $Log -Append | Out-Null

$script:Total = 10
$script:N = 0
$TICK = [char]0x2713
$CROSS = [char]0x2717

function Step([string]$t) {
  $script:N++
  Write-Host ''
  Write-Host ('Step {0}/{1}: {2}' -f $script:N, $script:Total, $t) -ForegroundColor Cyan
}
function Ok([string]$t) { Write-Host "  $TICK $t" -ForegroundColor Green }
function Warn([string]$t) { Write-Host "  ! $t" -ForegroundColor Yellow }
function Fail([string]$what, [string]$hint) {
  Write-Host ''
  Write-Host "  $CROSS $what" -ForegroundColor Red
  if ($hint) { Write-Host "    How to fix: $hint" -ForegroundColor Yellow }
  Write-Host ''
  Write-Host "  Full log: $Log"
  Stop-Transcript | Out-Null
  exit 1
}
function Ask([string]$q, [string]$default = 'Y') {
  if ($NoPrompt) { return ($default -eq 'Y') }
  $a = Read-Host "  $q (Y/N) [$default]"
  if (-not $a) { $a = $default }
  return ($a -match '^[Yy]')
}
function Update-SessionPath {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  $tools = Join-Path $Root 'tools\ffmpeg\bin'
  if (Test-Path $tools) { $env:Path = "$tools;$env:Path" }
}
function Has([string]$cmd) { return [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }
# run a native command quietly; returns the exit code (no PowerShell stderr exceptions)
function Quiet([string]$exe, [string]$argline) {
  cmd.exe /c "`"$exe`" $argline >nul 2>&1"
  return $LASTEXITCODE
}
function Invoke-Checked([string]$what, [scriptblock]$block, [string]$hint) {
  & $block
  if ($LASTEXITCODE -ne 0) { Fail "$what failed (exit code $LASTEXITCODE)" $hint }
}

$Winget = $null
if (Has 'winget') { $Winget = 'winget' }
elseif (Test-Path "$env:LOCALAPPDATA\Microsoft\WindowsApps\winget.exe") { $Winget = "$env:LOCALAPPDATA\Microsoft\WindowsApps\winget.exe" }

function Install-WithWinget([string]$id, [string]$name) {
  Write-Host "  Installing $name with winget (this can take a few minutes)..."
  & $Winget install --id $id -e --silent --accept-package-agreements --accept-source-agreements | Out-Host
  Update-SessionPath
}

Write-Host ''
Write-Host '  ==============================================' -ForegroundColor Red
Write-Host '     LANFlix  -  home cinema for your Wi-Fi' -ForegroundColor White
Write-Host '  ==============================================' -ForegroundColor Red
Write-Host "  Folder: $Root"
Update-SessionPath

# ---------------------------------------------------------------- 1. winget / tools folder
Step 'Checking the Windows package manager (winget)'
if ($Winget) { Ok 'winget is available' }
else {
  Warn 'winget was not found (older Windows 10).'
  Warn 'Install "App Installer" from the Microsoft Store to get it. Opening the Store page...'
  try { Start-Process 'ms-windows-store://pdp/?productid=9NBLGGH4NNS1' } catch { }
  Warn 'Continuing with direct downloads into the tools\ folder instead.'
  New-Item -ItemType Directory -Force -Path (Join-Path $Root 'tools') | Out-Null
}

# ---------------------------------------------------------------- 2. Git (only needed for UPDATE.bat)
Step 'Checking Git'
if (Has 'git') { Ok ("Git found: " + (git --version)) }
elseif ($Winget) {
  Install-WithWinget 'Git.Git' 'Git'
  if (Has 'git') { Ok 'Git installed' } else { Warn 'Git could not be installed. Everything works, but UPDATE.bat needs Git.' }
}
else { Warn 'Git not installed. LANFlix works without it; UPDATE.bat needs it (https://git-scm.com).' }

# ---------------------------------------------------------------- 3. Node.js LTS >= 20
Step 'Checking Node.js (20 or newer)'
function Get-NodeMajor {
  if (-not (Has 'node')) { return 0 }
  try { return [int]((node -v).TrimStart('v').Split('.')[0]) } catch { return 0 }
}
if ((Get-NodeMajor) -ge 20) { Ok ("Node.js " + (node -v) + ' found') }
else {
  if ($Winget) {
    Install-WithWinget 'OpenJS.NodeJS.LTS' 'Node.js LTS'
  }
  else {
    Write-Host '  Downloading the official Node.js LTS installer...'
    try {
      $idx = Invoke-RestMethod 'https://nodejs.org/dist/index.json'
      $lts = $idx | Where-Object { $_.lts } | Select-Object -First 1
      $msi = Join-Path $Root "tools\node-$($lts.version)-x64.msi"
      Invoke-WebRequest "https://nodejs.org/dist/$($lts.version)/node-$($lts.version)-x64.msi" -OutFile $msi
      Start-Process msiexec.exe -ArgumentList "/i `"$msi`" /qn /norestart" -Wait
      Update-SessionPath
    }
    catch { Fail "Could not download Node.js: $($_.Exception.Message)" 'Install Node.js LTS from https://nodejs.org and run INSTALL.bat again.' }
  }
  if ((Get-NodeMajor) -lt 20) { Fail 'Node.js 20+ is still not available.' 'Install Node.js LTS from https://nodejs.org, then run INSTALL.bat again.' }
  Ok ("Node.js " + (node -v) + ' installed')
}

# ---------------------------------------------------------------- 4. FFmpeg (full build with NVENC)
Step 'Checking FFmpeg'
if (-not (Has 'ffmpeg')) {
  if ($Winget) { Install-WithWinget 'Gyan.FFmpeg' 'FFmpeg (gyan.dev full build)' }
  if (-not (Has 'ffmpeg')) {
    Write-Host '  Downloading FFmpeg (gyan.dev full build) into tools\ffmpeg ...'
    try {
      $zip = Join-Path $Root 'tools\ffmpeg.zip'
      Invoke-WebRequest 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-full.zip' -OutFile $zip
      $tmp = Join-Path $Root 'tools\ffmpeg-extract'
      if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
      Expand-Archive -Path $zip -DestinationPath $tmp -Force
      $inner = Get-ChildItem $tmp -Directory | Select-Object -First 1
      $dest = Join-Path $Root 'tools\ffmpeg'
      if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
      Move-Item $inner.FullName $dest
      Remove-Item -Recurse -Force $tmp, $zip
      Update-SessionPath
    }
    catch { Fail "Could not download FFmpeg: $($_.Exception.Message)" 'Download the "full" build from https://www.gyan.dev/ffmpeg/builds/ and extract it to tools\ffmpeg (so tools\ffmpeg\bin\ffmpeg.exe exists).' }
  }
}
if (-not (Has 'ffmpeg')) { Fail 'FFmpeg is not available.' 'Run: winget install Gyan.FFmpeg   then run INSTALL.bat again.' }
$FfmpegPath = (Get-Command ffmpeg).Source
$FfprobePath = Join-Path (Split-Path $FfmpegPath) 'ffprobe.exe'
if (-not (Test-Path $FfprobePath)) { $FfprobePath = (Get-Command ffprobe -ErrorAction SilentlyContinue).Source }
Ok "FFmpeg: $FfmpegPath"

# ---------------------------------------------------------------- 5. pnpm
Step 'Setting up pnpm'
$pm = (Get-Content (Join-Path $Root 'package.json') -Raw | ConvertFrom-Json).packageManager
$pnpmVersion = if ($pm -match 'pnpm@(.+)') { $Matches[1] } else { 'latest' }
if (-not (Has 'pnpm')) {
  if (Has 'corepack') {
    [void](Quiet 'corepack' 'enable')
    [void](Quiet 'corepack' "prepare pnpm@$pnpmVersion --activate")
    Update-SessionPath
  }
  if (-not (Has 'pnpm')) {
    Write-Host '  corepack unavailable - installing pnpm with npm...'
    [void](Quiet 'npm' "install -g pnpm@$pnpmVersion")
    Update-SessionPath
    $npmBin = Join-Path $env:APPDATA 'npm'
    if (Test-Path $npmBin) { $env:Path = "$npmBin;$env:Path" }
  }
}
if (-not (Has 'pnpm')) { Fail 'pnpm could not be installed.' 'Open a new terminal and run: npm install -g pnpm   then run INSTALL.bat again.' }
Ok ("pnpm " + (pnpm --version))

# ---------------------------------------------------------------- 6. dependencies + build
Step 'Installing LANFlix (dependencies + build)'
$prebuilt = (Test-Path (Join-Path $Root 'apps\server\dist\index.js')) -and (Test-Path (Join-Path $Root 'apps\web\dist\index.html'))
# only official release ZIPs (CI writes a RELEASE marker into them) skip the build;
# any other folder - git clone or copied source - gets a full install + build
$isRelease = Test-Path (Join-Path $Root 'RELEASE')
if ($prebuilt -and $isRelease) {
  Write-Host '  Pre-built release detected - installing runtime dependencies only.'
  Invoke-Checked 'pnpm install' { pnpm install --frozen-lockfile --prod } 'Check your internet connection and run INSTALL.bat again.'
}
else {
  Invoke-Checked 'pnpm install' { pnpm install --frozen-lockfile } 'Check your internet connection and run INSTALL.bat again.'
  Invoke-Checked 'pnpm build' { pnpm build } 'See the log above. If it mentions a native module, install "Visual Studio Build Tools" or use a release ZIP.'
}
Invoke-Checked 'database migration' { node apps\server\dist\index.js --migrate } 'Close any running LANFlix window and try again.'
Ok 'LANFlix is built'

# ---------------------------------------------------------------- 7. GPU detection
Step 'Detecting the GPU'
$gpuName = $null
if (Has 'nvidia-smi') {
  try { $gpuName = ((nvidia-smi --query-gpu=name --format=csv,noheader) | Select-Object -First 1).Trim() } catch { }
}
$nvencOk = (Quiet $FfmpegPath '-hide_banner -loglevel error -f lavfi -i color=c=black:s=320x240:d=1 -c:v h264_nvenc -f null -') -eq 0
if ($nvencOk) { Ok ("GPU acceleration: ON (" + ($(if ($gpuName) { $gpuName } else { 'NVIDIA NVENC' })) + ')') }
else { Warn 'GPU acceleration: OFF - using the CPU (still works). Update the NVIDIA driver to enable NVENC.' }
# LANFlix re-checks this every time it starts and stores it in its settings;
# this file is only a record of what the installer saw.
@{ nvenc = $nvencOk; gpu = $gpuName; ffmpeg = $FfmpegPath; checkedAt = (Get-Date).ToString('o') } |
  ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $Root 'data\hardware.json')

# ---------------------------------------------------------------- 8. firewall + network profile
Step 'Allowing phones and TVs on your Wi-Fi to connect (firewall)'
& (Join-Path $PSScriptRoot 'setup-firewall.ps1') -Port $Port
$public = @(Get-NetConnectionProfile -ErrorAction SilentlyContinue | Where-Object { $_.NetworkCategory -eq 'Public' })
foreach ($net in $public) {
  Warn "Your network '$($net.Name)' is set to Public, which blocks other devices."
  if (Ask "Switch '$($net.Name)' to Private (recommended for your home Wi-Fi)?" 'Y') {
    try { Set-NetConnectionProfile -InterfaceIndex $net.InterfaceIndex -NetworkCategory Private; Ok "'$($net.Name)' is now Private" }
    catch { Warn "Could not change it: $($_.Exception.Message). Do it in Settings > Network > Wi-Fi > (your network) > Private." }
  }
}

# ---------------------------------------------------------------- 9. autostart + shortcuts
Step 'Startup and shortcuts'
$env:LANFLIX_FFMPEG = $FfmpegPath
$env:LANFLIX_FFPROBE = $FfprobePath
$serviceInstalled = [bool](Get-Service -Name 'lanflix.exe', 'LANFlix' -ErrorAction SilentlyContinue)
if ($serviceInstalled) { Ok 'LANFlix Windows service is already installed' }
elseif (Ask 'Start LANFlix automatically when this PC turns on?' 'Y') {
  Invoke-Checked 'service install' { node (Join-Path $Root 'scripts\install-service.cjs') } 'Run INSTALL.bat again, or use START.bat to run LANFlix manually.'
  $serviceInstalled = $true
  Ok 'Installed as a Windows service (starts on boot)'
}
else { Warn 'Skipped. Start LANFlix any time with START.bat.' }

$ws = New-Object -ComObject WScript.Shell
$icon = Join-Path $Root 'apps\web\public\favicon.ico'
function New-Shortcut([string]$dir, [string]$name, [string]$target, [string]$arguments = '') {
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $s = $ws.CreateShortcut((Join-Path $dir "$name.lnk"))
  $s.TargetPath = $target
  $s.Arguments = $arguments
  $s.WorkingDirectory = $Root
  if (Test-Path $icon) { $s.IconLocation = $icon }
  $s.Save()
}
$desktop = [Environment]::GetFolderPath('Desktop')
$startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'LANFlix'
$explorer = Join-Path $env:WINDIR 'explorer.exe'
foreach ($d in @($desktop, $startMenu)) {
  New-Shortcut $d 'LANFlix' $explorer "http://localhost:$Port/"
  New-Shortcut $d 'LANFlix Admin' $explorer "http://localhost:$Port/admin"
}
New-Shortcut $startMenu 'Start LANFlix server' (Join-Path $Root 'START.bat')
Ok 'Desktop and Start Menu shortcuts created'
if ($serviceInstalled) {
  # the service runs invisibly, so show a tray icon (who's watching + notifications) when you log in
  $trayLnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'LANFlix tray.lnk'
  New-Shortcut ([Environment]::GetFolderPath('Startup')) 'LANFlix tray' (Join-Path $env:WINDIR 'System32\wscript.exe') "`"$(Join-Path $Root 'scripts\tray-hidden.vbs')`""
  Start-Process explorer.exe "`"$trayLnk`""
  Ok 'Tray icon added (starts when you log in)'
}

# ---------------------------------------------------------------- 10. start + open setup wizard
Step 'Starting LANFlix'
$url = "http://localhost:$Port"
function Test-Up { try { Invoke-RestMethod "$url/api/server-info" -TimeoutSec 3 | Out-Null; return $true } catch { return $false } }
if (-not (Test-Up)) {
  if ($serviceInstalled) {
    $svc = Get-Service -Name 'lanflix.exe', 'LANFlix' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($svc -and $svc.Status -ne 'Running') { Start-Service $svc.Name }
  }
  else {
    Start-Process -FilePath (Join-Path $Root 'START.bat') -ArgumentList 'nobrowser' -WorkingDirectory $Root -WindowStyle Minimized
  }
}
$up = $false
for ($i = 0; $i -lt 60; $i++) { if (Test-Up) { $up = $true; break }; Start-Sleep -Seconds 1 }
if (-not $up) { Fail "LANFlix did not answer on $url within 60 seconds." "Check data\logs\ for errors, or run START.bat to see the server window. Is port $Port used by another program?" }
Ok "LANFlix is running at $url"
Start-Process "$url/admin"

# ---------------------------------------------------------------- done
$ips = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object {
    $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and
    $_.InterfaceAlias -notmatch 'vEthernet|VirtualBox|VMware|WSL|Loopback|Bluetooth|Hyper-V'
  } | Select-Object -ExpandProperty IPAddress)
Write-Host ''
Write-Host '  ==============================================' -ForegroundColor Green
Write-Host "   $TICK LANFlix is installed!" -ForegroundColor Green
Write-Host '  ==============================================' -ForegroundColor Green
Write-Host "   Finish the setup wizard that just opened in your browser."
Write-Host "   Admin (this PC only):  $url/admin"
foreach ($ip in $ips) { Write-Host "   Guests on your Wi-Fi:  http://$($ip):$Port" -ForegroundColor White }
if ($ips.Count -gt 0) {
  Write-Host ''
  Write-Host '   Scan with a phone on the same Wi-Fi:'
  node -e "require('qrcode-terminal').generate(process.argv[1], { small: true })" "http://$($ips[0]):$Port"
}
Write-Host "   Install log: $Log"
Stop-Transcript | Out-Null
exit 0
