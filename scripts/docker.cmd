@echo off
setlocal
cd /d "%~dp0.." || exit /b 1
if /i "%~1"=="down" goto down
if /i "%~1"=="logs" goto logs
if /i "%~1"=="init" goto setup
if /i "%~1"=="up" goto setup
if "%~1"=="" goto setup
echo Usage: scripts\docker.cmd [init^|up^|down^|logs] 1>&2
exit /b 2

:setup
if not exist ".env" (
    copy /y ".env.example" ".env" >nul || exit /b 1
    echo Created .env. Add your API credentials before running an analysis.
)
if /i "%~1"=="init" exit /b 0
docker.exe compose up --build --detach --wait
exit /b %errorlevel%

:down
docker.exe compose down
exit /b %errorlevel%

:logs
docker.exe compose logs --follow
exit /b %errorlevel%
