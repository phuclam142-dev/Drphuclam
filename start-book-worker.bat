@echo off
chcp 65001 >nul
cd /d "%~dp0"
title May tinh ban Dich sach PDF - BS Lam

if not exist "scripts\book-worker.config.json" (
  if "%WEB_URL%"=="" (
    echo ==========================================================
    echo Chua co cau hinh scripts\book-worker.config.json
    echo Hay tao file scripts\book-worker.config.json voi noi dung:
    echo {
    echo   "webUrl": "https://bs-ngo-van-phuc-lam-blog-0crb.onrender.com",
    echo   "workerApiKey": "DAN_MA_TU_TRANG_ADMIN_ORDERS",
    echo   "engine": "packd"
    echo }
    echo ==========================================================
    pause
    exit /b 1
  )
)

node scripts\book-worker.js
pause
