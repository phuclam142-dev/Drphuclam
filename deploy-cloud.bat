@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================================
echo   DUA BLOG BS. NGO VAN PHUC LAM LEN GITHUB + TURSO CLOUD (24/7 MIEN PHI)
echo ============================================================================
echo.

where git >nul 2>nul
if errorlevel 1 (
  echo [LOI] Khong tim thay Git tren may. Vui long cai Git truoc khi tiep tuc.
  pause
  exit /b 1
)

for /f "delims=" %%i in ('git -c safe.directory=* remote get-url origin 2^>nul') do set "ORIGIN_URL=%%i"
if "%ORIGIN_URL%"=="" (
  echo [1/2] Chua gan dia chi GitHub Repository ^(remote origin^).
  set /p "ORIGIN_URL=Dan link GitHub repo (vd: https://github.com/ten/doctor-blog.git): "
  if not "%ORIGIN_URL%"=="" (
    git -c safe.directory=* remote add origin "%ORIGIN_URL%"
  )
) else (
  echo [1/2] GitHub remote hien tai: %ORIGIN_URL%
)

if not "%ORIGIN_URL%"=="" (
  echo Dang day ma nguon len nhanh main...
  git -c safe.directory=* push -u origin main
  if errorlevel 1 (
    echo [CANH BAO] Push len GitHub chua thanh cong. Kiem tra lai quyen dang nhap GitHub.
  ) else (
    echo [OK] Da day ma nguon len GitHub thanh cong!
  )
) else (
  echo [BO QUA] Chua co link GitHub repo, bo qua buoc git push.
)

echo.
echo [2/2] Dong bo du lieu va mat khau Admin tu db\blog.db len Turso Cloud...
if exist ".env" (
  echo Tim thay file .env, se tu dong doc TURSO_DATABASE_URL va TURSO_AUTH_TOKEN neu co.
)

set /p "RUN_SYNC=Ban co muon chay dong bo len Turso ngay bay gio khong? (y/n): "
if /i "%RUN_SYNC%"=="y" (
  if "%TURSO_DATABASE_URL%"=="" (
    set /p "TURSO_DATABASE_URL=Nhap TURSO_DATABASE_URL (bo trong neu da dien trong .env): "
  )
  if "%TURSO_AUTH_TOKEN%"=="" (
    set /p "TURSO_AUTH_TOKEN=Nhap TURSO_AUTH_TOKEN (bo trong neu da dien trong .env): "
  )
  node scripts\sync-to-turso.js
  if errorlevel 1 (
    echo [LOI] Dong bo Turso that bai. Kiem tra lai URL va Token.
  ) else (
    echo [OK] Dong bo Turso Cloud thanh cong!
  )
)

echo.
echo Hoan tat! Tiep theo tren Render.com:
echo   1. Chon New -^> Blueprint -^> chon repo GitHub vua day len.
echo   2. Dien 2 bien moi truong: TURSO_DATABASE_URL va TURSO_AUTH_TOKEN.
echo   3. Bam Deploy de web chay 24/7 mien phi!
echo.
pause
