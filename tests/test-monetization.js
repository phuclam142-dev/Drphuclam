'use strict';
const assert = require('assert');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const { calculateBookPriceVnd, countPdfPages } = require('../services/pdfPageCount');
const { getAllLearningApps, resolveAppFromRequestPath } = require('../services/appCatalog');
const { filterBookJsFile } = require('../services/appPaywall');

const PROJECT_DIR = path.resolve(__dirname, '..');
const TEST_PORT = 3209;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TEMP_DB = path.join(os.tmpdir(), `doctor-blog-money-${Date.now()}.db`);
const TEMP_UPLOAD_DIR = path.join(os.tmpdir(), `doctor-blog-money-uploads-${Date.now()}`);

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
  if (cookie) headers.Cookie = cookie;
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
    } catch { /* wait */ }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('Test server failed to start');
}

function extractCsrf(html) {
  const m = html.match(/name="_csrf"\s+value="([^"]+)"/);
  assert(m && m[1], 'Missing _csrf token');
  return m[1];
}

function makeSamplePdfBuffer(pageCount) {
  return Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Count ${pageCount} /Kids [] >>\nendobj\n%%EOF\n`, 'latin1');
}

async function runUnitChecks() {
  assert.strictEqual(calculateBookPriceVnd(1), 10000);
  assert.strictEqual(calculateBookPriceVnd(500), 10000);
  assert.strictEqual(calculateBookPriceVnd(501), 20000);
  assert.strictEqual(calculateBookPriceVnd(1000), 20000);
  assert.strictEqual(calculateBookPriceVnd(1001), 30000);

  const tmpPdf = path.join(os.tmpdir(), `sample-pages-${Date.now()}.pdf`);
  fs.writeFileSync(tmpPdf, makeSamplePdfBuffer(720));
  assert.strictEqual(countPdfPages(tmpPdf), 720);
  fs.unlinkSync(tmpPdf);

  const allApps = getAllLearningApps();
  assert.strictEqual(allApps.length, 26, 'Phải đủ 26 app học');
  assert.strictEqual(allApps.filter(a => a.tier === 'textbook' && a.defaultPriceVnd === 30000).length, 5, 'Phải có 5 đại giáo trình 30.000đ');
  assert.strictEqual(allApps.filter(a => a.tier === 'standard' && a.defaultPriceVnd === 10000).length, 21, 'Phải có 21 app học 10.000đ');
  assert(allApps.every(a => a.freePercent === 50 && a.totalUnits > 0), 'Mọi app đều free 50% nội dung và có totalUnits > 0');

  const botoxResolved = resolveAppFromRequestPath('/apps/tu-hoc/botulinum-toxin/data/book_content.js');
  assert.strictEqual(botoxResolved.app.slug, 'botulinum-toxin-benedetto');
  const aclsResolved = resolveAppFromRequestPath('/apps/acls-trainer.html');
  assert.strictEqual(aclsResolved.app.slug, 'acls');

  const sampleBookJs = 'window.BOOK_CHAPTERS = ' + JSON.stringify([
    { number: 1, title: 'Ch 1', sections: [{ id: 's1', blocks: [{ text: 'Full 1' }] }] },
    { number: 2, title: 'Ch 2', sections: [{ id: 's2', blocks: [{ text: 'Full 2' }] }] },
    { number: 3, title: 'Ch 3', sections: [{ id: 's3', blocks: [{ text: 'Full 3' }] }] },
    { number: 4, title: 'Ch 4', sections: [{ id: 's4', blocks: [{ text: 'SECRET_4' }] }] }
  ]) + ';';
  const filteredJs = filterBookJsFile('book_content.js', sampleBookJs, { totalUnits: 4, freePercent: 50 }, 10000);
  assert(filteredJs.includes('Full 1') && filteredJs.includes('Full 2'), 'Phải giữ 50% đầu (chương 1-2)');
  assert(!filteredJs.includes('Full 3') && !filteredJs.includes('SECRET_4'), '50% sau (chương 3-4) phải bị ẩn nội dung');
  assert(filteredJs.includes('_locked'), 'Chương khóa phải gắn cờ _locked');
}

async function run() {
  await runUnitChecks();

  const WEBHOOK_TOKEN = 'test-webhook-secret-xyz';
  const WORKER_KEY = 'test-worker-secret-abc';
  const ADMIN_PASS = 'BSLAM-TestPass-2026';

  const child = spawn(process.execPath, ['server.js'], {
    cwd: PROJECT_DIR,
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      DB_PATH: TEMP_DB,
      UPLOAD_DIR: TEMP_UPLOAD_DIR,
      SESSION_SECRET: 'test-money-secret-fixed',
      ADMIN_INIT_PASSWORD: 'test-admin-pass-123',
      FORCE_LOCAL_DB: '1',
      SKIP_DOTENV: '1',
      TURSO_DATABASE_URL: '',
      TURSO_AUTH_TOKEN: '',
      PAYMENT_BANK_CODE: 'MB',
      PAYMENT_ACCOUNT_NO: '0123456789',
      PAYMENT_ACCOUNT_NAME: 'NGO VAN PHUC LAM',
      SEPAY_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
      WORKER_API_KEY: WORKER_KEY,
      PAYWALL_ADMIN_PASS: ADMIN_PASS
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stderr = '';
  child.stderr.on('data', d => { stderr += d.toString(); });

  try {
    await waitForServer();
    const guest = new CookieJar();
    const device2 = new CookieJar();
    const admin = new CookieJar();

    // 1. /dich-sach/ renders new paid desktop-worker page (no free web quick translate)
    let r = await req(guest, '/dich-sach/');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('10.000đ'), '/dich-sach/ phải hiển thị giá 10.000đ');
    assert(r.text.includes('500 trang'), '/dich-sach/ phải hiển thị mốc 500 trang');
    assert(!r.text.includes('MedBook Gói D'), '/dich-sach/ không còn bản miễn phí MedBook Gói D');

    // 2. Reject invalid non-PDF upload
    const badForm = new FormData();
    badForm.append('file', new Blob(['NOT_A_PDF'], { type: 'application/pdf' }), 'fake.pdf');
    r = await req(guest, '/api/dich-sach/orders', { method: 'POST', body: badForm });
    assert.strictEqual(r.status, 400, 'File giả PDF phải bị từ chối 400');

    // 3. Upload valid 720-page PDF -> price 20.000đ
    const pdfBuf = makeSamplePdfBuffer(720);
    const okForm = new FormData();
    okForm.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'Harrison_Ch1.pdf');
    okForm.append('customer_name', 'BS Test');
    okForm.append('customer_contact', 'test@example.com');
    r = await req(guest, '/api/dich-sach/orders', { method: 'POST', body: okForm });
    assert.strictEqual(r.status, 201, `Upload PDF failed: ${r.text}`);
    const bookOrder = JSON.parse(r.text);
    assert.strictEqual(bookOrder.pageCount, 720);
    assert.strictEqual(bookOrder.amountVnd, 20000);
    assert.strictEqual(bookOrder.status, 'pending_payment');
    assert(bookOrder.qrUrl.includes('img.vietqr.io'));

    // 4. Reject invalid webhook token
    r = await req(guest, '/api/payments/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Apikey WRONG' },
      body: JSON.stringify({ transferType: 'in', transferAmount: 20000, content: bookOrder.orderCode })
    });
    assert.strictEqual(r.status, 401);

    // 5. Valid SePay webhook marks book order paid_queued
    r = await req(guest, '/api/payments/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Apikey ${WEBHOOK_TOKEN}` },
      body: JSON.stringify({ transferType: 'in', transferAmount: 20000, content: `CK ${bookOrder.orderCode}`, referenceCode: 'FT123' })
    });
    assert.strictEqual(r.status, 200);
    const wh1 = JSON.parse(r.text);
    assert.strictEqual(wh1.paid, true);
    assert.strictEqual(wh1.kind, 'book');

    // 6. Desktop worker full lifecycle: next -> claim -> source -> progress -> complete
    const workerHeaders = { Authorization: `Bearer ${WORKER_KEY}` };
    r = await req(new CookieJar(), '/api/worker/book-orders/next?workerId=pc-test&engine=packd', { headers: workerHeaders });
    assert.strictEqual(r.status, 200);
    const nextJob = JSON.parse(r.text);
    assert.strictEqual(nextJob.order.order_code, bookOrder.orderCode);

    r = await req(new CookieJar(), `/api/worker/book-orders/${bookOrder.orderCode}/claim`, {
      method: 'POST',
      headers: { ...workerHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ workerId: 'pc-test' })
    });
    assert.strictEqual(r.status, 200);

    const srcRes = await fetch(`${BASE}/api/worker/book-orders/${bookOrder.orderCode}/source`, { headers: workerHeaders });
    assert.strictEqual(srcRes.status, 200);
    const srcArr = Buffer.from(await srcRes.arrayBuffer());
    assert(srcArr.toString('latin1').startsWith('%PDF-'));

    r = await req(new CookieJar(), `/api/worker/book-orders/${bookOrder.orderCode}/progress`, {
      method: 'POST',
      headers: { ...workerHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ workerId: 'pc-test', progressPct: 55, progressStage: 'Đang dịch phần 2/3' })
    });
    assert.strictEqual(r.status, 200);

    const resultPdf = makeSamplePdfBuffer(720);
    const doneForm = new FormData();
    doneForm.append('resultFilename', 'Harrison_Ch1 - VN.pdf');
    doneForm.append('file', new Blob([resultPdf], { type: 'application/pdf' }), 'Harrison_Ch1 - VN.pdf');
    r = await req(new CookieJar(), `/api/worker/book-orders/${bookOrder.orderCode}/complete`, {
      method: 'POST',
      headers: workerHeaders,
      body: doneForm
    });
    assert.strictEqual(r.status, 200);

    // 7. Customer downloads result with valid token; invalid token rejected
    r = await req(guest, `/api/dich-sach/orders/${bookOrder.orderCode}/download?token=BADTOKEN`);
    assert.strictEqual(r.status, 403);

    r = await req(guest, `/api/dich-sach/orders/${bookOrder.orderCode}?token=${bookOrder.accessToken}`);
    assert.strictEqual(r.status, 200);
    const doneStatus = JSON.parse(r.text);
    assert.strictEqual(doneStatus.status, 'completed');
    assert(doneStatus.downloadUrl);

    const dlRes = await fetch(BASE + doneStatus.downloadUrl);
    assert.strictEqual(dlRes.status, 200);
    assert((dlRes.headers.get('content-type') || '').includes('application/pdf'));
    await dlRes.body?.cancel();

    // 8. Paywall gating on learning apps (guest sees first 50% of content free)
    r = await req(guest, '/apps/tu-hoc/baltazar-hampton-ecg/index.html');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('window.__BSL_PAYWALL__'), 'Phải chèn cấu hình paywall vào HTML app');
    assert(r.text.includes('/js/app-paywall-gate.js'), 'Phải chèn script gate vào HTML app');

    r = await req(guest, '/apps/acls-trainer.html');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('window.__BSL_PAYWALL__'), 'ACLS trainer phải chèn paywall');

    r = await req(guest, '/apps/tu-hoc/gia-lap-lam-sang/cases/ca-011.json');
    assert.strictEqual(r.status, 200, '50% ca đầu (ca-011 là ca thứ 11/22) phải miễn phí');
    r = await req(guest, '/apps/tu-hoc/gia-lap-lam-sang/cases/ca-012.json');
    assert.strictEqual(r.status, 402, '50% ca sau (ca-012 là ca thứ 12/22) phải trả HTTP 402');
    r = await req(guest, '/apps/tu-hoc/gia-lap-lam-sang/cases/ca-099.json');
    assert.strictEqual(r.status, 402, 'Ca cuối (ca-099) phải trả HTTP 402');

    r = await req(guest, '/apps/tu-hoc/baltazar-hampton-ecg/data/ecg-data.json');
    assert.strictEqual(r.status, 200);
    const lockedEcg = JSON.parse(r.text);
    assert.strictEqual(lockedEcg.chapters.length, 27, 'Giữ nguyên cấu trúc 27 chương');
    assert(!lockedEcg.chapters[13]._locked, '50% đầu (chương 14/27) phải mở miễn phí');
    assert.strictEqual(lockedEcg.chapters[14]._locked, true, 'Chương 15/27 phải bị khóa');
    assert(lockedEcg.chapters[14].detailedSections.length >= 4, 'Giữ stub >= 4 section cho test verify.js');
    assert.strictEqual(lockedEcg.hampton150.length, 150);
    assert(!lockedEcg.hampton150[74]._locked, 'Ca Hampton 75/150 phải mở miễn phí');
    assert.strictEqual(lockedEcg.hampton150[75]._locked, true, 'Ca Hampton 76/150 phải bị khóa');

    // 9. App purchase -> webhook -> cookie unlock -> full data unlocked
    r = await req(guest, '/api/paywall/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_slug: 'baltazar-hampton-ecg', customer_contact: 'bs@example.com' })
    });
    assert.strictEqual(r.status, 201);
    const appOrder = JSON.parse(r.text);
    assert.strictEqual(appOrder.amountVnd, 10000);

    r = await req(guest, '/api/payments/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Apikey ${WEBHOOK_TOKEN}` },
      body: JSON.stringify({ transferType: 'in', transferAmount: 10000, content: appOrder.orderCode })
    });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(JSON.parse(r.text).paid, true);

    r = await req(guest, `/api/paywall/orders/${appOrder.orderCode}`);
    assert.strictEqual(r.status, 200);
    const pollApp = JSON.parse(r.text);
    assert.strictEqual(pollApp.paid, true);

    r = await req(guest, '/apps/tu-hoc/baltazar-hampton-ecg/data/ecg-data.json');
    const unlockedEcg = JSON.parse(r.text);
    assert(!unlockedEcg.chapters[14]._locked, 'Sau khi thanh toán chương 15 phải mở khóa toàn bộ');

    // 10. Redeem unlock key on a second device
    r = await req(device2, '/api/paywall/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pollApp.unlockKey })
    });
    assert.strictEqual(r.status, 200);
    r = await req(device2, '/apps/tu-hoc/baltazar-hampton-ecg/data/ecg-data.json');
    assert(!JSON.parse(r.text).chapters[14]._locked, 'Thiết bị thứ 2 nhập mã phải mở khóa được');

    // 10b. Admin Pass unlocks ALL apps on a brand-new device without /admin login + bypasses QR on /dich-sach/
    const device3 = new CookieJar();
    r = await req(device3, '/api/paywall/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'WRONG-PASS' })
    });
    assert.strictEqual(r.status, 404, 'Pass Admin sai phải bị từ chối');

    r = await req(device3, '/api/paywall/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: ADMIN_PASS })
    });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(JSON.parse(r.text).isAdminPass, true);
    r = await req(device3, '/apps/tu-hoc/baltazar-hampton-ecg/data/ecg-data.json');
    assert(!JSON.parse(r.text).chapters[14]._locked, 'Pass Admin phải mở khóa ECG');
    r = await req(device3, '/apps/tu-hoc/gia-lap-lam-sang/cases/ca-099.json');
    assert.strictEqual(r.status, 200, 'Pass Admin phải mở khóa cả ca-099 Giả lập');

    const passBookForm = new FormData();
    passBookForm.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'AdminPass_Book.pdf');
    passBookForm.append('admin_pass', ADMIN_PASS);
    r = await req(device3, '/api/dich-sach/orders', { method: 'POST', body: passBookForm });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(JSON.parse(r.text).status, 'paid_queued', 'Pass Admin trên /dich-sach/ phải đưa thẳng vào hàng đợi');

    // 11. Admin bypasses paywall & accesses /admin/orders
    r = await req(admin, '/auth/login');
    let csrf = extractCsrf(r.text);
    r = await req(admin, '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf, username: 'admin', password: 'test-admin-pass-123' }).toString()
    });
    assert.strictEqual(r.status, 302);

    r = await req(admin, '/apps/tu-hoc/baltazar-hampton-ecg/data/ecg-data.json');
    assert(!JSON.parse(r.text).chapters[14]._locked, 'Admin đăng nhập phải vượt paywall');

    r = await req(admin, '/admin/orders');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes(bookOrder.orderCode), '/admin/orders phải hiển thị đơn dịch sách');
    assert(r.text.includes(appOrder.unlockKey), '/admin/orders phải hiển thị đơn app');

    // Admin creates manual gift key for all-apps
    csrf = extractCsrf(r.text);
    r = await req(admin, '/admin/orders/app/create-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf, app_slug: 'all-apps', customer_contact: 'Gift test' }).toString()
    });
    assert.strictEqual(r.status, 302);
    const giftLoc = r.headers.get('location') || '';
    const giftKey = decodeURIComponent((giftLoc.match(/key=([^&]+)/) || [])[1] || '');
    assert(giftKey.startsWith('AP'), 'Mã quà tặng phải bắt đầu bằng AP');

    // 12. Hub pages display pricing badges
    for (const url of ['/tu-hoc', '/tu-hoc-noi-khoa', '/tu-hoc-tham-my-noi-khoa']) {
      r = await req(guest, url);
      assert.strictEqual(r.status, 200);
      assert(r.text.includes('Free 50%'), `${url} phải hiển thị nhãn Free 50%`);
    }

    console.log('MONETIZATION_TESTS_PASSED');
  } catch (err) {
    console.error('MONETIZATION_TEST_FAILED:', err);
    if (stderr) console.error('SERVER_STDERR:', stderr);
    process.exitCode = 1;
  } finally {
    child.kill();
    try { if (fs.existsSync(TEMP_DB)) fs.unlinkSync(TEMP_DB); } catch { /* ignore */ }
    try { fs.rmSync(TEMP_UPLOAD_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

run();
