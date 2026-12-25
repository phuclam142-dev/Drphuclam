const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const slugify = require('slugify');
const bcrypt = require('bcryptjs');
const initSqlJs = require('sql.js');
const { getDb } = require('../db/database');
const db = getDb();
const { requireAuth } = require('../middleware/auth');
const {
  ensureCsrfToken,
  verifyCsrf,
  isSafeResourceUrl
} = require('../middleware/security');
const { renderArticleMarkdown } = require('../services/markdownRenderer');
const {
  getAllLearningApps,
  getAppBySlug
} = require('../services/appCatalog');
const {
  getPaymentConfig,
  generateOrderCode,
  formatVnd,
  markBookOrderPaid,
  markAppOrderPaid
} = require('../services/paymentService');
const { getWorkerStatus } = require('./dichSachOrders');
const {
  getTelegramConfig,
  registerWebhookAndCommands,
  sendMessage: sendTgMessage
} = require('../services/telegramBot');
const siteCache = require('../services/siteCache');
const {
  extractDriveInfo,
  toDriveImageUrl,
  getDriveConfig,
  isDriveDirectUploadReady,
  buildGoogleOAuthUrl,
  exchangeCodeForTokens,
  uploadFileToDrive,
  deleteFileFromDrive
} = require('../services/googleDrive');

const router = express.Router();
const asyncHandler = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function getUploadSubdir(req, sub) {
  const root = req.app.locals.uploadRoot || path.join(__dirname, '..', 'public', 'uploads');
  const target = path.join(root, sub);
  if (!fs.existsSync(target)) fs.mkdirSync(target, { recursive: true });
  return target;
}

function resolveUploadFilePath(req, urlPath) {
  const root = req.app.locals.uploadRoot || path.join(__dirname, '..', 'public', 'uploads');
  const rel = String(urlPath || '').replace(/^\/uploads\/?/, '');
  return path.join(root, rel);
}

async function cleanupOldUploadedFile(req, oldUrlPath) {
  if (!oldUrlPath || !String(oldUrlPath).startsWith('/uploads/')) return;
  try {
    const filePath = resolveUploadFilePath(req, oldUrlPath);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (e) { /* ignore */ }
  await db.prepare('DELETE FROM media_files WHERE path = ?').run(oldUrlPath).catch(() => {});
}

// Persist uploaded file in DB media_files when running on Cloud Free Tier (max 4MB)
async function persistMediaIfCloud(file, urlPath, originalName) {
  if (!file || !db.isCloud) return;
  if (file.size <= 4 * 1024 * 1024) {
    const dataBase64 = fs.readFileSync(file.path).toString('base64');
    await db.prepare(`
      INSERT OR REPLACE INTO media_files (path, mime_type, original_name, size, data_base64)
      VALUES (?, ?, ?, ?, ?)
    `).run(urlPath, file.mimetype || 'application/octet-stream', originalName || file.originalname, file.size, dataBase64);
  }
}

function shouldUseDrive(file, driveCfg, driveReady) {
  return Boolean(driveReady && file && ((driveCfg && driveCfg.uploadImages) || file.size > 4 * 1024 * 1024));
}

function safeAdminReferer(req, fallback) {
  const ref = req.headers.referer;
  if (!ref) return fallback;
  try {
    const u = new URL(ref);
    if (u.pathname.startsWith('/admin')) return u.pathname + u.search;
  } catch (e) { /* ignore */ }
  return fallback;
}

// Multer config for images (SVG blocked to avoid active script XSS)
const ALLOWED_IMAGE_EXT = /\.(jpe?g|png|gif|webp)$/i;
const ALLOWED_IMAGE_MIME = /^image\/(jpeg|png|gif|webp)$/i;
const imageStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, getUploadSubdir(req, 'images')),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, Date.now() + '-' + Math.random().toString(36).slice(2, 11) + ext);
  }
});

const uploadImage = multer({
  storage: imageStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const okExt = ALLOWED_IMAGE_EXT.test(path.extname(file.originalname || ''));
    const okMime = ALLOWED_IMAGE_MIME.test(file.mimetype || '');
    if (okExt && okMime) return cb(null, true);
    const err = new Error('Chỉ cho phép tải ảnh định dạng JPG, PNG, GIF hoặc WebP.');
    err.status = 400;
    cb(err);
  }
});

// Multer config for documents (allowlist safe document/image/archive extensions)
const ALLOWED_DOC_EXT = /\.(pdf|docx?|xlsx?|pptx?|txt|csv|zip|jpe?g|png|webp)$/i;
const docStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, getUploadSubdir(req, 'documents')),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, Date.now() + '-' + Math.random().toString(36).slice(2, 11) + ext);
  }
});

const uploadDoc = multer({
  storage: docStorage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const okExt = ALLOWED_DOC_EXT.test(path.extname(file.originalname || ''));
    if (okExt) return cb(null, true);
    const err = new Error('Định dạng tài liệu không được hỗ trợ vì lý do bảo mật.');
    err.status = 400;
    cb(err);
  }
});

// All admin routes require auth + CSRF protection
router.use(requireAuth);
router.use(ensureCsrfToken);
router.use(verifyCsrf);

// Expose pending counts & quick control flags to admin sidebar/pages
router.use(asyncHandler(async (req, res, next) => {
  res.locals.pendingCommentsCount = (await db.prepare("SELECT COUNT(*) as c FROM comments WHERE status = 'pending'").get()).c;
  res.locals.pendingQuestionsCount = (await db.prepare("SELECT COUNT(*) as c FROM questions WHERE status = 'pending'").get()).c;
  try {
    const pb = (await db.prepare("SELECT COUNT(*) as c FROM book_translation_orders WHERE status = 'pending_payment'").get()).c;
    const pa = (await db.prepare("SELECT COUNT(*) as c FROM app_orders WHERE status = 'pending_payment'").get()).c;
    res.locals.pendingOrdersCount = pb + pa;
  } catch {
    res.locals.pendingOrdersCount = 0;
  }
  next();
}));

// Dashboard
router.get('/', asyncHandler(async (req, res) => {
  const stats = {
    posts: (await db.prepare('SELECT COUNT(*) as count FROM posts').get()).count,
    published: (await db.prepare("SELECT COUNT(*) as count FROM posts WHERE status = 'published'").get()).count,
    comments: (await db.prepare('SELECT COUNT(*) as count FROM comments').get()).count,
    pendingComments: (await db.prepare("SELECT COUNT(*) as count FROM comments WHERE status = 'pending'").get()).count,
    pendingQuestions: (await db.prepare("SELECT COUNT(*) as count FROM questions WHERE status = 'pending'").get()).count,
    documents: (await db.prepare('SELECT COUNT(*) as count FROM documents').get()).count,
    totalViews: (await db.prepare('SELECT COALESCE(SUM(view_count), 0) as total FROM posts').get()).total
  };

  const recentPosts = await db.prepare(`
    SELECT p.*, c.name as category_name 
    FROM posts p LEFT JOIN categories c ON p.category_id = c.id 
    ORDER BY p.created_at DESC LIMIT 5
  `).all();

  const pendingComments = await db.prepare(`
    SELECT cm.*, p.title as post_title, p.slug as post_slug
    FROM comments cm JOIN posts p ON cm.post_id = p.id
    WHERE cm.status = 'pending'
    ORDER BY cm.created_at DESC LIMIT 10
  `).all();

  const rows = await db.prepare('SELECT * FROM settings').all();
  const settings = {};
  rows.forEach(r => { settings[r.key] = r.value; });

  res.render('admin/dashboard', {
    title: 'Bảng điều khiển',
    stats,
    recentPosts,
    pendingComments,
    settings,
    driveReady: await isDriveDirectUploadReady(db),
    controlSaved: req.query.saved === 'control'
  });
}));

// === QUICK ACCESS & MODERATION SWITCHES ===

router.post('/settings/quick-control', asyncHandler(async (req, res) => {
  const upsert = (key, val) => db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, val);
  await upsert('site_maintenance_mode', req.body.site_maintenance_mode ? '1' : '0');
  await upsert('allow_comments', req.body.allow_comments ? '1' : '0');
  await upsert('allow_questions', req.body.allow_questions ? '1' : '0');
  await upsert('allow_social_sharing', req.body.allow_social_sharing ? '1' : '0');
  if (req.body.maintenance_message !== undefined) {
    await upsert('maintenance_message', String(req.body.maintenance_message).trim() || 'Cổng thông tin hiện đang tạm ngưng phục vụ. Vui lòng quay lại sau.');
  }
  siteCache.invalidateSettings();

  const returnTo = req.body.return_to === 'settings' ? '/admin/settings?success=control_saved' : '/admin?saved=control';
  res.redirect(returnTo);
}));

// === POSTS ===

router.get('/posts', asyncHandler(async (req, res) => {
  const allowedStatuses = ['published', 'draft'];
  const status = allowedStatuses.includes(req.query.status) ? req.query.status : 'all';

  let posts;
  if (status !== 'all') {
    posts = await db.prepare(`
      SELECT p.*, c.name as category_name 
      FROM posts p LEFT JOIN categories c ON p.category_id = c.id
      WHERE p.status = ?
      ORDER BY p.created_at DESC, p.id DESC
    `).all(status);
  } else {
    posts = await db.prepare(`
      SELECT p.*, c.name as category_name 
      FROM posts p LEFT JOIN categories c ON p.category_id = c.id
      ORDER BY p.created_at DESC, p.id DESC
    `).all();
  }

  res.render('admin/posts', { title: 'Quản lý bài viết', posts, status });
}));

router.get('/posts/new', asyncHandler(async (req, res) => {
  const categories = await db.prepare('SELECT * FROM categories ORDER BY sort_order').all();
  res.render('admin/post-editor', {
    title: 'Viết bài mới',
    post: null,
    categories,
    error: null
  });
}));

async function resolveCoverImageInput(req, existingCover = '') {
  if (req.file) {
    const driveCfg = await getDriveConfig(db);
    if (shouldUseDrive(req.file, driveCfg, await isDriveDirectUploadReady(db))) {
      try {
        const driveRes = await uploadFileToDrive(db, {
          localFilePath: req.file.path,
          fileName: req.file.originalname,
          mimeType: req.file.mimetype
        });
        try { if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); } catch (e) { /* ignore */ }
        return driveRes.imageUrl;
      } catch (err) {
        console.warn('Drive upload failed, falling back to local save:', err.message);
      }
    }
    const urlPath = '/uploads/images/' + req.file.filename;
    await persistMediaIfCloud(req.file, urlPath);
    return urlPath;
  }

  const rawUrl = String(req.body.cover_image_url || '').trim();
  if (rawUrl && isSafeResourceUrl(rawUrl)) {
    return toDriveImageUrl(rawUrl);
  }
  return existingCover;
}

router.post('/posts', uploadImage.single('cover_image'), asyncHandler(async (req, res) => {
  const { title, content, excerpt, key_takeaways, medical_references, category_id, status } = req.body;
  let slug = slugify(title || '', { lower: true, strict: true, locale: 'vi' });
  if (!slug) slug = 'post-' + Date.now();

  const existing = await db.prepare('SELECT id FROM posts WHERE slug = ?').get(slug);
  if (existing) slug += '-' + Date.now();

  const coverImage = await resolveCoverImageInput(req, '');

  const postStatus = status === 'published' ? 'published' : 'draft';
  const nowIso = new Date().toISOString();
  const publishedAt = postStatus === 'published' ? nowIso : null;
  const reviewedAt = postStatus === 'published' ? nowIso : null;

  await db.prepare(`
    INSERT INTO posts (title, slug, content, excerpt, key_takeaways, medical_references, cover_image, category_id, status, published_at, reviewed_at, author_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(title, slug, content, excerpt || '', key_takeaways || '', medical_references || '', coverImage, category_id || null, postStatus, publishedAt, reviewedAt, req.session.user.id);
  siteCache.invalidateContent();

  res.redirect('/admin/posts');
}));

router.get('/posts/:id/edit', asyncHandler(async (req, res) => {
  const post = await db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id);
  if (!post) return res.redirect('/admin/posts');

  const categories = await db.prepare('SELECT * FROM categories ORDER BY sort_order').all();
  res.render('admin/post-editor', {
    title: 'Chỉnh sửa bài viết',
    post,
    categories,
    error: null
  });
}));

router.post('/posts/:id', uploadImage.single('cover_image'), asyncHandler(async (req, res) => {
  const { title, content, excerpt, key_takeaways, medical_references, category_id, status } = req.body;
  const post = await db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id);
  if (!post) return res.redirect('/admin/posts');

  const coverImage = await resolveCoverImageInput(req, post.cover_image);
  if (coverImage !== post.cover_image) {
    await cleanupOldUploadedFile(req, post.cover_image);
  }

  const postStatus = status === 'published' ? 'published' : 'draft';
  const nowIso = new Date().toISOString();
  const publishedAt = (postStatus === 'published' && !post.published_at)
    ? nowIso
    : post.published_at;
  const reviewedAt = postStatus === 'published' ? nowIso : post.reviewed_at;

  await db.prepare(`
    UPDATE posts SET title=?, content=?, excerpt=?, key_takeaways=?, medical_references=?, cover_image=?, category_id=?, status=?, published_at=?, reviewed_at=?, updated_at=CURRENT_TIMESTAMP
    WHERE id=?
  `).run(title, content, excerpt || '', key_takeaways || '', medical_references || '', coverImage, category_id || null, postStatus, publishedAt, reviewedAt, req.params.id);
  siteCache.invalidateContent();

  res.redirect('/admin/posts');
}));

router.post('/posts/:id/delete', asyncHandler(async (req, res) => {
  const post = await db.prepare('SELECT cover_image FROM posts WHERE id = ?').get(req.params.id);
  if (post) {
    await cleanupOldUploadedFile(req, post.cover_image);
  }
  await db.prepare('DELETE FROM posts WHERE id = ?').run(req.params.id);
  siteCache.invalidateContent();
  res.redirect('/admin/posts');
}));

router.post('/posts/:id/pin', asyncHandler(async (req, res) => {
  const post = await db.prepare('SELECT is_pinned FROM posts WHERE id = ?').get(req.params.id);
  if (post) {
    await db.prepare('UPDATE posts SET is_pinned = ? WHERE id = ?').run(post.is_pinned ? 0 : 1, req.params.id);
    siteCache.invalidateContent();
  }
  res.redirect('/admin/posts');
}));

router.post('/preview', (req, res) => {
  const { html } = renderArticleMarkdown(req.body.content || '', { withToc: false });
  res.json({ html });
});

// === COMMENTS ===

router.get('/comments', asyncHandler(async (req, res) => {
  const allowedStatuses = ['pending', 'approved', 'rejected', 'all'];
  const status = allowedStatuses.includes(req.query.status) ? req.query.status : 'pending';

  let comments;
  if (status !== 'all') {
    comments = await db.prepare(`
      SELECT cm.*, p.title as post_title, p.slug as post_slug
      FROM comments cm JOIN posts p ON cm.post_id = p.id
      WHERE cm.status = ?
      ORDER BY cm.created_at DESC
    `).all(status);
  } else {
    comments = await db.prepare(`
      SELECT cm.*, p.title as post_title, p.slug as post_slug
      FROM comments cm JOIN posts p ON cm.post_id = p.id
      ORDER BY cm.created_at DESC
    `).all();
  }

  res.render('admin/comments', { title: 'Quản lý bình luận', comments, status });
}));

router.post('/comments/:id/approve', asyncHandler(async (req, res) => {
  await db.prepare("UPDATE comments SET status = 'approved' WHERE id = ?").run(req.params.id);
  siteCache.invalidateContent();
  res.redirect(safeAdminReferer(req, '/admin/comments'));
}));

router.post('/comments/:id/reject', asyncHandler(async (req, res) => {
  await db.prepare("UPDATE comments SET status = 'rejected' WHERE id = ?").run(req.params.id);
  siteCache.invalidateContent();
  res.redirect(safeAdminReferer(req, '/admin/comments'));
}));

router.post('/comments/:id/delete', asyncHandler(async (req, res) => {
  await db.prepare('DELETE FROM comments WHERE id = ?').run(req.params.id);
  siteCache.invalidateContent();
  res.redirect(safeAdminReferer(req, '/admin/comments'));
}));

// === QUESTIONS / FAQ INBOX ===

router.get('/questions', asyncHandler(async (req, res) => {
  const allowedStatuses = ['pending', 'answered', 'all'];
  const status = allowedStatuses.includes(req.query.status) ? req.query.status : 'all';

  let questions;
  if (status !== 'all') {
    questions = await db.prepare('SELECT * FROM questions WHERE status = ? ORDER BY created_at DESC').all(status);
  } else {
    questions = await db.prepare("SELECT * FROM questions ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC").all();
  }
  res.render('admin/questions', { title: 'Hỏi đáp bạn đọc', questions, status });
}));

router.post('/questions/:id/answer', asyncHandler(async (req, res) => {
  const { answer, is_public } = req.body;
  await db.prepare(`
    UPDATE questions SET answer = ?, is_public = ?, status = 'answered', answered_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run((answer || '').trim(), is_public ? 1 : 0, req.params.id);
  res.redirect('/admin/questions');
}));

router.post('/questions/:id/delete', asyncHandler(async (req, res) => {
  await db.prepare('DELETE FROM questions WHERE id = ?').run(req.params.id);
  res.redirect('/admin/questions');
}));

// === DOCUMENTS (Local + Turso + Google Drive) ===

router.get('/documents', asyncHandler(async (req, res) => {
  const documents = await db.prepare('SELECT * FROM documents ORDER BY created_at DESC, id DESC').all();
  const driveReady = await isDriveDirectUploadReady(db);
  res.render('admin/documents', {
    title: 'Quản lý tài liệu',
    documents,
    driveReady,
    error: req.query.error || null
  });
}));

router.post('/documents', uploadDoc.single('file'), asyncHandler(async (req, res) => {
  const { title, description, category, external_url } = req.body;
  const cleanUrl = (external_url || '').trim();

  if (!req.file && !cleanUrl) {
    return res.redirect('/admin/documents?error=missing_resource');
  }

  if (req.file) {
    const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    let driveRes = null;
    if (await isDriveDirectUploadReady(db)) {
      try {
        driveRes = await uploadFileToDrive(db, {
          localFilePath: req.file.path,
          fileName: originalName,
          mimeType: req.file.mimetype
        });
      } catch (err) {
        console.warn('Drive upload failed, falling back to local save:', err.message);
      }
    }
    if (driveRes) {
      try { if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); } catch (e) { /* ignore */ }
      await db.prepare(`
        INSERT INTO documents (title, description, file_path, file_name, file_size, file_type, external_url, category, author_id)
        VALUES (?, ?, '', ?, ?, 'gdrive', ?, ?, ?)
      `).run(
        title || originalName,
        description || '',
        originalName,
        req.file.size,
        driveRes.viewUrl,
        category || 'general',
        req.session.user.id
      );
    } else {
      const urlPath = '/uploads/documents/' + req.file.filename;
      await persistMediaIfCloud(req.file, urlPath, originalName);
      await db.prepare(`
        INSERT INTO documents (title, description, file_path, file_name, file_size, file_type, external_url, category, author_id)
        VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)
      `).run(
        title || originalName,
        description || '',
        urlPath,
        originalName,
        req.file.size,
        req.file.mimetype,
        category || 'general',
        req.session.user.id
      );
    }
  } else {
    if (!isSafeResourceUrl(cleanUrl)) {
      return res.redirect('/admin/documents?error=invalid_url');
    }
    const driveInfo = extractDriveInfo(cleanUrl);
    const docTitle = (title || cleanUrl).trim();
    const existingDoc = await db.prepare('SELECT id FROM documents WHERE LOWER(TRIM(title)) = LOWER(TRIM(?)) AND TRIM(external_url) = TRIM(?)').get(docTitle, cleanUrl);
    if (existingDoc) {
      await db.prepare('UPDATE documents SET description = ?, category = ?, file_type = ? WHERE id = ?')
        .run(description || '', category || 'general', driveInfo.isDrive ? 'gdrive' : 'link', existingDoc.id);
    } else {
      await db.prepare(`
        INSERT INTO documents (title, description, file_path, file_name, file_size, file_type, external_url, category, author_id)
        VALUES (?, ?, '', '', 0, ?, ?, ?, ?)
      `).run(
        docTitle,
        description || '',
        driveInfo.isDrive ? 'gdrive' : 'link',
        cleanUrl,
        category || 'general',
        req.session.user.id
      );
    }
  }

  siteCache.invalidateDocuments();
  res.redirect('/admin/documents');
}));

router.post('/documents/:id/delete', asyncHandler(async (req, res) => {
  const doc = await db.prepare('SELECT file_path, external_url, file_type FROM documents WHERE id = ?').get(req.params.id);
  if (doc) {
    if (doc.file_path) {
      await cleanupOldUploadedFile(req, doc.file_path);
    }
    if (doc.file_type === 'gdrive' && doc.external_url && (await isDriveDirectUploadReady(db))) {
      const info = extractDriveInfo(doc.external_url);
      if (info.isDrive) await deleteFileFromDrive(db, info.fileId);
    }
    await db.prepare('DELETE FROM documents WHERE id = ?').run(req.params.id);
    siteCache.invalidateDocuments();
  }
  res.redirect('/admin/documents');
}));

// === CATEGORIES ===

router.get('/categories', asyncHandler(async (req, res) => {
  const categories = await db.prepare(`
    SELECT c.*, COUNT(p.id) as post_count 
    FROM categories c LEFT JOIN posts p ON c.id = p.category_id 
    GROUP BY c.id ORDER BY c.sort_order
  `).all();
  res.render('admin/categories', { title: 'Quản lý danh mục', categories });
}));

router.post('/categories', asyncHandler(async (req, res) => {
  const { name, description, color } = req.body;
  let slug = slugify(name || '', { lower: true, strict: true, locale: 'vi' });
  if (!slug) slug = 'cat-' + Date.now();
  const existing = await db.prepare('SELECT id FROM categories WHERE slug = ?').get(slug);
  if (existing) slug += '-' + Date.now();

  await db.prepare('INSERT INTO categories (name, slug, description, color) VALUES (?, ?, ?, ?)')
    .run(name, slug, description || '', color || '#2563eb');
  siteCache.invalidateContent();
  res.redirect('/admin/categories');
}));

router.post('/categories/:id/delete', asyncHandler(async (req, res) => {
  await db.prepare('DELETE FROM categories WHERE id = ?').run(req.params.id);
  siteCache.invalidateContent();
  res.redirect('/admin/categories');
}));

// === SETTINGS & GOOGLE DRIVE OAUTH ===

router.get('/settings', asyncHandler(async (req, res) => {
  const rows = await db.prepare('SELECT * FROM settings').all();
  const settings = {};
  rows.forEach(r => { settings[r.key] = r.value; });

  const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.user.id);
  const driveCfg = await getDriveConfig(db);
  const driveReady = Boolean(driveCfg.clientId && driveCfg.clientSecret && driveCfg.refreshToken);

  res.render('admin/settings', {
    title: 'Cài đặt',
    settings,
    profile: user,
    driveCfg,
    driveReady,
    isCloud: Boolean(db.isCloud),
    error: req.query.error || null,
    success: req.query.success || null
  });
}));

// === BACKUP EXPORTS (JSON & SQLite) ===

router.get('/backup/json', asyncHandler(async (req, res) => {
  const [categories, posts, comments, documents, questions, settingRows] = await Promise.all([
    db.prepare('SELECT * FROM categories ORDER BY sort_order, id').all(),
    db.prepare('SELECT * FROM posts ORDER BY id').all(),
    db.prepare('SELECT * FROM comments ORDER BY id').all(),
    db.prepare('SELECT * FROM documents ORDER BY id').all(),
    db.prepare('SELECT * FROM questions ORDER BY id').all(),
    db.prepare("SELECT key, value FROM settings WHERE key NOT LIKE 'gdrive_%' ORDER BY key").all()
  ]);

  const settings = {};
  settingRows.forEach(r => { settings[r.key] = r.value; });

  const dateTag = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="bs-lam-blog-backup-${dateTag}.json"`);
  res.send(JSON.stringify({
    exportedAt: new Date().toISOString(),
    mode: db.isCloud ? 'turso-cloud' : 'local-sqlite',
    settings,
    categories,
    posts,
    comments,
    documents,
    questions
  }, null, 2));
}));

router.get('/backup/sqlite', asyncHandler(async (req, res) => {
  const dateTag = new Date().toISOString().slice(0, 10);
  if (db.isCloud) {
    const [categories, posts, comments, documents, questions, settingRows] = await Promise.all([
      db.prepare('SELECT * FROM categories ORDER BY sort_order, id').all(),
      db.prepare('SELECT * FROM posts ORDER BY id').all(),
      db.prepare('SELECT * FROM comments ORDER BY id').all(),
      db.prepare('SELECT * FROM documents ORDER BY id').all(),
      db.prepare('SELECT * FROM questions ORDER BY id').all(),
      db.prepare("SELECT key, value FROM settings WHERE key NOT LIKE 'gdrive_%' ORDER BY key").all()
    ]);

    const SQL = await initSqlJs();
    const memDb = new SQL.Database();
    memDb.exec(`
      CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT, slug TEXT, description TEXT, color TEXT, sort_order INTEGER);
      CREATE TABLE posts (id INTEGER PRIMARY KEY, title TEXT, slug TEXT, content TEXT, excerpt TEXT, key_takeaways TEXT, medical_references TEXT, cover_image TEXT, category_id INTEGER, status TEXT, is_pinned INTEGER, view_count INTEGER, author_id INTEGER, reviewed_at DATETIME, published_at DATETIME, created_at DATETIME, updated_at DATETIME);
      CREATE TABLE comments (id INTEGER PRIMARY KEY, post_id INTEGER, author_name TEXT, author_email TEXT, content TEXT, status TEXT, is_author INTEGER, created_at DATETIME);
      CREATE TABLE documents (id INTEGER PRIMARY KEY, title TEXT, description TEXT, file_path TEXT, file_name TEXT, file_size INTEGER, file_type TEXT, external_url TEXT, category TEXT, download_count INTEGER, created_at DATETIME, author_id INTEGER);
      CREATE TABLE questions (id INTEGER PRIMARY KEY, sender_name TEXT, sender_contact TEXT, specialty TEXT, question TEXT, answer TEXT, status TEXT, is_public INTEGER, created_at DATETIME, answered_at DATETIME);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    `);
    const ins = (sql, params) => memDb.run(sql, params.map(v => (v === undefined ? null : v)));
    for (const c of categories) ins('INSERT INTO categories VALUES (?, ?, ?, ?, ?, ?)', [c.id, c.name, c.slug, c.description || '', c.color || '#23818b', c.sort_order || 0]);
    for (const p of posts) ins('INSERT INTO posts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [p.id, p.title, p.slug, p.content, p.excerpt || '', p.key_takeaways || '', p.medical_references || '', p.cover_image || '', p.category_id, p.status || 'draft', p.is_pinned || 0, p.view_count || 0, p.author_id, p.reviewed_at, p.published_at, p.created_at, p.updated_at]);
    for (const cm of comments) ins('INSERT INTO comments VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [cm.id, cm.post_id, cm.author_name, cm.author_email || '', cm.content, cm.status || 'pending', cm.is_author || 0, cm.created_at]);
    for (const d of documents) ins('INSERT INTO documents VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [d.id, d.title, d.description || '', d.file_path || '', d.file_name || '', d.file_size || 0, d.file_type || '', d.external_url || '', d.category || 'general', d.download_count || 0, d.created_at, d.author_id]);
    for (const q of questions) ins('INSERT INTO questions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [q.id, q.sender_name, q.sender_contact || '', q.specialty || 'Nội khoa', q.question, q.answer || '', q.status || 'pending', q.is_public || 0, q.created_at, q.answered_at]);
    for (const s of settingRows) ins('INSERT INTO settings VALUES (?, ?)', [s.key, s.value]);

    const buf = Buffer.from(memDb.export());
    memDb.close();
    res.setHeader('Content-Type', 'application/x-sqlite3');
    res.setHeader('Content-Disposition', `attachment; filename="bs-lam-blog-${dateTag}.db"`);
    return res.send(buf);
  }
  if (db.flushSync) db.flushSync();
  const dbFile = process.env.DB_PATH
    ? path.resolve(process.env.DB_PATH)
    : path.join(__dirname, '..', 'db', 'blog.db');
  if (!fs.existsSync(dbFile)) {
    return res.status(404).send('Không tìm thấy tệp cơ sở dữ liệu SQLite.');
  }
  res.download(dbFile, `bs-lam-blog-${dateTag}.db`);
}));

function sanitizeHttpUrl(raw) {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  return /^https?:\/\//i.test(s) ? s : '';
}

function extractGscToken(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = s.match(/content\s*=\s*["']([^"']+)["']/i);
  return (m ? m[1] : s).trim();
}

router.post('/settings', asyncHandler(async (req, res) => {
  const {
    blog_name, blog_tagline, blog_description, posts_per_page,
    doctor_credentials, doctor_workplace, doctor_philosophy, contact_info,
    public_base_url, google_site_verification, facebook_page_url, zalo_url
  } = req.body;
  const upsert = (key, val) => db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, val);
  await upsert('blog_name', blog_name);
  await upsert('blog_tagline', blog_tagline);
  await upsert('blog_description', blog_description);
  await upsert('posts_per_page', posts_per_page || '8');
  if (doctor_credentials !== undefined) await upsert('doctor_credentials', doctor_credentials);
  if (doctor_workplace !== undefined) await upsert('doctor_workplace', doctor_workplace);
  if (doctor_philosophy !== undefined) await upsert('doctor_philosophy', doctor_philosophy);
  if (contact_info !== undefined) await upsert('contact_info', contact_info);
  if (public_base_url !== undefined) await upsert('public_base_url', sanitizeHttpUrl(public_base_url));
  if (google_site_verification !== undefined) await upsert('google_site_verification', extractGscToken(google_site_verification));
  if (facebook_page_url !== undefined) await upsert('facebook_page_url', sanitizeHttpUrl(facebook_page_url));
  if (zalo_url !== undefined) await upsert('zalo_url', sanitizeHttpUrl(zalo_url));
  siteCache.invalidateSettings();
  res.redirect('/admin/settings?success=settings_saved');
}));

router.post('/settings/gdrive', asyncHandler(async (req, res) => {
  const upsert = (key, val) => db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, val);
  await upsert('gdrive_client_id', String(req.body.gdrive_client_id || '').trim());
  await upsert('gdrive_client_secret', String(req.body.gdrive_client_secret || '').trim());
  await upsert('gdrive_folder_id', String(req.body.gdrive_folder_id || '').trim());
  await upsert('gdrive_upload_images', req.body.gdrive_upload_images ? '1' : '0');
  if (req.body.gdrive_refresh_token !== undefined && String(req.body.gdrive_refresh_token).trim() !== '') {
    await upsert('gdrive_refresh_token', String(req.body.gdrive_refresh_token).trim());
  }
  siteCache.invalidateSettings();
  res.redirect('/admin/settings?success=gdrive_saved');
}));

router.get('/gdrive/auth', asyncHandler(async (req, res) => {
  const cfg = await getDriveConfig(db);
  if (!cfg.clientId || !cfg.clientSecret) {
    return res.redirect('/admin/settings?error=gdrive_missing_client');
  }
  const state = crypto.randomBytes(16).toString('hex');
  req.session.gdriveOAuthState = state;
  const redirectUri = `${res.locals.baseUrl}/admin/gdrive/callback`;
  const authUrl = buildGoogleOAuthUrl({ clientId: cfg.clientId, redirectUri, state });
  req.session.save(() => res.redirect(authUrl));
}));

router.get('/gdrive/callback', asyncHandler(async (req, res) => {
  const { code, state, error } = req.query;
  if (error || !code || !state || state !== req.session.gdriveOAuthState) {
    return res.redirect('/admin/settings?error=gdrive_auth_failed');
  }
  delete req.session.gdriveOAuthState;

  const cfg = await getDriveConfig(db);
  const redirectUri = `${res.locals.baseUrl}/admin/gdrive/callback`;
  const tokens = await exchangeCodeForTokens({
    code: String(code),
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    redirectUri
  });

  if (tokens.refresh_token) {
    await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      .run('gdrive_refresh_token', tokens.refresh_token);
    siteCache.invalidateSettings();
  }
  res.redirect('/admin/settings?success=gdrive_connected');
}));

router.post('/gdrive/disconnect', asyncHandler(async (req, res) => {
  await db.prepare("DELETE FROM settings WHERE key = 'gdrive_refresh_token'").run();
  siteCache.invalidateSettings();
  res.redirect('/admin/settings?success=gdrive_disconnected');
}));

router.post('/settings/password', asyncHandler(async (req, res) => {
  const { current_password, new_password } = req.body;
  if (!new_password || String(new_password).length < 8) {
    return res.redirect('/admin/settings?error=weak_password');
  }
  const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.user.id);

  if (!bcrypt.compareSync(String(current_password || ''), user.password)) {
    return res.redirect('/admin/settings?error=wrong_password');
  }

  const hash = bcrypt.hashSync(String(new_password), 10);
  await db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hash, req.session.user.id);
  if (req.sessionID) {
    await db.prepare('DELETE FROM sessions WHERE sid != ?').run(req.sessionID).catch(() => {});
  }
  res.redirect('/admin/settings?success=password_changed');
}));

router.post('/settings/profile', uploadImage.single('avatar'), asyncHandler(async (req, res) => {
  const { display_name, bio } = req.body;
  const user = await db.prepare('SELECT avatar FROM users WHERE id = ?').get(req.session.user.id);
  let avatar = null;
  if (req.file) {
    const driveCfg = await getDriveConfig(db);
    if (shouldUseDrive(req.file, driveCfg, await isDriveDirectUploadReady(db))) {
      try {
        const driveRes = await uploadFileToDrive(db, {
          localFilePath: req.file.path,
          fileName: req.file.originalname,
          mimeType: req.file.mimetype
        });
        try { if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); } catch (e) { /* ignore */ }
        avatar = driveRes.imageUrl;
      } catch (err) {
        console.warn('Drive upload failed, falling back to local save:', err.message);
      }
    }
    if (!avatar) {
      avatar = '/uploads/images/' + req.file.filename;
      await persistMediaIfCloud(req.file, avatar);
    }
    if (user && user.avatar) await cleanupOldUploadedFile(req, user.avatar);
  }

  if (avatar) {
    await db.prepare('UPDATE users SET display_name = ?, bio = ?, avatar = ? WHERE id = ?')
      .run(display_name, bio, avatar, req.session.user.id);
  } else {
    await db.prepare('UPDATE users SET display_name = ?, bio = ? WHERE id = ?')
      .run(display_name, bio, req.session.user.id);
  }

  req.session.user.display_name = display_name;
  siteCache.invalidateContent();
  res.redirect('/admin/settings?success=profile_saved');
}));

// Image upload API for editor
router.post('/upload-image', uploadImage.single('image'), asyncHandler(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const driveCfg = await getDriveConfig(db);
  if (shouldUseDrive(req.file, driveCfg, await isDriveDirectUploadReady(db))) {
    try {
      const driveRes = await uploadFileToDrive(db, {
        localFilePath: req.file.path,
        fileName: req.file.originalname,
        mimeType: req.file.mimetype
      });
      try { if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); } catch (e) { /* ignore */ }
      return res.json({ url: driveRes.imageUrl });
    } catch (err) {
      console.warn('Drive upload failed, falling back to local save:', err.message);
    }
  }
  const urlPath = '/uploads/images/' + req.file.filename;
  await persistMediaIfCloud(req.file, urlPath);
  res.json({ url: urlPath });
}));

// === ĐƠN HÀNG DỊCH SÁCH PDF & MỞ KHÓA APP HỌC ===

router.get('/orders', asyncHandler(async (req, res) => {
  const payCfg = await getPaymentConfig(db);
  const worker = await getWorkerStatus(db);
  const bookOrders = await db.prepare('SELECT * FROM book_translation_orders ORDER BY id DESC LIMIT 100').all();
  const appOrders = await db.prepare('SELECT * FROM app_orders ORDER BY id DESC LIMIT 100').all();
  const apps = getAllLearningApps();
  const host = req.get('host');
  const webhookUrl = `${req.protocol}://${host}/api/payments/webhook`;

  res.render('admin/orders', {
    title: 'Đơn hàng & Thu phí',
    payCfg,
    worker,
    bookOrders,
    appOrders,
    apps,
    webhookUrl,
    formatVnd,
    success: req.query.success || null,
    createdKey: req.query.key || '',
    error: req.query.error || null
  });
}));

router.post('/orders/settings', asyncHandler(async (req, res) => {
  const upsert = (k, v) => db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(k, String(v ?? '').trim());
  await upsert('payment_bank_code', String(req.body.payment_bank_code || '').toUpperCase());
  await upsert('payment_account_no', req.body.payment_account_no || '');
  await upsert('payment_account_name', req.body.payment_account_name || '');
  if (req.body.payment_webhook_token !== undefined) {
    await upsert('payment_webhook_token', req.body.payment_webhook_token);
  }
  if (req.body.book_worker_api_key !== undefined) {
    await upsert('book_worker_api_key', req.body.book_worker_api_key);
  }
  if (req.body.paywall_admin_pass !== undefined) {
    await upsert('paywall_admin_pass', req.body.paywall_admin_pass);
  }
  await upsert('paywall_enabled', req.body.paywall_enabled ? '1' : '0');
  const bookPrice = Math.max(1000, parseInt(req.body.book_price_per_500, 10) || 10000);
  const appStd = Math.max(1000, parseInt(req.body.app_price_standard, 10) || 10000);
  const appTxt = Math.max(1000, parseInt(req.body.app_price_textbook, 10) || 30000);
  await upsert('book_price_per_500', String(bookPrice));
  await upsert('app_price_standard', String(appStd));
  await upsert('app_price_textbook', String(appTxt));
  siteCache.invalidateSettings();
  res.redirect('/admin/orders?success=settings_saved');
}));

router.post('/orders/settings/gen-keys', asyncHandler(async (req, res) => {
  const kind = req.body.kind;
  let settingKey = 'book_worker_api_key';
  let key = crypto.randomBytes(24).toString('base64url');
  if (kind === 'webhook') {
    settingKey = 'payment_webhook_token';
  } else if (kind === 'admin_pass') {
    settingKey = 'paywall_admin_pass';
    key = 'BSLAM-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  }
  await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(settingKey, key);
  siteCache.invalidateSettings();
  res.redirect('/admin/orders?success=key_generated');
}));

router.post('/orders/book/:id/mark-paid', asyncHandler(async (req, res) => {
  const row = await db.prepare('SELECT order_code FROM book_translation_orders WHERE id = ?').get(req.params.id);
  if (row) await markBookOrderPaid(db, row.order_code, 'ADMIN_MANUAL');
  res.redirect('/admin/orders?success=book_paid');
}));

router.post('/orders/book/:id/retry', asyncHandler(async (req, res) => {
  await db.prepare(`
    UPDATE book_translation_orders
    SET status = 'paid_queued',
        progress_pct = 0,
        progress_stage = 'Admin đặt chạy lại · Chờ máy tính bàn nhận đơn',
        error_message = '',
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(req.params.id);
  res.redirect('/admin/orders?success=book_retried');
}));

router.post('/orders/book/:id/delete', asyncHandler(async (req, res) => {
  await db.prepare('DELETE FROM book_translation_orders WHERE id = ?').run(req.params.id);
  res.redirect('/admin/orders?success=book_deleted');
}));

router.post('/orders/app/:id/mark-paid', asyncHandler(async (req, res) => {
  const row = await db.prepare('SELECT order_code FROM app_orders WHERE id = ?').get(req.params.id);
  if (row) await markAppOrderPaid(db, row.order_code, 'ADMIN_MANUAL');
  res.redirect('/admin/orders?success=app_paid');
}));

router.post('/orders/app/create-key', asyncHandler(async (req, res) => {
  const rawSlug = String(req.body.app_slug || '').trim();
  const note = String(req.body.customer_contact || 'Mã quà tặng Admin').trim().slice(0, 150);
  let appSlug = 'all-apps';
  let appTitle = 'Tất cả 26 App học';
  if (rawSlug && rawSlug !== 'all-apps') {
    const app = getAppBySlug(rawSlug);
    if (!app) return res.redirect('/admin/orders?error=invalid_app');
    appSlug = app.slug;
    appTitle = app.title;
  }

  let code = generateOrderCode('AP');
  for (let i = 0; i < 6; i++) {
    const exists = await db.prepare('SELECT id FROM app_orders WHERE order_code = ? OR unlock_key = ?').get(code, code);
    if (!exists) break;
    code = generateOrderCode('AP');
  }

  await db.prepare(`
    INSERT INTO app_orders (order_code, unlock_key, app_slug, app_title, amount_vnd, customer_contact, status, payment_ref, paid_at)
    VALUES (?, ?, ?, ?, 0, ?, 'paid', 'ADMIN_GIFT', CURRENT_TIMESTAMP)
  `).run(code, code, appSlug, appTitle, note);

  res.redirect(`/admin/orders?success=key_created&key=${encodeURIComponent(code)}`);
}));

router.post('/orders/app/:id/delete', asyncHandler(async (req, res) => {
  await db.prepare('DELETE FROM app_orders WHERE id = ?').run(req.params.id);
  res.redirect('/admin/orders?success=app_deleted');
}));

// === BOT TELEGRAM PHỤC VỤ BẠN ĐỌC ===

router.get('/telegram', asyncHandler(async (req, res) => {
  const tgCfg = await getTelegramConfig(db);
  const totalUsersRow = await db.prepare('SELECT COUNT(*) as c FROM telegram_users').get().catch(() => ({ c: 0 }));
  const recentUsers = await db.prepare('SELECT * FROM telegram_users ORDER BY last_seen_at DESC LIMIT 20').all().catch(() => []);
  const host = req.get('host');
  const webhookUrl = `${tgCfg.publicBaseUrl || (req.protocol + '://' + host)}/api/telegram/webhook`;

  res.render('admin/telegram', {
    title: 'Bot Telegram',
    tgCfg,
    webhookUrl,
    totalUsers: (totalUsersRow && totalUsersRow.c) || 0,
    recentUsers,
    success: req.query.success || null,
    error: req.query.error || null,
    detail: req.query.detail || ''
  });
}));

router.post('/telegram/settings', asyncHandler(async (req, res) => {
  const upsert = (k, v) => db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(k, String(v ?? '').trim());
  const newToken = String(req.body.telegram_bot_token || '').trim();
  if (newToken) {
    await upsert('telegram_bot_token', newToken);
  }
  const newSecret = String(req.body.telegram_webhook_secret || '').trim();
  if (newSecret) {
    await upsert('telegram_webhook_secret', newSecret);
  }
  await upsert('telegram_admin_chat_id', req.body.telegram_admin_chat_id || '');
  await upsert('telegram_bot_username', String(req.body.telegram_bot_username || '').replace(/^@/, ''));
  await upsert('telegram_ai_enabled', req.body.telegram_ai_enabled ? '1' : '0');
  siteCache.invalidateSettings();
  res.redirect('/admin/telegram?success=saved');
}));

router.post('/telegram/gen-secret', asyncHandler(async (req, res) => {
  const secret = crypto.randomBytes(24).toString('base64url');
  await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('telegram_webhook_secret', secret);
  siteCache.invalidateSettings();
  res.redirect('/admin/telegram?success=secret_generated');
}));

router.post('/telegram/sync-webhook', asyncHandler(async (req, res) => {
  const tgCfg = await getTelegramConfig(db);
  const host = req.get('host');
  const webhookUrl = `${tgCfg.publicBaseUrl || (req.protocol + '://' + host)}/api/telegram/webhook`;
  try {
    const result = await registerWebhookAndCommands(db, webhookUrl);
    if (!result.webhook || !result.webhook.ok) {
      const desc = (result.webhook && result.webhook.description) || 'Lỗi không xác định';
      return res.redirect(`/admin/telegram?error=webhook_failed&detail=${encodeURIComponent(desc)}`);
    }
    return res.redirect('/admin/telegram?success=webhook_synced');
  } catch (err) {
    return res.redirect(`/admin/telegram?error=webhook_failed&detail=${encodeURIComponent(err.message)}`);
  }
}));

router.post('/telegram/test-admin', asyncHandler(async (req, res) => {
  const tgCfg = await getTelegramConfig(db);
  if (!tgCfg.botToken || !tgCfg.adminChatId) {
    return res.redirect('/admin/telegram?error=missing_admin_chat');
  }
  const r = await sendTgMessage(tgCfg, tgCfg.adminChatId, '✅ <b>Kết nối Bot Telegram thành công!</b> Bạn sẽ nhận thông báo đơn hàng & câu hỏi mới tại đây.');
  if (!r || !r.ok) {
    return res.redirect(`/admin/telegram?error=test_failed&detail=${encodeURIComponent((r && r.description) || 'Gửi thất bại')}`);
  }
  return res.redirect('/admin/telegram?success=test_sent');
}));

module.exports = router;
