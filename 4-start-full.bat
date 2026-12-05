@echo off
cd /d "%~dp0"
start "Dental OS backend (sign-in codes appear here)" cmd /k npm run dev:api
start "Dental OS portal" cmd /k npm run dev:web

rem Revenue Recovery engine: copies Dental OS records and updates the worklist every 15 minutes.
set "ENGINE_DIR=%~dp0..\revenue-recovery\services\engine"
if exist "%ENGINE_DIR%\.venv\Scripts\uvicorn.exe" (
  start "Revenue Recovery engine (syncs every 15 min)" /D "%ENGINE_DIR%" cmd /k .venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000
  echo Three windows opened: backend, portal and Revenue Recovery engine.
) else (
  echo Two windows opened. Revenue Recovery engine not found next to this folder, so it was skipped.
)
echo When the backend and portal are ready, open http://localhost:3000/admin/login
pause
