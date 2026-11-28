@echo off
setlocal
title LANFlix updater
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\update.ps1" %*
set RESULT=%ERRORLEVEL%
echo.
if "%RESULT%"=="0" (echo   Update finished.) else (echo   Update did NOT finish - see the message above.)
echo.
pause
exit /b %RESULT%
