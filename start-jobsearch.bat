@echo off
title Job Search Server
cd /d "%~dp0"

rem If the server is already running, just open the browser
netstat -ano | findstr /r /c:":5001 .*LISTENING" >nul
if %errorlevel%==0 (
    start "" http://localhost:5001
    exit /b
)

rem Run the server in a minimized window. The shortcut asks for that too, but Windows Terminal (the
rem default on Windows 11) ignores it, so this window starts a minimized copy of itself and closes.
if not "%~1"=="min" (
    start "Job Search Server" /min cmd /c ""%~f0" min"
    exit /b
)

rem Use the Python launcher if present, otherwise whatever python is on PATH
set PY=python
where py >nul 2>nul && set PY=py -3

rem After pulling an update that adds a package, install it before starting
rem (only when requirements.txt changed since the last install, so normal starts stay quick).
fc /b requirements.txt .requirements-installed >nul 2>nul
if errorlevel 1 (
    echo Installing updated requirements...
    %PY% -m pip install -q --disable-pip-version-check -r requirements.txt && copy /y requirements.txt .requirements-installed >nul
)

rem Open the browser once the server has had a moment to start
start "" /b cmd /c "timeout /t 3 /nobreak >nul & start "" http://localhost:5001"

echo Starting Job Search at http://localhost:5001
echo The app stops, and this window closes, once every Job Search tab is closed.
echo Closing this window also stops it.
echo.
rem Stop the server when the last tab of the app is closed (see jobsearch\autoexit.py).
set JOBSEARCH_AUTO_EXIT=1
%PY% app.py
rem A clean stop closes the window; after an error it stays open so the message can be read.
if errorlevel 1 pause
