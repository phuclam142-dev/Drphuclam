const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { getDb } = require('../db/database');
const db = getDb();
const {
  verifyCsrf,
  checkLoginLock,
  recordFailedLogin,
  clearFailedLogins
} = require('../middleware/security');
const router = express.Router();

const asyncHandler = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

router.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/admin');
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(24).toString('hex');
  }
  const csrfToken = req.session.csrfToken;
  req.session.save(() => {
    res.render('auth/login', { title: 'Đăng nhập', error: null, csrfToken });
  });
});

router.post('/login', verifyCsrf, asyncHandler(async (req, res, next) => {
  const cleanUsername = String(req.body.username || '').trim();
  const lock = checkLoginLock(req.ip, cleanUsername);
  if (lock.locked) {
    return res.status(429).render('auth/login', {
      title: 'Đăng nhập',
      error: `Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau ${lock.minutesLeft} phút.`,
      csrfToken: req.session.csrfToken || ''
    });
  }

  const { password } = req.body;
  const user = await db.prepare('SELECT * FROM users WHERE username = ?').get(cleanUsername);

  if (!user || !bcrypt.compareSync(String(password || ''), user.password)) {
    recordFailedLogin(req.ip, cleanUsername);
    const nextLock = checkLoginLock(req.ip, cleanUsername);
    const msg = nextLock.locked
      ? `Bạn đã nhập sai quá nhiều lần liên tiếp. Tài khoản tạm khóa ${nextLock.minutesLeft} phút.`
      : 'Tên đăng nhập hoặc mật khẩu không đúng';
    return res.status(nextLock.locked ? 429 : 401).render('auth/login', {
      title: 'Đăng nhập',
      error: msg,
      csrfToken: req.session.csrfToken || ''
    });
  }

  clearFailedLogins(req.ip, cleanUsername);
  const returnTo = (req.session.returnTo && req.session.returnTo.startsWith('/admin'))
    ? req.session.returnTo
    : '/admin';

  req.session.regenerate(err => {
    if (err) return next(err);
    req.session.csrfToken = crypto.randomBytes(24).toString('hex');
    req.session.user = {
      id: user.id,
      username: user.username,
      display_name: user.display_name
    };
    req.session.save(saveErr => {
      if (saveErr) return next(saveErr);
      res.redirect(returnTo);
    });
  });
}));

router.post('/logout', verifyCsrf, (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

module.exports = router;
