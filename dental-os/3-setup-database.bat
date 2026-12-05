@echo off
cd /d "%~dp0"
echo Creating tables...
call npm run db:migrate || goto :fail
echo Adding services and clinic defaults...
call npm run db:seed || goto :fail
echo.
echo Now create the first Super Admin (password is typed hidden):
call npm run admin:create || goto :fail
echo.
echo Done. Next: 4-start-full.bat
pause
exit /b 0
:fail
echo.
echo Something went wrong - see the messages above. Check DATABASE_URL and DIRECT_URL in .env.
pause
