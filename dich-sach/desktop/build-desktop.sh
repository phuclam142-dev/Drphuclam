#!/bin/bash
# Đóng gói bản chạy trên máy tính:  bash desktop/build-desktop.sh
#  - desktop/out/DichSachPDF-Windows.zip : kèm sẵn Node.js, bấm đúp DichSachPDF.exe là chạy (không cần cài gì)
#  - desktop/out/DichSachPDF-may-tinh.zip : bản nhỏ cho macOS/Linux (cần Node.js 22+)
# Trình khởi chạy DichSachPDF.exe biên dịch từ desktop/launcher.c:
#   python3 -m ziglang cc -target x86_64-windows-gnu -O2 -municode -o desktop/DichSachPDF.exe desktop/launcher.c
set -euo pipefail
cd "$(dirname "$0")/.."
NODE_WIN_VERSION=24.24.0
OUT=desktop/out; APPSRC=$OUT/app
rm -rf "$OUT"; mkdir -p "$APPSRC/node_modules/pdfjs-dist"
npx vite build
npx esbuild server.ts --bundle --platform=node --format=esm --target=node22 --outfile="$APPSRC/server.mjs" \
  --external:better-sqlite3 --external:vite --external:pdfjs-dist \
  --banner:js="import{createRequire as __cr}from'module';const require=__cr(import.meta.url);" --log-level=warning
cp -r dist fonts seed "$APPSRC/"
cp node_modules/pdfjs-dist/package.json "$APPSRC/node_modules/pdfjs-dist/"
cp -r node_modules/pdfjs-dist/legacy node_modules/pdfjs-dist/standard_fonts node_modules/pdfjs-dist/cmaps "$APPSRC/node_modules/pdfjs-dist/"
echo '{"type":"module","private":true}' > "$APPSRC/package.json"
VER=$(date -u +"%Y-%m-%d")

# 1) Bản Windows kèm Node.js (lấy node.exe chính thức từ gói npm node-win-x64, kiểm tra chữ ký OpenJS Foundation)
W=$OUT/DichSachPDF
mkdir -p "$W/runtime" && cp -r "$APPSRC" "$W/app"
TMPN=$(mktemp -d); (cd "$TMPN" && npm pack "node-win-x64@$NODE_WIN_VERSION" --silent >/dev/null && tar xzf node-win-x64-*.tgz)
python3 desktop/verify_authenticode.py "$TMPN/package/bin/node.exe"
cp "$TMPN/package/bin/node.exe" "$W/runtime/node.exe"; rm -rf "$TMPN"
cp desktop/DichSachPDF.exe desktop/HUONG-DAN.txt "$W/"
echo "$VER" > "$W/PHIEN-BAN.txt"
(cd "$OUT" && zip -qr DichSachPDF-Windows.zip DichSachPDF)

# 2) Bản nhỏ cho macOS/Linux (cần Node.js 22+)
M=$OUT/DichSachPDF-may-tinh
mkdir -p "$M" && cp -r "$APPSRC" "$M/app"
cp desktop/Chay-Dich-Sach.bat desktop/chay-dich-sach.command desktop/HUONG-DAN.txt "$M/"
chmod +x "$M/chay-dich-sach.command"; echo "$VER" > "$M/PHIEN-BAN.txt"
(cd "$OUT" && zip -qr DichSachPDF-may-tinh.zip DichSachPDF-may-tinh)
ls -la "$OUT"/*.zip
