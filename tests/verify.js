const assert = require('assert');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const PROJECT_DIR = path.resolve(__dirname, '..');
const TEST_PORT = 3199;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TEMP_DB = path.join(os.tmpdir(), `doctor-blog-test-${Date.now()}.db`);
const TEMP_UPLOAD_DIR = path.join(os.tmpdir(), `doctor-blog-uploads-${Date.now()}`);

class CookieJar {
  constructor() { this.cookies = {}; }
  update(res) {
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of setCookies) {
      const [pair] = c.split(';');
      const idx = pair.indexOf('=');
      if (idx > 0) {
        this.cookies[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
      }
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

function extractCsrf(html) {
  const m = html.match(/name="_csrf"\s+value="([^"]+)"/);
  assert(m && m[1], 'Should find _csrf token in HTML');
  return m[1];
}

async function run() {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: PROJECT_DIR,
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      DB_PATH: TEMP_DB,
      UPLOAD_DIR: TEMP_UPLOAD_DIR,
      SESSION_SECRET: 'test-secret',
      ADMIN_INIT_PASSWORD: 'test-admin-pass-123',
      FORCE_LOCAL_DB: '1',
      SKIP_DOTENV: '1',
      TURSO_DATABASE_URL: '',
      TURSO_AUTH_TOKEN: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stderr = '';
  child.stderr.on('data', d => { stderr += d.toString(); });

  try {
    await waitForServer();
    const jar = new CookieJar();

    // 1. Health, Public home, & 404
    let r = await req(jar, '/health');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('"mode":"local-sqlite"'));

    r = await req(jar, '/');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('BS. Ngô Văn Phúc Lâm'));

    r = await req(jar, '/does-not-exist-404');
    assert.strictEqual(r.status, 404);
    assert(r.text.includes('Không tìm thấy trang'));

    // 2. Unauthenticated /admin redirects to /auth/login
    r = await req(jar, '/admin');
    assert.strictEqual(r.status, 302);
    assert(r.headers.get('location').includes('/auth/login'));

    // 3. Login with seeded admin credentials on isolated temp DB (with CSRF)
    r = await req(jar, '/auth/login');
    assert.strictEqual(r.status, 200);
    let csrf = extractCsrf(r.text);

    r = await req(jar, '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf, username: 'admin', password: 'test-admin-pass-123' }).toString()
    });
    assert.strictEqual(r.status, 302);
    assert.strictEqual(r.headers.get('location'), '/admin');

    // 4. All admin pages load
    for (const p of ['/admin', '/admin/posts', '/admin/posts/new', '/admin/comments', '/admin/questions', '/admin/documents', '/admin/categories', '/admin/settings']) {
      const res = await req(jar, p);
      assert.strictEqual(res.status, 200, `${p} returned ${res.status}`);
    }

    // 5. Create published post with Key Takeaways & Medical References
    const newPostPage = await req(jar, '/admin/posts/new');
    csrf = extractCsrf(newPostPage.text);
    const catMatch = newPostPage.text.match(/value="(\d+)"\s*>Nội khoa<\/option>/);
    assert(catMatch, 'Should find Nội khoa category ID');

    const form = new FormData();
    form.append('title', 'Kiến thức phòng ngừa tăng huyết áp');
    form.append('excerpt', 'Hướng dẫn theo dõi huyết áp tại nhà.');
    form.append('key_takeaways', 'Nghỉ ngơi 5 phút trước khi đo.\nKhông uống cà phê trước 30 phút.');
    form.append('medical_references', 'American Heart Association (AHA)\nBộ Y tế Việt Nam');
    form.append('content', '## Nguyên tắc đo huyết áp\n\n- Nghỉ ngơi 5 phút.\n\n## Khi nào cần khám bác sĩ\n\n> **Cảnh báo đi khám ngay:** Huyết áp >= 180/120 mmHg kèm đau ngực.');
    form.append('category_id', catMatch[1]);
    form.append('status', 'published');
    r = await req(jar, `/admin/posts?_csrf=${encodeURIComponent(csrf)}`, { method: 'POST', body: form });
    assert.strictEqual(r.status, 302);

    r = await req(jar, '/admin/posts');
    const editMatch = r.text.match(/href="\/admin\/posts\/(\d+)\/edit"/);
    const slugMatch = r.text.match(/href="\/post\/([^"]+)"/);
    assert(editMatch && slugMatch);
    const postId = editMatch[1];
    const slug = slugMatch[1];

    // 6. Verify US/UK clinical features on post, /gioi-thieu, /hoi-dap, /search, /category
    const readerJar = new CookieJar();
    r = await req(readerJar, `/post/${slug}`);
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('Điểm chính cần nhớ'));
    assert(r.text.includes('Mục lục bài viết'));
    assert(r.text.includes('Kiểm duyệt chuyên môn'));
    assert(r.text.includes('Tài liệu tham khảo y khoa'));
    assert(r.text.includes('care-card-urgent'));

    r = await req(readerJar, '/gioi-thieu');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('Chính sách biên tập'));
    assert(r.text.includes('mailto:phuclam142@gmail.com'), 'About page must show email contact link');
    assert(r.text.includes('115'), 'About page must show emergency 115 notice');

    r = await req(readerJar, '/hoi-dap');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('Hỏi đáp Y khoa'));
    assert(r.text.includes('name="privacy_consent"'), 'FAQ form must include privacy_consent checkbox');
    assert(r.text.includes('giáo dục sức khỏe'), 'FAQ must clearly state educational disclaimer');

    r = await req(readerJar, '/search?q=huy%E1%BA%BFt+%C3%A1p');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('Kiến thức phòng ngừa tăng huyết áp'));

    r = await req(readerJar, '/category/noi-khoa');
    assert.strictEqual(r.status, 200);

    // 7. Moderated comment flow
    r = await req(readerJar, '/api/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_id: postId,
        author_name: 'Nguyễn Văn A',
        author_email: 'a@example.com',
        content: 'Bài viết rất hữu ích, cảm ơn bác sĩ!'
      })
    });
    assert.strictEqual(r.status, 200);

    r = await req(readerJar, `/post/${slug}`);
    assert(!r.text.includes('Bài viết rất hữu ích, cảm ơn bác sĩ!'), 'Pending comment must stay hidden');

    r = await req(jar, '/admin/comments?status=pending');
    csrf = extractCsrf(r.text);
    const approveMatch = r.text.match(/action="\/admin\/comments\/(\d+)\/approve"/);
    assert(approveMatch);
    await req(jar, `/admin/comments/${approveMatch[1]}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf }).toString()
    });

    r = await req(readerJar, `/post/${slug}`);
    assert(r.text.includes('Bài viết rất hữu ích, cảm ơn bác sĩ!'), 'Approved comment must appear');

    // 8. Reader question flow (require_consent enforcement + normal submission)
    const missingConsent = await req(readerJar, '/api/questions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender_name: 'Trần Văn C',
        specialty: 'Da liễu',
        question: 'Thiếu đồng ý?',
        require_consent: '1'
      })
    });
    assert.strictEqual(missingConsent.status, 400, 'Question with require_consent=1 must reject missing privacy_consent');

    await req(readerJar, '/api/questions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender_name: 'Trần Văn B',
        sender_contact: 'b@example.com',
        specialty: 'Da liễu',
        question: 'Câu hỏi kiểm thử tự động?'
      })
    });

    r = await req(jar, '/admin/questions?status=pending');
    csrf = extractCsrf(r.text);
    const qMatch = r.text.match(/action="\/admin\/questions\/(\d+)\/answer"/);
    assert(qMatch);
    await req(jar, `/admin/questions/${qMatch[1]}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf, answer: 'Giải đáp kiểm thử.', is_public: '1' }).toString()
    });
    r = await req(readerJar, '/hoi-dap');
    assert(r.text.includes('Câu hỏi kiểm thử tự động?'));

    // 9. Document upload & external link sharing
    r = await req(jar, '/admin/documents');
    csrf = extractCsrf(r.text);

    const docForm = new FormData();
    docForm.append('title', 'Tài liệu hướng dẫn thử nghiệm');
    docForm.append('category', 'medical');
    docForm.append('file', new Blob(['Noi dung tai lieu'], { type: 'text/plain' }), 'huong-dan.txt');
    await req(jar, `/admin/documents?_csrf=${encodeURIComponent(csrf)}`, { method: 'POST', body: docForm });

    const linkForm = new FormData();
    linkForm.append('title', 'Hướng dẫn ESC Tăng huyết áp');
    linkForm.append('category', 'medical');
    linkForm.append('external_url', 'https://example.com/esc-guideline');
    await req(jar, `/admin/documents?_csrf=${encodeURIComponent(csrf)}`, { method: 'POST', body: linkForm });

    const linkForm2 = new FormData();
    linkForm2.append('title', 'Hướng dẫn ESC Tăng huyết áp');
    linkForm2.append('category', 'medical');
    linkForm2.append('external_url', 'https://example.com/esc-guideline');
    await req(jar, `/admin/documents?_csrf=${encodeURIComponent(csrf)}`, { method: 'POST', body: linkForm2 });

    r = await req(readerJar, '/documents');
    assert(r.text.includes('Tài liệu hướng dẫn thử nghiệm'));
    assert(r.text.includes('Hướng dẫn ESC Tăng huyết áp'));
    const escMatches = r.text.match(/Hướng dẫn ESC Tăng huyết áp/g) || [];
    assert.strictEqual(escMatches.length, 1, 'Duplicate external document must not appear twice on /documents');

    // Placeholder [gdrive:...] only post must be excluded from / and /sitemap.xml
    const newPostPage2 = await req(jar, '/admin/posts/new');
    csrf = extractCsrf(newPostPage2.text);
    const placeholderForm = new FormData();
    placeholderForm.append('title', 'Bài nhúng Drive rỗng');
    placeholderForm.append('content', '[gdrive:1AbCdEfGhIjKlMnOpQrStUvWxYz]');
    placeholderForm.append('status', 'published');
    await req(jar, `/admin/posts?_csrf=${encodeURIComponent(csrf)}`, { method: 'POST', body: placeholderForm });

    r = await req(readerJar, '/');
    assert(!r.text.includes('Bài nhúng Drive rỗng'), 'Placeholder gdrive-only post must not appear on homepage');
    assert(r.text.includes('mailto:phuclam142@gmail.com'), 'Homepage sidebar/footer must include email contact link');
    assert(r.text.includes('115'), 'Homepage must include emergency 115 notice');
    assert(!r.text.includes('Đang cập nhật thêm bài viết trong chuyên mục'), 'Homepage must not show empty category placeholder');

    r = await req(readerJar, '/sitemap.xml');
    assert(!r.text.includes('bai-nhung-drive-rong'), 'Placeholder gdrive-only post must not appear in sitemap.xml');

    // 10. Admin live preview (Care Card + Drive embed) & 1-click JSON/SQLite backup
    const previewRes = await req(jar, '/admin/preview', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrf
      },
      body: JSON.stringify({
        content: '> **Cảnh báo:** Đau ngực dữ dội.\n\n[gdrive:1AbCdEfGhIjKlMnOpQrStUvWxYz]'
      })
    });
    assert.strictEqual(previewRes.status, 200);
    const previewJson = JSON.parse(previewRes.text);
    assert(previewJson.html.includes('care-card-urgent'), 'Preview should render urgent care card');
    assert(previewJson.html.includes('drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/preview'), 'Preview should render Drive embed');

    const backupJsonRes = await req(jar, '/admin/backup/json');
    assert.strictEqual(backupJsonRes.status, 200);
    const backupData = JSON.parse(backupJsonRes.text);
    assert(Array.isArray(backupData.posts) && backupData.posts.length >= 1, 'JSON backup should contain posts');
    assert(Array.isArray(backupData.categories) && backupData.categories.length >= 1, 'JSON backup should contain categories');

    const backupDbRes = await req(jar, '/admin/backup/sqlite');
    assert.strictEqual(backupDbRes.status, 200);
    assert(backupDbRes.text.startsWith('SQLite format 3'), 'SQLite backup should return valid SQLite file');

    // 11. SEO & Engagement checks (title, WebSite/FAQPage/BreadcrumbList JSON-LD, robots, sitemap, noindex search, GSC meta)
    r = await req(readerJar, '/');
    assert.strictEqual(r.status, 200);
    assert(!r.text.includes('<title>BS. Ngô Văn Phúc Lâm | BS. Ngô Văn Phúc Lâm</title>'), 'Homepage title should not duplicate siteName');
    assert(r.text.includes('"@type":"WebSite"') || r.text.includes('"@type": "WebSite"'), 'Homepage should include WebSite JSON-LD');
    assert(r.text.includes('Đặt câu hỏi cho Bác sĩ'), 'Sidebar should show engagement CTA');

    r = await req(readerJar, '/robots.txt');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('Sitemap:'));

    r = await req(readerJar, '/sitemap.xml');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('<urlset'));

    r = await req(readerJar, '/search?q=huyet');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('noindex, follow'), 'Search page should have noindex, follow');
    assert(!r.text.includes('<link rel="canonical"'), 'Search page must not emit canonical tag');

    r = await req(readerJar, '/does-not-exist-404');
    assert.strictEqual(r.status, 404);
    assert(r.text.includes('noindex, nofollow'), '404 page should have noindex, nofollow');
    assert(!r.text.includes('<link rel="canonical"'), '404 page must not emit canonical tag');

    r = await req(readerJar, '/favicon.ico');
    assert.strictEqual(r.status, 200, 'favicon.ico should return 200');
    r = await req(readerJar, '/favicon.svg');
    assert.strictEqual(r.status, 200, 'favicon.svg should return 200');

    const legacyRedirects = [
      ['/toa-thuoc/', '/apps/xu-tri-noi-tong-quat/index.html'],
      ['/apps/clinicspeak-md/index.html', '/apps/clinicspeak/index.html'],
      ['/post/ung-dung-hoc-va-thuc-chien-acls-2025-2026', '/post/hoi-sinh-tim-phoi-nang-cao-acls-cap-nhat-2025-2026'],
      ['/post/bai-viet-co-nhung-google-drive-1796349113948', '/documents'],
      ['/category/noi-khoa?page=1', '/category/noi-khoa']
    ];
    for (const [fromPath, toPath] of legacyRedirects) {
      r = await req(readerJar, fromPath);
      assert.strictEqual(r.status, 301, `${fromPath} should 301 redirect`);
      assert.strictEqual(r.headers.get('location'), toPath, `${fromPath} should redirect to ${toPath}`);
    }

    r = await req(readerJar, '/hoi-dap');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('FAQPage'), 'FAQ page with public answers should include FAQPage JSON-LD');

    r = await req(readerJar, `/post/${slug}`);
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('BreadcrumbList'), 'Post page should include BreadcrumbList JSON-LD');
    assert(r.text.includes('readingProgressBar'), 'Post page should include reading progress bar');

    const settingsPage = await req(jar, '/admin/settings');
    csrf = extractCsrf(settingsPage.text);
    const settingsRes = await req(jar, '/admin/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        _csrf: csrf,
        blog_name: 'BS. Ngô Văn Phúc Lâm',
        blog_tagline: 'Chuyên khoa Nội khoa · Da liễu · Thẩm mỹ nội khoa',
        blog_description: 'Cổng thông tin y khoa',
        posts_per_page: '8',
        google_site_verification: '<meta name="google-site-verification" content="test-gsc-token-123" />',
        facebook_page_url: 'https://www.facebook.com/bsngovanphuclam'
      }).toString()
    });
    assert.strictEqual(settingsRes.status, 302);

    r = await req(readerJar, '/');
    assert(r.text.includes('<meta name="google-site-verification" content="test-gsc-token-123">'), 'GSC token should be extracted and rendered');
    assert(r.text.includes('https://www.facebook.com/bsngovanphuclam'), 'Facebook Fanpage URL should render in sidebar/schema');

    // 12. Dermatology self-study hub & 3 foundation textbook apps (Bolognia, Rook, Fitzpatrick)
    r = await req(readerJar, '/tu-hoc');
    assert.strictEqual(r.status, 200);
    for (const expected of ['/tu-hoc/gia-lap-lam-sang', '/tu-hoc/sti-clinic-pro', 'STI Clinic Pro', 'Học Bolognia', 'Học Rook', 'Học Fitzpatrick', 'Bệnh Lý Móng', 'Tóc &amp; Da Đầu', 'Nhiễm Trùng Da', 'Dermatology Diaries']) {
      assert(r.text.includes(expected), `/tu-hoc should list ${expected}`);
    }

    for (const slugItem of ['bolognia', 'rook', 'fitzpatrick', 'gia-lap-lam-sang', 'sti-clinic-pro']) {
      r = await req(readerJar, `/tu-hoc/${slugItem}`);
      assert.strictEqual(r.status, 200, `/tu-hoc/${slugItem} returned ${r.status}`);
      assert(r.text.includes(`/apps/tu-hoc/${slugItem}/index.html`), `/tu-hoc/${slugItem} should embed its app iframe`);
    }

    for (const staticPath of [
      '/apps/tu-hoc/bolognia/index.html',
      '/apps/tu-hoc/bolognia/data/index.json',
      '/apps/tu-hoc/bolognia/lessons/c001.json',
      '/apps/tu-hoc/bolognia/imgp/c001.json',
      '/apps/tu-hoc/rook/index.html',
      '/apps/tu-hoc/rook/data/index.json',
      '/apps/tu-hoc/rook/lessons/c001.json',
      '/apps/tu-hoc/rook/figs/c001.json',
      '/apps/tu-hoc/rook/text/c001.txt',
      '/apps/tu-hoc/fitzpatrick/index.html',
      '/apps/tu-hoc/fitzpatrick/data/lessons.json',
      '/apps/tu-hoc/gia-lap-lam-sang/index.html',
      '/apps/tu-hoc/gia-lap-lam-sang/cases/index.json',
      '/apps/tu-hoc/gia-lap-lam-sang/cases/ca-003.json',
      '/apps/tu-hoc/sti-clinic-pro/index.html'
    ]) {
      // Sách Tự học đã chuyển sang kho drphuclam-assets (GitHub Pages); chỉ kiểm khi có bản tại chỗ
      // hoặc khi đặt TEST_REMOTE_ASSETS=1 (cần mạng tới github.io)
      if (!fs.existsSync(path.join(__dirname, '..', 'public', staticPath)) && process.env.TEST_REMOTE_ASSETS !== '1') continue;
      r = await req(readerJar, staticPath);
      assert.strictEqual(r.status, 200, `Static asset ${staticPath} returned ${r.status}`);
      if (staticPath.endsWith('/index.html')) {
        assert(!r.text.includes('window.__FRAME_PREAMBLE'), `${staticPath} must not contain __FRAME_PREAMBLE`);
        assert(!r.text.includes('chưa đăng nhập Claude'), `${staticPath} must not show Claude login warning`);
      }
      if (staticPath.endsWith('.json')) {
        JSON.parse(r.text);
      }
    }

    r = await req(readerJar, '/sitemap.xml');
    assert.strictEqual(r.status, 200);
    for (const slugItem of ['bolognia', 'rook', 'fitzpatrick', 'sti-clinic-pro']) {
      assert(r.text.includes(`/tu-hoc/${slugItem}`), `sitemap.xml should include /tu-hoc/${slugItem}`);
    }
    assert(r.text.includes('/tu-hoc-noi-khoa/baltazar-hampton-ecg'), 'sitemap.xml should include /tu-hoc-noi-khoa/baltazar-hampton-ecg');

    // 12b. Internal medicine self-study: Baltazar & Hampton ECG
    r = await req(readerJar, '/tu-hoc-noi-khoa');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('/tu-hoc-noi-khoa/baltazar-hampton-ecg'), '/tu-hoc-noi-khoa should list baltazar-hampton-ecg');
    assert(r.text.includes('Tự học ECG (Baltazar &amp; Hampton)'), '/tu-hoc-noi-khoa should show Baltazar & Hampton ECG title');

    r = await req(readerJar, '/tu-hoc-noi-khoa/baltazar-hampton-ecg');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('/apps/tu-hoc/baltazar-hampton-ecg/index.html'), '/tu-hoc-noi-khoa/baltazar-hampton-ecg should embed its app iframe');

    r = await req(readerJar, '/apps/tu-hoc/baltazar-hampton-ecg/index.html');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('./data/ecg-data.json'), 'ECG app should load external ecg-data.json');

    r = await req(readerJar, '/apps/tu-hoc/baltazar-hampton-ecg/data/ecg-data.json');
    assert.strictEqual(r.status, 200);
    const ecgData = JSON.parse(r.text);
    assert.strictEqual(ecgData.chapters.length, 27, 'ecg-data.json should have 27 chapters');
    assert(ecgData.chapters.every(c => Array.isArray(c.detailedSections) && c.detailedSections.length >= 4), 'Every chapter should have detailedSections');
    assert.strictEqual(ecgData.hampton150.length, 150, 'ecg-data.json should have 150 Hampton cases');
    assert.strictEqual(ecgData.quizBank.length, 22, 'ecg-data.json should have 22 Baltazar quiz cases');

    r = await req(readerJar, '/apps/tu-hoc/baltazar-hampton-ecg/assets/hampton-150/ecg_001.jpg');
    assert.strictEqual(r.status, 200, 'ECG sample image should be served with 200');

    // 13. Guideline mới (43 Vietnamese guidelines + renamed category + redirect)
    r = await req(readerJar, '/');
    assert(r.text.includes('Guideline mới'), 'Header nav should show Guideline mới');
    assert(!r.text.includes('Guideline Da liễu'), 'Header nav must not show old Guideline Da liễu');

    r = await req(readerJar, '/category/guideline-da-lieu');
    assert.strictEqual(r.status, 301, 'Old guideline-da-lieu URL should 301 redirect');
    assert.strictEqual(r.headers.get('location'), '/category/guideline-moi');

    r = await req(readerJar, '/category/guideline-moi');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('43 tài liệu PDF tiếng Việt'), 'Guideline mới page should show 43 PDF count');
    assert(r.text.includes('Viêm da cơ địa'), 'Guideline mới page should list dermatology guideline');

    r = await req(readerJar, '/category/guideline-moi?specialty=da-lieu');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('Da liễu (<span class="group-visible-count">5</span> tài liệu)'), 'Filtered da-lieu tab should show 5 items');
    assert(!r.text.includes('Tim mạch (<span class="group-visible-count">'), 'Filtered da-lieu tab should not show Tim mạch group');

    r = await req(readerJar, '/guideline-moi/xem/euroguiderm-2025-viem-da-co-dia');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('/guidelines/01_Da_Lieu/2025_EuroGuiDerm_Atopic_Eczema_Living_Update-VN.pdf'), 'Viewer should embed PDF iframe');

    if (fs.existsSync(path.join(__dirname, '..', 'public', 'guidelines', '01_Da_Lieu', '2025_EuroGuiDerm_Atopic_Eczema_Living_Update-VN.pdf'))) {
      const pdfHead = await fetch(`${BASE}/guidelines/01_Da_Lieu/2025_EuroGuiDerm_Atopic_Eczema_Living_Update-VN.pdf?download=1`);
      assert.strictEqual(pdfHead.status, 200);
      assert(pdfHead.headers.get('content-type').includes('application/pdf'));
      assert((pdfHead.headers.get('content-disposition') || '').includes('attachment'));
      await pdfHead.body?.cancel();
    }

    for (const catalogUrl of ['/tu-hoc', '/tu-hoc-noi-khoa', '/tu-hoc-tham-my-noi-khoa', '/app-thu-vi']) {
      r = await req(readerJar, catalogUrl);
      assert.strictEqual(r.status, 200, `${catalogUrl} returned ${r.status}`);
      assert(r.text.includes('data-catalog-search'), `${catalogUrl} must include instant search input`);
      assert(r.text.includes('/js/catalog-filter.js'), `${catalogUrl} must load /js/catalog-filter.js`);
    }
    r = await req(readerJar, '/js/catalog-filter.js');
    assert.strictEqual(r.status, 200, '/js/catalog-filter.js must return 200');

    console.log('ALL_TESTS_PASSED');
  } catch (err) {
    console.error('TEST_FAILED:', err);
    if (stderr) console.error('SERVER_STDERR:', stderr);
    process.exitCode = 1;
  } finally {
    child.kill();
    try { if (fs.existsSync(TEMP_DB)) fs.unlinkSync(TEMP_DB); } catch (e) { /* ignore */ }
    try { fs.rmSync(TEMP_UPLOAD_DIR, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

run();
