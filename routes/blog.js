const express = require('express');
const { marked } = require('marked');
const path = require('path');
const fs = require('fs');
const { getDb } = require('../db/database');
const db = getDb();
const { sanitizeArticleHtml, isSafeResourceUrl } = require('../middleware/security');
const { extractDriveInfo } = require('../services/googleDrive');
const router = express.Router();

const asyncHandler = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function resolveUploadFilePath(req, urlPath) {
  const uploadRoot = req.app.locals.uploadRoot || path.join(__dirname, '..', 'public', 'uploads');
  const rel = String(urlPath || '').replace(/^\/uploads\/?/, '');
  return path.join(uploadRoot, rel);
}

function injectDriveEmbeds(html) {
  let out = html.replace(/<p>\s*\[gdrive:([a-zA-Z0-9_-]{10,80})\]\s*<\/p>|\[gdrive:([a-zA-Z0-9_-]{10,80})\]/gi, (m, id1, id2) => {
    const id = id1 || id2;
    return `<div class="gdrive-embed"><iframe src="https://drive.google.com/file/d/${id}/preview" loading="lazy" allow="autoplay" allowfullscreen title="Tài liệu Google Drive"></iframe></div>`;
  });

  out = out.replace(/<p>\s*<a[^>]*href="([^"]+)"[^>]*>\s*gdrive\s*<\/a>\s*<\/p>/gi, (m, href) => {
    const info = extractDriveInfo(href);
    if (!info.isDrive) return m;
    return `<div class="gdrive-embed"><iframe src="${info.previewUrl}" loading="lazy" allow="autoplay" allowfullscreen title="Tài liệu Google Drive"></iframe></div>`;
  });

  return out;
}

function toAbsoluteUrl(baseUrl, target) {
  if (!target) return '';
  if (/^https?:\/\//i.test(target)) return target;
  return baseUrl + (target.startsWith('/') ? target : '/' + target);
}

async function getAuthor() {
  return db.prepare('SELECT display_name, bio, avatar FROM users LIMIT 1').get();
}

// Shared layout data for all public blog pages
router.use(asyncHandler(async (req, res, next) => {
  if (req.path === '/robots.txt' || req.path === '/sitemap.xml') {
    return next();
  }
  const settings = res.locals.settings || {};
  const [author, categories, recentPosts, popularPosts] = await Promise.all([
    getAuthor(),
    db.prepare(`
      SELECT c.*, COUNT(p.id) as post_count 
      FROM categories c LEFT JOIN posts p ON c.id = p.category_id AND p.status = 'published'
      GROUP BY c.id ORDER BY c.sort_order, c.id
    `).all(),
    db.prepare(`
      SELECT id, title, slug, cover_image, published_at, view_count
      FROM posts WHERE status = 'published'
      ORDER BY published_at DESC LIMIT 8
    `).all(),
    db.prepare(`
      SELECT id, title, slug, cover_image, published_at, view_count
      FROM posts WHERE status = 'published'
      ORDER BY view_count DESC, published_at DESC LIMIT 8
    `).all()
  ]);

  res.locals.author = author;
  res.locals.categories = categories;
  res.locals.recentPosts = recentPosts;
  res.locals.popularPosts = popularPosts;
  res.locals.allowComments = settings.allow_comments !== '0';
  res.locals.allowQuestions = settings.allow_questions !== '0';
  res.locals.allowSocialSharing = settings.allow_social_sharing === '1';
  res.locals.ogImage = toAbsoluteUrl(res.locals.baseUrl || '', '/images/banner.jpg');
  res.locals.ogType = 'website';
  res.locals.canonicalUrl = (res.locals.baseUrl || '') + req.originalUrl;
  next();
}));

// SEO: robots.txt & sitemap.xml
router.get('/robots.txt', (req, res) => {
  const settings = res.locals.settings || {};
  res.type('text/plain');
  if (settings.site_maintenance_mode === '1') {
    return res.send('User-agent: *\nDisallow: /\n');
  }
  res.send(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /auth\nSitemap: ${res.locals.baseUrl}/sitemap.xml\n`);
});

router.get('/sitemap.xml', asyncHandler(async (req, res) => {
  const baseUrl = res.locals.baseUrl || '';
  const [posts, cats] = await Promise.all([
    db.prepare("SELECT slug, updated_at, published_at FROM posts WHERE status = 'published' ORDER BY published_at DESC").all(),
    db.prepare('SELECT slug FROM categories').all()
  ]);

  const urls = [
    { loc: `${baseUrl}/`, priority: '1.0' },
    { loc: `${baseUrl}/gioi-thieu`, priority: '0.8' },
    { loc: `${baseUrl}/hoi-dap`, priority: '0.8' },
    { loc: `${baseUrl}/documents`, priority: '0.8' }
  ];
  cats.forEach(c => urls.push({ loc: `${baseUrl}/category/${c.slug}`, priority: '0.7' }));
  posts.forEach(p => urls.push({
    loc: `${baseUrl}/post/${p.slug}`,
    lastmod: (p.updated_at || p.published_at || '').slice(0, 10),
    priority: '0.9'
  }));

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.map(u => `  <url><loc>${u.loc.replace(/&/g, '&amp;')}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}<priority>${u.priority}</priority></url>`).join('\n') +
    `\n</urlset>`;
  res.type('application/xml').send(xml);
}));

// Home page
router.get('/', asyncHandler(async (req, res) => {
  const { settings, categories } = res.locals;

  const pinnedPosts = await db.prepare(`
    SELECT p.*, c.name as category_name, c.slug as category_slug, c.color as category_color,
           u.display_name as author_name,
           (SELECT COUNT(*) FROM comments WHERE post_id = p.id AND status = 'approved') as comment_count
    FROM posts p 
    LEFT JOIN categories c ON p.category_id = c.id 
    LEFT JOIN users u ON p.author_id = u.id
    WHERE p.status = 'published' AND p.is_pinned = 1
    ORDER BY p.published_at DESC LIMIT 3
  `).all();

  const categorySections = (await Promise.all(categories.map(async cat => {
    const catPosts = await db.prepare(`
      SELECT p.*, u.display_name as author_name,
             (SELECT COUNT(*) FROM comments WHERE post_id = p.id AND status = 'approved') as comment_count
      FROM posts p
      LEFT JOIN users u ON p.author_id = u.id
      WHERE p.status = 'published' AND p.category_id = ?
      ORDER BY p.is_pinned DESC, p.published_at DESC LIMIT 5
    `).all(cat.id);
    return { category: cat, posts: catPosts };
  }))).filter(sec => sec.posts.length > 0);

  const uncategorizedPosts = await db.prepare(`
    SELECT p.*, u.display_name as author_name,
           (SELECT COUNT(*) FROM comments WHERE post_id = p.id AND status = 'approved') as comment_count
    FROM posts p
    LEFT JOIN users u ON p.author_id = u.id
    WHERE p.status = 'published' AND p.category_id IS NULL
    ORDER BY p.published_at DESC LIMIT 5
  `).all();

  const latestDocuments = await db.prepare(`
    SELECT * FROM documents ORDER BY created_at DESC LIMIT 6
  `).all();

  res.render('blog/home', {
    title: settings.blog_name || 'BS. Ngô Văn Phúc Lâm',
    pinnedPosts,
    categorySections,
    uncategorizedPosts,
    latestDocuments
  });
}));

// Category page
router.get('/category/:slug', asyncHandler(async (req, res) => {
  const category = await db.prepare('SELECT * FROM categories WHERE slug = ?').get(req.params.slug);
  if (!category) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Danh mục không tồn tại.' });

  const perPage = parseInt(res.locals.settings.posts_per_page) || 10;
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const offset = (page - 1) * perPage;

  const totalPosts = (await db.prepare("SELECT COUNT(*) as count FROM posts WHERE status = 'published' AND category_id = ?").get(category.id)).count;
  const totalPages = Math.ceil(totalPosts / perPage);

  const posts = await db.prepare(`
    SELECT p.*, c.name as category_name, c.slug as category_slug, c.color as category_color,
           u.display_name as author_name,
           (SELECT COUNT(*) FROM comments WHERE post_id = p.id AND status = 'approved') as comment_count
    FROM posts p 
    LEFT JOIN categories c ON p.category_id = c.id 
    LEFT JOIN users u ON p.author_id = u.id
    WHERE p.status = 'published' AND p.category_id = ?
    ORDER BY p.is_pinned DESC, p.published_at DESC
    LIMIT ? OFFSET ?
  `).all(category.id, perPage, offset);

  res.render('blog/category', {
    title: category.name,
    metaDescription: category.description || res.locals.settings.blog_description,
    category,
    posts,
    page,
    totalPages
  });
}));

// Single post page
router.get('/post/:slug', asyncHandler(async (req, res) => {
  const post = await db.prepare(`
    SELECT p.*, c.name as category_name, c.slug as category_slug, c.color as category_color,
           u.display_name as author_name, u.avatar as author_avatar, u.bio as author_bio
    FROM posts p 
    LEFT JOIN categories c ON p.category_id = c.id 
    LEFT JOIN users u ON p.author_id = u.id
    WHERE p.slug = ? AND p.status = 'published'
  `).get(req.params.slug);

  if (!post) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Bài viết không tồn tại.' });

  await db.prepare('UPDATE posts SET view_count = view_count + 1 WHERE id = ?').run(post.id);
  post.view_count = (post.view_count || 0) + 1;

  const comments = await db.prepare(`
    SELECT * FROM comments WHERE post_id = ? AND status = 'approved' ORDER BY created_at DESC
  `).all(post.id);

  let relatedPosts = [];
  if (post.category_id) {
    relatedPosts = await db.prepare(`
      SELECT p.*, c.name as category_name, c.color as category_color
      FROM posts p LEFT JOIN categories c ON p.category_id = c.id
      WHERE p.status = 'published' AND p.id != ? AND p.category_id = ?
      ORDER BY p.published_at DESC LIMIT 6
    `).all(post.id, post.category_id);
  }
  if (relatedPosts.length === 0) {
    relatedPosts = await db.prepare(`
      SELECT p.*, c.name as category_name, c.color as category_color
      FROM posts p LEFT JOIN categories c ON p.category_id = c.id
      WHERE p.status = 'published' AND p.id != ?
      ORDER BY p.published_at DESC LIMIT 6
    `).all(post.id);
  }

  let rawHtml = sanitizeArticleHtml(marked(post.content, { breaks: true }));

  const toc = [];
  let headingIdx = 0;
  rawHtml = rawHtml.replace(/<(h[23])>([\s\S]*?)<\/\1>/gi, (match, tag, inner) => {
    headingIdx += 1;
    const id = `sec-${headingIdx}`;
    const cleanText = inner.replace(/<[^>]+>/g, '').trim();
    if (cleanText) {
      toc.push({ id, text: cleanText, level: tag.toLowerCase() === 'h3' ? 3 : 2 });
    }
    return `<${tag} id="${id}">${inner}</${tag}>`;
  });

  rawHtml = rawHtml.replace(/<blockquote>([\s\S]*?)<\/blockquote>/gi, (match, inner) => {
    if (/cảnh báo|cấp cứu|đi khám ngay|nguy hiểm|red flag/i.test(inner)) {
      return `<div class="care-card care-card-urgent">${inner}</div>`;
    }
    if (/lưu ý|khuyến cáo|lời khuyên|ghi nhớ/i.test(inner)) {
      return `<div class="care-card care-card-advice">${inner}</div>`;
    }
    return match;
  });

  rawHtml = injectDriveEmbeds(rawHtml);

  post.htmlContent = rawHtml;
  const plainText = post.content.replace(/[#>*`_\[\]()-]/g, ' ');
  const wordCount = plainText.trim().split(/\s+/).filter(Boolean).length;
  const readingTime = Math.max(1, Math.ceil(wordCount / 220));
  const keyTakeaways = (post.key_takeaways || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const medicalReferences = (post.medical_references || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);

  const shareUrl = `${res.locals.baseUrl}/post/${post.slug}`;
  const metaDescription = post.excerpt ? post.excerpt.trim() : plainText.trim().slice(0, 160);
  const ogImage = toAbsoluteUrl(res.locals.baseUrl, post.cover_image || '/images/cover-internal-med.jpg');

  res.render('blog/post', {
    title: post.title,
    metaDescription,
    ogImage,
    ogType: 'article',
    canonicalUrl: shareUrl,
    shareUrl,
    post,
    comments,
    relatedPosts,
    toc,
    readingTime,
    keyTakeaways,
    medicalReferences,
    commentSuccess: req.query.comment === 'success',
    commentApproved: req.query.comment === 'approved'
  });
}));

// Doctor Credentials & Philosophy page
router.get('/gioi-thieu', asyncHandler(async (req, res) => {
  const totalPosts = (await db.prepare("SELECT COUNT(*) as c FROM posts WHERE status = 'published'").get()).c;
  const totalDocs = (await db.prepare('SELECT COUNT(*) as c FROM documents').get()).c;
  res.render('blog/about', {
    title: 'Giới thiệu Bác sĩ',
    totalPosts,
    totalDocs
  });
}));

// Medical FAQs & Ask the Doctor
router.get('/hoi-dap', asyncHandler(async (req, res) => {
  const specialty = req.query.specialty || 'all';
  let faqs;
  if (specialty !== 'all') {
    faqs = await db.prepare("SELECT * FROM questions WHERE is_public = 1 AND status = 'answered' AND specialty = ? ORDER BY answered_at DESC, id DESC").all(specialty);
  } else {
    faqs = await db.prepare("SELECT * FROM questions WHERE is_public = 1 AND status = 'answered' ORDER BY answered_at DESC, id DESC").all();
  }
  const specialties = await db.prepare("SELECT DISTINCT specialty FROM questions WHERE is_public = 1 AND status = 'answered'").all();
  res.render('blog/faq', {
    title: 'Hỏi đáp Y khoa',
    faqs,
    specialties,
    currentSpecialty: specialty,
    sent: req.query.sent === '1',
    error: req.query.error || null
  });
}));

// Documents & Sharing page
router.get('/documents', asyncHandler(async (req, res) => {
  const category = req.query.category || 'all';

  let documents;
  if (category !== 'all') {
    documents = await db.prepare('SELECT * FROM documents WHERE category = ? ORDER BY created_at DESC').all(category);
  } else {
    documents = await db.prepare('SELECT * FROM documents ORDER BY created_at DESC').all();
  }

  documents = documents.map(d => {
    const drive = d.external_url ? extractDriveInfo(d.external_url) : { isDrive: false };
    return { ...d, drive };
  });

  const docCategories = await db.prepare('SELECT DISTINCT category FROM documents ORDER BY category').all();

  res.render('blog/documents', {
    title: 'Tài liệu & Chia sẻ',
    documents,
    docCategories,
    currentCategory: category
  });
}));

// View Google Drive / PDF document inline inside the blog
router.get('/documents/:id/view', asyncHandler(async (req, res) => {
  const doc = await db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  if (!doc) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Tài liệu không tồn tại.' });

  const drive = doc.external_url ? extractDriveInfo(doc.external_url) : { isDrive: false };
  const isLocalPdf = !doc.external_url && (doc.file_type || '').includes('pdf') && doc.file_path;

  if (!drive.isDrive && !isLocalPdf) {
    return res.redirect(`/documents/${doc.id}/download`);
  }

  await db.prepare('UPDATE documents SET download_count = download_count + 1 WHERE id = ?').run(doc.id);

  res.render('blog/document-viewer', {
    title: doc.title,
    doc,
    previewUrl: drive.isDrive ? drive.previewUrl : doc.file_path,
    isDrive: drive.isDrive
  });
}));

// Download document or open shared external link (track count, with Turso media_files fallback)
router.get('/documents/:id/download', asyncHandler(async (req, res) => {
  const doc = await db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  if (!doc) return res.status(404).send('File not found');

  await db.prepare('UPDATE documents SET download_count = download_count + 1 WHERE id = ?').run(doc.id);

  if (doc.external_url) {
    if (!isSafeResourceUrl(doc.external_url)) {
      return res.status(400).send('Invalid resource URL');
    }
    const drive = extractDriveInfo(doc.external_url);
    if (drive.isDrive && req.query.direct === '1') {
      return res.redirect(drive.downloadUrl);
    }
    return res.redirect(doc.external_url);
  }

  const filePath = resolveUploadFilePath(req, doc.file_path);
  if (fs.existsSync(filePath)) {
    return res.download(filePath, doc.file_name);
  }

  const cloudFile = await db.prepare('SELECT mime_type, data_base64 FROM media_files WHERE path = ?').get(doc.file_path);
  if (cloudFile) {
    const buf = Buffer.from(cloudFile.data_base64, 'base64');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(doc.file_name || 'document')}`);
    res.setHeader('Content-Type', cloudFile.mime_type || 'application/octet-stream');
    return res.send(buf);
  }

  res.status(404).send('File not found');
}));

// Search
router.get('/search', asyncHandler(async (req, res) => {
  const q = req.query.q || '';

  let posts = [];
  if (q.trim()) {
    posts = await db.prepare(`
      SELECT p.*, c.name as category_name, c.slug as category_slug, c.color as category_color,
             u.display_name as author_name,
             (SELECT COUNT(*) FROM comments WHERE post_id = p.id AND status = 'approved') as comment_count
      FROM posts p 
      LEFT JOIN categories c ON p.category_id = c.id 
      LEFT JOIN users u ON p.author_id = u.id
      WHERE p.status = 'published' AND (p.title LIKE ? OR p.content LIKE ? OR p.excerpt LIKE ?)
      ORDER BY p.published_at DESC
    `).all(`%${q}%`, `%${q}%`, `%${q}%`);
  }

  res.render('blog/search', { title: 'Tìm kiếm', posts, query: q });
}));

module.exports = router;
