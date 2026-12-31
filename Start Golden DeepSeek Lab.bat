@echo off
title Golden DeepSeek Lab — AI App Builder Studio
cd /d "%~dp0"
echo Starting Golden DeepSeek Lab on http://127.0.0.1:3086 ...
start "" http://127.0.0.1:3086
node server.mjs
pause
