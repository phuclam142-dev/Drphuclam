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
const MAX_FAILED_LOGINS_USER = 8;
const failedLogins = new Map();
const failedLoginsByUser = new Map();
const loginCleanup = setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of failedLogins.entries()) {
    if (now > entry.resetAt) failedLogins.delete(ip);
  }
  for (const [user, entry] of failedLoginsByUser.entries()) {
    if (now > entry.resetAt) failedLoginsByUser.delete(user);
  }
}, LOGIN_WINDOW_MS);
loginCleanup.unref();

function normalizeUsername(username) {
  return String(username || '').trim().toLowerCase().slice(0, 100);
}

function checkMapLock(map, key, limit) {
  const entry = map.get(key);
  if (!entry) return { locked: false };
  if (Date.now() > entry.resetAt) {
    map.delete(key);
    return { locked: false };
  }
  if (entry.count >= limit) {
    const minutesLeft = Math.max(1, Math.ceil((entry.resetAt - Date.now()) / 60000));
    return { locked: true, minutesLeft };
  }
  return { locked: false };
}

function recordMapFailure(map, key) {
  const now = Date.now();
  let entry = map.get(key);
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + LOGIN_WINDOW_MS };
    map.set(key, entry);
  }
  entry.count += 1;
}

function checkLoginLock(ip, username) {
  const ipLock = checkMapLock(failedLogins, ip || 'unknown', MAX_FAILED_LOGINS);
  if (ipLock.locked) return ipLock;
  const userKey = normalizeUsername(username);
  if (userKey) {
    const userLock = checkMapLock(failedLoginsByUser, userKey, MAX_FAILED_LOGINS_USER);
    if (userLock.locked) return userLock;
  }
  return { locked: false };
}

function recordFailedLogin(ip, username) {
  recordMapFailure(failedLogins, ip || 'unknown');
  const userKey = normalizeUsername(username);
  if (userKey) {
    recordMapFailure(failedLoginsByUser, userKey);
  }
}

function clearFailedLogins(ip, username) {
  failedLogins.delete(ip || 'unknown');
  const userKey = normalizeUsername(username);
  if (userKey) {
    failedLoginsByUser.delete(userKey);
  }
}

function hostMatches(rawUrl, expectedHost) {
  if (!rawUrl || !expectedHost) return false;
  try {
    return new URL(rawUrl).host === expectedHost;
  } catch (e) {
    return false;
  }
}

function checkSameOriginApi(req, res, { requireHeaderInProd = true } = {}) {
  const expectedHost = req.get('host');
  const origin = req.get('origin');
  if (origin) {
    if (!hostMatches(origin, expectedHost)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return false;
    }
    return true;
  }

  const referer = req.get('referer');
  if (referer) {
    if (!hostMatches(referer, expectedHost)) {
      res.status(403).json({ error: 'Forbidden referer' });
      return false;
    }
    return true;
  }

  const secFetchSite = String(req.get('sec-fetch-site') || '').trim().toLowerCase();
  if (secFetchSite) {
    if (secFetchSite !== 'same-origin' && secFetchSite !== 'same-site') {
      res.status(403).json({ error: 'Forbidden cross-site request' });
      return false;
    }
    return true;
  }

  if (requireHeaderInProd && process.env.NODE_ENV === 'production') {
    res.status(403).json({ error: 'Yêu cầu phải được gửi từ trang web chính thức.' });
    return false;
  }
  return true;
}

function createDailyQuota({ perIpLimit, globalLimit }) {
  const ipUsage = new Map();
  const globalUsage = new Map();

  function todayKey() {
    const d = new Date(Date.now() + 7 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  }

  function pruneOld(day) {
    const prefix = day + ':';
    for (const k of ipUsage.keys()) {
      if (!k.startsWith(prefix)) ipUsage.delete(k);
    }
    for (const k of globalUsage.keys()) {
      if (k !== day) globalUsage.delete(k);
    }
  }

  function getClientIp(req) {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }

  function getRemaining(req) {
    const day = todayKey();
    pruneOld(day);
    const ipKey = `${day}:${getClientIp(req)}`;
    const ipUsed = ipUsage.get(ipKey) || 0;
    const globalUsed = globalUsage.get(day) || 0;
    const ipRemaining = Math.max(0, perIpLimit - ipUsed);
    const globalRemaining = Math.max(0, globalLimit - globalUsed);
    return {
      ipRemaining,
      globalRemaining,
      remaining: Math.min(ipRemaining, globalRemaining),
      perIpLimit,
      globalLimit
    };
  }

  function consume(req) {
    const day = todayKey();
    pruneOld(day);
    const ipKey = `${day}:${getClientIp(req)}`;
    ipUsage.set(ipKey, (ipUsage.get(ipKey) || 0) + 1);
    globalUsage.set(day, (globalUsage.get(day) || 0) + 1);
    return getRemaining(req);
  }

  return { getRemaining, consume };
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
    .replace(/<(script|object|embed|iframe|form|svg|math|style|base|meta|link)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|object|embed|iframe|form|svg|math|style|base|meta|link)[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\ssrcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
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
  checkSameOriginApi,
  createDailyQuota,
  publicSubmissionLimiter,
  isSafeResourceUrl,
  sanitizeArticleHtml
};
