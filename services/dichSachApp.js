/**
 * App "Dịch Sách PDF Y Khoa" chạy kèm web BS Lâm tại đường dẫn /dich-sach/.
 *
 * - Khởi động app dịch sách (thư mục dich-sach/, Node + React) như một tiến trình con
 *   chỉ nghe trên 127.0.0.1, không mở cổng ra ngoài.
 * - Chuyển tiếp mọi yêu cầu /dich-sach/* sang tiến trình con (reverse proxy thuần Node, không thêm thư viện).
 * - Các thao tác xoá/đặt lại hệ thống chỉ dành cho bác sĩ đã đăng nhập trang Quản trị.
 *
 * Tắt hẳn app bằng biến môi trường DICHSACH_DISABLED=1.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const APP_DIR = path.join(__dirname, '..', 'dich-sach');
const PORT = Number(process.env.DICHSACH_PORT || 3311);
const MOUNT = '/dich-sach';

// Các API chỉ bác sĩ (admin) được gọi: xoá sách, xoá thuật ngữ, nhập CSV hàng loạt, xoá cache…
const ADMIN_ONLY = [
  { method: 'DELETE', re: /^\/api\/books\/[^/]+$/ },
  { method: 'DELETE', re: /^\/api\/glossary\/\d+$/ },
  { method: 'DELETE', re: /^\/api\/term-fixes\/\d+$/ },
  { method: 'POST', re: /^\/api\/glossary\/upload$/ },
  { method: 'POST', re: /^\/api\/term-fixes\/upload$/ },
  { method: 'DELETE', re: /^\/api\/system\/cache$/ },
  { method: 'POST', re: /^\/api\/system\/providers\/reset$/ },
];

let child = null;
let ready = false;
let hasBeenRequested = false;
let hooksRegistered = false;

function isAvailable() {
  return (
    process.env.DICHSACH_DISABLED !== '1' &&
    fs.existsSync(path.join(APP_DIR, 'server.ts')) &&
    fs.existsSync(path.join(APP_DIR, 'dist', 'index.html')) &&
    fs.existsSync(path.join(APP_DIR, 'node_modules', 'tsx'))
  );
}

function start() {
  if (child) return true;
  if (!isAvailable()) {
    console.log('📚 App dịch sách: chưa cài/đã tắt (chạy "npm run build:dich-sach" để bật).');
    return false;
  }
  const tsxCli = path.join(APP_DIR, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  // Giới hạn heap để V8 tự dọn rác sớm thay vì bị hệ điều hành giết (Render free 512MB dùng chung với web chính)
  const heapMb = process.env.DICHSACH_HEAP_MB || '320';
  child = spawn(process.execPath, [`--max-old-space-size=${heapMb}`, tsxCli, 'server.ts'], {
    cwd: APP_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DICHSACH_PORT: String(PORT),
      DICHSACH_HOST: '127.0.0.1',
      BLOG_HOME_URL: '../',
      PORT: '', // không dùng cổng của web chính
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', d => {
    const text = d.toString();
    if (text.includes('Server ready')) ready = true;
    process.stdout.write(`[dich-sach] ${text}`);
  });
  child.stderr.on('data', d => process.stderr.write(`[dich-sach] ${d}`));
  child.on('exit', code => {
    ready = false;
    child = null;
    if (hasBeenRequested) {
      console.error(`[dich-sach] tiến trình dừng (mã ${code}), khởi động lại sau 5 giây…`);
      setTimeout(start, 5000).unref();
    } else {
      console.error(`[dich-sach] tiến trình dừng (mã ${code}).`);
    }
  });
  if (!hooksRegistered) {
    hooksRegistered = true;
    const stop = () => {
      if (child) child.kill();
    };
    process.once('exit', stop);
    process.once('SIGTERM', () => {
      stop();
      process.exit(0);
    });
    process.once('SIGINT', () => {
      stop();
      process.exit(0);
    });
  }
  return true;
}

function ensureStarted() {
  hasBeenRequested = true;
  if (child) return true;
  return start();
}

function unavailablePage(res, status, message) {
  // Trang tự chứa (không dùng layout web chính vì chưa có biến cài đặt ở giai đoạn này), tự tải lại sau 8 giây
  res
    .status(status)
    .type('html')
    .send(
      `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
        `<meta http-equiv="refresh" content="8"><title>Dịch sách PDF</title></head>` +
        `<body style="font-family:system-ui,sans-serif;text-align:center;padding:4rem 1rem;color:#1f2d2d">` +
        `<h1 style="color:#23818b">Dịch sách PDF y khoa</h1><p>${message}</p>` +
        `<p><a href="/" style="color:#23818b">← Về trang chủ BS. Ngô Văn Phúc Lâm</a></p></body></html>`
    );
}

/** Express middleware gắn tại app.use('/dich-sach', ...) — phải đặt TRƯỚC express.json() để giữ nguyên luồng upload */
function proxy(req, res) {
  // /dich-sach -> /dich-sach/ để đường dẫn tương đối của app hoạt động
  if (req.originalUrl === MOUNT || req.originalUrl.startsWith(MOUNT + '?')) {
    return res.redirect(301, MOUNT + '/' + req.originalUrl.slice(MOUNT.length));
  }
  if (!child) {
    if (isAvailable()) {
      ensureStarted();
      return unavailablePage(
        res,
        503,
        'Ứng dụng dịch sách đang khởi động, trang sẽ tự tải lại sau ít giây.'
      );
    }
    return unavailablePage(res, 503, 'Ứng dụng dịch sách hiện chưa được bật trên máy chủ này.');
  }

  const subPath = req.url.split('?')[0];
  const needsAdmin = ADMIN_ONLY.some(r => r.method === req.method && r.re.test(subPath));
  if (needsAdmin && !(req.session && req.session.user)) {
    return res.status(403).json({ error: 'Chỉ bác sĩ quản trị (đã đăng nhập) mới được thực hiện thao tác này.' });
  }

  const headers = { ...req.headers, host: `127.0.0.1:${PORT}` };
  // Chỉ chuyển tiếp cookie medbook_owned_sessions cho Gói D, lọc bỏ hoàn toàn connect.sid / cookie của web chính
  if (headers.cookie) {
    const packdCookies = headers.cookie
      .split(';')
      .map(c => c.trim())
      .filter(c => c.startsWith('medbook_owned_sessions='));
    if (packdCookies.length > 0) {
      headers.cookie = packdCookies.join('; ');
    } else {
      delete headers.cookie;
    }
  }
  headers['x-forwarded-prefix'] = MOUNT;

  const upstream = http.request(
    { host: '127.0.0.1', port: PORT, method: req.method, path: req.url, headers },
    up => {
      const outHeaders = { ...up.headers };
      delete outHeaders['x-powered-by'];
      res.writeHead(up.statusCode || 502, outHeaders);
      if (typeof res.flushHeaders === 'function') res.flushHeaders();
      up.pipe(res);
    }
  );
  upstream.setTimeout(0);
  upstream.on('error', () => {
    if (res.headersSent) return res.end();
    unavailablePage(
      res,
      503,
      ready
        ? 'Ứng dụng dịch sách đang bận hoặc vừa khởi động lại, vui lòng thử lại sau ít giây.'
        : 'Ứng dụng dịch sách đang khởi động, vui lòng tải lại trang sau ít giây.'
    );
  });
  res.on('close', () => {
    if (!res.writableFinished) upstream.destroy();
  });
  req.pipe(upstream);
}

module.exports = { start, ensureStarted, proxy, MOUNT, isAvailable };
