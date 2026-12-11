@echo off
chcp 65001 >nul
title Dich Sach PDF Y Khoa
cd /d "%~dp0app"
where node >nul 2>nul
if errorlevel 1 goto nonode
node -e "process.exit(+process.versions.node.split('.')[0]>=22?0:1)"
if errorlevel 1 goto oldnode
node -e "require('node:sqlite')" >nul 2>nul
if errorlevel 1 set "NODE_OPTIONS=--experimental-sqlite"
set NODE_ENV=production
set DICHSACH_HOST=127.0.0.1
set DICHSACH_PORT=3311
set DICHSACH_DESKTOP=1
node server.mjs
echo.
echo Chuong trinh da dung. Nhan phim bat ky de dong.
pause >nul
exit /b 0

:nonode
echo.
echo Can cai Node.js ban LTS - mien phi - truoc khi dung lan dau.
echo Trang tai Node.js se mo ra. Cai xong, chay lai file nay.
echo Neu dung Windows, nen tai ban DichSachPDF-Windows.zip - khong can cai gi.
start "" https://nodejs.org/
pause
exit /b 1

:oldnode
echo.
echo Node.js tren may qua cu, can ban 22 tro len. Trang tai se mo ra.
start "" https://nodejs.org/
pause
exit /b 1
