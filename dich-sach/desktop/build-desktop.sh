#!/bin/bash
# Đóng gói bản chạy trên máy tính: bash desktop/build-desktop.sh  → desktop/out/DichSachPDF-may-tinh.zip
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=desktop/out; PKG=$OUT/DichSachPDF; APP=$PKG/app
rm -rf "$OUT"; mkdir -p "$APP/node_modules/pdfjs-dist"
npx vite build
npx esbuild server.ts --bundle --platform=node --format=esm --target=node22 --outfile="$APP/server.mjs" \
  --external:better-sqlite3 --external:vite --external:pdfjs-dist \
  --banner:js="import{createRequire as __cr}from'module';const require=__cr(import.meta.url);" --log-level=warning
cp -r dist fonts seed "$APP/"
cp node_modules/pdfjs-dist/package.json "$APP/node_modules/pdfjs-dist/"
cp -r node_modules/pdfjs-dist/legacy node_modules/pdfjs-dist/standard_fonts node_modules/pdfjs-dist/cmaps "$APP/node_modules/pdfjs-dist/"
echo '{"type":"module","private":true}' > "$APP/package.json"
cp desktop/Chay-Dich-Sach.bat desktop/chay-dich-sach.command desktop/HUONG-DAN.txt "$PKG/"
chmod +x "$PKG/chay-dich-sach.command"
date -u +"%Y-%m-%d" > "$PKG/PHIEN-BAN.txt"
(cd "$OUT" && zip -qr DichSachPDF-may-tinh.zip DichSachPDF)
ls -la "$OUT/DichSachPDF-may-tinh.zip"
