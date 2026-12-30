@echo off
setlocal
cd /d "%~dp0"
if exist ".lab\node\node_modules\node-win-x64\bin\node.exe" set "PATH=%CD%\.lab\node\node_modules\node-win-x64\bin;%PATH%"
node scripts\dsh.mjs %*
if errorlevel 1 (
  echo Run npm ci, npm run build and npm run setup:dsh if this is a new checkout.
  pause
  exit /b 1
)
endlocal
