#Requires -Version 5.1
<#
  Adds an inbound Windows Firewall rule for LANFlix on PRIVATE networks only.
  Run as administrator:  powershell -ExecutionPolicy Bypass -File scripts\setup-firewall.ps1 [-Port 8080] [-Remove]
#>
param([int]$Port = 8080, [switch]$Remove)
$ErrorActionPreference = 'Stop'
$name = "LANFlix (TCP $Port)"

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host 'Please run this script as administrator.' -ForegroundColor Yellow
  exit 1
}

if ($Remove) {
  Get-NetFirewallRule -DisplayName 'LANFlix*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  Write-Host '  Firewall rule removed.' -ForegroundColor Green
  exit 0
}

$existing = Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue
if ($existing) {
  Write-Host "  Firewall rule '$name' already exists." -ForegroundColor Green
}
else {
  New-NetFirewallRule -DisplayName $name -Description 'Lets devices on your home Wi-Fi reach LANFlix. Private networks only.' `
    -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private | Out-Null
  Write-Host "  Firewall rule '$name' added (Private networks only)." -ForegroundColor Green
}
