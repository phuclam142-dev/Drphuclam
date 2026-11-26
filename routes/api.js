const express = require('express');
const { getDb } = require('../db/database');
const db = getDb();
const { publicSubmissionLimiter } = require('../middleware/security');
const router = express.Router();

const asyncHandler = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function isJsonRequest(req) {
  return (req.headers['content-type'] || '').includes('application/json');
}

async function getFlag(key, defaultVal = '1') {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : defaultVal;
}

// Submit comment (public, requires moderation unless logged-in doctor)
router.post('/comments', publicSubmissionLimiter, asyncHandler(async (req, res) => {
  const allowComments = await getFlag('allow_comments', '1');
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
  const allowQuestions = await getFlag('allow_questions', '1');
  if (allowQuestions === '0') {
    if (isJsonRequest(req)) {
      return res.status(403).json({ error: 'Hộp thư gửi câu hỏi hiện đang được bác sĩ tạm tắt.' });
    }
    return res.redirect('/hoi-dap?error=disabled');
  }

  // Honeypot anti-bot trap
  if (req.body.website_url && String(req.body.website_url).trim() !== '') {
    if (isJsonRequest(req)) {
      return res.json({ success: true, message: 'Câu hỏi đã được gửi tới bác sĩ.' });
    }
    return res.redirect('/hoi-dap?sent=1');
  }

  const { sender_name, sender_contact, specialty, question } = req.body;
  const cleanName = String(sender_name || '').trim().slice(0, 100);
  const cleanContact = String(sender_contact || '').trim().slice(0, 150);
  const cleanSpec = String(specialty || 'Nội khoa').trim().slice(0, 60);
  const cleanQuestion = String(question || '').trim().slice(0, 3000);

  if (!cleanName || !cleanQuestion) {
    if (isJsonRequest(req)) {
      return res.status(400).json({ error: 'Vui lòng nhập tên và nội dung câu hỏi.' });
    }
    return res.redirect('/hoi-dap?error=missing');
  }

  await db.prepare(`
    INSERT INTO questions (sender_name, sender_contact, specialty, question, status, is_public)
    VALUES (?, ?, ?, ?, 'pending', 0)
  `).run(cleanName, cleanContact, cleanSpec, cleanQuestion);

  if (isJsonRequest(req)) {
    return res.json({ success: true, message: 'Câu hỏi đã được gửi tới bác sĩ.' });
  }
  res.redirect('/hoi-dap?sent=1');
}));

module.exports = router;
