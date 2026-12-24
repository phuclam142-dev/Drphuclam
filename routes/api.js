const express = require('express');
const crypto = require('crypto');
const { remoteTracks } = require('../services/assetProxy');
const fs = require('fs');
const path = require('path');
const { getDb } = require('../db/database');
const db = getDb();
const { publicSubmissionLimiter, createRateLimiter } = require('../middleware/security');
const { normalizeViTtsText, synthesizeViTts } = require('../services/viTts');
const siteCache = require('../services/siteCache');
const router = express.Router();

const ttsLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  message: 'Quá nhiều yêu cầu đọc giọng nói. Vui lòng thử lại sau.'
});

const musePendingCountLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 120,
  message: 'Quá nhiều yêu cầu kiểm tra hộp thư. Vui lòng thử lại sau.'
});

const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.ogg', '.wav']);
const collator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });
const asyncHandler = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function formatTrackTitle(filename) {
  const stem = path.basename(filename, path.extname(filename));
  let m = stem.match(/^\d+-Calm-Piano-Rainy-Shibuya-P(\d)$/i);
  if (m) return `🎹 Calm Piano – Rainy Shibuya (P.${m[1]}/3)`;
  m = stem.match(/^\d+-Cozy-Midnight-Lofi-Quiet-Study-P(\d)$/i);
  if (m) return `☕ Cozy Midnight Lofi (P.${m[1]}/3)`;
  m = stem.match(/^\d+-ADHD-Focus-Pomodoro-50-10-50-P(\d)$/i);
  if (m) return `🧠 ADHD Focus – Pomodoro 50-10 (P.${m[1]}/3)`;
  const cleaned = stem
    .replace(/^\d+[-_.\s]+/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || stem;
}

router.get('/focus-music', asyncHandler(async (req, res) => {
  const musicDir = path.join(__dirname, '..', 'public', 'music');
  let tracks = [];
  if (fs.existsSync(musicDir)) {
    const entries = await fs.promises.readdir(musicDir, { withFileTypes: true });
    const audioFiles = entries
      .filter(e => e.isFile() && AUDIO_EXTS.has(path.extname(e.name).toLowerCase()))
      .map(e => e.name)
      .sort(collator.compare);

    tracks = await Promise.all(audioFiles.map(async name => {
      const st = await fs.promises.stat(path.join(musicDir, name));
      return {
        title: formatTrackTitle(name),
        file: name,
        url: '/music/' + encodeURIComponent(name),
        sizeBytes: st.size
      };
    }));
  }
  // Bài nhạc nằm ở kho drphuclam-assets (không còn trong public/music)
  const have = new Set(tracks.map(t => t.file));
  for (const t of await remoteTracks()) {
    if (t && t.file && !have.has(t.file)) {
      tracks.push({ title: formatTrackTitle(t.file), file: t.file, url: '/music/' + encodeURIComponent(t.file), sizeBytes: t.sizeBytes || 0 });
    }
  }
  tracks.sort((a, b) => collator.compare(a.file, b.file));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ tracks });
}));

function requireMuseQaToken(req, res, next) {
  const expected = process.env.MUSE_QA_TOKEN || '';
  const given = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!expected) return res.status(503).json({ error: 'Muse Q&A chưa được cấu hình.' });
  const a = Buffer.from(given); const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Không có quyền.' });
  res.setHeader('Cache-Control', 'no-store');
  next();
}

function isJsonRequest(req) {
  return (req.headers['content-type'] || '').includes('application/json');
}

async function getFlag(key, defaultVal = '1') {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : defaultVal;
}

// Submit comment (public, requires moderation unless logged-in doctor)
router.post('/comments', publicSubmissionLimiter, asyncHandler(async (req, res) => {
  const allowComments = (res.locals.settings && res.locals.settings.allow_comments !== undefined)
    ? res.locals.settings.allow_comments
    : await getFlag('allow_comments', '1');
  if (allowComments === '0') {
    return res.status(403).json({ error: 'Chức năng bình luận hiện đang được bác sĩ tạm tắt.' });
  }

  // Honeypot anti-bot trap
  if (req.body.website_url && String(req.body.website_url).trim() !== '') {
    if (isJsonRequest(req)) {
      return res.json({ success: true, message: 'Bình luận đã được gửi và đang chờ duyệt.' });
    }
    return res.redirect('/?comment=success');
  }

  const { post_id, author_name, author_email, content } = req.body;
  const cleanName = String(author_name || '').trim().slice(0, 100);
  const cleanEmail = String(author_email || '').trim().slice(0, 150);
  const cleanContent = String(content || '').trim().slice(0, 3000);

  if (!post_id || !cleanName || !cleanContent) {
    return res.status(400).json({ error: 'Vui lòng điền đầy đủ thông tin.' });
  }

  const post = await db.prepare("SELECT id, slug FROM posts WHERE id = ? AND status = 'published'").get(post_id);
  if (!post) return res.status(404).json({ error: 'Bài viết không tồn tại.' });

  const isLoggedInAuthor = Boolean(req.session && req.session.user);
  const status = isLoggedInAuthor ? 'approved' : 'pending';
  const isAuthor = isLoggedInAuthor ? 1 : 0;

  await db.prepare(`
    INSERT INTO comments (post_id, author_name, author_email, content, status, is_author)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(post_id, cleanName, cleanEmail, cleanContent, status, isAuthor);
  if (isLoggedInAuthor) {
    siteCache.invalidateContent();
  }

  if (isJsonRequest(req)) {
    return res.json({
      success: true,
      message: isLoggedInAuthor
        ? 'Bình luận của bác sĩ đã được đăng.'
        : 'Bình luận đã được gửi và đang chờ duyệt.'
    });
  }

  res.redirect(`/post/${post.slug}?comment=${isLoggedInAuthor ? 'approved' : 'success'}`);
}));

// Submit patient question / inquiry (public, goes to doctor's admin inbox)
router.post('/questions', publicSubmissionLimiter, asyncHandler(async (req, res) => {
  // Q&A reopened by BS. Lam on 2026-12-24; submissions remain pending/private until reviewed.

  // Honeypot anti-bot trap
  if (req.body.website_url && String(req.body.website_url).trim() !== '') {
    if (isJsonRequest(req)) {
      return res.json({ success: true, message: 'Câu hỏi đã được gửi tới bác sĩ.' });
    }
    return res.redirect('/hoi-dap?sent=1');
  }

  const { sender_name, sender_contact, specialty, question, require_consent, privacy_consent } = req.body;
  if (String(require_consent || '') === '1' && !privacy_consent) {
    if (isJsonRequest(req)) {
      return res.status(400).json({ error: 'Vui lòng tích đồng ý chính sách riêng tư và giới hạn hỏi đáp trước khi gửi.' });
    }
    return res.redirect('/hoi-dap?error=consent');
  }
  const cleanName = String(sender_name || '').trim().slice(0, 100);
  const cleanContact = String(sender_contact || '').trim().slice(0, 150);
  const cleanSpec = String(specialty || 'Nội khoa').trim().slice(0, 60);
  const cleanQuestion = String(question || '').trim().slice(0, 3000);

  if (!cleanName || !cleanQuestion || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanContact)) {
    if (isJsonRequest(req)) {
      return res.status(400).json({ error: 'Vui lòng nhập tên, email hợp lệ và nội dung câu hỏi.' });
    }
    return res.redirect('/hoi-dap?error=missing');
  }

  await db.prepare(`
    INSERT INTO questions (sender_name, sender_contact, specialty, question, status, is_public)
    VALUES (?, ?, ?, ?, 'pending', 0)
  `).run(cleanName, cleanContact, cleanSpec, cleanQuestion);

  setImmediate(() => {
    try {
      const tg = require('../services/telegramBot');
      tg.notifyAdminNewQuestion(db, { senderName: cleanName, specialty: cleanSpec, question: cleanQuestion }).catch(() => {});
    } catch { /* ignore */ }
  });

  if (isJsonRequest(req)) {
    return res.json({ success: true, message: 'Câu hỏi đã được gửi tới bác sĩ.' });
  }
  res.redirect('/hoi-dap?sent=1');
}));


// Muse Q&A workflow: Muse drafts, BS. Lam approves in chat, Muse sends email, then marks sent.
// Public wake signal only: expose a count, never question content, IDs, names, or emails.
router.get('/muse/questions/pending-count', musePendingCountLimiter, asyncHandler(async (req, res) => {
  const row = await db.prepare(`SELECT COUNT(*) AS count FROM questions
    WHERE status = 'pending' AND (draft_answer IS NULL OR draft_answer = '')`).get();
  res.setHeader('Cache-Control', 'no-store');
  res.json({ count: Number(row && row.count ? row.count : 0) });
}));

router.get('/muse/questions/pending', requireMuseQaToken, asyncHandler(async (req, res) => {
  const questions = await db.prepare(`SELECT id, sender_name, sender_contact, specialty, question, created_at
    FROM questions WHERE status = 'pending' AND (draft_answer IS NULL OR draft_answer = '')
    ORDER BY created_at ASC LIMIT 20`).all();
  res.json({ questions });
}));

router.post('/muse/questions/:id/draft', requireMuseQaToken, asyncHandler(async (req, res) => {
  const draft = String(req.body.draft_answer || '').trim().slice(0, 12000);
  if (!draft) return res.status(400).json({ error: 'Thiếu bản nháp.' });
  const q = await db.prepare('SELECT id, status FROM questions WHERE id = ?').get(req.params.id);
  if (!q) return res.status(404).json({ error: 'Không tìm thấy câu hỏi.' });
  if (q.status !== 'pending') return res.status(409).json({ error: 'Câu hỏi không còn chờ xử lý.' });
  await db.prepare(`UPDATE questions SET draft_answer = ?, draft_created_at = CURRENT_TIMESTAMP WHERE id = ?`).run(draft, req.params.id);
  res.json({ success: true, id: Number(req.params.id), status: 'awaiting_doctor_approval' });
}));

router.post('/muse/questions/:id/mark-sent', requireMuseQaToken, asyncHandler(async (req, res) => {
  const answer = String(req.body.answer || '').trim().slice(0, 12000);
  const isPublic = req.body.is_public ? 1 : 0;
  if (!answer) return res.status(400).json({ error: 'Thiếu câu trả lời đã duyệt.' });
  const q = await db.prepare('SELECT id, status, sent_at FROM questions WHERE id = ?').get(req.params.id);
  if (!q) return res.status(404).json({ error: 'Không tìm thấy câu hỏi.' });
  if (q.sent_at) return res.json({ success: true, id: Number(req.params.id), already_sent: true });
  await db.prepare(`UPDATE questions SET answer = ?, is_public = ?, status = 'answered',
    answered_at = CURRENT_TIMESTAMP, approved_at = CURRENT_TIMESTAMP, sent_at = CURRENT_TIMESTAMP WHERE id = ?`)
    .run(answer, isPublic, req.params.id);
  res.json({ success: true, id: Number(req.params.id), status: 'answered' });
}));

router.get('/tts/vi', ttsLimiter, asyncHandler(async (req, res) => {
  const cleanText = normalizeViTtsText(String(req.query.text || ''));
  if (!cleanText) {
    return res.status(400).json({ error: 'Thiếu nội dung cần đọc.' });
  }
  try {
    const mp3Buffer = await synthesizeViTts(cleanText);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('x-no-compression', '1');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(mp3Buffer);
  } catch (err) {
    return res.status(502).json({ error: 'Không thể tạo giọng đọc tiếng Việt lúc này.' });
  }
}));

module.exports = router;
