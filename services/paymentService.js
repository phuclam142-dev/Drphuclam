'use strict';
const crypto = require('crypto');

const ORDER_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const UNLOCK_COOKIE_NAME = 'bsl_app_unlocks';
const UNLOCK_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;
const MAX_UNLOCK_SLUGS = 40;

function getCookieSecret() {
  return String(process.env.SESSION_SECRET || 'doctor-blog-local-dev-secret');
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function generateOrderCode(prefix = 'AP') {
  const p = String(prefix || 'AP').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || 'AP';
  let out = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) {
    out += ORDER_ALPHABET[bytes[i] % ORDER_ALPHABET.length];
  }
  return p + out;
}

function formatVnd(amount) {
  const n = Math.max(0, Math.round(Number(amount) || 0));
  return n.toLocaleString('vi-VN') + 'đ';
}

async function getPaymentConfig(db) {
  const map = {};
  if (db) {
    try {
      const rows = await db.prepare(
        "SELECT key, value FROM settings WHERE key IN ('payment_bank_code','payment_account_no','payment_account_name','payment_webhook_token','book_worker_api_key','paywall_enabled','paywall_admin_pass','book_price_per_500','app_price_standard','app_price_textbook')"
      ).all();
      for (const r of rows || []) map[r.key] = r.value;
    } catch { /* ignore */ }
  }

  const parseIntOr = (val, fallback) => {
    const n = parseInt(val, 10);
    return Number.isFinite(n) && n >= 1000 ? n : fallback;
  };

  return {
    bankCode: String(map.payment_bank_code || process.env.PAYMENT_BANK_CODE || '').trim().toUpperCase(),
    accountNo: String(map.payment_account_no || process.env.PAYMENT_ACCOUNT_NO || '').trim(),
    accountName: String(map.payment_account_name || process.env.PAYMENT_ACCOUNT_NAME || '').trim(),
    webhookToken: String(map.payment_webhook_token || process.env.SEPAY_WEBHOOK_TOKEN || '').trim(),
    workerApiKey: String(map.book_worker_api_key || process.env.WORKER_API_KEY || '').trim(),
    paywallEnabled: map.paywall_enabled !== '0',
    adminPass: String(map.paywall_admin_pass || process.env.PAYWALL_ADMIN_PASS || '').trim(),
    bookPricePer500: parseIntOr(map.book_price_per_500, 10000),
    appPriceStandard: parseIntOr(map.app_price_standard, 10000),
    appPriceTextbook: parseIntOr(map.app_price_textbook, 30000)
  };
}

function buildVietQrUrl({ bankCode, accountNo, accountName, amountVnd, transferCode }) {
  const bank = String(bankCode || '').trim().toUpperCase();
  const acc = String(accountNo || '').trim().replace(/\s+/g, '');
  if (!bank || !acc) return '';
  const amount = Math.max(1000, Math.round(Number(amountVnd) || 0));
  const params = new URLSearchParams();
  params.set('amount', String(amount));
  params.set('addInfo', String(transferCode || '').trim());
  if (accountName) params.set('accountName', String(accountName).trim());
  return `https://img.vietqr.io/image/${encodeURIComponent(bank)}-${encodeURIComponent(acc)}-compact2.png?${params.toString()}`;
}

function parseCookies(req) {
  const header = (req && req.headers && req.headers.cookie) || '';
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try { out[key] = decodeURIComponent(val); } catch { out[key] = val; }
  }
  return out;
}

function signUnlockCookie(slugs, secret = getCookieSecret()) {
  const clean = [...new Set((slugs || []).map(s => String(s || '').trim()).filter(Boolean))].slice(-MAX_UNLOCK_SLUGS);
  const payload = Buffer.from(JSON.stringify({ s: clean }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyUnlockCookie(rawCookie, secret = getCookieSecret()) {
  if (!rawCookie || typeof rawCookie !== 'string') return [];
  const dot = rawCookie.indexOf('.');
  if (dot <= 0) return [];
  const payload = rawCookie.slice(0, dot);
  const sig = rawCookie.slice(dot + 1);
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  if (!safeEqual(sig, expected)) return [];
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || !Array.isArray(parsed.s)) return [];
    return parsed.s.map(x => String(x || '').trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function getUnlockedSlugsFromReq(req) {
  const cookies = parseCookies(req);
  const raw = cookies[UNLOCK_COOKIE_NAME];
  return new Set(verifyUnlockCookie(raw));
}

function appendUnlockCookie(req, res, slug) {
  const current = getUnlockedSlugsFromReq(req);
  if (slug) current.add(String(slug).trim());
  const signed = signUnlockCookie([...current]);
  const isProdSecure = process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE !== '0';
  const parts = [
    `${UNLOCK_COOKIE_NAME}=${encodeURIComponent(signed)}`,
    'Path=/',
    `Max-Age=${UNLOCK_COOKIE_MAX_AGE}`,
    'HttpOnly',
    'SameSite=Lax'
  ];
  if (isProdSecure) parts.push('Secure');
  const cookieStr = parts.join('; ');
  const prev = res.getHeader('Set-Cookie');
  if (!prev) {
    res.setHeader('Set-Cookie', cookieStr);
  } else if (Array.isArray(prev)) {
    res.setHeader('Set-Cookie', [...prev.map(String).filter(c => !c.startsWith(`${UNLOCK_COOKIE_NAME}=`)), cookieStr]);
  } else {
    const prevStr = String(prev);
    res.setHeader('Set-Cookie', prevStr.startsWith(`${UNLOCK_COOKIE_NAME}=`) ? cookieStr : [prevStr, cookieStr]);
  }
}

async function markBookOrderPaid(db, orderCode, paymentRef = '', baseUrl = '') {
  const code = String(orderCode || '').trim().toUpperCase();
  const order = await db.prepare('SELECT * FROM book_translation_orders WHERE order_code = ?').get(code);
  if (!order) return null;
  if (order.status === 'pending_payment') {
    await db.prepare(`
      UPDATE book_translation_orders
      SET status = 'paid_queued',
          payment_ref = ?,
          progress_stage = 'Đã thanh toán · Chờ máy tính bàn nhận dịch',
          paid_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(String(paymentRef || ''), order.id);
    const updated = await db.prepare('SELECT * FROM book_translation_orders WHERE id = ?').get(order.id);
    setImmediate(() => {
      try {
        const tg = require('./telegramBot');
        tg.notifyBookOrderPaid(db, updated, baseUrl).catch(() => {});
      } catch { /* ignore */ }
    });
    return updated;
  }
  return order;
}

async function markAppOrderPaid(db, orderCode, paymentRef = '', baseUrl = '') {
  const code = String(orderCode || '').trim().toUpperCase();
  const order = await db.prepare('SELECT * FROM app_orders WHERE order_code = ?').get(code);
  if (!order) return null;
  if (order.status === 'pending_payment') {
    await db.prepare(`
      UPDATE app_orders
      SET status = 'paid',
          payment_ref = ?,
          paid_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(String(paymentRef || ''), order.id);
    const updated = await db.prepare('SELECT * FROM app_orders WHERE id = ?').get(order.id);
    setImmediate(() => {
      try {
        const tg = require('./telegramBot');
        tg.notifyAppOrderPaid(db, updated, baseUrl).catch(() => {});
      } catch { /* ignore */ }
    });
    return updated;
  }
  return order;
}

async function processIncomingTransfer(db, { amount, content, referenceCode }) {
  const amt = Math.floor(Number(amount) || 0);
  const text = String(content || '').toUpperCase();
  const ref = String(referenceCode || '').trim();

  const matches = text.match(/\b(DS|AP)[A-Z0-9]{6}\b/g) || [];
  const compactMatches = text.replace(/[^A-Z0-9]/g, '').match(/(DS|AP)[A-Z0-9]{6}/g) || [];
  const candidates = [...new Set([...matches, ...compactMatches])];

  if (candidates.length === 0) {
    return { matched: false, reason: 'no_order_code' };
  }

  for (const code of candidates) {
    if (code.startsWith('DS')) {
      const order = await db.prepare('SELECT * FROM book_translation_orders WHERE order_code = ?').get(code);
      if (!order) continue;
      if (order.status !== 'pending_payment') {
        return { matched: true, kind: 'book', orderCode: code, alreadyPaid: true };
      }
      if (amt >= Number(order.amount_vnd)) {
        await markBookOrderPaid(db, code, ref);
        return { matched: true, kind: 'book', orderCode: code, paid: true };
      }
      return { matched: true, kind: 'book', orderCode: code, paid: false, reason: 'amount_too_low', expectedAmount: Number(order.amount_vnd) };
    }

    if (code.startsWith('AP')) {
      const order = await db.prepare('SELECT * FROM app_orders WHERE order_code = ?').get(code);
      if (!order) continue;
      if (order.status !== 'pending_payment') {
        return { matched: true, kind: 'app', orderCode: code, alreadyPaid: true };
      }
      if (amt >= Number(order.amount_vnd)) {
        await markAppOrderPaid(db, code, ref);
        return { matched: true, kind: 'app', orderCode: code, paid: true };
      }
      return { matched: true, kind: 'app', orderCode: code, paid: false, reason: 'amount_too_low', expectedAmount: Number(order.amount_vnd) };
    }
  }

  return { matched: false, reason: 'order_not_found', candidates };
}

function isValidAdminPass(cfg, providedPass) {
  const expected = String((cfg && cfg.adminPass) || '').trim();
  const given = String(providedPass || '').trim();
  if (!expected || !given) return false;
  return safeEqual(given, expected);
}

module.exports = {
  UNLOCK_COOKIE_NAME,
  safeEqual,
  isValidAdminPass,
  generateOrderCode,
  formatVnd,
  getPaymentConfig,
  buildVietQrUrl,
  signUnlockCookie,
  verifyUnlockCookie,
  getUnlockedSlugsFromReq,
  appendUnlockCookie,
  markBookOrderPaid,
  markAppOrderPaid,
  processIncomingTransfer
};
