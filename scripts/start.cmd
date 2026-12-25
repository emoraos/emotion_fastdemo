@echo off
setlocal
cd /d "%~dp0.." || exit /b 1
if not exist ".venv\Scripts\python.exe" goto setup
if not exist ".venv\Scripts\uvicorn.exe" goto setup

".venv\Scripts\python.exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8013
exit /b %errorlevel%

:setup
echo Run .\scripts\setup.cmd first. >&2
exit /b 1
