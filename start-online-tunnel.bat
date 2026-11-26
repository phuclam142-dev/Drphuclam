@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist "tools\cloudflared.exe" (
  echo Khong tim thay tools\cloudflared.exe. Dang tai phien ban chinh thuc tu Cloudflare...
  if not exist "tools" mkdir tools
  powershell -NoProfile -Command "Invoke-WebRequest -Uri 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile 'tools\cloudflared.exe'"
)

echo ============================================================================
echo  KHOI DONG BLOG BS. NGO VAN PHUC LAM + LINK ONLINE MIEN PHI (CLOUDFLARE)
echo ============================================================================
echo.

node -e "fetch('http://localhost:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
if %errorlevel%==0 (
  echo [1/2] Web server da dang chay san tai http://localhost:3000
) else (
  echo [1/2] Dang bat web server tai http://localhost:3000 ...
  start "Doctor Blog Server" /min /D "%~dp0" cmd /c node server.js
  timeout /t 3 /nobreak >nul
)

echo.
echo [2/2] Dang tao duong link online https://...trycloudflare.com ...
echo (Hay nhin dong co chu trycloudflare.com ben duoi va giu cua so nay mo khi chia se.)
echo.
"tools\cloudflared.exe" tunnel --url http://localhost:3000
pause
