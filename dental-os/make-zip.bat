@echo off
cd /d "%~dp0"
REM Packs the committed source code into releaseesthetiq-foundation-source.zip.
REM Uses git, so .env (passwords/keys), node_modules and patient files are never included.
if not exist release mkdir release
git archive --format=zip --prefix=aesthetiq-foundation/ -o releaseesthetiq-foundation-source.zip HEAD || goto :fail
echo.
echo Created releaseesthetiq-foundation-source.zip
explorer release
pause
exit /b 0
:fail
echo Could not create the zip - is Git installed and are your changes committed?
pause
