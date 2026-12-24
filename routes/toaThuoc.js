// Proxy Gemini & tra cứu DDInter cho ToaMẫu Lâm Sàng (/apps/xu-tri-noi-tong-quat/index.html) — khóa API nằm ở biến môi trường GEMINI_API_KEY (Render), không lộ ra trình duyệt.
const express = require('express');
const { createRateLimiter, checkSameOriginApi, createDailyQuota } = require('../middleware/security');

const router = express.Router();
const limiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 30, message: 'Quá nhiều yêu cầu, thử lại sau ít phút.' });
const dailyQuota = createDailyQuota({
  perIpLimit: Math.max(1, Number(process.env.TOA_THUOC_DAILY_LIMIT) || 40),
  globalLimit: Math.max(1, Number(process.env.TOA_THUOC_GLOBAL_DAILY_LIMIT) || 200)
});
const MODEL_RE = /^[a-z0-9.\-]+$/i;
// Một model duy nhất, thông minh nhất (Pro). Đổi bằng biến GEMINI_MODEL trên Render nếu cần.
const DEFAULT_MODEL = 'gemini-pro-latest';

router.get('/status', (req, res) => {
  res.json({ server: Boolean(process.env.GEMINI_API_KEY), model: process.env.GEMINI_MODEL || DEFAULT_MODEL });
});

router.post('/gemini', limiter, express.json({ limit: '8mb' }), async (req, res) => {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(503).json({ error: { message: 'Máy chủ chưa cài GEMINI_API_KEY' } });
  if (!checkSameOriginApi(req, res)) return;
  const q = dailyQuota.getRemaining(req);
  if (q.globalRemaining <= 0) {
    return res.status(429).json({ error: { message: 'Hệ thống đã chạm hạn mức gọi AI trong ngày. Vui lòng quay lại vào ngày mai.' } });
  }
  if (q.ipRemaining <= 0) {
    return res.status(429).json({ error: { message: `Bạn đã dùng hết ${q.perIpLimit} lượt AI miễn phí hôm nay trên IP này. Vui lòng thử lại vào ngày mai.` } });
  }

  const { parts, schema } = req.body || {};
  if (!Array.isArray(parts) || !parts.length || parts.length > 4) return res.status(400).json({ error: { message: 'Dữ liệu không hợp lệ' } });
  const clean = [];
  for (const p of parts) {
    if (typeof p?.text === 'string' && p.text.length < 60000) clean.push({ text: p.text });
    else if (p?.inline_data && /^image\/(jpeg|png|webp)$/.test(p.inline_data.mime_type) && typeof p.inline_data.data === 'string')
      clean.push({ inline_data: { mime_type: p.inline_data.mime_type, data: p.inline_data.data } });
    else return res.status(400).json({ error: { message: 'Dữ liệu không hợp lệ' } });
  }
  const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  if (!MODEL_RE.test(model)) return res.status(500).json({ error: { message: 'GEMINI_MODEL không hợp lệ' } });
  const body = { contents: [{ role: 'user', parts: clean }] };
  if (schema && typeof schema === 'object') body.generationConfig = { responseMimeType: 'application/json', responseSchema: schema };

  try {
    dailyQuota.consume(req);
    // Chỉ dùng 1 model; quá tải (503/429) thì thử lại chính model đó vài lần
    let r;
    for (let i = 0; i < 3; i++) {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body),
        signal: AbortSignal.timeout(110000)
      });
      if (r.ok || ![503, 429].includes(r.status)) break;
      await new Promise(ok => setTimeout(ok, 2500 * (i + 1)));
    }
    const j = await r.json().catch(() => ({}));
    res.status(r.status).json(j);
  } catch (e) {
    res.status(502).json({ error: { message: 'Không gọi được Gemini: ' + e.message } });
  }
});

// Dữ liệu DDInter (CC BY-NC-SA 4.0): máy chủ tự tải từ ddinter.scbdd.com lần đầu, lưu tạm ở thư mục tmp.
const fs = require('fs');
const os = require('os');
const path = require('path');
const DD_BASE = process.env.DDINTER_BASE || 'https://ddinter.scbdd.com/static/media/download/';
const DD_DIR = path.join(os.tmpdir(), 'ddinter-cache');
const DD_CODES = new Set(['A', 'B', 'D', 'H', 'L', 'P', 'R', 'V']);
const pending = new Map();

async function getDdFile(code) {
  const file = path.join(DD_DIR, `ddinter_downloads_code_${code}.csv`);
  if (fs.existsSync(file)) return file;
  if (!pending.has(code)) {
    pending.set(code, (async () => {
      const r = await fetch(`${DD_BASE}ddinter_downloads_code_${code}.csv`, { signal: AbortSignal.timeout(120000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const text = await r.text();
      if (!/^DDInterID_A/i.test(text.slice(0, 40))) throw new Error('Định dạng không đúng');
      fs.mkdirSync(DD_DIR, { recursive: true });
      fs.writeFileSync(file + '.tmp', text);
      fs.renameSync(file + '.tmp', file);
      return file;
    })().finally(() => pending.delete(code)));
  }
  return pending.get(code);
}

router.get('/ddinter/:code', async (req, res) => {
  const code = String(req.params.code).toUpperCase();
  if (!DD_CODES.has(code)) return res.status(404).end();
  try {
    const file = await getDdFile(code);
    res.set('Cache-Control', 'public, max-age=86400');
    res.type('text/csv').sendFile(file);
  } catch (e) {
    res.status(502).json({ error: { message: 'Không tải được dữ liệu DDInter: ' + e.message } });
  }
});

// Tra DDInter ngay trên máy chủ: trình duyệt chỉ gửi danh sách thuốc, không phải tải ~13 MB CSV
const DD_LV = { major: 3, moderate: 2, minor: 1, unknown: 0 };
let ddIndex = null, ddLoading = null;
function parseCsvLine(line) {
  const r = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { r.push(cur); cur = ''; } else cur += c;
  }
  r.push(cur); return r;
}
async function loadDdIndex() {
  if (ddIndex) return ddIndex;
  if (!ddLoading) ddLoading = (async () => {
    const names = new Map(), pairs = new Map();
    await Promise.all([...DD_CODES].map(async code => {
      try {
        const lines = fs.readFileSync(await getDdFile(code), 'utf8').split(/\r?\n/);
        const h = parseCsvLine(lines[0]).map(x => x.trim().toLowerCase());
        const iA = h.indexOf('drug_a'), iB = h.indexOf('drug_b'), iL = h.indexOf('level');
        for (let i = 1; i < lines.length; i++) {
          if (!lines[i]) continue;
          const c = parseCsvLine(lines[i]); const a = c[iA]?.trim(), b = c[iB]?.trim();
          if (!a || !b) continue;
          const ka = a.toLowerCase(), kb = b.toLowerCase();
          names.set(ka, a); names.set(kb, b);
          pairs.set(ka < kb ? ka + '|' + kb : kb + '|' + ka, DD_LV[(c[iL] || '').trim().toLowerCase()] ?? 0);
        }
      } catch (e) { console.warn('[toa-thuoc] DDInter', code, e.message); }
    }));
    if (names.size) ddIndex = { names, pairs };
    return { names, pairs };
  })().finally(() => { ddLoading = null; });
  return ddLoading;
}

router.get('/ddinter-names', async (req, res) => {
  const { names, pairs } = await loadDdIndex();
  res.set('Cache-Control', 'public, max-age=86400');
  res.json({ names: [...names.values()], pairCount: pairs.size });
});

router.post('/interactions', express.json({ limit: '20kb' }), async (req, res) => {
  const list = Array.isArray(req.body?.names) ? req.body.names : [];
  const ns = [...new Set(list.filter(x => typeof x === 'string').map(x => x.trim().toLowerCase()).filter(Boolean))].slice(0, 40);
  const { names, pairs } = await loadDdIndex();
  const out = [];
  for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) {
    const k = ns[i] < ns[j] ? ns[i] + '|' + ns[j] : ns[j] + '|' + ns[i];
    if (pairs.has(k)) out.push({ key: k, level: pairs.get(k) });
  }
  res.json({ known: ns.filter(n => names.has(n)), pairs: out });
});

module.exports = router;
