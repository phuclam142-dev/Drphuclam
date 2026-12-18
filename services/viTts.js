const MAX_TTS_TEXT_LEN = 900;
const MAX_TTS_CHUNK_LEN = 180;
const MAX_TTS_CACHE_SIZE = 150;
const ttsCache = new Map();

/**
 * Clean and normalize Vietnamese text for TTS synthesis.
 * @param {string} rawText
 * @returns {string}
 */
function normalizeViTtsText(rawText) {
  if (typeof rawText !== 'string') return '';
  return rawText
    .replace(/[*_#`~>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TTS_TEXT_LEN);
}

/**
 * Split Vietnamese text into chunks <= maxLen at natural punctuation/whitespace boundaries.
 * @param {string} text
 * @param {number} maxLen
 * @returns {string[]}
 */
function splitViTtsChunks(text, maxLen = MAX_TTS_CHUNK_LEN) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const chunks = [];
  let remaining = clean;

  while (remaining.length > maxLen) {
    const slice = remaining.slice(0, maxLen + 1);
    let splitAt = -1;

    // Prefer sentence endings first, then clause punctuation, then whitespace
    for (const re of [/[.!?](?=\s|$)/g, /[;,:](?=\s|$)/g, /\s+/g]) {
      let m;
      while ((m = re.exec(slice)) !== null) {
        if (m.index > 0) splitAt = m.index + (re.source.startsWith('\\s') ? 0 : 1);
      }
      if (splitAt > Math.floor(maxLen * 0.35)) break;
      splitAt = -1;
    }

    if (splitAt <= 0) {
      const lastSpace = slice.lastIndexOf(' ');
      splitAt = lastSpace > 0 ? lastSpace : maxLen;
    }

    const part = remaining.slice(0, splitAt).trim();
    if (part) chunks.push(part);
    remaining = remaining.slice(splitAt).trim();
  }

  if (remaining) chunks.push(remaining);
  return chunks;
}

function getCachedTts(key) {
  if (!ttsCache.has(key)) return null;
  const val = ttsCache.get(key);
  ttsCache.delete(key);
  ttsCache.set(key, val);
  return val;
}

function setCachedTts(key, buf) {
  if (ttsCache.has(key)) ttsCache.delete(key);
  ttsCache.set(key, buf);
  if (ttsCache.size > MAX_TTS_CACHE_SIZE) {
    const oldestKey = ttsCache.keys().next().value;
    ttsCache.delete(oldestKey);
  }
}

async function fetchChunkMp3(chunk, fetchImpl) {
  const encoded = encodeURIComponent(chunk);
  const endpoints = [
    `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=vi&q=${encoded}`,
    `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=vi&q=${encoded}`
  ];

  let lastErr = new Error('TTS upstream failed');
  for (const url of endpoints) {
    try {
      const res = await fetchImpl(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept': 'audio/mpeg, audio/*;q=0.9, */*;q=0.8'
        },
        signal: AbortSignal.timeout(12000)
      });
      if (!res.ok) {
        lastErr = new Error(`TTS upstream HTTP ${res.status}`);
        continue;
      }
      const arr = await res.arrayBuffer();
      const buf = Buffer.from(arr);
      if (buf.length <= 100 || buf[0] === 0x3c /* '<' HTML error page */) {
        lastErr = new Error('TTS upstream returned invalid or HTML payload');
        continue;
      }
      return buf;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

/**
 * Synthesize Vietnamese speech MP3 buffer from text with chunking and LRU cache.
 * @param {string} rawText
 * @param {{ fetchImpl?: typeof fetch, useCache?: boolean }} options
 * @returns {Promise<Buffer>}
 */
async function synthesizeViTts(rawText, { fetchImpl = fetch, useCache = true } = {}) {
  const cleanText = normalizeViTtsText(rawText);
  if (!cleanText) {
    throw new Error('Empty TTS text');
  }

  if (useCache) {
    const cached = getCachedTts(cleanText);
    if (cached) return cached;
  }

  const chunks = splitViTtsChunks(cleanText, MAX_TTS_CHUNK_LEN);
  const buffers = [];
  for (const chunk of chunks) {
    buffers.push(await fetchChunkMp3(chunk, fetchImpl));
  }
  const combined = Buffer.concat(buffers);

  if (useCache) {
    setCachedTts(cleanText, combined);
  }
  return combined;
}

module.exports = {
  normalizeViTtsText,
  splitViTtsChunks,
  synthesizeViTts,
  _clearTtsCache: () => ttsCache.clear()
};
