#!/bin/bash
# Dịch Sách PDF Y Khoa — bản chạy trên máy tính (macOS / Linux)
cd "$(dirname "$0")/app" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Cần cài Node.js (bản LTS, miễn phí) trước khi dùng lần đầu: https://nodejs.org/"
  (open https://nodejs.org/ || xdg-open https://nodejs.org/) >/dev/null 2>&1
  read -r -p "Cài xong, chạy lại file này. Nhấn Enter để đóng."; exit 1
fi
if ! node -e "process.exit(+process.versions.node.split('.')[0]>=22?0:1)"; then
  echo "Node.js quá cũ, cần bản 22 trở lên: https://nodejs.org/"; read -r; exit 1
fi
node -e "require('node:sqlite')" >/dev/null 2>&1 || export NODE_OPTIONS=--experimental-sqlite
export NODE_ENV=production DICHSACH_HOST=127.0.0.1 DICHSACH_PORT=3311
echo "Đang chạy Dịch Sách PDF tại http://localhost:3311/ — giữ cửa sổ này mở trong lúc dịch."
( sleep 4; (open http://localhost:3311/ || xdg-open http://localhost:3311/) >/dev/null 2>&1 ) &
node server.mjs
