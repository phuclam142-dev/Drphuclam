@echo off
chcp 65001 >nul
title Dich Sach PDF Y Khoa - ban may tinh
cd /d "%~dp0app"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Can cai Node.js (ban LTS, mien phi) truoc khi dung lan dau.
  echo  Trang tai Node.js se mo ra. Cai xong, chay lai file nay.
  echo.
  start "" https://nodejs.org/
  pause
  exit /b 1
)

node -e "process.exit(+process.versions.node.split('.')[0]>=22?0:1)"
if errorlevel 1 (
  echo.
  echo  Node.js tren may qua cu. Can ban 22 tro len - trang tai se mo ra.
  echo.
  start "" https://nodejs.org/
  pause
  exit /b 1
)

node -e "require('node:sqlite')" >nul 2>nul
if errorlevel 1 set "NODE_OPTIONS=--experimental-sqlite"

set NODE_ENV=production
set DICHSACH_HOST=127.0.0.1
set DICHSACH_PORT=3311
echo.
echo  Dang chay Dich Sach PDF tai http://localhost:3311/
echo  Giu cua so nay mo trong luc dich. Dong cua so = tat chuong trinh.
echo.
start "" cmd /c "timeout /t 4 >nul & start http://localhost:3311/"
node server.mjs
pause
