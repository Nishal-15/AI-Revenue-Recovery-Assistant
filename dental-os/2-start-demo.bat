@echo off
cd /d "%~dp0"
echo Demo mode: open http://localhost:3000 when it says Ready. Close this window to stop.
call npm run dev:demo
pause
