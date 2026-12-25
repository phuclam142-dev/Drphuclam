'use strict';
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { Readable } = require('stream');
const { getDb } = require('../db/database');
const { createRateLimiter } = require('../middleware/security');
const { hasValidPdfHeader, countPdfPages, calculateBookPriceVnd } = require('../services/pdfPageCount');
const {
  safeEqual,
  isValidAdminPass,
  generateOrderCode,
  formatVnd,
  getPaymentConfig,
  buildVietQrUrl
} = require('../services/paymentService');
const {
  isDriveDirectUploadReady,
  uploadFileToDrive,
  downloadFileFromDrive
} = require('../services/googleDrive');

const asyncHandler = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const WORKER_ONLINE_WINDOW_MS = 45 * 1000;

function sanitizeDownloadFilename(rawName, suffix = ' - VN.pdf') {
  const base = path
    .basename(String(rawName || 'sach.pdf'), path.extname(String(rawName || 'sach.pdf')))
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .trim()
    .slice(0, 120) || 'sach_da_dich';
  return base + suffix;
}

function buildContentDisposition(fileName) {
  const asciiFallback = String(fileName || 'book_vi.pdf')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]+/g, '_')
    .replace(/["\\]/g, '_') || 'book_vi.pdf';
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function getBookOrdersRoot(req) {
  const uploadRoot = req.app.locals.uploadRoot || path.join(__dirname, '..', 'public', 'uploads');
  const root = path.join(uploadRoot, 'book-orders');
  if (!fs.existsSync(root)) fs.mkdirSync(root, { recursive: true });
  return root;
}

function isOrderAuthorized(req, order) {
  if (!order) return false;
  if (req.session && req.session.user) return true;
  const token = String((req.query && req.query.token) || req.headers['x-order-token'] || '').trim();
  return Boolean(token && safeEqual(token, order.access_token));
}

async function getWorkerStatus(db) {
  try {
    const row = await db.prepare('SELECT * FROM worker_heartbeats ORDER BY last_seen_at DESC LIMIT 1').get();
    if (!row) return { online: false, lastSeenAt: null, engine: '', hostname: '' };
    const online = Date.now() - Number(row.last_seen_at || 0) <= WORKER_ONLINE_WINDOW_MS;
    return {
      online,
      lastSeenAt: Number(row.last_seen_at || 0),
      engine: row.engine || '',
      hostname: row.hostname || '',
      activeOrderCode: row.active_order_code || ''
    };
  } catch {
    return { online: false, lastSeenAt: null, engine: '', hostname: '' };
  }
}

async function loadPublicPageLocals(db, req, res) {
  const settingsRows = await db.prepare('SELECT key, value FROM settings').all();
  const settings = {};
  for (const r of settingsRows || []) settings[r.key] = r.value;
  res.locals.settings = settings;
  const host = req.get('host');
  const requestBaseUrl = host ? `${req.protocol}://${host}` : 'http://localhost:3000';
  res.locals.baseUrl = String(settings.public_base_url || '').trim().replace(/\/+$/, '') || requestBaseUrl;
  res.locals.user = (req.session && req.session.user) || null;
  res.locals.currentPath = req.path;
  res.locals.maintenanceBanner = false;
  res.locals.csrfToken = (req.session && req.session.csrfToken) || '';
  const author = await db.prepare('SELECT display_name, bio, avatar FROM users LIMIT 1').get();
  const categories = await db.prepare('SELECT * FROM categories ORDER BY sort_order, id').all();
  res.locals.author = author || null;
  res.locals.categories = categories || [];
  res.locals.recentPosts = [];
  res.locals.popularPosts = [];
  res.locals.canonicalUrl = res.locals.baseUrl + '/dich-sach';
  res.locals.ogImage = res.locals.baseUrl + '/images/banner.jpg';
  res.locals.ogType = 'website';
}

function createDichSachOrdersRouter(sessionMiddleware) {
  const db = getDb();
  const router = express.Router();

  const uploadLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 15,
    message: 'Bạn tải sách quá nhanh. Vui lòng thử lại sau vài phút.'
  });

  const makePdfUpload = (maxMb) => multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        const tmpDir = path.join(getBookOrdersRoot(req), '_tmp');
        if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
        cb(null, tmpDir);
      },
      filename: (req, file, cb) => {
        cb(null, Date.now() + '-' + crypto.randomBytes(6).toString('hex') + '.pdf');
      }
    }),
    limits: { fileSize: maxMb * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
      const ext = path.extname(String(file.originalname || '')).toLowerCase();
      if (ext === '.pdf' || file.mimetype === 'application/pdf') return cb(null, true);
      const err = new Error('Chỉ chấp nhận file định dạng PDF (.pdf).');
      err.status = 400;
      cb(err);
    }
  });

  const sourcePdfUpload = makePdfUpload(150);
  const resultPdfUpload = makePdfUpload(200);

  // ==================== TRANG DỊCH SÁCH CÔNG KHAI ====================
  const renderDichSachPage = asyncHandler(async (req, res) => {
    await loadPublicPageLocals(db, req, res);
    const cfg = await getPaymentConfig(db);
    const worker = await getWorkerStatus(db);
    const prefillCode = String(req.query.order || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
    const prefillToken = String(req.query.token || '').trim().slice(0, 64);

    res.render('blog/dich-sach', {
      title: 'Dịch sách PDF y khoa giữ nguyên bố cục',
      metaDescription: `Dịch sách & tài liệu PDF chuyên ngành giữ nguyên bố cục, bảng biểu và hình ảnh. Chỉ ${formatVnd(cfg.bookPricePer500)} / mỗi 500 trang — tải trực tiếp lên web, máy tính bàn tự động dịch và trả file ngay.`,
      pricePer500: cfg.bookPricePer500,
      pricePer500Formatted: formatVnd(cfg.bookPricePer500),
      worker,
      paymentReady: Boolean(cfg.bankCode && cfg.accountNo),
      isAdmin: Boolean(req.session && req.session.user),
      prefillCode,
      prefillToken
    });
  });

  router.get('/dich-sach', sessionMiddleware, renderDichSachPage);
  router.get('/dich-sach/', sessionMiddleware, renderDichSachPage);

  // ==================== API KHÁCH HÀNG: TẠO ĐƠN / THEO DÕI / TẢI VỀ ====================
  router.post('/api/dich-sach/orders', sessionMiddleware, uploadLimiter, (req, res, next) => {
    sourcePdfUpload.single('file')(req, res, (err) => {
      if (err) {
        const msg = err.code === 'LIMIT_FILE_SIZE'
          ? 'File PDF vượt quá giới hạn 150 MB.'
          : (err.message || 'Không thể tải file PDF.');
        return res.status(err.status || 400).json({ error: msg });
      }
      next();
    });
  }, asyncHandler(async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'Vui lòng chọn file sách PDF cần dịch.' });
    }

    const tmpPath = req.file.path;
    const cleanupTmp = () => {
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    };

    if (!hasValidPdfHeader(tmpPath)) {
      cleanupTmp();
      return res.status(400).json({ error: 'File tải lên không phải PDF hợp lệ (%PDF-).' });
    }

    const cfg = await getPaymentConfig(db);
    const pageCount = countPdfPages(tmpPath, req.body && req.body.client_page_count);
    const amountVnd = calculateBookPriceVnd(pageCount, cfg.bookPricePer500);

    let orderCode = generateOrderCode('DS');
    for (let i = 0; i < 6; i++) {
      const exists = await db.prepare('SELECT id FROM book_translation_orders WHERE order_code = ?').get(orderCode);
      if (!exists) break;
      orderCode = generateOrderCode('DS');
    }
    const accessToken = crypto.randomBytes(24).toString('hex');

    const orderDir = path.join(getBookOrdersRoot(req), orderCode);
    fs.mkdirSync(orderDir, { recursive: true });
    const sourceDest = path.join(orderDir, 'source.pdf');
    fs.renameSync(tmpPath, sourceDest);

    const originalName = String(req.file.originalname || 'sach.pdf').trim().slice(0, 200);
    const customerName = String((req.body && req.body.customer_name) || '').trim().slice(0, 100);
    const customerContact = String((req.body && req.body.customer_contact) || '').trim().slice(0, 150);

    let sourceDriveId = '';
    if (await isDriveDirectUploadReady(db)) {
      try {
        const up = await uploadFileToDrive(db, {
          localFilePath: sourceDest,
          fileName: `${orderCode}-source.pdf`,
          mimeType: 'application/pdf',
          isPublic: false
        });
        sourceDriveId = up.fileId || '';
      } catch (err) {
        console.warn('[dich-sach] Upload source to Drive failed (keeping local disk):', err.message);
      }
    }

    const hasValidPass = isValidAdminPass(cfg, req.body && req.body.admin_pass);
    const isAdminFreeTest = Boolean(
      (req.session && req.session.user && req.body && String(req.body.admin_free_test || '') === '1') ||
      hasValidPass
    );
    const initialStatus = isAdminFreeTest ? 'paid_queued' : 'pending_payment';
    const initialStage = isAdminFreeTest
      ? (hasValidPass ? 'Pass Admin · Đưa thẳng vào hàng đợi máy tính bàn' : 'Đơn test Admin · Chờ máy tính bàn nhận dịch')
      : 'Chờ thanh toán VietQR';

    await db.prepare(`
      INSERT INTO book_translation_orders (
        order_code, access_token, customer_name, customer_contact,
        original_filename, file_size, page_count, amount_vnd,
        status, progress_pct, progress_stage, source_path, source_drive_id,
        paid_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ${isAdminFreeTest ? 'CURRENT_TIMESTAMP' : 'NULL'})
    `).run(
      orderCode,
      accessToken,
      customerName,
      customerContact,
      originalName,
      req.file.size || 0,
      pageCount,
      amountVnd,
      initialStatus,
      initialStage,
      sourceDest,
      sourceDriveId
    );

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
        tg.notifyAdminNewBookOrder(db, {
          order_code: orderCode,
          original_filename: originalName,
          page_count: pageCount,
          amount_vnd: amountVnd,
          customer_name: customerName,
          customer_contact: customerContact
        }, reqBaseUrl, 'Website').catch(() => {});
      } catch { /* ignore */ }
    });

    res.status(201).json({
      orderCode,
      accessToken,
      originalFilename: originalName,
      pageCount,
      amountVnd,
      amountFormatted: formatVnd(amountVnd),
      status: initialStatus,
      progressStage: initialStage,
      qrUrl,
      bankInfo: {
        bankCode: cfg.bankCode,
        accountNo: cfg.accountNo,
        accountName: cfg.accountName,
        transferContent: orderCode
      },
      trackUrl: `/dich-sach?order=${encodeURIComponent(orderCode)}&token=${encodeURIComponent(accessToken)}`
    });
  }));

  router.get('/api/dich-sach/orders/:code', sessionMiddleware, asyncHandler(async (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const order = await db.prepare('SELECT * FROM book_translation_orders WHERE order_code = ?').get(code);
    if (!order) return res.status(404).json({ error: 'Không tìm thấy đơn dịch sách.' });
    if (!isOrderAuthorized(req, order)) {
      return res.status(403).json({ error: 'Mã truy cập đơn hàng không hợp lệ.' });
    }

    const cfg = await getPaymentConfig(db);
    const worker = await getWorkerStatus(db);
    const qrUrl = order.status === 'pending_payment'
      ? buildVietQrUrl({
          bankCode: cfg.bankCode,
          accountNo: cfg.accountNo,
          accountName: cfg.accountName,
          amountVnd: order.amount_vnd,
          transferCode: order.order_code
        })
      : '';

    const tokenParam = encodeURIComponent(order.access_token);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      orderCode: order.order_code,
      originalFilename: order.original_filename,
      pageCount: order.page_count,
      amountVnd: order.amount_vnd,
      amountFormatted: formatVnd(order.amount_vnd),
      status: order.status,
      progressPct: order.progress_pct || 0,
      progressStage: order.progress_stage || '',
      errorMessage: order.error_message || '',
      resultFilename: order.result_filename || '',
      qrUrl,
      bankInfo: {
        bankCode: cfg.bankCode,
        accountNo: cfg.accountNo,
        accountName: cfg.accountName,
        transferContent: order.order_code
      },
      workerOnline: worker.online,
      downloadUrl: order.status === 'completed'
        ? `/api/dich-sach/orders/${encodeURIComponent(order.order_code)}/download?token=${tokenParam}`
        : ''
    });
  }));

  router.get('/api/dich-sach/orders/:code/download', sessionMiddleware, asyncHandler(async (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const order = await db.prepare('SELECT * FROM book_translation_orders WHERE order_code = ?').get(code);
    if (!order) return res.status(404).send('Không tìm thấy đơn hàng.');
    if (!isOrderAuthorized(req, order)) {
      return res.status(403).send('Mã truy cập đơn hàng không hợp lệ.');
    }
    if (order.status !== 'completed') {
      return res.status(409).send('Sách chưa dịch xong.');
    }

    const downloadName = order.result_filename || sanitizeDownloadFilename(order.original_filename);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', buildContentDisposition(downloadName));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('x-no-compression', '1');

    if (order.result_path && fs.existsSync(order.result_path)) {
      return fs.createReadStream(order.result_path).pipe(res);
    }
    if (order.result_drive_id) {
      const driveRes = await downloadFileFromDrive(db, order.result_drive_id);
      if (driveRes.body) {
        return Readable.fromWeb(driveRes.body).on('error', () => res.destroy()).pipe(res);
      }
    }
    return res.status(404).send('Không tìm thấy file kết quả. Vui lòng liên hệ quản trị viên.');
  }));

  // ==================== WORKER API (MÁY TÍNH BÀN) ====================
  const requireWorkerKey = asyncHandler(async (req, res, next) => {
    const cfg = await getPaymentConfig(db);
    if (!cfg.workerApiKey) {
      return res.status(503).json({ error: 'Chưa cấu hình WORKER_API_KEY trong Quản trị -> Đơn hàng.' });
    }
    const auth = String(req.headers.authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : String(req.headers['x-worker-key'] || '').trim();
    if (!safeEqual(token, cfg.workerApiKey)) {
      return res.status(401).json({ error: 'Khóa xác thực máy tính bàn không hợp lệ.' });
    }
    next();
  });

  const recordHeartbeat = async (payload = {}) => {
    const workerId = String(payload.workerId || payload.worker_id || 'desktop-worker').trim().slice(0, 80) || 'desktop-worker';
    const hostname = String(payload.hostname || '').trim().slice(0, 120);
    const engine = String(payload.engine || '').trim().slice(0, 40);
    const activeOrder = String(payload.activeOrderCode || payload.active_order_code || '').trim().slice(0, 32);
    await db.prepare(`
      INSERT OR REPLACE INTO worker_heartbeats (worker_id, hostname, engine, active_order_code, last_seen_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(workerId, hostname, engine, activeOrder, Date.now());
  };

  router.post('/api/worker/heartbeat', express.json({ limit: '64kb' }), requireWorkerKey, asyncHandler(async (req, res) => {
    await recordHeartbeat(req.body || {});
    res.json({ ok: true, serverTime: Date.now() });
  }));

  router.get('/api/worker/book-orders/next', requireWorkerKey, asyncHandler(async (req, res) => {
    await recordHeartbeat({
      workerId: req.query.workerId || 'desktop-worker',
      hostname: req.query.hostname || '',
      engine: req.query.engine || ''
    });
    const order = await db.prepare(`
      SELECT order_code, original_filename, file_size, page_count, amount_vnd, status, paid_at, created_at
      FROM book_translation_orders
      WHERE status = 'paid_queued'
      ORDER BY COALESCE(paid_at, created_at) ASC, id ASC
      LIMIT 1
    `).get();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ order: order || null });
  }));

  router.post('/api/worker/book-orders/:code/claim', express.json({ limit: '64kb' }), requireWorkerKey, asyncHandler(async (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const order = await db.prepare('SELECT * FROM book_translation_orders WHERE order_code = ?').get(code);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (order.status !== 'paid_queued') {
      return res.status(409).json({ error: `Order status is ${order.status}` });
    }
    const workerId = String((req.body && req.body.workerId) || 'desktop-worker').trim().slice(0, 80);
    await db.prepare(`
      UPDATE book_translation_orders
      SET status = 'downloading',
          worker_id = ?,
          progress_pct = 5,
          progress_stage = 'Máy tính bàn đang tải sách gốc về...',
          started_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'paid_queued'
    `).run(workerId, order.id);
    await recordHeartbeat({ workerId, activeOrderCode: code });
    const updated = await db.prepare('SELECT * FROM book_translation_orders WHERE id = ?').get(order.id);
    res.json({ ok: true, order: { order_code: updated.order_code, original_filename: updated.original_filename, page_count: updated.page_count, status: updated.status } });
  }));

  router.get('/api/worker/book-orders/:code/source', requireWorkerKey, asyncHandler(async (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const order = await db.prepare('SELECT * FROM book_translation_orders WHERE order_code = ?').get(code);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', buildContentDisposition(`${code}-source.pdf`));
    res.setHeader('x-no-compression', '1');

    if (order.source_path && fs.existsSync(order.source_path)) {
      return fs.createReadStream(order.source_path).pipe(res);
    }
    if (order.source_drive_id) {
      const driveRes = await downloadFileFromDrive(db, order.source_drive_id);
      if (driveRes.body) {
        return Readable.fromWeb(driveRes.body).on('error', () => res.destroy()).pipe(res);
      }
    }
    const reqBaseUrl = req.get('host') ? `${req.protocol}://${req.get('host')}` : '';
    setImmediate(() => {
      try {
        const tg = require('../services/telegramBot');
        tg.notifyBookOrderFailed(
          db,
          order,
          'Không tìm thấy file PDF gốc trên máy chủ hoặc Google Drive (cần liên hệ khách gửi lại hoặc bật Google Drive OAuth).',
          reqBaseUrl
        ).catch(() => {});
      } catch { /* ignore */ }
    });
    return res.status(404).json({ error: 'Source PDF not found on server or Drive' });
  }));

  router.post('/api/worker/book-orders/:code/progress', express.json({ limit: '64kb' }), requireWorkerKey, asyncHandler(async (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const order = await db.prepare('SELECT id FROM book_translation_orders WHERE order_code = ?').get(code);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const pct = Math.max(0, Math.min(99, Math.round(Number(req.body && req.body.progressPct) || 0)));
    const stage = String((req.body && req.body.progressStage) || 'Đang dịch trên máy tính bàn...').trim().slice(0, 200);
    await db.prepare(`
      UPDATE book_translation_orders
      SET status = 'translating',
          progress_pct = ?,
          progress_stage = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(pct, stage, order.id);
    await recordHeartbeat({
      workerId: (req.body && req.body.workerId) || 'desktop-worker',
      activeOrderCode: code
    });
    res.json({ ok: true });
  }));

  router.post('/api/worker/book-orders/:code/complete', requireWorkerKey, (req, res, next) => {
    resultPdfUpload.single('file')(req, res, (err) => {
      if (err) return res.status(err.status || 400).json({ error: err.message || 'Upload kết quả thất bại.' });
      next();
    });
  }, asyncHandler(async (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const order = await db.prepare('SELECT * FROM book_translation_orders WHERE order_code = ?').get(code);
    if (!order) {
      if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(404).json({ error: 'Order not found' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Thiếu file PDF kết quả.' });
    }
    if (!hasValidPdfHeader(req.file.path)) {
      try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
      return res.status(400).json({ error: 'File kết quả không phải PDF hợp lệ.' });
    }

    const orderDir = path.join(getBookOrdersRoot(req), code);
    fs.mkdirSync(orderDir, { recursive: true });
    const resultDest = path.join(orderDir, 'result.pdf');
    fs.renameSync(req.file.path, resultDest);

    const rawResultName = String((req.body && req.body.resultFilename) || '').trim();
    const resultFilename = rawResultName
      ? sanitizeDownloadFilename(rawResultName, /\.pdf$/i.test(rawResultName) ? '.pdf' : ' - VN.pdf')
      : sanitizeDownloadFilename(order.original_filename);

    let resultDriveId = '';
    if (await isDriveDirectUploadReady(db)) {
      try {
        const up = await uploadFileToDrive(db, {
          localFilePath: resultDest,
          fileName: resultFilename,
          mimeType: 'application/pdf',
          isPublic: false
        });
        resultDriveId = up.fileId || '';
      } catch (err) {
        console.warn('[worker] Upload result to Drive failed (keeping local disk):', err.message);
      }
    }

    await db.prepare(`
      UPDATE book_translation_orders
      SET status = 'completed',
          progress_pct = 100,
          progress_stage = 'Hoàn tất — Đã gửi file cho khách',
          result_path = ?,
          result_drive_id = ?,
          result_filename = ?,
          error_message = '',
          completed_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(resultDest, resultDriveId, resultFilename, order.id);

    // Xóa bản source tạm trên ổ đĩa Render để tiết kiệm dung lượng
    if (order.source_path && fs.existsSync(order.source_path)) {
      try { fs.unlinkSync(order.source_path); } catch { /* ignore */ }
    }

    const completedOrder = await db.prepare('SELECT * FROM book_translation_orders WHERE id = ?').get(order.id);
    const reqBaseUrl = req.get('host') ? `${req.protocol}://${req.get('host')}` : '';
    setImmediate(() => {
      try {
        const tg = require('../services/telegramBot');
        tg.notifyBookOrderCompleted(db, completedOrder, reqBaseUrl).catch(() => {});
      } catch { /* ignore */ }
    });

    res.json({ ok: true, orderCode: code, resultFilename });
  }));

  router.post('/api/worker/book-orders/:code/fail', express.json({ limit: '64kb' }), requireWorkerKey, asyncHandler(async (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const order = await db.prepare('SELECT id FROM book_translation_orders WHERE order_code = ?').get(code);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const msg = String((req.body && req.body.errorMessage) || 'Lỗi xử lý trên máy tính bàn.').trim().slice(0, 500);
    await db.prepare(`
      UPDATE book_translation_orders
      SET status = 'failed',
          error_message = ?,
          progress_stage = 'Gặp sự cố khi dịch — Đang chờ xử lý lại',
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(msg, order.id);
    const failedOrder = await db.prepare('SELECT * FROM book_translation_orders WHERE id = ?').get(order.id);
    const reqBaseUrl = req.get('host') ? `${req.protocol}://${req.get('host')}` : '';
    setImmediate(() => {
      try {
        const tg = require('../services/telegramBot');
        tg.notifyBookOrderFailed(db, failedOrder, msg, reqBaseUrl).catch(() => {});
      } catch { /* ignore */ }
    });
    res.json({ ok: true });
  }));

  return router;
}

module.exports = { createDichSachOrdersRouter, getWorkerStatus };
