require('./db/loadEnv');
const express = require('express');
const crypto = require('crypto');
const session = require('express-session');
const compression = require('compression');
const path = require('path');
const fs = require('fs');

const UPLOAD_ROOT = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.join(__dirname, 'public', 'uploads');

// Ensure upload directories exist
['', 'images', 'documents'].forEach(sub => {
  const p = sub ? path.join(UPLOAD_ROOT, sub) : UPLOAD_ROOT;
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
});
const MUSIC_ROOT = path.join(__dirname, 'public', 'music');
if (!fs.existsSync(MUSIC_ROOT)) fs.mkdirSync(MUSIC_ROOT, { recursive: true });

const { initDb } = require('./db/database');
const SqliteSessionStore = require('./db/sessionStore');
const { securityHeaders, ensureCsrfToken } = require('./middleware/security');
const dichSachApp = require('./services/dichSachApp');
const { createDichSachOrdersRouter } = require('./routes/dichSachOrders');
const { createPaymentsRouter } = require('./routes/payments');
const { createAppPaywallMiddleware } = require('./services/appPaywall');
const siteCache = require('./services/siteCache');

async function startServer() {
  const db = await initDb();

  const authRoutes = require('./routes/auth');
  const adminRoutes = require('./routes/admin');
  const blogRoutes = require('./routes/blog');
  const apiRoutes = require('./routes/api');

  const app = express();
  app.disable('x-powered-by');
  const PORT = process.env.PORT || 3000;

  app.locals.uploadRoot = UPLOAD_ROOT;

  // Needed behind Render / Koyeb / Cloudflare reverse proxies
  app.set('trust proxy', 1);

  // View engine
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));

  let sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret) {
    if (process.env.NODE_ENV === 'production') {
      sessionSecret = crypto.randomBytes(32).toString('hex');
      console.warn('[WARN] Thiếu SESSION_SECRET trên production; đã sinh khóa tạm runtime (nên cấu hình cố định trên Render).');
    } else {
      sessionSecret = 'doctor-blog-local-dev-secret';
    }
  }

  const sessionMiddleware = session({
    store: new SqliteSessionStore(db),
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      maxAge: 7 * 24 * 60 * 60 * 1000,
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE !== '0'
    }
  });

  // Security headers & body parsers
  app.use(securityHeaders);

  // Healthcheck for Render / Koyeb (placed before session & DB settings middleware)
  app.get('/health', (req, res) => {
    res.json({ ok: true, mode: db.isCloud ? 'turso-cloud' : 'local-sqlite' });
  });

  // Dịch sách PDF thu phí (10.000đ / 500 trang) qua máy tính bàn — đặt trước express.json() để stream upload PDF nguyên vẹn
  if (process.env.DICHSACH_LEGACY_PROXY === '1') {
    app.use(dichSachApp.MOUNT, sessionMiddleware, dichSachApp.proxy);
  } else {
    app.use('/', createDichSachOrdersRouter(sessionMiddleware));
  }

  // Gzip (mounted after dich-sach proxy so proxied streams are untouched)
  app.use(compression({
    filter: (req, res) => {
      if (res.getHeader('x-no-compression') || req.headers['x-no-compression']) return false;
      return compression.filter(req, res);
    }
  }));

  // Đánh giá toa thuốc: proxy Gemini (tự đặt giới hạn body 8mb nên mount trước express.json)
  app.use('/api/toa-thuoc', require('./routes/toaThuoc'));

  // DermaSpec VN: phân tích sang thương bằng Gemini Vision & Học cùng Gemini (giới hạn body 12mb, mount trước express.json)
  app.use('/api', sessionMiddleware, require('./routes/dermaspec'));

  // ClinicSpeak MD: luyện giao tiếp tiếng Anh phòng khám (roleplay, gợi ý, đánh giá, tạo ca, TTS)
  app.use('/api/clinicspeak', require('./routes/clinicspeak'));

  app.use(express.json({ limit: '512kb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  // Serve uploaded files safely (supports isolated UPLOAD_DIR and prevents active scripts)
  app.use('/uploads', express.static(UPLOAD_ROOT, {
    maxAge: '7d',
    setHeaders: res => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'");
      res.setHeader('Cache-Control', 'public, max-age=604800');
    }
  }));

  // Paywall App học: miễn phí 3 chương đầu, khóa từ chương 4 (10k/app, 30k/đại giáo trình; Admin mở toàn bộ)
  app.use(createAppPaywallMiddleware(db, sessionMiddleware));

  app.use('/apps/tu-hoc', express.static(path.join(__dirname, 'public', 'apps', 'tu-hoc'), {
    maxAge: '1d',
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    }
  }));
  // Sách Tự học, nhạc và thư viện Guideline không còn trong kho chính thì lấy từ kho drphuclam-assets
  const { assetProxy } = require('./services/assetProxy');
  app.use('/apps/tu-hoc', assetProxy('/apps/tu-hoc'));
  app.use('/music', express.static(path.join(__dirname, 'public', 'music'), { maxAge: '7d' }), assetProxy('/music'));
  app.use('/guidelines', (req, res, next) => {
    if (req.path.toLowerCase().endsWith('.pdf')) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const base = path.basename(req.path);
      const asciiBase = base.replace(/[^\x20-\x7E]/g, '_');
      if (req.query.download === '1') {
        res.setHeader('x-no-compression', '1');
        res.setHeader('Content-Disposition', `attachment; filename="${asciiBase}"; filename*=UTF-8''${encodeURIComponent(base)}`);
      } else {
        res.setHeader('Content-Disposition', `inline; filename="${asciiBase}"`);
      }
    }
    next();
  }, express.static(path.join(__dirname, 'public', 'guidelines'), { maxAge: '7d' }), assetProxy('/guidelines', { preferRaw: true }));

  const preserveQs = (req) => {
    const idx = req.originalUrl.indexOf('?');
    return idx >= 0 ? req.originalUrl.slice(idx) : '';
  };
  app.use('/toa-thuoc', (req, res) => {
    res.redirect(301, '/apps/xu-tri-noi-tong-quat/index.html' + preserveQs(req));
  });
  app.use('/apps/clinicspeak-md', (req, res) => {
    res.redirect(301, '/apps/clinicspeak/index.html' + preserveQs(req));
  });

  app.use(express.static(path.join(__dirname, 'public'), {
    setHeaders: (res, filePath) => {
      const ext = path.extname(filePath).toLowerCase();
      if (ext === '.html' || ext === '.htm') {
        res.setHeader('Cache-Control', 'no-cache');
      } else if (['.css', '.js', '.mjs'].includes(ext)) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      } else if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.mp3'].includes(ext)) {
        res.setHeader('Cache-Control', 'public, max-age=604800');
      }
    }
  }));

  // Fallback for uploaded images/files stored in Turso media_files (caches to disk for subsequent static hits)
  app.get('/uploads/*', async (req, res, next) => {
    try {
      const row = await db.prepare('SELECT mime_type, data_base64 FROM media_files WHERE path = ?').get(req.path);
      if (!row) return next();
      const buf = Buffer.from(row.data_base64, 'base64');
      const etag = 'W/"' + buf.length + '-' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) + '"';
      res.set('Content-Type', row.mime_type || 'application/octet-stream');
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; media-src 'self'");
      res.set('Cache-Control', 'public, max-age=604800');
      res.set('ETag', etag);

      // Persist asynchronously to UPLOAD_ROOT so express.static serves future requests immediately
      if (buf.length <= 6 * 1024 * 1024) {
        const rel = req.path.replace(/^\/uploads\/?/, '');
        const dest = path.resolve(UPLOAD_ROOT, rel);
        const rootPrefix = path.resolve(UPLOAD_ROOT) + path.sep;
        if (rel && dest.startsWith(rootPrefix)) {
          const tmpPath = dest + '.tmp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
          fs.promises.mkdir(path.dirname(dest), { recursive: true })
            .then(() => fs.promises.writeFile(tmpPath, buf))
            .then(() => fs.promises.rename(tmpPath, dest))
            .catch(() => {
              fs.promises.unlink(tmpPath).catch(() => {});
            });
        }
      }

      if (req.headers['if-none-match'] === etag) {
        return res.status(304).end();
      }
      res.send(buf);
    } catch (err) {
      next(err);
    }
  });

  app.use(sessionMiddleware);

  // CSRF & session locals available in all templates
  app.use(ensureCsrfToken);
  app.use((req, res, next) => {
    res.locals.user = req.session.user || null;
    res.locals.currentPath = req.path;
    res.locals.maintenanceBanner = false;
    next();
  });

  // Load settings for maintenance mode & baseUrl (cached 60s, invalidated on admin writes)
  app.use(async (req, res, next) => {
    try {
      const settings = await siteCache.getOrLoad('settings', 60000, async () => {
        const rows = await db.prepare('SELECT * FROM settings').all();
        const obj = {};
        rows.forEach(r => { obj[r.key] = r.value; });
        return obj;
      });
      res.locals.settings = settings;
      const host = req.get('host');
      const requestBaseUrl = host ? `${req.protocol}://${host}` : `http://localhost:${PORT}`;
      let configuredBaseUrl = String(settings.public_base_url || '').trim().replace(/\/+$/, '');
      try {
        const configuredHost = configuredBaseUrl ? new URL(configuredBaseUrl).hostname : '';
        // Địa chỉ Render cũ còn lưu trong DB không được ghi đè canonical/sitemap của host đang chạy.
        if (configuredHost === 'bs-ngo-van-phuc-lam-blog-0crb.onrender.com' && host !== configuredHost) {
          configuredBaseUrl = '';
        }
      } catch (e) {
        configuredBaseUrl = '';
      }
      res.locals.baseUrl = configuredBaseUrl || requestBaseUrl;

      const isMaintenance = settings.site_maintenance_mode === '1';
      const isBypassRoute = req.path === '/health' || req.path.startsWith('/auth') || req.path.startsWith('/admin');

      if (isMaintenance && !isBypassRoute) {
        if (!req.session.user) {
          if (req.path.startsWith('/api')) {
            return res.status(503).json({ error: settings.maintenance_message || 'Website đang tạm khóa.' });
          }
          return res.status(503).render('blog/maintenance', {
            title: 'Tạm ngưng phục vụ',
            message: settings.maintenance_message || 'Cổng thông tin hiện đang tạm ngưng phục vụ để cập nhật nội dung chuyên môn. Vui lòng quay lại sau.'
          });
        }
        res.locals.maintenanceBanner = true;
      }
      next();
    } catch (err) {
      next(err);
    }
  });

  // Routes
  app.use('/api/telegram', require('./routes/telegram'));
  app.use('/api', createPaymentsRouter(sessionMiddleware));
  app.use('/', blogRoutes);
  app.use('/auth', authRoutes);
  app.use('/admin', adminRoutes);
  app.use('/api', apiRoutes);

  // 404
  app.use((req, res) => {
    res.status(404).render('error', {
      title: 'Không tìm thấy trang',
      message: 'Trang bạn tìm kiếm không tồn tại.',
      metaRobots: 'noindex, nofollow',
      canonicalUrl: ''
    });
  });

  // Error handler
  app.use((err, req, res, next) => {
    console.error(err.stack);
    if (err && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).render('error', {
        title: 'File quá lớn',
        message: 'Dung lượng file vượt quá giới hạn cho phép.',
        metaRobots: 'noindex, nofollow',
        canonicalUrl: ''
      });
    }
    res.status(500).render('error', {
      title: 'Lỗi hệ thống',
      message: 'Đã có lỗi xảy ra. Vui lòng thử lại sau.',
      metaRobots: 'noindex, nofollow',
      canonicalUrl: ''
    });
  });

  app.listen(PORT, () => {
    console.log(`\n🩺 Doctor Blog (${db.isCloud ? 'Turso Cloud' : 'Local SQLite'}) is running at http://localhost:${PORT}`);
    console.log(`📝 Admin panel: http://localhost:${PORT}/admin\n`);
  });

  // Giám sát đơn đã thanh toán bị treo quá hạn và báo Admin qua Telegram (mỗi 5 phút)
  const stuckMonitor = setInterval(() => {
    try {
      const tg = require('./services/telegramBot');
      tg.checkStuckPaidOrders(db).catch(() => {});
    } catch { /* ignore */ }
  }, 5 * 60 * 1000);
  if (stuckMonitor.unref) stuckMonitor.unref();
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
