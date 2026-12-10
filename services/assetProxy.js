// Nhạc và sách Tự học được chuyển sang kho riêng (GitHub Pages) cho kho chính nhẹ.
// File nào còn trong public/ thì phục vụ tại chỗ như cũ; file không có thì lấy từ ASSETS_BASE,
// giữ nguyên địa chỉ trên web (cùng tên miền) nên các trang sách và trình phát nhạc không phải sửa.
const { Readable } = require('stream');

const ASSETS_BASE = (process.env.ASSETS_BASE || 'https://phuclam142-dev.github.io/drphuclam-assets').replace(/\/+$/, '');
const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];

function assetProxy(prefix) {
  return async function proxy(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const rel = req.path;
    if (rel.includes('..')) return next();
    let url = ASSETS_BASE + prefix + (rel.endsWith('/') ? rel + 'index.html' : rel);
    const qs = req.originalUrl.indexOf('?');
    if (qs >= 0) url += req.originalUrl.slice(qs);
    try {
      const headers = {};
      if (req.headers.range) headers.range = req.headers.range;
      const r = await fetch(url, { method: req.method, headers, signal: AbortSignal.timeout(60000) });
      if (r.status === 404) return next();
      res.status(r.status);
      for (const h of PASS_HEADERS) { const v = r.headers.get(h); if (v) res.setHeader(h, v); }
      const isHtml = (r.headers.get('content-type') || '').includes('text/html');
      res.setHeader('Cache-Control', isHtml ? 'no-cache' : 'public, max-age=604800');
      if (req.method === 'HEAD' || !r.body) return res.end();
      Readable.fromWeb(r.body).on('error', () => res.destroy()).pipe(res);
    } catch (e) {
      console.warn('[assets]', url, e.message);
      next();
    }
  };
}

let tracksCache = { at: 0, tracks: [] };
async function remoteTracks() {
  if (Date.now() - tracksCache.at < 3600 * 1000) return tracksCache.tracks;
  try {
    const r = await fetch(ASSETS_BASE + '/music/tracks.json', { signal: AbortSignal.timeout(10000) });
    if (r.ok) tracksCache = { at: Date.now(), tracks: (await r.json()).tracks || [] };
  } catch (e) { console.warn('[assets] tracks.json', e.message); }
  return tracksCache.tracks;
}

module.exports = { assetProxy, remoteTracks, ASSETS_BASE };
