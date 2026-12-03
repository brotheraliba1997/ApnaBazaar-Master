@echo off
title Marketplace Server
cd /d "%~dp0"
set "NODE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not exist "%NODE%" set "NODE=node"
echo Starting marketplace... keep this window open while you use it.
start "" /b cmd /c "timeout /t 2 >nul & start http://localhost:3000/"
"%NODE%" server\server.js
echo.
echo Server stopped. If you saw an error above, Node.js may be missing or port 3000 is in use.
pause
