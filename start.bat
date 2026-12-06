@echo off
cd /d "%~dp0"
echo Dang khoi dong Web Quan Ly Hoa Don Ao Dai...
start "" http://localhost:3000
node server.js
pause
