@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Dang khoi dong Blog BS. Ngo Van Phuc Lam tai http://localhost:3000 ...
node server.js
pause
