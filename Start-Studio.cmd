@echo off
setlocal
cd /d "%~dp0"
if exist ".lab\node\node_modules\node-win-x64\bin\node.exe" set "PATH=%CD%\.lab\node\node_modules\node-win-x64\bin;%PATH%"
set "PORT=0"
node scripts\studio.mjs --open
if errorlevel 1 (
  echo Run npm ci and npm run build if this is a new checkout.
  pause
  exit /b 1
)
endlocal
