@echo off
rem DuoView: start the local server and open the browser.
rem Double-click this file. Close the "DuoView server" window to stop.
cd /d "%~dp0"
start "DuoView server" /min powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\serve.ps1"
