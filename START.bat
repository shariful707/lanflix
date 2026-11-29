@echo off
setlocal
title LANFlix
cd /d "%~dp0"

set PORT_NUM=8080
if not "%PORT%"=="" set PORT_NUM=%PORT%

rem --- already running as a Windows service? just open the browser
sc query lanflix.exe 2>nul | find "RUNNING" >nul
if not errorlevel 1 (
  start "" wscript.exe "%~dp0scripts\tray-hidden.vbs"
  if /i not "%1"=="nobrowser" start "" "http://localhost:%PORT_NUM%/"
  exit /b 0
)

if not exist "apps\server\dist\index.js" (
  echo LANFlix is not installed yet. Double-click INSTALL.bat first.
  pause
  exit /b 1
)

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js was not found. Run INSTALL.bat again.
  pause
  exit /b 1
)

if /i not "%1"=="nobrowser" (
  rem open the browser a few seconds after the server starts
  start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep 4; Start-Process 'http://localhost:%PORT_NUM%/'"
)

echo Starting LANFlix... (close this window or use the tray icon to stop it)
node scripts\tray.cjs
