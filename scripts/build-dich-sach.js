/**
 * Cài đặt & build app Dịch sách PDF (thư mục dich-sach/).
 * Chạy tự động sau "npm install" (postinstall) để máy chủ Render luôn có app dịch sách,
 * dù Build Command chỉ là "npm install". Nếu build lỗi, web chính vẫn chạy bình thường
 * (trang /dich-sach/ sẽ báo app chưa bật) — không làm hỏng cả lần deploy.
 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const appDir = path.join(__dirname, '..', 'dich-sach');

if (process.env.DICHSACH_DISABLED === '1' || process.env.DICHSACH_SKIP_BUILD === '1') {
  console.log('[dich-sach] Bỏ qua build (DICHSACH_DISABLED/DICHSACH_SKIP_BUILD).');
  process.exit(0);
}
if (!fs.existsSync(path.join(appDir, 'package.json'))) {
  console.log('[dich-sach] Không có thư mục dich-sach/, bỏ qua.');
  process.exit(0);
}

// "npm run build:dich-sach" sau "npm install": đã build ở postinstall rồi thì không build lại
if (
  process.argv.includes('--if-missing') &&
  fs.existsSync(path.join(appDir, 'dist', 'index.html')) &&
  fs.existsSync(path.join(appDir, 'node_modules', 'tsx'))
) {
  console.log('[dich-sach] Đã build sẵn, bỏ qua.');
  process.exit(0);
}

try {
  console.log('[dich-sach] Đang cài thư viện…');
  execSync('npm install --include=dev --no-audit --no-fund', { cwd: appDir, stdio: 'inherit' });
  console.log('[dich-sach] Đang build giao diện…');
  execSync('npm run build', { cwd: appDir, stdio: 'inherit' });
  console.log('[dich-sach] Build xong.');
} catch (err) {
  console.error('[dich-sach] Build lỗi, web chính vẫn chạy nhưng trang /dich-sach/ sẽ tạm tắt:', err.message);
}
