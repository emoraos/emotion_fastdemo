@echo off
setlocal
cd /d "%~dp0.." || exit /b 1
call :ffmpeg || exit /b 1
if not exist ".venv" (
    call :create_env || exit /b 1
)
if not exist ".venv\pyvenv.cfg" goto bad_env
set "PY=.venv\Scripts\python.exe"
"%PY%" -c "import sys; sys.exit(sys.prefix == sys.base_prefix or sys.version_info < (3,11))" || goto bad_env
"%PY%" -m pip --require-virtualenv install -r requirements.txt || exit /b 1
if not exist ".env" (
    copy /b ".env.example" ".env" >nul || exit /b 1
)
echo Ready. Set FINNOX_API_TOKEN in .env, then run from the project root:
echo   .\scripts\start.cmd
exit /b 0

:ffmpeg
where ffmpeg.exe >nul 2>&1 && where ffprobe.exe >nul 2>&1 && exit /b 0
echo Installing FFmpeg with WinGet ...
winget install --id Gyan.FFmpeg --exact --source winget --scope user || exit /b 1
set "PATH=%LOCALAPPDATA%\Microsoft\WinGet\Links;%PATH%"
where ffmpeg.exe >nul 2>&1 && where ffprobe.exe >nul 2>&1 && exit /b 0
echo Reopen the terminal after installing FFmpeg and run .\scripts\setup.cmd again. >&2
exit /b 1

:create_env
py -3 -c "import ensurepip, venv, sys; sys.exit(sys.version_info < (3,11))" >nul 2>&1
if not errorlevel 1 (
    py -3 -m venv .venv
    exit /b
)
where python.exe 2>nul | findstr /i /v "WindowsApps" >nul
if not errorlevel 1 (
    python -c "import ensurepip, venv, sys; sys.exit(sys.version_info < (3,11))" >nul 2>&1
    if not errorlevel 1 (
        python -m venv .venv
        exit /b
    )
)

set "ARCH=%PROCESSOR_ARCHITECTURE%"
if defined PROCESSOR_ARCHITEW6432 set "ARCH=%PROCESSOR_ARCHITEW6432%"
if /i "%ARCH%"=="AMD64" (
    set "TARGET=x86_64"
    set "DIGEST=51ce1061f62891598a63d3adefd55d4e6381ac82f2d2dbc7fe352511789831da"
) else if /i "%ARCH%"=="ARM64" (
    set "TARGET=aarch64"
    set "DIGEST=64477f2573a4acc1c61310ea50e5d02320da04c0529a61e1f93bc52325b53fcc"
) else (
    echo Install Python 3.11 or newer on this platform and rerun setup. >&2
    exit /b 1
)
set "WORK=%CD%\.setup-%RANDOM%-%RANDOM%"
mkdir "%WORK%" || exit /b 1
set "RELEASE=https://github.com/astral-sh/python-build-standalone/releases/download/20261215"
set "URL=%RELEASE%/cpython-3.12.16%%2B20261215-%TARGET%-pc-windows-msvc-install_only_stripped.tar.gz"
for /l %%i in (1,1,3) do (
    curl.exe -fL -C - --connect-timeout 15 --speed-limit 1024 --speed-time 45 -o "%WORK%\python.tar.gz" "%URL%" && goto verify
)
goto failed

:verify
powershell.exe -NoProfile -Command "if ((Get-FileHash -LiteralPath ($env:WORK + '\python.tar.gz') -Algorithm SHA256).Hash -ne $env:DIGEST) {exit 1}" || goto failed
tar.exe -xzf "%WORK%\python.tar.gz" -C "%WORK%" || goto failed
mkdir .venv || goto failed
move "%WORK%\python" ".venv\runtime" >nul || goto failed
rmdir /s /q "%WORK%"
.venv\runtime\python.exe -m venv .venv
exit /b

:failed
rmdir /s /q "%WORK%"
echo Could not download, verify or extract Python. Run .\scripts\setup.cmd again. >&2
exit /b 1

:bad_env
echo Incompatible .venv. Move it aside and rerun setup. >&2
exit /b 1
