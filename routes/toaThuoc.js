// Proxy Gemini cho trang /toa-thuoc/ — khóa API nằm ở biến môi trường GEMINI_API_KEY (Render), không lộ ra trình duyệt.
const express = require('express');
const { createRateLimiter } = require('../middleware/security');

const router = express.Router();
const limiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 30, message: 'Quá nhiều yêu cầu, thử lại sau ít phút.' });
const MODEL_RE = /^[a-z0-9.\-]+$/i;

router.get('/status', (req, res) => {
  res.json({ server: Boolean(process.env.GEMINI_API_KEY), model: process.env.GEMINI_MODEL || 'gemini-flash-latest' });
});

router.post('/gemini', limiter, express.json({ limit: '8mb' }), async (req, res) => {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(503).json({ error: { message: 'Máy chủ chưa cài GEMINI_API_KEY' } });
  const origin = req.get('origin');
  if (origin && new URL(origin).host !== req.get('host')) return res.status(403).json({ error: { message: 'Forbidden' } });

  const { parts, schema } = req.body || {};
  if (!Array.isArray(parts) || !parts.length || parts.length > 4) return res.status(400).json({ error: { message: 'Dữ liệu không hợp lệ' } });
  const clean = [];
  for (const p of parts) {
    if (typeof p?.text === 'string' && p.text.length < 60000) clean.push({ text: p.text });
    else if (p?.inline_data && /^image\/(jpeg|png|webp)$/.test(p.inline_data.mime_type) && typeof p.inline_data.data === 'string')
      clean.push({ inline_data: { mime_type: p.inline_data.mime_type, data: p.inline_data.data } });
    else return res.status(400).json({ error: { message: 'Dữ liệu không hợp lệ' } });
  }
  const model = process.env.GEMINI_MODEL || 'gemini-flash-latest';
  if (!MODEL_RE.test(model)) return res.status(500).json({ error: { message: 'GEMINI_MODEL không hợp lệ' } });
  const body = { contents: [{ role: 'user', parts: clean }] };
  if (schema && typeof schema === 'object') body.generationConfig = { responseMimeType: 'application/json', responseSchema: schema };

  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(90000)
    });
    const j = await r.json().catch(() => ({}));
    res.status(r.status).json(j);
  } catch (e) {
    res.status(502).json({ error: { message: 'Không gọi được Gemini: ' + e.message } });
  }
});

module.exports = router;
