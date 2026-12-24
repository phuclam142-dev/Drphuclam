'use strict';
const assert = require('assert');
const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const PROJECT_DIR = path.resolve(__dirname, '..');
const TEST_PORT = 3219;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TEMP_DB = path.join(os.tmpdir(), `doctor-blog-tg-${Date.now()}.db`);
const TEMP_UPLOAD_DIR = path.join(os.tmpdir(), `doctor-blog-tg-uploads-${Date.now()}`);
const TG_SECRET = 'test-tg-webhook-secret';
const WEBHOOK_TOKEN = 'test-sepay-token-tg';
const WORKER_KEY = 'test-worker-key-tg';
const ADMIN_CHAT_ID = '999999';
const USER_CHAT_ID = 1234567;

const SAMPLE_PDF_BUF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Count 120 /Kids [] >>\nendobj\n%%EOF\n',
  'latin1'
);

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

function startMockTelegramServer() {
  const calls = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const rawBuf = Buffer.concat(chunks);
      const url = req.url || '';

      if (url.startsWith('/file/bot') && url.endsWith('/sample.pdf')) {
        calls.push({ method: 'downloadFile', url });
        res.writeHead(200, { 'Content-Type': 'application/pdf' });
        return res.end(SAMPLE_PDF_BUF);
      }

      const m = url.match(/\/bot[^/]+\/([a-zA-Z0-9_]+)$/);
      const method = m ? m[1] : 'unknown';
      const contentType = req.headers['content-type'] || '';
      let body = {};
      if (contentType.includes('application/json')) {
        try { body = JSON.parse(rawBuf.toString('utf8')); } catch {}
      } else {
        body = { rawLength: rawBuf.length, rawSnippet: rawBuf.toString('utf8').slice(0, 2000) };
      }
      calls.push({ method, body });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (method === 'getFile') {
        return res.end(JSON.stringify({ ok: true, result: { file_id: body.file_id, file_path: 'sample.pdf' } }));
      }
      return res.end(JSON.stringify({ ok: true, result: { message_id: calls.length } }));
    });
  });

  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, calls });
    });
  });
}

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('Test server failed to start');
}

function waitForCall(calls, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      const found = calls.find(predicate);
      if (found) { clearInterval(timer); return resolve(found); }
      if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        return reject(new Error('Timed out waiting for mock Telegram call. Calls: ' + JSON.stringify(calls.map(c => c.method))));
      }
    }, 50);
  });
}

function sendTgWebhook(payload, secret = TG_SECRET) {
  return fetch(`${BASE}/api/telegram/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Bot-Api-Secret-Token': secret
    },
    body: JSON.stringify(payload)
  });
}

async function run() {
  const mock = await startMockTelegramServer();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: PROJECT_DIR,
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      DB_PATH: TEMP_DB,
      UPLOAD_DIR: TEMP_UPLOAD_DIR,
      SESSION_SECRET: 'test-tg-session-secret',
      ADMIN_INIT_PASSWORD: 'test-admin-pass-123',
      FORCE_LOCAL_DB: '1',
      SKIP_DOTENV: '1',
      TURSO_DATABASE_URL: '',
      TURSO_AUTH_TOKEN: '',
      TELEGRAM_API_BASE: `http://127.0.0.1:${mock.port}`,
      TELEGRAM_BOT_TOKEN: 'test-bot-token-123',
      TELEGRAM_WEBHOOK_SECRET: TG_SECRET,
      TELEGRAM_ADMIN_CHAT_ID: ADMIN_CHAT_ID,
      TELEGRAM_BOT_USERNAME: 'BsLamTestBot',
      PAYMENT_BANK_CODE: 'MB',
      PAYMENT_ACCOUNT_NO: '0123456789',
      PAYMENT_ACCOUNT_NAME: 'NGO VAN PHUC LAM',
      SEPAY_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
      WORKER_API_KEY: WORKER_KEY
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', d => { stderr += d.toString(); });

  try {
    await waitForServer();

    // 1. Reject invalid secret token
    let r = await sendTgWebhook({ message: { chat: { id: USER_CHAT_ID }, from: { id: USER_CHAT_ID }, text: '/start' } }, 'WRONG');
    assert.strictEqual(r.status, 401);

    // 2. /start shows main inline keyboard menu
    r = await sendTgWebhook({
      update_id: 1,
      message: { chat: { id: USER_CHAT_ID }, from: { id: USER_CHAT_ID, first_name: 'Nam', username: 'nam_test' }, text: '/start' }
    });
    assert.strictEqual(r.status, 200);
    const startMsg = await waitForCall(mock.calls, c => c.method === 'sendMessage' && String(c.body.chat_id) === String(USER_CHAT_ID) && c.body.reply_markup);
    assert(startMsg.body.text.includes('Ngô Văn Phúc Lâm'));

    // 3. /guideline viêm da returns dermatology guideline link
    mock.calls.length = 0;
    r = await sendTgWebhook({
      update_id: 2,
      message: { chat: { id: USER_CHAT_ID }, from: { id: USER_CHAT_ID, first_name: 'Nam' }, text: '/guideline viêm da' }
    });
    assert.strictEqual(r.status, 200);
    const glMsg = await waitForCall(mock.calls, c => c.method === 'sendMessage' && c.body.text.includes('/guideline-moi/xem/'));
    assert(glMsg.body.text.toLowerCase().includes('viêm da'));

    // 4. Buy app via callback -> sendPhoto VietQR -> SePay webhook -> bot sends unlock key & alerts admin
    mock.calls.length = 0;
    r = await sendTgWebhook({
      update_id: 3,
      callback_query: {
        id: 'cq-buy-1',
        from: { id: USER_CHAT_ID, first_name: 'Nam', username: 'nam_test' },
        message: { chat: { id: USER_CHAT_ID } },
        data: 'app_buy:baltazar-hampton-ecg'
      }
    });
    assert.strictEqual(r.status, 200);
    const qrPhoto = await waitForCall(mock.calls, c => c.method === 'sendPhoto' && String(c.body.chat_id) === String(USER_CHAT_ID));
    const apMatch = qrPhoto.body.caption.match(/AP[A-Z0-9]{6}/);
    assert(apMatch, 'VietQR caption must include APxxxxxx');
    const apCode = apMatch[0];

    mock.calls.length = 0;
    const payAppRes = await fetch(`${BASE}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Apikey ${WEBHOOK_TOKEN}` },
      body: JSON.stringify({ transferType: 'in', transferAmount: 10000, content: `CK ${apCode}` })
    });
    assert.strictEqual(payAppRes.status, 200);
    await waitForCall(mock.calls, c => c.method === 'sendMessage' && String(c.body.chat_id) === String(USER_CHAT_ID) && c.body.text.includes(apCode) && c.body.text.includes('Mở khóa thành công'));
    await waitForCall(mock.calls, c => c.method === 'sendMessage' && String(c.body.chat_id) === ADMIN_CHAT_ID && c.body.text.includes(apCode));

    // 5. Send PDF document -> bot downloads -> creates 120-page order (10.000đ) -> webhook -> worker completes -> bot calls sendDocument!
    mock.calls.length = 0;
    r = await sendTgWebhook({
      update_id: 4,
      message: {
        chat: { id: USER_CHAT_ID },
        from: { id: USER_CHAT_ID, first_name: 'Nam', username: 'nam_test' },
        document: { file_id: 'doc-123', file_name: 'Cardio_Book.pdf', mime_type: 'application/pdf', file_size: SAMPLE_PDF_BUF.length }
      }
    });
    assert.strictEqual(r.status, 200);
    const pdfQr = await waitForCall(mock.calls, c => c.method === 'sendPhoto' && String(c.body.chat_id) === String(USER_CHAT_ID) && c.body.caption.includes('120 trang'));
    const dsMatch = pdfQr.body.caption.match(/DS[A-Z0-9]{6}/);
    assert(dsMatch, 'PDF VietQR caption must include DSxxxxxx');
    const dsCode = dsMatch[0];

    // Pay book order via SePay webhook
    mock.calls.length = 0;
    await fetch(`${BASE}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Apikey ${WEBHOOK_TOKEN}` },
      body: JSON.stringify({ transferType: 'in', transferAmount: 10000, content: dsCode })
    });
    await waitForCall(mock.calls, c => c.method === 'sendMessage' && String(c.body.chat_id) === String(USER_CHAT_ID) && c.body.text.includes('Đã nhận thanh toán'));

    // Worker completes order -> bot sends translated PDF document directly to user
    mock.calls.length = 0;
    const doneForm = new FormData();
    doneForm.append('resultFilename', 'Cardio_Book - VN.pdf');
    doneForm.append('file', new Blob([SAMPLE_PDF_BUF], { type: 'application/pdf' }), 'Cardio_Book - VN.pdf');
    r = await fetch(`${BASE}/api/worker/book-orders/${dsCode}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${WORKER_KEY}` },
      body: doneForm
    });
    assert.strictEqual(r.status, 200);
    const docSent = await waitForCall(mock.calls, c => c.method === 'sendDocument' && c.body.rawSnippet.includes('Cardio_Book - VN.pdf'));
    assert(docSent, 'Bot must call sendDocument to deliver translated PDF');

    // 6. /hoidap flow saves question & notifies admin
    mock.calls.length = 0;
    await sendTgWebhook({
      update_id: 5,
      callback_query: {
        id: 'cq-ask-1',
        from: { id: USER_CHAT_ID, first_name: 'Nam', username: 'nam_test' },
        message: { chat: { id: USER_CHAT_ID } },
        data: 'menu:ask'
      }
    });
    await sendTgWebhook({
      update_id: 6,
      message: { chat: { id: USER_CHAT_ID }, from: { id: USER_CHAT_ID, first_name: 'Nam', username: 'nam_test' }, text: 'Tôi bị mẩn ngứa hai tuần không hết thì nên làm gì?' }
    });
    await waitForCall(mock.calls, c => c.method === 'sendMessage' && String(c.body.chat_id) === ADMIN_CHAT_ID && c.body.text.includes('mẩn ngứa'));

    // 7. /tim searches published posts
    mock.calls.length = 0;
    await sendTgWebhook({
      update_id: 7,
      message: { chat: { id: USER_CHAT_ID }, from: { id: USER_CHAT_ID, first_name: 'Nam' }, text: '/tim' }
    });
    await waitForCall(mock.calls, c => c.method === 'sendMessage' && String(c.body.chat_id) === String(USER_CHAT_ID) && c.body.text.includes('/post/'));

    // 8. Admin /admin/telegram page & sync webhook calls setWebhook + setMyCommands
    const admin = new CookieJar();
    r = await req(admin, '/auth/login');
    const csrf1 = (r.text.match(/name="_csrf"\s+value="([^"]+)"/) || [])[1];
    await req(admin, '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf1, username: 'admin', password: 'test-admin-pass-123' }).toString()
    });
    r = await req(admin, '/admin/telegram');
    assert.strictEqual(r.status, 200);
    assert(r.text.includes('BsLamTestBot'));
    const csrf2 = (r.text.match(/name="_csrf"\s+value="([^"]+)"/) || [])[1];

    mock.calls.length = 0;
    r = await req(admin, '/admin/telegram/sync-webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf2 }).toString()
    });
    assert.strictEqual(r.status, 302);
    assert((r.headers.get('location') || '').includes('success=webhook_synced'));
    assert(mock.calls.some(c => c.method === 'setWebhook'));
    assert(mock.calls.some(c => c.method === 'setMyCommands'));

    // Footer link appears when telegram_bot_username is configured
    r = await req(new CookieJar(), '/');
    assert(r.text.includes('https://t.me/BsLamTestBot'));

    // 9. New order alerts from Website + Admin 1-tap approval via Telegram
    mock.calls.length = 0;
    const webBookForm = new FormData();
    webBookForm.append('file', new Blob([SAMPLE_PDF_BUF], { type: 'application/pdf' }), 'Web_Order_Book.pdf');
    webBookForm.append('customer_name', 'BS Web');
    webBookForm.append('customer_contact', 'web@example.com');
    r = await fetch(`${BASE}/api/dich-sach/orders`, { method: 'POST', body: webBookForm });
    assert.strictEqual(r.status, 201);
    const webBook = await r.json();
    const bookAlert = await waitForCall(mock.calls, c => c.method === 'sendMessage' && String(c.body.chat_id) === ADMIN_CHAT_ID && c.body.text.includes(webBook.orderCode) && c.body.text.includes('Đơn dịch sách mới vừa đặt'));
    assert(JSON.stringify(bookAlert.body.reply_markup || {}).includes(`adm_paid_book:${webBook.orderCode}`));

    mock.calls.length = 0;
    r = await fetch(`${BASE}/api/paywall/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_slug: 'baltazar-hampton-ecg', customer_contact: 'app-web@example.com' })
    });
    assert.strictEqual(r.status, 201);
    const webApp = await r.json();
    const appAlert = await waitForCall(mock.calls, c => c.method === 'sendMessage' && String(c.body.chat_id) === ADMIN_CHAT_ID && c.body.text.includes(webApp.orderCode) && c.body.text.includes('Đơn mở khóa App mới vừa đặt'));
    assert(JSON.stringify(appAlert.body.reply_markup || {}).includes(`adm_paid_app:${webApp.orderCode}`));

    // Non-admin clicking approve must be rejected
    await sendTgWebhook({
      update_id: 20,
      callback_query: {
        id: 'cq-fake-adm',
        from: { id: USER_CHAT_ID, first_name: 'Nam' },
        message: { chat: { id: USER_CHAT_ID } },
        data: `adm_paid_app:${webApp.orderCode}`
      }
    });
    const stillUnpaid = await (await fetch(`${BASE}/api/paywall/orders/${webApp.orderCode}`)).json();
    assert.strictEqual(stillUnpaid.paid, false, 'Người dùng thường không được duyệt đơn!');

    // Real admin clicking approve marks order paid immediately
    await sendTgWebhook({
      update_id: 21,
      callback_query: {
        id: 'cq-real-adm',
        from: { id: Number(ADMIN_CHAT_ID), first_name: 'BS Lam' },
        message: { chat: { id: Number(ADMIN_CHAT_ID) } },
        data: `adm_paid_app:${webApp.orderCode}`
      }
    });
    await waitForCall(mock.calls, c => c.method === 'sendMessage' && String(c.body.chat_id) === ADMIN_CHAT_ID && c.body.text.includes(`Đã duyệt mở khóa đơn app`) && c.body.text.includes(webApp.orderCode));
    const nowPaid = await (await fetch(`${BASE}/api/paywall/orders/${webApp.orderCode}`)).json();
    assert.strictEqual(nowPaid.paid, true, 'Admin bấm duyệt trên Telegram phải mở khóa ngay!');

    // 10. Payment issue & failure alerts (no code, underpaid, worker offline, worker fail + 1-tap retry)
    mock.calls.length = 0;
    await fetch(`${BASE}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Apikey ${WEBHOOK_TOKEN}` },
      body: JSON.stringify({ transferType: 'in', transferAmount: 10000, content: 'CHUYEN TIEN DICH SACH KHONG GHI MA' })
    });
    await waitForCall(mock.calls, c => c.method === 'sendMessage' && String(c.body.chat_id) === ADMIN_CHAT_ID && c.body.text.includes('KHÔNG ghi mã đơn'));

    mock.calls.length = 0;
    await fetch(`${BASE}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Apikey ${WEBHOOK_TOKEN}` },
      body: JSON.stringify({ transferType: 'in', transferAmount: 5000, content: `CK ${webBook.orderCode}` })
    });
    const underpaidAlert = await waitForCall(mock.calls, c => c.method === 'sendMessage' && String(c.body.chat_id) === ADMIN_CHAT_ID && c.body.text.includes('THIẾU TIỀN') && c.body.text.includes(webBook.orderCode));
    assert(underpaidAlert.body.text.includes('10.000đ') && underpaidAlert.body.text.includes('5.000đ'));

    // Pay full when worker is offline -> admin receives offline warning
    mock.calls.length = 0;
    await fetch(`${BASE}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Apikey ${WEBHOOK_TOKEN}` },
      body: JSON.stringify({ transferType: 'in', transferAmount: 10000, content: `CK ${webBook.orderCode}` })
    });
    await waitForCall(mock.calls, c => c.method === 'sendMessage' && String(c.body.chat_id) === ADMIN_CHAT_ID && c.body.text.includes('OFFLINE') && c.body.text.includes(webBook.orderCode));

    // Worker fails -> admin gets failure alert with 1-tap retry button -> retry moves order back to paid_queued
    mock.calls.length = 0;
    await fetch(`${BASE}/api/worker/book-orders/${webBook.orderCode}/fail`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${WORKER_KEY}` },
      body: JSON.stringify({ errorMessage: 'Chrome crashed during translation' })
    });
    const failAlert = await waitForCall(mock.calls, c => c.method === 'sendMessage' && String(c.body.chat_id) === ADMIN_CHAT_ID && c.body.text.includes('LỖI khi thực hiện') && c.body.text.includes(webBook.orderCode));
    assert(JSON.stringify(failAlert.body.reply_markup || {}).includes(`adm_retry_book:${webBook.orderCode}`));

    await sendTgWebhook({
      update_id: 22,
      callback_query: {
        id: 'cq-retry-1',
        from: { id: Number(ADMIN_CHAT_ID), first_name: 'BS Lam' },
        message: { chat: { id: Number(ADMIN_CHAT_ID) } },
        data: `adm_retry_book:${webBook.orderCode}`
      }
    });
    await waitForCall(mock.calls, c => c.method === 'sendMessage' && String(c.body.chat_id) === ADMIN_CHAT_ID && c.body.text.includes('về hàng đợi'));
    const retried = await (await fetch(`${BASE}/api/dich-sach/orders/${webBook.orderCode}?token=${webBook.accessToken}`)).json();
    assert.strictEqual(retried.status, 'paid_queued');

    console.log('TELEGRAM_BOT_TESTS_PASSED');
  } catch (err) {
    console.error('TELEGRAM_BOT_TEST_FAILED:', err);
    if (stderr) console.error('SERVER_STDERR:', stderr);
    process.exitCode = 1;
  } finally {
    child.kill();
    mock.server.close();
    try { if (fs.existsSync(TEMP_DB)) fs.unlinkSync(TEMP_DB); } catch {}
    try { fs.rmSync(TEMP_UPLOAD_DIR, { recursive: true, force: true }); } catch {}
  }
}

run();
