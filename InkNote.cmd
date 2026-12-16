@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Opening dist\index.html in your default browser...
  start "" "%~dp0dist\index.html"
  exit /b 0
)
node server.mjs
if errorlevel 1 pause
