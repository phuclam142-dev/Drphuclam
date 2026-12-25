'use strict';
const express = require('express');
const { getDb } = require('../db/database');
const { createRateLimiter } = require('../middleware/security');
const { getAppBySlug, getEffectivePriceVnd } = require('../services/appCatalog');
const {
  safeEqual,
  isValidAdminPass,
  generateOrderCode,
  formatVnd,
  getPaymentConfig,
  buildVietQrUrl,
  getUnlockedSlugsFromReq,
  appendUnlockCookie,
  processIncomingTransfer
} = require('../services/paymentService');

const asyncHandler = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function createPaymentsRouter(sessionMiddleware) {
  const db = getDb();
  const router = express.Router();

  const orderLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 30,
    message: 'Bạn tạo đơn quá nhanh. Vui lòng thử lại sau vài phút.'
  });

  router.get('/paywall/status', sessionMiddleware, asyncHandler(async (req, res) => {
    const isAdmin = Boolean(req.session && req.session.user);
    const unlockedSlugs = [...getUnlockedSlugsFromReq(req)];
    res.setHeader('Cache-Control', 'no-store');
    res.json({ isAdmin, unlockedSlugs });
  }));

  router.post('/paywall/orders', sessionMiddleware, orderLimiter, asyncHandler(async (req, res) => {
    const rawSlug = String((req.body && req.body.app_slug) || '').trim();
    const customerContact = String((req.body && req.body.customer_contact) || '').trim().slice(0, 150);
    const app = getAppBySlug(rawSlug);
    if (!app) {
      return res.status(400).json({ error: 'Ứng dụng không hợp lệ.' });
    }

    const cfg = await getPaymentConfig(db);
    const amountVnd = getEffectivePriceVnd(app, {
      app_price_standard: String(cfg.appPriceStandard),
      app_price_textbook: String(cfg.appPriceTextbook)
    });

    let orderCode = generateOrderCode('AP');
    for (let i = 0; i < 6; i++) {
      const exists = await db.prepare('SELECT id FROM app_orders WHERE order_code = ? OR unlock_key = ?').get(orderCode, orderCode);
      if (!exists) break;
      orderCode = generateOrderCode('AP');
    }

    await db.prepare(`
      INSERT INTO app_orders (order_code, unlock_key, app_slug, app_title, amount_vnd, customer_contact, status)
      VALUES (?, ?, ?, ?, ?, ?, 'pending_payment')
    `).run(orderCode, orderCode, app.slug, app.title, amountVnd, customerContact);

    const qrUrl = buildVietQrUrl({
      bankCode: cfg.bankCode,
      accountNo: cfg.accountNo,
      accountName: cfg.accountName,
      amountVnd,
      transferCode: orderCode
    });

    const reqBaseUrl = req.get('host') ? `${req.protocol}://${req.get('host')}` : '';
    setImmediate(() => {
      try {
        const tg = require('../services/telegramBot');
        tg.notifyAdminNewAppOrder(db, {
          order_code: orderCode,
          app_slug: app.slug,
          app_title: app.title,
          amount_vnd: amountVnd,
          customer_contact: customerContact
        }, reqBaseUrl, 'Website').catch(() => {});
      } catch { /* ignore */ }
    });

    res.status(201).json({
      orderCode,
      unlockKey: orderCode,
      appSlug: app.slug,
      appTitle: app.title,
      amountVnd,
      amountFormatted: formatVnd(amountVnd),
      qrUrl,
      bankInfo: {
        bankCode: cfg.bankCode,
        accountNo: cfg.accountNo,
        accountName: cfg.accountName,
        transferContent: orderCode
      }
    });
  }));

  router.get('/paywall/orders/:code', sessionMiddleware, asyncHandler(async (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const order = await db.prepare('SELECT * FROM app_orders WHERE order_code = ?').get(code);
    if (!order) return res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });

    const paid = order.status === 'paid';
    if (paid) {
      appendUnlockCookie(req, res, order.app_slug);
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      orderCode: order.order_code,
      appSlug: order.app_slug,
      appTitle: order.app_title,
      amountVnd: order.amount_vnd,
      status: order.status,
      paid,
      unlockKey: paid ? order.unlock_key : ''
    });
  }));

  router.post('/paywall/redeem', sessionMiddleware, orderLimiter, asyncHandler(async (req, res) => {
    const rawCode = String((req.body && req.body.code) || '').trim();
    if (!rawCode) {
      return res.status(400).json({ error: 'Vui lòng nhập mã mở khóa hoặc Pass Admin.' });
    }

    const cfg = await getPaymentConfig(db);
    if (isValidAdminPass(cfg, rawCode)) {
      appendUnlockCookie(req, res, 'all-apps');
      return res.json({
        success: true,
        appSlug: 'all-apps',
        appTitle: 'Toàn bộ 26 App học (Pass Admin)',
        isAdminPass: true
      });
    }

    const code = rawCode.toUpperCase();
    const order = await db.prepare("SELECT * FROM app_orders WHERE unlock_key = ? AND status = 'paid'").get(code);
    if (!order) {
      return res.status(404).json({ error: 'Mã mở khóa hoặc Pass Admin không hợp lệ.' });
    }

    appendUnlockCookie(req, res, order.app_slug);
    res.json({
      success: true,
      appSlug: order.app_slug,
      appTitle: order.app_title
    });
  }));

  // Webhook SePay / PayOS / chuyển khoản tổng quát
  router.post('/payments/webhook', asyncHandler(async (req, res) => {
    const cfg = await getPaymentConfig(db);
    if (!cfg.webhookToken) {
      return res.status(503).json({ error: 'Chưa cấu hình payment_webhook_token.' });
    }

    const authHeader = String(req.headers.authorization || '').trim();
    let provided = '';
    if (/^Apikey\s+/i.test(authHeader)) {
      provided = authHeader.replace(/^Apikey\s+/i, '').trim();
    } else if (/^Bearer\s+/i.test(authHeader)) {
      provided = authHeader.replace(/^Bearer\s+/i, '').trim();
    } else if (req.headers['x-webhook-token']) {
      provided = String(req.headers['x-webhook-token']).trim();
    } else if (req.body && req.body.secret) {
      provided = String(req.body.secret).trim();
    }

    if (!safeEqual(provided, cfg.webhookToken)) {
      return res.status(401).json({ error: 'Webhook token không hợp lệ.' });
    }

    const body = req.body || {};
    const transferType = String(body.transferType || 'in').toLowerCase();
    if (transferType !== 'in') {
      return res.json({ ok: true, ignored: 'outgoing_transfer' });
    }

    const amount = body.transferAmount !== undefined ? body.transferAmount : (body.amount || 0);
    const content = [body.content, body.description, body.addInfo, body.code].filter(Boolean).join(' ');
    const referenceCode = body.referenceCode || body.transactionId || body.id || '';

    const result = await processIncomingTransfer(db, { amount, content, referenceCode });
    if (!result.paid && !result.alreadyPaid) {
      const reqBaseUrl = req.get('host') ? `${req.protocol}://${req.get('host')}` : '';
      setImmediate(() => {
        try {
          const tg = require('../services/telegramBot');
          tg.notifyAdminPaymentIssue(db, {
            amount,
            content,
            referenceCode,
            ...result
          }, reqBaseUrl).catch(() => {});
        } catch { /* ignore */ }
      });
    }
    res.json({ ok: true, ...result });
  }));

  return router;
}

module.exports = { createPaymentsRouter };
