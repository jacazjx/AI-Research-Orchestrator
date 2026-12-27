@echo off
setlocal
chcp 65001 >nul
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 18 or later from https://nodejs.org/ and try again.
  pause
  exit /b 1
)
node.exe "%~dp0install.mjs"
set "result=%errorlevel%"
pause
exit /b %result%
