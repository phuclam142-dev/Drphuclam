const crypto = require('crypto');

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

function ensureCsrfToken(req, res, next) {
  if (req.session && (req.session.user || req.session.csrfToken)) {
    if (!req.session.csrfToken) {
      req.session.csrfToken = crypto.randomBytes(24).toString('hex');
    }
    res.locals.csrfToken = req.session.csrfToken;
  } else {
    res.locals.csrfToken = '';
  }
  next();
}

function verifyCsrf(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return next();
  }

  const sessionToken = req.session && req.session.csrfToken ? String(req.session.csrfToken) : '';
  const provided = String(
    (req.body && req.body._csrf) ||
    (req.query && req.query._csrf) ||
    req.headers['x-csrf-token'] ||
    ''
  );

  let valid = false;
  if (sessionToken && provided && sessionToken.length === provided.length) {
    try {
      valid = crypto.timingSafeEqual(Buffer.from(sessionToken), Buffer.from(provided));
    } catch (e) {
      valid = false;
    }
  }

  if (!valid) {
    const wantsJson =
      (req.headers['content-type'] || '').includes('application/json') ||
      (req.headers.accept || '').includes('application/json');
    if (wantsJson) {
      return res.status(403).json({ error: 'Phiên làm việc không hợp lệ hoặc đã hết hạn (CSRF). Vui lòng tải lại trang.' });
    }
    return res.status(403).render('error', {
      title: 'Yêu cầu bị từ chối (403)',
      message: 'Phiên làm việc không hợp lệ hoặc đã hết hạn. Vui lòng quay lại và tải lại trang.'
    });
  }

  next();
}

function createRateLimiter({ windowMs, max, message }) {
  const hits = new Map();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits.entries()) {
      if (now > entry.resetAt) hits.delete(key);
    }
  }, Math.max(60000, windowMs));
  cleanup.unref();

  return function rateLimitMiddleware(req, res, next) {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    let entry = hits.get(ip);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(ip, entry);
    }
    entry.count += 1;

    if (entry.count > max) {
      const wantsJson =
        (req.headers['content-type'] || '').includes('application/json') ||
        (req.headers.accept || '').includes('application/json');
      if (wantsJson) {
        return res.status(429).json({ error: message });
      }
      return res.status(429).render('error', {
        title: 'Thao tác quá nhanh (429)',
        message
      });
    }
    next();
  };
}

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_LOGINS = 5;
const failedLogins = new Map();
const loginCleanup = setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of failedLogins.entries()) {
    if (now > entry.resetAt) failedLogins.delete(ip);
  }
}, LOGIN_WINDOW_MS);
loginCleanup.unref();

function checkLoginLock(ip) {
  const key = ip || 'unknown';
  const entry = failedLogins.get(key);
  if (!entry) return { locked: false };
  if (Date.now() > entry.resetAt) {
    failedLogins.delete(key);
    return { locked: false };
  }
  if (entry.count >= MAX_FAILED_LOGINS) {
    const minutesLeft = Math.max(1, Math.ceil((entry.resetAt - Date.now()) / 60000));
    return { locked: true, minutesLeft };
  }
  return { locked: false };
}

function recordFailedLogin(ip) {
  const key = ip || 'unknown';
  const now = Date.now();
  let entry = failedLogins.get(key);
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + LOGIN_WINDOW_MS };
    failedLogins.set(key, entry);
  }
  entry.count += 1;
}

function clearFailedLogins(ip) {
  failedLogins.delete(ip || 'unknown');
}

const publicSubmissionLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 6,
  message: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau vài phút.'
});

function isSafeResourceUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch (e) {
    return false;
  }
}

function sanitizeArticleHtml(html) {
  if (!html || typeof html !== 'string') return '';
  return html
    .replace(/<(script|object|embed|iframe|form)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|object|embed|iframe|form)[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*(?:javascript:|vbscript:|data:text\/html)[\s\S]*?\2/gi, '$1=$2#$2');
}

module.exports = {
  securityHeaders,
  ensureCsrfToken,
  verifyCsrf,
  createRateLimiter,
  checkLoginLock,
  recordFailedLogin,
  clearFailedLogins,
  publicSubmissionLimiter,
  isSafeResourceUrl,
  sanitizeArticleHtml
};
