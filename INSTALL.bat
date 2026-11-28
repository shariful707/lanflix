@echo off
setlocal
title LANFlix installer

rem --- ask for administrator rights once (UAC), then continue in the elevated window
net session >nul 2>&1
if errorlevel 1 (
  echo Asking for administrator rights...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install.ps1" %*
set RESULT=%ERRORLEVEL%

echo.
if "%RESULT%"=="0" (
  echo   LANFlix installed successfully. You can close this window.
) else (
  echo   Installation did NOT finish. Read the message above - it says what went wrong and how to fix it.
  echo   A full log is in the data\logs folder.
)
echo.
pause
exit /b %RESULT%
