@echo off
title Golden DeepSeek Lab — AI App Builder Studio
cd /d "%~dp0"
echo Stopping any previous Golden DeepSeek Lab server on port 3086...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":3086 " ^| findstr "LISTENING"') do (
  taskkill /PID %%a /F >nul 2>&1
)
echo Starting Golden DeepSeek Lab on http://127.0.0.1:3086 ...
start "" http://127.0.0.1:3086
node server.mjs
pause
