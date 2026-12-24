'use strict';
const express = require('express');
const { getDb } = require('../db/database');
const { safeEqual } = require('../services/paymentService');
const { getTelegramConfig, handleUpdate } = require('../services/telegramBot');

const router = express.Router();

router.post('/webhook', async (req, res) => {
  try {
    const db = getDb();
    const cfg = await getTelegramConfig(db);
    if (!cfg.botToken || !cfg.webhookSecret) {
      return res.status(503).json({ error: 'Telegram Bot chưa được cấu hình đầy đủ.' });
    }
    const provided = String(req.headers['x-telegram-bot-api-secret-token'] || '').trim();
    if (!safeEqual(provided, cfg.webhookSecret)) {
      return res.status(401).json({ error: 'Secret token không hợp lệ.' });
    }

    const host = req.get('host');
    const baseUrl = cfg.publicBaseUrl || (host ? `${req.protocol}://${host}` : 'http://localhost:3000');

    try {
      await handleUpdate(db, req.body, {
        cfg,
        baseUrl,
        uploadRoot: req.app.locals.uploadRoot
      });
    } catch (err) {
      console.error('[telegram] handleUpdate error:', err.message);
    }

    return res.json({ ok: true });
  } catch (err) {
    console.error('[telegram] webhook error:', err.message);
    return res.status(500).json({ ok: false });
  }
});

module.exports = router;
