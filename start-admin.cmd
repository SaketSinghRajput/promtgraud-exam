@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto nonode
node -e "process.exit(parseInt(process.versions.node) >= 20 ? 0 : 1)"
if errorlevel 1 goto nonode
node server\start.js
pause
exit /b
:nonode
echo This needs Node.js 20 or newer. Install it from https://nodejs.org and run this file again.
pause
