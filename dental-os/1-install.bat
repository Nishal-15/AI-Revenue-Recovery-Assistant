@echo off
cd /d "%~dp0"
echo Installing (first time takes a few minutes)...
call npm install || goto :fail
call npm run build:shared || goto :fail
node scripts\make-env.mjs
echo.
echo Done.
pause
exit /b 0
:fail
echo.
echo Something went wrong - see the messages above.
pause
