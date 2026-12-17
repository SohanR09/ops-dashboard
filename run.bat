@echo off
rem One command to install and start on Windows: run.bat
rem To change the port, run "set PORT=4000" first, then run.bat
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install Node 20 or newer from https://nodejs.org and try again.
  pause
  exit /b 1
)

for /f %%v in ('node -p "parseInt(process.versions.node)"') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 20 (
  echo Node 20 or newer is needed.
  node -v
  pause
  exit /b 1
)

node scripts\start.js
if errorlevel 1 (
  rem Keep the window open so the error can be read when the file was double-clicked.
  pause
  exit /b 1
)
endlocal
