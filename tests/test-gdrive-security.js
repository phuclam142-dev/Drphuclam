const assert = require('assert');
const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const { extractDriveInfo } = require('../services/googleDrive');

const PROJECT_DIR = path.resolve(__dirname, '..');
const TEST_PORT = 3201;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TEMP_DB = path.join(os.tmpdir(), `doctor-blog-sec-${Date.now()}.db`);
const TEMP_UPLOAD_DIR = path.join(os.tmpdir(), `doctor-blog-sec-up-${Date.now()}`);

class CookieJar {
  constructor() { this.cookies = {}; }
  update(res) {
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of setCookies) {
      const [pair] = c.split(';');
      const idx = pair.indexOf('=');
      if (idx > 0) this.cookies[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
    }
  }
  header() {
    return Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

async function req(jar, urlPath, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  const cookie = jar.header();
  if (cookie) headers['Cookie'] = cookie;
  const res = await fetch(BASE + urlPath, { redirect: 'manual', ...opts, headers });
  jar.update(res);
  const text = await res.text();
  return { status: res.status, headers: res.headers, text };
}

function extractCsrf(html) {
  const m = html.match(/name="_csrf"\s+value="([^"]+)"/);
  assert(m && m[1], 'Expected _csrf token');
  return m[1];
}

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return;
    } catch (e) { /* wait */ }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('Test server failed to start in time');
}

async function run() {
  // Unit check for Google Drive URL parser
  const d1 = extractDriveInfo('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing');
  assert.strictEqual(d1.isDrive, true);
  assert.strictEqual(d1.fileId, '1AbCdEfGhIjKlMnOpQrStUvWxYz');
  assert.strictEqual(d1.previewUrl, 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/preview');

  const d2 = extractDriveInfo('https://docs.google.com/presentation/d/1SlideIdExample12345/edit');
  assert.strictEqual(d2.isDrive, true);
  assert.strictEqual(d2.docKind, 'presentation');
  assert.strictEqual(d2.previewUrl, 'https://docs.google.com/presentation/d/1SlideIdExample12345/preview');

  const badDrive = extractDriveInfo('javascript:alert(1)');
  assert.strictEqual(badDrive.isDrive, false);

  // Mock Google OAuth2 + Drive v3 server
  let uploadedToDrive = false;
  let deletedFromDrive = false;
  const mockGoogle = http.createServer((mReq, mRes) => {
    let body = '';
    mReq.on('data', chunk => { body += chunk.toString(); });
    mReq.on('end', () => {
      if (mReq.url === '/token') {
        mRes.writeHead(200, { 'Content-Type': 'application/json' });
        return mRes.end(JSON.stringify({ access_token: 'mock-access-tok', expires_in: 3600 }));
      }
      if (mReq.url.startsWith('/upload/drive/v3/files')) {
        uploadedToDrive = true;
        assert.strictEqual(mReq.headers.authorization, 'Bearer mock-access-tok');
        mRes.writeHead(200, { 'Content-Type': 'application/json' });
        return mRes.end(JSON.stringify({
          id: '1MockDriveFileId98765',
          name: 'tai-lieu-drive.pdf',
          webViewLink: 'https://drive.google.com/file/d/1MockDriveFileId98765/view',
          webContentLink: 'https://drive.google.com/uc?export=download&id=1MockDriveFileId98765'
        }));
      }
      if (mReq.url === '/drive/v3/files/1MockDriveFileId98765/permissions' && mReq.method === 'POST') {
        mRes.writeHead(200, { 'Content-Type': 'application/json' });
        return mRes.end(JSON.stringify({ id: 'anyoneWithLink' }));
      }
      if (mReq.url === '/drive/v3/files/1MockDriveFileId98765' && mReq.method === 'DELETE') {
        deletedFromDrive = true;
        mRes.writeHead(204);
        return mRes.end();
      }
      mRes.writeHead(404);
      mRes.end();
    });
  });

  await new Promise(resolve => mockGoogle.listen(0, '127.0.0.1', resolve));
  const gPort = mockGoogle.address().port;

  const child = spawn(process.execPath, ['server.js'], {
    cwd: PROJECT_DIR,
    env: {
      ...process.env,
      // Never touch production Turso Cloud from tests (empty string blocks .env loading)
      FORCE_LOCAL_DB: '1',
      SKIP_DOTENV: '1',
      TURSO_DATABASE_URL: '',
      TURSO_AUTH_TOKEN: '',
      PORT: String(TEST_PORT),
      DB_PATH: TEMP_DB,
      UPLOAD_DIR: TEMP_UPLOAD_DIR,
      SESSION_SECRET: 'test-sec-secret',
      ADMIN_INIT_PASSWORD: 'test-admin-pass-123',
      GOOGLE_CLIENT_ID: 'mock-client-id',
      GOOGLE_CLIENT_SECRET: 'mock-client-secret',
      GOOGLE_REFRESH_TOKEN: 'mock-refresh-tok',
      GOOGLE_DRIVE_FOLDER_ID: '1FolderId123456',
      GOOGLE_OAUTH_TOKEN_URL: `http://127.0.0.1:${gPort}/token`,
      GOOGLE_DRIVE_API_BASE: `http://127.0.0.1:${gPort}`
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stderr = '';
  child.stderr.on('data', d => { stderr += d.toString(); });

  try {
    await waitForServer();

    // 1. Public footer must NOT expose /admin link; OG tags & SEO endpoints work
    const guestJar = new CookieJar();
    let r = await req(guestJar, '/');
    assert.strictEqual(r.status, 200);
    assert(!r.headers.get('x-powered-by'), 'X-Powered-By header must be disabled');
    assert(!r.text.includes('href="/admin"'), 'Public footer must not expose /admin link');
    assert(r.text.includes('property="og:title"'), 'Should include Open Graph title');
    assert(r.text.includes('property="og:image"'), 'Should include Open Graph image');

    r = await req(guestJar, '/robots.txt');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('Disallow: /admin'));

    r = await req(guestJar, '/sitemap.xml');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('<urlset'));

    // 2. Post page has Facebook share button & Drive embed works
    const adminJar = new CookieJar();
    r = await req(adminJar, '/auth/login');
    const preLoginSid = adminJar.cookies['connect.sid'];
    let csrf = extractCsrf(r.text);
    r = await req(adminJar, '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf, username: 'admin', password: 'test-admin-pass-123' }).toString()
    });
    assert.strictEqual(r.status, 302);
    assert(preLoginSid && adminJar.cookies['connect.sid'] && adminJar.cookies['connect.sid'] !== preLoginSid, 'Session ID must regenerate after login');

    // CSRF protection blocks forged POST without _csrf
    r = await req(adminJar, '/admin/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ name: 'Forged' }).toString()
    });
    assert.strictEqual(r.status, 403, 'POST without CSRF token must return 403');

    // GET /auth/logout must not log out (404)
    r = await req(adminJar, '/auth/logout');
    assert.strictEqual(r.status, 404);

    // Create post with [gdrive:ID] embed and malicious <script>/javascript: to test sanitization
    const newPostPage = await req(adminJar, '/admin/posts/new');
    csrf = extractCsrf(newPostPage.text);
    const postForm = new FormData();
    postForm.append('title', 'Bài viết có nhúng Google Drive');
    postForm.append('excerpt', 'Tóm tắt chia sẻ Facebook.');
    postForm.append('content', 'Nội dung an toàn.\n\n[gdrive:1AbCdEfGhIjKlMnOpQrStUvWxYz]\n\n<script>alert(1)</script>\n\n<svg onload="alert(1)"></svg>\n\n[Bad](javascript:alert(1))');
    postForm.append('status', 'published');
    r = await req(adminJar, `/admin/posts?_csrf=${encodeURIComponent(csrf)}`, { method: 'POST', body: postForm });
    assert.strictEqual(r.status, 302);

    r = await req(adminJar, '/admin/posts');
    const slugMatch = r.text.match(/href="\/post\/([^"]+)"/);
    assert(slugMatch);
    const slug = slugMatch[1];

    r = await req(guestJar, `/post/${slug}`);
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/preview'));
    assert(!r.text.includes('sharer.php?u='), 'Social share buttons must be OFF by default');
    assert(!r.text.includes('<script>alert(1)</script>'), 'XSS script tag must be stripped');
    assert(!r.text.includes('<svg onload="alert(1)"></svg>'), 'XSS svg tag must be stripped');
    assert(!r.text.includes('javascript:alert(1)'), 'javascript: URL must be stripped');

    // Enable social sharing via quick-control and verify share bar appears
    const dashForShare = await req(adminJar, '/admin');
    csrf = extractCsrf(dashForShare.text);
    await req(adminJar, '/admin/settings/quick-control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        _csrf: csrf,
        allow_comments: '1',
        allow_questions: '1',
        allow_social_sharing: '1'
      }).toString()
    });
    r = await req(guestJar, `/post/${slug}`);
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('sharer.php?u='), 'Social share buttons should appear when enabled');

    // 3. Direct upload to Google Drive (mocked) & /documents/:id/view & Drive delete
    const docPage = await req(adminJar, '/admin/documents');
    csrf = extractCsrf(docPage.text);
    assert(docPage.text.includes('Google Drive đã kết nối'));

    const upForm = new FormData();
    upForm.append('title', 'Phác đồ từ Drive');
    upForm.append('category', 'medical');
    upForm.append('file', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), 'phac-do.pdf');
    r = await req(adminJar, `/admin/documents?_csrf=${encodeURIComponent(csrf)}`, { method: 'POST', body: upForm });
    assert.strictEqual(r.status, 302);
    assert.strictEqual(uploadedToDrive, true, 'Should upload file to Google Drive API');

    r = await req(guestJar, '/documents');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('Phác đồ từ Drive'));
    const viewMatch = r.text.match(/href="(\/documents\/\d+\/view)"/);
    assert(viewMatch, 'Should have inline Drive viewer link');
    const viewRes = await req(guestJar, viewMatch[1]);
    assert.strictEqual(viewRes.status, 200);
    assert(viewRes.text.includes('https://drive.google.com/file/d/1MockDriveFileId98765/preview'));

    // Reject dangerous .svg / .html uploads
    const svgForm = new FormData();
    svgForm.append('title', 'Bad SVG');
    svgForm.append('file', new Blob(['<svg onload="alert(1)"/>'], { type: 'image/svg+xml' }), 'xss.svg');
    r = await req(adminJar, `/admin/documents?_csrf=${encodeURIComponent(csrf)}`, { method: 'POST', body: svgForm });
    assert.strictEqual(r.status, 500);

    // Delete Drive document -> triggers Drive DELETE
    const adminDocs = await req(adminJar, '/admin/documents');
    csrf = extractCsrf(adminDocs.text);
    const delMatch = adminDocs.text.match(/action="(\/admin\/documents\/\d+\/delete)"/);
    assert(delMatch);
    await req(adminJar, delMatch[1], {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf }).toString()
    });
    assert.strictEqual(deletedFromDrive, true, 'Deleting Drive document should call Drive DELETE');

    // 4. Honeypot silently drops bot spam
    r = await req(guestJar, '/api/questions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender_name: 'Spam Bot',
        question: 'Buy spam pills',
        website_url: 'http://spam.example.com'
      })
    });
    assert.strictEqual(r.status, 200);
    const qAdmin = await req(adminJar, '/admin/questions');
    assert(!qAdmin.text.includes('Buy spam pills'), 'Honeypot spam must not be saved to DB');

    // 5. Quick-control switches: turn off comments & questions, turn ON maintenance mode
    const dash = await req(adminJar, '/admin');
    csrf = extractCsrf(dash.text);
    await req(adminJar, '/admin/settings/quick-control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf, site_maintenance_mode: '1' }).toString()
    });

    // Public visitor gets 503 Maintenance page, logged-in doctor still sees 200
    r = await req(guestJar, '/');
    assert.strictEqual(r.status, 503);
    assert(r.text.includes('tạm ngưng phục vụ'));

    r = await req(adminJar, '/');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('Chế độ Tạm khóa website đang BẬT'));

    // Comments & questions disabled -> 403
    await req(adminJar, '/admin/settings/quick-control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf }).toString()
    });
    r = await req(guestJar, '/api/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ post_id: 1, author_name: 'Test', content: 'Blocked' })
    });
    assert.strictEqual(r.status, 403);

    // 5b. Password change invalidates other active admin sessions (run before IP lockout test)
    const secondAdminJar = new CookieJar();
    let r2 = await req(secondAdminJar, '/auth/login');
    const csrf2 = extractCsrf(r2.text);
    r2 = await req(secondAdminJar, '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf2, username: 'admin', password: 'test-admin-pass-123' }).toString()
    });
    assert.strictEqual(r2.status, 302);
    const secondCheckBefore = await req(secondAdminJar, '/admin');
    assert.strictEqual(secondCheckBefore.status, 200);

    const settingsForPw = await req(adminJar, '/admin/settings');
    csrf = extractCsrf(settingsForPw.text);
    r = await req(adminJar, '/admin/settings/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        _csrf: csrf,
        current_password: 'test-admin-pass-123',
        new_password: 'new-strong-password-456'
      }).toString()
    });
    assert.strictEqual(r.status, 302);
    assert(r.headers.get('location').includes('success=password_changed'));

    const secondCheckAfter = await req(secondAdminJar, '/admin');
    assert.strictEqual(secondCheckAfter.status, 302, 'Other admin session must be invalidated after password change');
    assert(secondCheckAfter.headers.get('location').includes('/auth/login'));

    // 6. Brute-force login lockout after 5 failed attempts
    const attackerJar = new CookieJar();
    const loginPage = await req(attackerJar, '/auth/login');
    const atkCsrf = extractCsrf(loginPage.text);
    for (let i = 0; i < 4; i++) {
      const fail = await req(attackerJar, '/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ _csrf: atkCsrf, username: 'admin', password: 'wrong' }).toString()
      });
      assert.strictEqual(fail.status, 401);
    }
    const locked = await req(attackerJar, '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: atkCsrf, username: 'admin', password: 'wrong' }).toString()
    });
    assert.strictEqual(locked.status, 429);

    console.log('GDRIVE_AND_SECURITY_TESTS_PASSED');
  } catch (err) {
    console.error('TEST_FAILED:', err);
    if (stderr) console.error('SERVER_STDERR:', stderr);
    process.exitCode = 1;
  } finally {
    child.kill();
    mockGoogle.close();
    try { if (fs.existsSync(TEMP_DB)) fs.unlinkSync(TEMP_DB); } catch (e) { /* ignore */ }
    try { fs.rmSync(TEMP_UPLOAD_DIR, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

run();
