@echo off
cd /d "%~dp0"
start "Dental OS backend (sign-in codes appear here)" cmd /k npm run dev:api
start "Dental OS portal" cmd /k npm run dev:web
echo Two windows opened. When both are ready, open http://localhost:3000/admin/login
pause
