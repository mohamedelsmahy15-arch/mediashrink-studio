@echo off
title MediaShrink Studio Launcher
cd /d "%~dp0"
start "" "%~dp0node_modules\electron\dist\electron.exe" .
exit /b 0
