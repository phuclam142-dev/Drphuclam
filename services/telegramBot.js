'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { loadGuidelines } = require('./guidelines');
const { loadApps } = require('./appThuVi');
const { getAllLearningApps, getAppBySlug, getEffectivePriceVnd } = require('./appCatalog');
const { hasValidPdfHeader, countPdfPages, calculateBookPriceVnd } = require('./pdfPageCount');
const {
  isDriveDirectUploadReady,
  uploadFileToDrive
} = require('./googleDrive');

// Lazy-require helpers that also call back into telegramBot notifications
function getPaymentHelpers() {
  return require('./paymentService');
}

const MAX_TG_PDF_BYTES = 20 * 1024 * 1024; // Bot API getFile limit
const MAX_TG_UPLOAD_BYTES = 48 * 1024 * 1024; // Bot API sendDocument limit
const aiDailyUsage = new Map();
const alertedStuckOrders = new Set();

function escapeTgHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getTodayKey() {
  const d = new Date(Date.now() + 7 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

function checkAndConsumeAiQuota(chatId, limit = 10) {
  const day = getTodayKey();
  const key = `${day}:${chatId}`;
  for (const k of aiDailyUsage.keys()) {
    if (!k.startsWith(day + ':')) aiDailyUsage.delete(k);
  }
  const used = aiDailyUsage.get(key) || 0;
  if (used >= limit) return false;
  aiDailyUsage.set(key, used + 1);
  return true;
}

async function getTelegramConfig(db) {
  const map = {};
  if (db) {
    try {
      const rows = await db.prepare(
        "SELECT key, value FROM settings WHERE key IN ('telegram_bot_token','telegram_webhook_secret','telegram_admin_chat_id','telegram_bot_username','telegram_ai_enabled','public_base_url')"
      ).all();
      for (const r of rows || []) map[r.key] = r.value;
    } catch { /* ignore */ }
  }
  const apiBase = String(process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
  return {
    botToken: String(map.telegram_bot_token || process.env.TELEGRAM_BOT_TOKEN || '').trim(),
    webhookSecret: String(map.telegram_webhook_secret || process.env.TELEGRAM_WEBHOOK_SECRET || '').trim(),
    adminChatId: String(map.telegram_admin_chat_id || process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim(),
    botUsername: String(map.telegram_bot_username || process.env.TELEGRAM_BOT_USERNAME || '').trim().replace(/^@/, ''),
    aiEnabled: (map.telegram_ai_enabled !== undefined ? map.telegram_ai_enabled : (process.env.TELEGRAM_AI_ENABLED || '1')) !== '0',
    publicBaseUrl: String(map.public_base_url || process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, ''),
    apiBase
  };
}

function normalizeBaseUrl(baseUrl, cfg) {
  const raw = String(baseUrl || (cfg && cfg.publicBaseUrl) || 'https://bs-ngo-van-phuc-lam-blog-0crb.onrender.com').trim();
  return raw.replace(/\/+$/, '');
}

async function tgCall(cfg, method, body = {}, opts = {}) {
  if (!cfg || !cfg.botToken) return { ok: false, description: 'missing_bot_token' };
  const fetchFn = opts.fetchImpl || fetch;
  try {
    const res = await fetchFn(`${cfg.apiBase}/bot${cfg.botToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs || 15000)
    });
    const data = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
    return data;
  } catch (err) {
    return { ok: false, description: err.message };
  }
}

async function sendMessage(cfg, chatId, htmlText, opts = {}) {
  const payload = {
    chat_id: chatId,
    text: String(htmlText || '').slice(0, 4096),
    parse_mode: 'HTML',
    disable_web_page_preview: opts.disablePreview !== false
  };
  if (opts.reply_markup) payload.reply_markup = opts.reply_markup;
  return tgCall(cfg, 'sendMessage', payload, opts);
}

async function sendPhoto(cfg, chatId, photoUrl, caption, opts = {}) {
  const payload = {
    chat_id: chatId,
    photo: photoUrl,
    caption: String(caption || '').slice(0, 1024),
    parse_mode: 'HTML'
  };
  if (opts.reply_markup) payload.reply_markup = opts.reply_markup;
  const r = await tgCall(cfg, 'sendPhoto', payload, opts);
  if (!r || !r.ok) {
    return sendMessage(cfg, chatId, `${caption}\n\n🔗 Mã QR: ${photoUrl}`, opts);
  }
  return r;
}

async function sendDocumentBuffer(cfg, chatId, fileBuffer, fileName, caption, opts = {}) {
  if (!cfg || !cfg.botToken) return { ok: false, description: 'missing_bot_token' };
  const fetchFn = opts.fetchImpl || fetch;
  try {
    const fd = new FormData();
    fd.append('chat_id', String(chatId));
    fd.append('caption', String(caption || '').slice(0, 1024));
    fd.append('parse_mode', 'HTML');
    fd.append('document', new Blob([fileBuffer], { type: 'application/pdf' }), fileName || 'sach-da-dich.pdf');
    const res = await fetchFn(`${cfg.apiBase}/bot${cfg.botToken}/sendDocument`, {
      method: 'POST',
      body: fd,
      signal: AbortSignal.timeout(opts.timeoutMs || 60000)
    });
    return await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
  } catch (err) {
    return { ok: false, description: err.message };
  }
}

async function answerCallbackQuery(cfg, callbackQueryId, text = '', opts = {}) {
  if (!callbackQueryId) return;
  return tgCall(cfg, 'answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    text: String(text || '').slice(0, 190)
  }, opts);
}

const BOT_COMMANDS = [
  { command: 'start', description: 'Mở menu chính' },
  { command: 'tim', description: 'Tìm bài viết y khoa' },
  { command: 'guideline', description: 'Tra cứu 43 Guideline PDF tiếng Việt' },
  { command: 'apphoc', description: 'Xem & mở khóa 26 App tự học' },
  { command: 'dichsach', description: 'Dịch sách PDF (10.000đ / 500 trang)' },
  { command: 'tailieu', description: 'Tài liệu & Các app thú vị' },
  { command: 'hoidap', description: 'Gửi câu hỏi cho BS. Lâm' },
  { command: 'don', description: 'Tra cứu đơn dịch sách / mã mở khóa' }
];

async function registerWebhookAndCommands(db, webhookUrl) {
  const cfg = await getTelegramConfig(db);
  if (!cfg.botToken) throw new Error('Chưa cấu hình Telegram Bot Token.');
  if (!cfg.webhookSecret) throw new Error('Chưa cấu hình Telegram Webhook Secret.');
  const wh = await tgCall(cfg, 'setWebhook', {
    url: webhookUrl,
    secret_token: cfg.webhookSecret,
    allowed_updates: ['message', 'callback_query']
  });
  const cmds = await tgCall(cfg, 'setMyCommands', { commands: BOT_COMMANDS });
  return { webhook: wh, commands: cmds };
}

function mainMenuKeyboard(baseUrl) {
  return {
    inline_keyboard: [
      [
        { text: '📰 Tìm bài viết', callback_data: 'menu:search' },
        { text: '📋 43 Guideline PDF', callback_data: 'menu:guidelines' }
      ],
      [
        { text: '🎓 26 App Tự học', callback_data: 'menu:apps' },
        { text: '📄 Dịch sách PDF (10k)', callback_data: 'menu:dichsach' }
      ],
      [
        { text: '📚 Tài liệu & App', callback_data: 'menu:docs' },
        { text: '❓ Hỏi Bác sĩ', callback_data: 'menu:ask' }
      ],
      [
        { text: '📦 Tra cứu đơn / mã', callback_data: 'menu:order' },
        { text: '🌐 Mở Website', url: baseUrl }
      ]
    ]
  };
}

function backHomeRow() {
  return [{ text: '🏠 Menu chính', callback_data: 'menu:home' }];
}

async function upsertUser(db, from, chatId) {
  try {
    await db.prepare(`
      INSERT INTO telegram_users (chat_id, username, first_name, state, state_meta, last_seen_at)
      VALUES (?, ?, ?, '', '', CURRENT_TIMESTAMP)
      ON CONFLICT(chat_id) DO UPDATE SET
        username = excluded.username,
        first_name = excluded.first_name,
        last_seen_at = CURRENT_TIMESTAMP
    `).run(
      String(chatId),
      String((from && from.username) || '').slice(0, 80),
      String((from && from.first_name) || '').slice(0, 100)
    );
  } catch { /* ignore */ }
}

async function getUserState(db, chatId) {
  try {
    const row = await db.prepare('SELECT state, state_meta FROM telegram_users WHERE chat_id = ?').get(String(chatId));
    return row || { state: '', state_meta: '' };
  } catch {
    return { state: '', state_meta: '' };
  }
}

async function setUserState(db, chatId, state, meta = '') {
  try {
    await db.prepare('UPDATE telegram_users SET state = ?, state_meta = ?, last_seen_at = CURRENT_TIMESTAMP WHERE chat_id = ?')
      .run(String(state || ''), String(meta || ''), String(chatId));
  } catch { /* ignore */ }
}

async function getWorkerOnlineState(db) {
  try {
    const row = await db.prepare('SELECT last_seen_at FROM worker_heartbeats ORDER BY last_seen_at DESC LIMIT 1').get();
    if (!row) return false;
    return Date.now() - Number(row.last_seen_at || 0) <= 45 * 1000;
  } catch {
    return false;
  }
}

async function sendMainMenu(cfg, chatId, firstName, baseUrl) {
  const name = firstName ? ` <b>${escapeTgHtml(firstName)}</b>` : '';
  const text = [
    `👋 Chào${name}! Tôi là trợ lý Telegram của <b>BS. Ngô Văn Phúc Lâm</b> (Nội khoa · Da liễu · Thẩm mỹ nội khoa).`,
    '',
    'Chọn nhanh nhu cầu của bạn bên dưới hoặc gõ trực tiếp từ khóa để tìm bài viết / Guideline / App học:',
    '',
    '<i>⚠️ Thông tin chỉ mang tính giáo dục sức khỏe, không thay thế khám trực tiếp. Tình huống cấp cứu vui lòng gọi <b>115</b>.</i>'
  ].join('\n');
  await sendMessage(cfg, chatId, text, { reply_markup: mainMenuKeyboard(baseUrl) });
}

async function handleSearchPosts(db, cfg, chatId, query, baseUrl) {
  const q = String(query || '').trim();
  let rows;
  if (q) {
    const like = `%${q}%`;
    rows = await db.prepare(`
      SELECT title, slug, excerpt FROM posts
      WHERE status = 'published' AND (title LIKE ? OR excerpt LIKE ? OR content LIKE ?)
      ORDER BY published_at DESC LIMIT 5
    `).all(like, like, like);
  } else {
    rows = await db.prepare(`
      SELECT title, slug, excerpt FROM posts
      WHERE status = 'published'
      ORDER BY published_at DESC LIMIT 5
    `).all();
  }

  if (!rows || !rows.length) {
    await sendMessage(cfg, chatId, `Không tìm thấy bài viết nào khớp "<b>${escapeTgHtml(q)}</b>".\nBạn thử từ khóa ngắn hơn hoặc bấm nút bên dưới.`, {
      reply_markup: { inline_keyboard: [[{ text: '🔎 Tìm trên website', url: `${baseUrl}/search?q=${encodeURIComponent(q)}` }], backHomeRow()] }
    });
    return 0;
  }

  const lines = [q ? `📰 <b>Kết quả bài viết cho "${escapeTgHtml(q)}":</b>` : '📰 <b>5 bài viết mới nhất:</b>', ''];
  rows.forEach((p, idx) => {
    lines.push(`${idx + 1}. <a href="${baseUrl}/post/${encodeURIComponent(p.slug)}">${escapeTgHtml(p.title)}</a>`);
  });
  await sendMessage(cfg, chatId, lines.join('\n'), {
    reply_markup: {
      inline_keyboard: [
        [{ text: '🌐 Xem thêm trên blog', url: q ? `${baseUrl}/search?q=${encodeURIComponent(q)}` : baseUrl }],
        backHomeRow()
      ]
    }
  });
  return rows.length;
}

async function handleGuidelinesMenu(cfg, chatId, baseUrl) {
  const lib = loadGuidelines();
  const buttons = [];
  for (let i = 0; i < lib.specialties.length; i += 2) {
    const row = lib.specialties.slice(i, i + 2).map(sp => ({
      text: `${sp.name} (${sp.count})`,
      callback_data: `gl_sp:${sp.id}`
    }));
    buttons.push(row);
  }
  buttons.push([{ text: '🌐 Mở thư viện đầy đủ', url: `${baseUrl}/category/guideline-moi` }]);
  buttons.push(backHomeRow());

  await sendMessage(cfg, chatId,
    `📋 <b>Thư viện ${lib.counts.total} Guideline PDF tiếng Việt</b>\n(${lib.counts.intl} quốc tế · ${lib.counts.byt} Bộ Y tế VN)\n\nChọn chuyên khoa hoặc gõ <code>/guideline từ khóa</code>:`,
    { reply_markup: { inline_keyboard: buttons } }
  );
}

async function handleGuidelinesList(cfg, chatId, { specialty, keyword }, baseUrl) {
  const lib = loadGuidelines();
  let items = lib.items;
  let heading = '📋 <b>Guideline tiếng Việt:</b>';
  if (specialty) {
    const sp = lib.specialties.find(s => s.id === specialty);
    items = items.filter(it => it.specialty === specialty);
    heading = `📋 <b>Guideline ${escapeTgHtml(sp ? sp.name : specialty)} (${items.length}):</b>`;
  } else if (keyword) {
    const kw = keyword.toLowerCase();
    items = items.filter(it =>
      String(it.title || '').toLowerCase().includes(kw) ||
      String(it.org || '').toLowerCase().includes(kw) ||
      String(it.description || '').toLowerCase().includes(kw)
    );
    heading = `📋 <b>Guideline khớp "${escapeTgHtml(keyword)}" (${items.length}):</b>`;
  }

  if (!items.length) {
    await sendMessage(cfg, chatId, `Không tìm thấy Guideline nào khớp "<b>${escapeTgHtml(keyword || specialty)}</b>".`, {
      reply_markup: { inline_keyboard: [[{ text: '📋 Xem 7 chuyên khoa', callback_data: 'menu:guidelines' }], backHomeRow()] }
    });
    return 0;
  }

  const lines = [heading, ''];
  items.slice(0, 8).forEach((it, idx) => {
    const yr = it.year ? ` (${it.year})` : '';
    lines.push(`${idx + 1}. <a href="${baseUrl}/guideline-moi/xem/${encodeURIComponent(it.slug)}">${escapeTgHtml(it.title)}</a>${escapeTgHtml(yr)}`);
  });
  if (items.length > 8) lines.push(`\n<i>...và ${items.length - 8} tài liệu khác trên website.</i>`);

  await sendMessage(cfg, chatId, lines.join('\n'), {
    reply_markup: {
      inline_keyboard: [
        [{ text: '🌐 Xem toàn bộ Guideline', url: specialty ? `${baseUrl}/category/guideline-moi?specialty=${encodeURIComponent(specialty)}` : `${baseUrl}/category/guideline-moi` }],
        [{ text: '← Chọn chuyên khoa khác', callback_data: 'menu:guidelines' }, ...backHomeRow()]
      ]
    }
  });
  return items.length;
}

async function handleAppsMenu(db, cfg, chatId) {
  const pay = getPaymentHelpers();
  const pCfg = await getPaymentHelpers().getPaymentConfig(db);
  const text = [
    '🎓 <b>Hệ thống 26 App Tự học Y khoa</b>',
    `• Miễn phí <b>3 chương/ca đầu</b> mọi app.`,
    `• App học thường: <b>${pay.formatVnd(pCfg.appPriceStandard)}</b> / app.`,
    `• 5 Đại giáo trình: <b>${pay.formatVnd(pCfg.appPriceTextbook)}</b> / bộ.`,
    '',
    'Chọn nhóm bạn muốn xem (có thể mua mã mở khóa VietQR ngay trong Telegram):'
  ].join('\n');

  await sendMessage(cfg, chatId, text, {
    reply_markup: {
      inline_keyboard: [
        [{ text: '⭐ 5 Đại giáo trình (30k)', callback_data: 'apps_cat:textbook' }],
        [
          { text: '🧴 Da liễu', callback_data: 'apps_cat:da-lieu' },
          { text: '🫀 Nội khoa & CC', callback_data: 'apps_cat:noi-khoa' }
        ],
        [{ text: '💉 Thẩm mỹ nội khoa', callback_data: 'apps_cat:tham-my' }],
        backHomeRow()
      ]
    }
  });
}

function getAppPublicUrl(app, baseUrl) {
  if (app.slug === 'acls') return `${baseUrl}/tu-hoc-noi-khoa/acls`;
  if (app.category === 'noi-khoa') return `${baseUrl}/tu-hoc-noi-khoa/${app.slug}`;
  if (app.category === 'tham-my') return `${baseUrl}/tu-hoc-tham-my-noi-khoa/${app.slug}`;
  return `${baseUrl}/tu-hoc/${app.slug}`;
}

async function handleAppsList(db, cfg, chatId, cat) {
  const all = getAllLearningApps();
  const filtered = cat === 'textbook'
    ? all.filter(a => a.tier === 'textbook')
    : all.filter(a => a.category === cat);
  const pay = getPaymentHelpers();
  const pCfg = await pay.getPaymentConfig(db);
  const titles = {
    textbook: '5 Đại giáo trình (30.000đ)',
    'da-lieu': 'App Da liễu',
    'noi-khoa': 'App Nội khoa & Cấp cứu',
    'tham-my': 'App Thẩm mỹ nội khoa'
  };

  const buttons = filtered.slice(0, 14).map(a => {
    const price = getEffectivePriceVnd(a, {
      app_price_standard: String(pCfg.appPriceStandard),
      app_price_textbook: String(pCfg.appPriceTextbook)
    });
    return [{ text: `${a.title} · ${pay.formatVnd(price)}`, callback_data: `app_info:${a.slug}` }];
  });
  buttons.push([{ text: '← Nhóm khác', callback_data: 'menu:apps' }, ...backHomeRow()]);

  await sendMessage(cfg, chatId, `🎓 <b>${escapeTgHtml(titles[cat] || 'Danh sách App')}</b>\nBấm chọn app để học thử hoặc lấy mã QR mở khóa:`, {
    reply_markup: { inline_keyboard: buttons }
  });
}

async function handleAppInfo(db, cfg, chatId, slug, baseUrl) {
  const app = getAppBySlug(slug);
  if (!app) {
    return sendMessage(cfg, chatId, 'Không tìm thấy app này.', { reply_markup: { inline_keyboard: [backHomeRow()] } });
  }
  const pay = getPaymentHelpers();
  const pCfg = await pay.getPaymentConfig(db);
  const price = getEffectivePriceVnd(app, {
    app_price_standard: String(pCfg.appPriceStandard),
    app_price_textbook: String(pCfg.appPriceTextbook)
  });

  const text = [
    `🎓 <b>${escapeTgHtml(app.title)}</b>`,
    app.tier === 'textbook' ? 'Loại: <b>Đại giáo trình</b>' : 'Loại: <b>App học tương tác</b>',
    `🎁 Dùng thử miễn phí: <b>${app.freeChapters || 3} chương đầu</b>`,
    `💰 Mở khóa trọn bộ: <b>${pay.formatVnd(price)}</b> (thanh toán 1 lần, nhận mã dùng trên nhiều thiết bị)`
  ].join('\n');

  await sendMessage(cfg, chatId, text, {
    reply_markup: {
      inline_keyboard: [
        [{ text: '🌐 Mở học thử miễn phí', url: getAppPublicUrl(app, baseUrl) }],
        [{ text: `🔓 Mua mã mở khóa (${pay.formatVnd(price)})`, callback_data: `app_buy:${app.slug}` }],
        [{ text: '← Danh sách App', callback_data: 'menu:apps' }, ...backHomeRow()]
      ]
    }
  });
}

async function handleBuyApp(db, cfg, chatId, from, slug, baseUrl) {
  const app = getAppBySlug(slug);
  if (!app) {
    return sendMessage(cfg, chatId, 'Ứng dụng không hợp lệ.');
  }
  const pay = getPaymentHelpers();
  const pCfg = await pay.getPaymentConfig(db);
  const amountVnd = getEffectivePriceVnd(app, {
    app_price_standard: String(pCfg.appPriceStandard),
    app_price_textbook: String(pCfg.appPriceTextbook)
  });

  let orderCode = pay.generateOrderCode('AP');
  for (let i = 0; i < 6; i++) {
    const exists = await db.prepare('SELECT id FROM app_orders WHERE order_code = ? OR unlock_key = ?').get(orderCode, orderCode);
    if (!exists) break;
    orderCode = pay.generateOrderCode('AP');
  }
  const contact = `Telegram: ${from && from.username ? '@' + from.username : chatId}`;

  await db.prepare(`
    INSERT INTO app_orders (order_code, unlock_key, app_slug, app_title, amount_vnd, customer_contact, status, telegram_chat_id)
    VALUES (?, ?, ?, ?, ?, ?, 'pending_payment', ?)
  `).run(orderCode, orderCode, app.slug, app.title, amountVnd, contact, String(chatId));

  notifyAdminNewAppOrder(db, {
    order_code: orderCode,
    app_title: app.title,
    amount_vnd: amountVnd,
    customer_contact: contact
  }, baseUrl, 'Telegram', cfg).catch(() => {});

  const qrUrl = pay.buildVietQrUrl({
    bankCode: pCfg.bankCode,
    accountNo: pCfg.accountNo,
    accountName: pCfg.accountName,
    amountVnd,
    transferCode: orderCode
  });

  const caption = [
    `🧾 <b>Đơn mở khóa: ${escapeTgHtml(app.title)}</b>`,
    `• Mã đơn: <code>${orderCode}</code>`,
    `• Số tiền: <b>${pay.formatVnd(amountVnd)}</b>`,
    pCfg.accountNo ? `• ${escapeTgHtml(pCfg.bankCode)} · STK: <code>${escapeTgHtml(pCfg.accountNo)}</code>` : '',
    pCfg.accountName ? `• Chủ TK: <b>${escapeTgHtml(pCfg.accountName)}</b>` : '',
    `• Nội dung CK bắt buộc: <code>${orderCode}</code>`,
    '',
    'Ngay khi nhận thanh toán, bot sẽ <b>tự động gửi mã mở khóa</b> tại đây!'
  ].filter(Boolean).join('\n');

  const opts = {
    reply_markup: {
      inline_keyboard: [
        [{ text: '🌐 Mở trang học', url: getAppPublicUrl(app, baseUrl) }],
        backHomeRow()
      ]
    }
  };
  if (qrUrl) await sendPhoto(cfg, chatId, qrUrl, caption, opts);
  else await sendMessage(cfg, chatId, caption + '\n\n<i>Quản trị viên chưa cấu hình QR — vui lòng gửi mã đơn cho bác sĩ để duyệt tay.</i>', opts);
}

async function handleDichSachInfo(db, cfg, chatId, baseUrl) {
  const pay = getPaymentHelpers();
  const pCfg = await pay.getPaymentConfig(db);
  const online = await getWorkerOnlineState(db);
  const text = [
    '📄 <b>Dịch sách PDF y khoa — Giữ nguyên bố cục</b>',
    `• Giá: <b>${pay.formatVnd(pCfg.bookPricePer500)} / mỗi 500 trang</b> (1–500 tr: 10k, 501–1000 tr: 20k...)`,
    `• Máy tính bàn: ${online ? '🟢 <b>Đang trực tuyến</b> (nhận dịch ngay)' : '🟡 <b>Tạm nghỉ</b> (sẽ tự dịch khi bật lại)'}`,
    '',
    '👉 <b>Cách 1 (Nhanh nhất):</b> Gửi trực tiếp file <code>.pdf</code> (≤ 20 MB) ngay vào đoạn chat này. Bot sẽ tự đếm trang, tạo VietQR và <b>gửi lại file PDF tiếng Việt ngay tại đây</b> khi dịch xong!',
    '👉 <b>Cách 2 (File lớn tới 150 MB):</b> Tải lên trực tiếp trên website.'
  ].join('\n');

  await sendMessage(cfg, chatId, text, {
    reply_markup: {
      inline_keyboard: [
        [{ text: '🌐 Tải file lớn trên Web (≤ 150 MB)', url: `${baseUrl}/dich-sach/` }],
        backHomeRow()
      ]
    }
  });
}

async function handleIncomingPdfDocument(db, cfg, msg, { baseUrl, uploadRoot, fetchImpl }) {
  const chatId = msg.chat.id;
  const doc = msg.document;
  const origName = String(doc.file_name || 'sach.pdf').trim();
  const isPdf = origName.toLowerCase().endsWith('.pdf') || doc.mime_type === 'application/pdf';
  if (!isPdf) {
    return sendMessage(cfg, chatId, 'Hiện bot chỉ nhận file định dạng <b>PDF (.pdf)</b> để dịch sách. Bạn vui lòng gửi lại file PDF nhé.');
  }
  if ((doc.file_size || 0) > MAX_TG_PDF_BYTES) {
    return sendMessage(cfg, chatId, `File PDF này lớn hơn 20 MB (giới hạn nhận file của Telegram Bot).\nBạn vui lòng tải lên tại <a href="${baseUrl}/dich-sach/">trang Dịch sách trên website</a> (hỗ trợ tới 150 MB) nhé!`);
  }

  const fetchFn = fetchImpl || fetch;
  const fileInfo = await tgCall(cfg, 'getFile', { file_id: doc.file_id }, { fetchImpl: fetchFn });
  if (!fileInfo || !fileInfo.ok || !fileInfo.result || !fileInfo.result.file_path) {
    return sendMessage(cfg, chatId, 'Không tải được file từ Telegram lúc này. Bạn thử gửi lại hoặc tải lên trên web nhé.');
  }

  const downloadRes = await fetchFn(`${cfg.apiBase}/file/bot${cfg.botToken}/${fileInfo.result.file_path}`, {
    signal: AbortSignal.timeout(45000)
  });
  if (!downloadRes.ok) {
    return sendMessage(cfg, chatId, 'Lỗi khi tải file PDF từ Telegram. Vui lòng thử lại.');
  }
  const buf = Buffer.from(await downloadRes.arrayBuffer());

  const pay = getPaymentHelpers();
  const pCfg = await pay.getPaymentConfig(db);

  let orderCode = pay.generateOrderCode('DS');
  for (let i = 0; i < 6; i++) {
    const exists = await db.prepare('SELECT id FROM book_translation_orders WHERE order_code = ?').get(orderCode);
    if (!exists) break;
    orderCode = pay.generateOrderCode('DS');
  }
  const accessToken = crypto.randomBytes(24).toString('hex');

  const root = path.join(uploadRoot || path.join(__dirname, '..', 'public', 'uploads'), 'book-orders', orderCode);
  fs.mkdirSync(root, { recursive: true });
  const sourceDest = path.join(root, 'source.pdf');
  fs.writeFileSync(sourceDest, buf);

  if (!hasValidPdfHeader(sourceDest)) {
    try { fs.unlinkSync(sourceDest); } catch { /* ignore */ }
    return sendMessage(cfg, chatId, 'File bạn gửi không phải định dạng PDF hợp lệ (%PDF-).');
  }

  const pageCount = countPdfPages(sourceDest);
  const amountVnd = calculateBookPriceVnd(pageCount, pCfg.bookPricePer500);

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
    } catch { /* ignore fallback to local disk */ }
  }

  const senderName = String((msg.from && msg.from.first_name) || '').slice(0, 100);
  const senderContact = `Telegram: ${msg.from && msg.from.username ? '@' + msg.from.username : chatId}`;
  await db.prepare(`
    INSERT INTO book_translation_orders (
      order_code, access_token, customer_name, customer_contact,
      original_filename, file_size, page_count, amount_vnd,
      status, progress_pct, progress_stage, source_path, source_drive_id, telegram_chat_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', 0, 'Chờ thanh toán VietQR', ?, ?, ?)
  `).run(orderCode, accessToken, senderName, senderContact, origName, buf.length, pageCount, amountVnd, sourceDest, sourceDriveId, String(chatId));

  notifyAdminNewBookOrder(db, {
    order_code: orderCode,
    original_filename: origName,
    page_count: pageCount,
    amount_vnd: amountVnd,
    customer_name: senderName,
    customer_contact: senderContact
  }, baseUrl, 'Telegram', cfg).catch(() => {});

  const qrUrl = pay.buildVietQrUrl({
    bankCode: pCfg.bankCode,
    accountNo: pCfg.accountNo,
    accountName: pCfg.accountName,
    amountVnd,
    transferCode: orderCode
  });
  const trackUrl = `${baseUrl}/dich-sach?order=${encodeURIComponent(orderCode)}&token=${encodeURIComponent(accessToken)}`;
  const caption = [
    `📄 <b>Đã tạo đơn dịch sách PDF</b>`,
    `• File: <b>${escapeTgHtml(origName)}</b>`,
    `• Số trang: <b>${pageCount} trang</b>`,
    `• Phí dịch: <b>${pay.formatVnd(amountVnd)}</b>`,
    `• Mã đơn / Nội dung CK: <code>${orderCode}</code>`,
    pCfg.accountNo ? `• ${escapeTgHtml(pCfg.bankCode)} · STK: <code>${escapeTgHtml(pCfg.accountNo)}</code>` : '',
    '',
    'Ngay khi thanh toán xong, máy tính bàn sẽ tự dịch và <b>gửi lại file PDF tiếng Việt ngay trong chat này!</b>'
  ].filter(Boolean).join('\n');

  const opts = {
    reply_markup: { inline_keyboard: [[{ text: '📊 Theo dõi tiến độ trên Web', url: trackUrl }], backHomeRow()] }
  };
  if (qrUrl) await sendPhoto(cfg, chatId, qrUrl, caption, opts);
  else await sendMessage(cfg, chatId, caption, opts);
}

async function handleDocsAndApps(db, cfg, chatId, baseUrl) {
  const docs = await db.prepare('SELECT id, title FROM documents ORDER BY created_at DESC, id DESC LIMIT 6').all();
  const apps = loadApps().slice(0, 6);
  const lines = ['📚 <b>Tài liệu mới chia sẻ:</b>'];
  if (docs && docs.length) {
    docs.forEach(d => lines.push(`• <a href="${baseUrl}/documents/${d.id}/view">${escapeTgHtml(d.title)}</a>`));
  } else {
    lines.push('• Chưa có tài liệu.');
  }
  lines.push('', '🧰 <b>Các app thú vị:</b>');
  apps.forEach(a => {
    const u = a.openUrl ? (a.openUrl.startsWith('http') ? a.openUrl : `${baseUrl}${a.openUrl}`) : `${baseUrl}/app-thu-vi`;
    lines.push(`• <a href="${u}">${escapeTgHtml(a.ten)}</a>`);
  });

  await sendMessage(cfg, chatId, lines.join('\n'), {
    reply_markup: {
      inline_keyboard: [
        [
          { text: '📚 Kho Tài liệu', url: `${baseUrl}/documents` },
          { text: '🧰 App thú vị', url: `${baseUrl}/app-thu-vi` }
        ],
        backHomeRow()
      ]
    }
  });
}

async function handleLookupOrder(db, cfg, chatId, rawCode, baseUrl) {
  const code = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) {
    await setUserState(db, chatId, 'awaiting_order_code');
    return sendMessage(cfg, chatId, '📦 Nhập mã đơn của bạn (dạng <code>DSxxxxxx</code> cho dịch sách hoặc <code>APxxxxxx</code> cho mở khóa app):');
  }
  if (code.startsWith('DS')) {
    const o = await db.prepare('SELECT * FROM book_translation_orders WHERE order_code = ?').get(code);
    if (!o) return sendMessage(cfg, chatId, `Không tìm thấy đơn dịch sách <code>${escapeTgHtml(code)}</code>.`);
    const isOwner = o.telegram_chat_id && String(o.telegram_chat_id) === String(chatId);
    const lines = [
      `📄 <b>Đơn dịch sách ${escapeTgHtml(o.order_code)}</b>`,
      `• File: ${escapeTgHtml(o.original_filename)} (${o.page_count} tr.)`,
      `• Trạng thái: <b>${escapeTgHtml(o.status)}</b> (${o.progress_pct || 0}%)`,
      o.progress_stage ? `• Tiến độ: ${escapeTgHtml(o.progress_stage)}` : ''
    ].filter(Boolean);
    if (isOwner && o.status === 'completed') {
      lines.push(`\n⬇ <a href="${baseUrl}/api/dich-sach/orders/${encodeURIComponent(o.order_code)}/download?token=${encodeURIComponent(o.access_token)}">Tải sách PDF đã dịch</a>`);
    }
    return sendMessage(cfg, chatId, lines.join('\n'), { reply_markup: { inline_keyboard: [backHomeRow()] } });
  }
  if (code.startsWith('AP')) {
    const o = await db.prepare('SELECT * FROM app_orders WHERE order_code = ? OR unlock_key = ?').get(code, code);
    if (!o) return sendMessage(cfg, chatId, `Không tìm thấy đơn app <code>${escapeTgHtml(code)}</code>.`);
    const isOwner = o.telegram_chat_id && String(o.telegram_chat_id) === String(chatId);
    const lines = [
      `🔓 <b>Đơn mở khóa App ${escapeTgHtml(o.order_code)}</b>`,
      `• App: ${escapeTgHtml(o.app_title)}`,
      `• Trạng thái: <b>${o.status === 'paid' ? 'Đã thanh toán' : 'Chờ thanh toán'}</b>`
    ];
    if (isOwner && o.status === 'paid') {
      lines.push(`• Mã mở khóa của bạn: <code>${escapeTgHtml(o.unlock_key)}</code>`);
    }
    return sendMessage(cfg, chatId, lines.join('\n'), { reply_markup: { inline_keyboard: [backHomeRow()] } });
  }
  return sendMessage(cfg, chatId, 'Mã không đúng định dạng. Mã dịch sách bắt đầu bằng <code>DS</code>, mã mở khóa app bắt đầu bằng <code>AP</code>.');
}

async function askGeminiShort(question, chatId) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  if (!checkAndConsumeAiQuota(chatId, 10)) return null;
  const model = process.env.GEMINI_MODEL || 'gemini-flash-latest';
  const prompt = `Bạn là trợ lý giáo dục sức khỏe của blog BS. Ngô Văn Phúc Lâm. Trả lời NGẮN GỌN (tối đa 5-6 câu), dễ hiểu, chuẩn y khoa bằng tiếng Việt cho câu hỏi sau. Không kê đơn thuốc cụ thể, luôn nhắc đi khám trực tiếp nếu có dấu hiệu nặng hoặc gọi 115 khi cấp cứu.\n\nCâu hỏi: ${question}`;
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }),
      signal: AbortSignal.timeout(20000)
    });
    if (!r.ok) return null;
    const j = await r.json();
    const out = j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts && j.candidates[0].content.parts[0] && j.candidates[0].content.parts[0].text;
    return out ? String(out).trim() : null;
  } catch {
    return null;
  }
}

async function handleUpdate(db, update, opts = {}) {
  if (!update || typeof update !== 'object') return;
  const cfg = opts.cfg || await getTelegramConfig(db);
  if (!cfg.botToken) return;
  const baseUrl = normalizeBaseUrl(opts.baseUrl, cfg);
  const uploadRoot = opts.uploadRoot || path.join(__dirname, '..', 'public', 'uploads');
  const fetchImpl = opts.fetchImpl;
  const sendOpts = fetchImpl ? { fetchImpl } : {};

  // === CALLBACK QUERIES ===
  if (update.callback_query) {
    const cq = update.callback_query;
    const chatId = cq.message && cq.message.chat && cq.message.chat.id;
    if (!chatId) return;
    await upsertUser(db, cq.from, chatId);
    const data = String(cq.data || '');

    // Admin 1-tap payment confirmation & retry buttons
    if (data.startsWith('adm_paid_book:') || data.startsWith('adm_paid_app:') || data.startsWith('adm_retry_book:')) {
      if (!cfg.adminChatId || String(chatId) !== String(cfg.adminChatId)) {
        await answerCallbackQuery(cfg, cq.id, '⛔ Chỉ Admin mới có quyền thực hiện thao tác này.', sendOpts);
        return;
      }
      await answerCallbackQuery(cfg, cq.id, 'Đang xử lý...', sendOpts);
      const pay = getPaymentHelpers();
      if (data.startsWith('adm_paid_book:')) {
        const code = data.slice('adm_paid_book:'.length).trim().toUpperCase();
        const updated = await pay.markBookOrderPaid(db, code, 'TELEGRAM_ADMIN', baseUrl);
        if (!updated) return sendMessage(cfg, chatId, `Không tìm thấy đơn dịch sách <code>${escapeTgHtml(code)}</code>.`, sendOpts);
        return sendMessage(cfg, chatId, `✅ Đã xác nhận thu tiền đơn dịch sách <code>${escapeTgHtml(code)}</code> — đã đưa vào hàng đợi máy tính bàn!`, sendOpts);
      }
      if (data.startsWith('adm_retry_book:')) {
        const code = data.slice('adm_retry_book:'.length).trim().toUpperCase();
        const existing = await db.prepare('SELECT id FROM book_translation_orders WHERE order_code = ?').get(code);
        if (!existing) return sendMessage(cfg, chatId, `Không tìm thấy đơn dịch sách <code>${escapeTgHtml(code)}</code>.`, sendOpts);
        await db.prepare(`
          UPDATE book_translation_orders
          SET status = 'paid_queued',
              progress_pct = 0,
              progress_stage = 'Admin đặt chạy lại từ Telegram',
              error_message = '',
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(existing.id);
        alertedStuckOrders.delete(`${code}:paid_queued`);
        alertedStuckOrders.delete(`${code}:downloading`);
        alertedStuckOrders.delete(`${code}:translating`);
        return sendMessage(cfg, chatId, `↻ Đã đưa đơn dịch sách <code>${escapeTgHtml(code)}</code> về hàng đợi cho máy tính bàn chạy lại!`, sendOpts);
      }
      const code = data.slice('adm_paid_app:'.length).trim().toUpperCase();
      const updated = await pay.markAppOrderPaid(db, code, 'TELEGRAM_ADMIN', baseUrl);
      if (!updated) return sendMessage(cfg, chatId, `Không tìm thấy đơn app <code>${escapeTgHtml(code)}</code>.`, sendOpts);
      return sendMessage(cfg, chatId, `✅ Đã duyệt mở khóa đơn app <code>${escapeTgHtml(code)}</code> (${escapeTgHtml(updated.app_title)})!`, sendOpts);
    }

    await answerCallbackQuery(cfg, cq.id, '', sendOpts);

    if (data === 'menu:home') {
      await setUserState(db, chatId, '');
      return sendMainMenu({ ...cfg }, chatId, cq.from && cq.from.first_name, baseUrl);
    }
    if (data === 'menu:search') {
      await setUserState(db, chatId, 'awaiting_search');
      return sendMessage(cfg, chatId, '🔎 Gõ từ khóa bài viết bạn muốn tìm (ví dụ: <i>tăng huyết áp</i>, <i>viêm da</i>, <i>mụn</i>):', sendOpts);
    }
    if (data === 'menu:guidelines') return handleGuidelinesMenu(cfg, chatId, baseUrl);
    if (data.startsWith('gl_sp:')) return handleGuidelinesList(cfg, chatId, { specialty: data.slice(6) }, baseUrl);
    if (data === 'menu:apps') return handleAppsMenu(db, cfg, chatId);
    if (data.startsWith('apps_cat:')) return handleAppsList(db, cfg, chatId, data.slice(9));
    if (data.startsWith('app_info:')) return handleAppInfo(db, cfg, chatId, data.slice(9), baseUrl);
    if (data.startsWith('app_buy:')) return handleBuyApp(db, cfg, chatId, cq.from, data.slice(8), baseUrl);
    if (data === 'menu:dichsach') return handleDichSachInfo(db, cfg, chatId, baseUrl);
    if (data === 'menu:docs') return handleDocsAndApps(db, cfg, chatId, baseUrl);
    if (data === 'menu:ask') {
      await setUserState(db, chatId, 'awaiting_question');
      return sendMessage(cfg, chatId, '❓ Gửi câu hỏi sức khỏe của bạn ngay bên dưới — bot sẽ chuyển thẳng tới hộp thư của <b>BS. Ngô Văn Phúc Lâm</b>.\n\n<i>⚠️ Lưu ý: Không dùng cho cấp cứu (gọi <b>115</b> nếu nguy hiểm).</i>', sendOpts);
    }
    if (data === 'menu:order') {
      return handleLookupOrder(db, cfg, chatId, '', baseUrl);
    }
    return;
  }

  // === MESSAGES ===
  const msg = update.message;
  if (!msg || !msg.chat || !msg.chat.id) return;
  const chatId = msg.chat.id;
  await upsertUser(db, msg.from, chatId);

  if (msg.document) {
    await setUserState(db, chatId, '');
    return handleIncomingPdfDocument(db, cfg, msg, { baseUrl, uploadRoot, fetchImpl });
  }

  const rawText = String(msg.text || '').trim();
  if (!rawText) return;

  // Commands
  if (rawText.startsWith('/')) {
    const m = rawText.match(/^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]*))?$/);
    const cmd = m ? m[1].toLowerCase() : '';
    const arg = m && m[2] ? m[2].trim() : '';
    await setUserState(db, chatId, '');

    if (cmd === 'start' || cmd === 'menu' || cmd === 'help') {
      return sendMainMenu(cfg, chatId, msg.from && msg.from.first_name, baseUrl);
    }
    if (cmd === 'tim' || cmd === 'search') {
      return handleSearchPosts(db, cfg, chatId, arg, baseUrl);
    }
    if (cmd === 'guideline' || cmd === 'guidelines') {
      if (arg) return handleGuidelinesList(cfg, chatId, { keyword: arg }, baseUrl);
      return handleGuidelinesMenu(cfg, chatId, baseUrl);
    }
    if (cmd === 'apphoc' || cmd === 'apps') {
      return handleAppsMenu(db, cfg, chatId);
    }
    if (cmd === 'dichsach') {
      return handleDichSachInfo(db, cfg, chatId, baseUrl);
    }
    if (cmd === 'tailieu' || cmd === 'appthuvi') {
      return handleDocsAndApps(db, cfg, chatId, baseUrl);
    }
    if (cmd === 'hoidap' || cmd === 'ask') {
      if (!arg) {
        await setUserState(db, chatId, 'awaiting_question');
        return sendMessage(cfg, chatId, '❓ Nhập câu hỏi của bạn gửi tới <b>BS. Ngô Văn Phúc Lâm</b> (gọi <b>115</b> nếu cấp cứu):', sendOpts);
      }
      // Inline question
      return saveQuestionFromTelegram(db, cfg, chatId, msg.from, arg, sendOpts);
    }
    if (cmd === 'don' || cmd === 'order') {
      return handleLookupOrder(db, cfg, chatId, arg, baseUrl);
    }
    return sendMainMenu(cfg, chatId, msg.from && msg.from.first_name, baseUrl);
  }

  // Stateful flows
  const st = await getUserState(db, chatId);
  if (st.state === 'awaiting_question') {
    await setUserState(db, chatId, '');
    return saveQuestionFromTelegram(db, cfg, chatId, msg.from, rawText, sendOpts);
  }
  if (st.state === 'awaiting_search') {
    await setUserState(db, chatId, '');
    return handleSearchPosts(db, cfg, chatId, rawText, baseUrl);
  }
  if (st.state === 'awaiting_order_code') {
    await setUserState(db, chatId, '');
    return handleLookupOrder(db, cfg, chatId, rawText, baseUrl);
  }

  // Quick order code lookup when user pastes DSxxxxxx / APxxxxxx directly
  if (/^(DS|AP)[A-Z0-9]{6}$/i.test(rawText)) {
    return handleLookupOrder(db, cfg, chatId, rawText, baseUrl);
  }

  // Free text: search posts + guidelines first
  const postHits = await handleSearchPosts(db, cfg, chatId, rawText, baseUrl);
  const lib = loadGuidelines();
  const kw = rawText.toLowerCase();
  const glHits = lib.items.filter(it => String(it.title || '').toLowerCase().includes(kw)).length;
  if (glHits > 0) {
    await handleGuidelinesList(cfg, chatId, { keyword: rawText }, baseUrl);
  }

  if (postHits === 0 && glHits === 0 && cfg.aiEnabled && (rawText.includes('?') || rawText.split(/\s+/).length >= 4)) {
    const aiReply = await askGeminiShort(rawText, chatId);
    if (aiReply) {
      await sendMessage(cfg, chatId, `🤖 <b>Gợi ý tham khảo (AI):</b>\n${escapeTgHtml(aiReply)}\n\n<i>⚠️ Chỉ mang tính giáo dục sức khỏe, không thay thế khám bác sĩ. Cấp cứu gọi 115.</i>`, {
        reply_markup: { inline_keyboard: [[{ text: '❓ Gửi câu hỏi này cho BS. Lâm', callback_data: 'menu:ask' }], backHomeRow()] },
        ...sendOpts
      });
    }
  }
}

async function saveQuestionFromTelegram(db, cfg, chatId, from, questionText, sendOpts) {
  const cleanQ = String(questionText || '').trim().slice(0, 3000);
  if (cleanQ.length < 5) {
    return sendMessage(cfg, chatId, 'Câu hỏi hơi ngắn — bạn vui lòng mô tả rõ hơn triệu chứng/thắc mắc nhé.', sendOpts);
  }
  const senderName = String((from && (from.first_name || from.username)) || 'Bạn đọc Telegram').slice(0, 100);
  const senderContact = `Telegram: ${from && from.username ? '@' + from.username + ' ' : ''}(${chatId})`.slice(0, 150);
  await db.prepare(`
    INSERT INTO questions (sender_name, sender_contact, specialty, question, status, is_public)
    VALUES (?, ?, 'Telegram', ?, 'pending', 0)
  `).run(senderName, senderContact, cleanQ);

  await sendMessage(cfg, chatId,
    '✅ Đã gửi câu hỏi tới hộp thư của <b>BS. Ngô Văn Phúc Lâm</b>.\n\nBác sĩ sẽ xem và trả lời sớm nhất. Bạn có thể bấm /start để xem thêm bài viết & công cụ hữu ích.',
    { reply_markup: { inline_keyboard: [backHomeRow()] }, ...sendOpts }
  );

  await notifyAdminNewQuestion(db, { senderName, specialty: 'Telegram', question: cleanQ }, cfg);
}

// ==================== PROACTIVE NOTIFICATIONS ====================

async function notifyAdminNewBookOrder(db, order, baseUrl, sourceLabel = 'Website', cfgOverride) {
  try {
    if (!order) return;
    const cfg = cfgOverride || await getTelegramConfig(db);
    if (!cfg.botToken || !cfg.adminChatId) return;
    const pay = getPaymentHelpers();
    const root = normalizeBaseUrl(baseUrl, cfg);
    const lines = [
      `🛎 <b>Đơn dịch sách mới vừa đặt (${escapeTgHtml(sourceLabel)})</b>`,
      `• Mã đơn: <code>${escapeTgHtml(order.order_code)}</code>`,
      `• File: ${escapeTgHtml(order.original_filename || '')} (${order.page_count || 0} trang)`,
      `• Số tiền: <b>${pay.formatVnd(order.amount_vnd)}</b>`,
      (order.customer_name || order.customer_contact)
        ? `• Khách: ${escapeTgHtml([order.customer_name, order.customer_contact].filter(Boolean).join(' · '))}`
        : ''
    ].filter(Boolean);
    await sendMessage(cfg, cfg.adminChatId, lines.join('\n'), {
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Xác nhận đã thu tiền', callback_data: `adm_paid_book:${order.order_code}` },
            { text: '📋 Quản lý đơn', url: `${root}/admin/orders` }
          ]
        ]
      }
    });
  } catch { /* never break order flow */ }
}

async function notifyAdminNewAppOrder(db, order, baseUrl, sourceLabel = 'Website', cfgOverride) {
  try {
    if (!order) return;
    const cfg = cfgOverride || await getTelegramConfig(db);
    if (!cfg.botToken || !cfg.adminChatId) return;
    const pay = getPaymentHelpers();
    const root = normalizeBaseUrl(baseUrl, cfg);
    const lines = [
      `🛎 <b>Đơn mở khóa App mới vừa đặt (${escapeTgHtml(sourceLabel)})</b>`,
      `• Mã đơn: <code>${escapeTgHtml(order.order_code)}</code>`,
      `• App: ${escapeTgHtml(order.app_title || order.app_slug || '')}`,
      `• Số tiền: <b>${pay.formatVnd(order.amount_vnd)}</b>`,
      order.customer_contact ? `• Khách: ${escapeTgHtml(order.customer_contact)}` : ''
    ].filter(Boolean);
    await sendMessage(cfg, cfg.adminChatId, lines.join('\n'), {
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Xác nhận đã thu tiền', callback_data: `adm_paid_app:${order.order_code}` },
            { text: '📋 Quản lý đơn', url: `${root}/admin/orders` }
          ]
        ]
      }
    });
  } catch { /* never break order flow */ }
}

async function notifyAdminPaymentIssue(db, payload, baseUrl) {
  try {
    const cfg = await getTelegramConfig(db);
    if (!cfg.botToken || !cfg.adminChatId) return;
    const pay = getPaymentHelpers();
    const root = normalizeBaseUrl(baseUrl, cfg);
    const reason = String((payload && payload.reason) || 'unknown');
    const amount = Number((payload && payload.amount) || 0);
    const expected = Number((payload && payload.expectedAmount) || 0);
    const code = String((payload && payload.orderCode) || '').toUpperCase();
    const content = String((payload && payload.content) || '').slice(0, 200);
    const ref = String((payload && payload.referenceCode) || '').slice(0, 80);

    const reasonText = {
      no_order_code: 'Khách chuyển tiền nhưng KHÔNG ghi mã đơn (DSxxxxxx / APxxxxxx)',
      order_not_found: 'Mã đơn trong nội dung chuyển khoản KHÔNG tồn tại',
      amount_too_low: `Khách chuyển THIẾU TIỀN (cần ${pay.formatVnd(expected)}, nhận ${pay.formatVnd(amount)})`
    }[reason] || `Chưa tự động xử lý được giao dịch (${escapeTgHtml(reason)})`;

    const lines = [
      `⚠️ <b>CẢNH BÁO: Có khách chuyển tiền nhưng đơn CHƯA tự chạy!</b>`,
      `• Nguyên nhân: ${escapeTgHtml(reasonText)}`,
      code ? `• Mã đơn: <code>${escapeTgHtml(code)}</code>` : '',
      `• Số tiền nhận: <b>${pay.formatVnd(amount)}</b>`,
      content ? `• Nội dung CK: <code>${escapeTgHtml(content)}</code>` : '',
      ref ? `• Mã tham chiếu NH: <code>${escapeTgHtml(ref)}</code>` : ''
    ].filter(Boolean);

    const row = [{ text: '📋 Mở /admin/orders', url: `${root}/admin/orders` }];
    if (reason === 'amount_too_low' && code.startsWith('DS')) {
      row.unshift({ text: '✅ Vẫn duyệt đơn sách', callback_data: `adm_paid_book:${code}` });
    } else if (reason === 'amount_too_low' && code.startsWith('AP')) {
      row.unshift({ text: '✅ Vẫn duyệt mở app', callback_data: `adm_paid_app:${code}` });
    }

    await sendMessage(cfg, cfg.adminChatId, lines.join('\n'), {
      reply_markup: { inline_keyboard: [row] }
    });
  } catch { /* never break webhook */ }
}

async function notifyBookOrderFailed(db, order, errorMessage, baseUrl) {
  try {
    if (!order) return;
    const cfg = await getTelegramConfig(db);
    if (!cfg.botToken) return;
    const root = normalizeBaseUrl(baseUrl, cfg);
    const errText = String(errorMessage || 'Lỗi xử lý trên máy tính bàn').slice(0, 400);

    if (cfg.adminChatId) {
      await sendMessage(cfg, cfg.adminChatId,
        [
          `🚨 <b>CẢNH BÁO: Đơn dịch sách đã thu tiền gặp LỖI khi thực hiện!</b>`,
          `• Mã đơn: <code>${escapeTgHtml(order.order_code)}</code>`,
          `• File: ${escapeTgHtml(order.original_filename || '')}`,
          `• Lỗi: ${escapeTgHtml(errText)}`
        ].join('\n'),
        {
          reply_markup: {
            inline_keyboard: [
              [
                { text: '↻ Cho máy bàn chạy lại', callback_data: `adm_retry_book:${order.order_code}` },
                { text: '📋 Quản lý đơn', url: `${root}/admin/orders` }
              ]
            ]
          }
        }
      );
    }

    if (order.telegram_chat_id) {
      await sendMessage(cfg, order.telegram_chat_id,
        `⚠️ Đơn dịch sách <code>${escapeTgHtml(order.order_code)}</code> đang tạm gặp sự cố kỹ thuật. Bác sĩ đã nhận được cảnh báo và sẽ xử lý lại giúp bạn sớm nhất!`
      );
    }
  } catch { /* never break worker route */ }
}

async function notifyAdminWorkerOfflineForPaidOrder(db, order, baseUrl, cfgOverride) {
  try {
    if (!order) return;
    const cfg = cfgOverride || await getTelegramConfig(db);
    if (!cfg.botToken || !cfg.adminChatId) return;
    const pay = getPaymentHelpers();
    const root = normalizeBaseUrl(baseUrl, cfg);
    await sendMessage(cfg, cfg.adminChatId,
      [
        `⚠️ <b>CẢNH BÁO: Khách ĐÃ CHUYỂN TIỀN nhưng máy tính bàn đang OFFLINE!</b>`,
        `• Mã đơn: <code>${escapeTgHtml(order.order_code)}</code>`,
        `• File: ${escapeTgHtml(order.original_filename || '')} (${order.page_count || 0} tr.)`,
        `• Số tiền: <b>${pay.formatVnd(order.amount_vnd)}</b>`,
        `👉 Hãy bật máy tính bàn & chạy <code>start-book-worker.bat</code> để đơn tự động được dịch ngay.`
      ].join('\n'),
      { reply_markup: { inline_keyboard: [[{ text: '📋 Mở /admin/orders', url: `${root}/admin/orders` }]] } }
    );
  } catch { /* ignore */ }
}

async function notifyAdminStuckBookOrder(db, order, minutesStuck, baseUrl) {
  try {
    if (!order) return;
    const cfg = await getTelegramConfig(db);
    if (!cfg.botToken || !cfg.adminChatId) return;
    const root = normalizeBaseUrl(baseUrl, cfg);
    await sendMessage(cfg, cfg.adminChatId,
      [
        `⏰ <b>CẢNH BÁO: Đơn đã thanh toán bị TREO ~${Math.round(minutesStuck)} phút!</b>`,
        `• Mã đơn: <code>${escapeTgHtml(order.order_code)}</code>`,
        `• File: ${escapeTgHtml(order.original_filename || '')}`,
        `• Trạng thái hiện tại: <b>${escapeTgHtml(order.status)}</b> (${order.progress_pct || 0}%)`,
        order.progress_stage ? `• Bước: ${escapeTgHtml(order.progress_stage)}` : ''
      ].filter(Boolean).join('\n'),
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '↻ Cho máy bàn chạy lại', callback_data: `adm_retry_book:${order.order_code}` },
              { text: '📋 Quản lý đơn', url: `${root}/admin/orders` }
            ]
          ]
        }
      }
    );
  } catch { /* ignore */ }
}

async function checkStuckPaidOrders(db, baseUrl = '') {
  try {
    const cfg = await getTelegramConfig(db);
    if (!cfg.botToken || !cfg.adminChatId) return 0;
    const rows = await db.prepare(`
      SELECT * FROM book_translation_orders
      WHERE status IN ('paid_queued', 'downloading', 'translating')
      ORDER BY id ASC LIMIT 50
    `).all();
    const now = Date.now();
    let alerted = 0;
    for (const o of rows || []) {
      const refTimeStr = o.status === 'paid_queued' ? (o.paid_at || o.updated_at || o.created_at) : (o.updated_at || o.started_at || o.created_at);
      if (!refTimeStr) continue;
      const iso = String(refTimeStr).includes('T') ? String(refTimeStr) : String(refTimeStr).replace(' ', 'T') + 'Z';
      const ts = Date.parse(iso);
      if (!Number.isFinite(ts)) continue;
      const minutes = (now - ts) / 60000;
      const threshold = o.status === 'paid_queued' ? 15 : 45;
      if (minutes >= threshold) {
        const key = `${o.order_code}:${o.status}`;
        if (!alertedStuckOrders.has(key)) {
          alertedStuckOrders.add(key);
          await notifyAdminStuckBookOrder(db, o, minutes, baseUrl);
          alerted += 1;
        }
      }
    }
    return alerted;
  } catch {
    return 0;
  }
}

async function notifyBookOrderPaid(db, order, baseUrl) {
  try {
    if (!order) return;
    const cfg = await getTelegramConfig(db);
    if (!cfg.botToken) return;
    const pay = getPaymentHelpers();
    const workerOnline = await getWorkerOnlineState(db);
    if (order.telegram_chat_id) {
      await sendMessage(cfg, order.telegram_chat_id,
        `✅ <b>Đã nhận thanh toán đơn ${escapeTgHtml(order.order_code)}</b> (${pay.formatVnd(order.amount_vnd)})!\n${workerOnline ? 'Máy tính bàn đang nhận sách và tiến hành dịch — bot sẽ gửi file PDF tiếng Việt lại ngay khi hoàn tất.' : 'Đơn đã được xếp vào hàng đợi an toàn và sẽ tự chạy ngay khi máy tính bàn trực tuyến.'}`
      );
    }
    if (cfg.adminChatId) {
      if (!workerOnline) {
        await notifyAdminWorkerOfflineForPaidOrder(db, order, baseUrl, cfg);
      } else {
        await sendMessage(cfg, cfg.adminChatId,
          `💰 <b>Đơn dịch sách mới đã thanh toán</b>\n• Mã: <code>${escapeTgHtml(order.order_code)}</code>\n• File: ${escapeTgHtml(order.original_filename)} (${order.page_count} tr.)\n• Tiền: <b>${pay.formatVnd(order.amount_vnd)}</b>\n• Máy dịch bàn: 🟢 Đang trực tuyến`
        );
      }
    }
  } catch { /* never break payment flow */ }
}

async function notifyBookOrderCompleted(db, order, baseUrl) {
  try {
    if (!order) return;
    const cfg = await getTelegramConfig(db);
    if (!cfg.botToken) return;
    const root = normalizeBaseUrl(baseUrl, cfg);
    const dlUrl = `${root}/api/dich-sach/orders/${encodeURIComponent(order.order_code)}/download?token=${encodeURIComponent(order.access_token)}`;

    if (order.telegram_chat_id) {
      const caption = `🎉 <b>Sách của bạn đã dịch xong!</b>\nMã đơn: <code>${escapeTgHtml(order.order_code)}</code>\nFile: ${escapeTgHtml(order.result_filename || order.original_filename)}\n\n⬇ Link tải dự phòng: <a href="${dlUrl}">Tải về</a>`;
      let sentDoc = false;
      if (order.result_path && fs.existsSync(order.result_path)) {
        const size = fs.statSync(order.result_path).size;
        if (size > 0 && size <= MAX_TG_UPLOAD_BYTES) {
          const buf = fs.readFileSync(order.result_path);
          const r = await sendDocumentBuffer(cfg, order.telegram_chat_id, buf, order.result_filename || 'sach-da-dich.pdf', caption);
          sentDoc = Boolean(r && r.ok);
        }
      }
      if (!sentDoc) {
        await sendMessage(cfg, order.telegram_chat_id, caption);
      }
    }

    if (cfg.adminChatId) {
      await sendMessage(cfg, cfg.adminChatId, `✅ Đơn dịch sách <code>${escapeTgHtml(order.order_code)}</code> đã hoàn tất & gửi trả khách.`);
    }
  } catch { /* never break worker complete flow */ }
}

async function notifyAppOrderPaid(db, order, baseUrl) {
  try {
    if (!order) return;
    const cfg = await getTelegramConfig(db);
    if (!cfg.botToken) return;
    const pay = getPaymentHelpers();
    const app = getAppBySlug(order.app_slug);
    const root = normalizeBaseUrl(baseUrl, cfg);
    const appUrl = app ? getAppPublicUrl(app, root) : `${root}/tu-hoc`;

    if (order.telegram_chat_id) {
      await sendMessage(cfg, order.telegram_chat_id,
        `🎉 <b>Mở khóa thành công: ${escapeTgHtml(order.app_title)}</b>\n• Mã mở khóa của bạn: <code>${escapeTgHtml(order.unlock_key)}</code>\n\n👉 Mở app → bấm <b>"🔑 Nhập mã"</b> → dán mã trên để mở toàn bộ nội dung (dùng lại được trên nhiều thiết bị).`,
        { reply_markup: { inline_keyboard: [[{ text: '🚀 Mở app ngay', url: appUrl }]] } }
      );
    }
    if (cfg.adminChatId) {
      await sendMessage(cfg, cfg.adminChatId,
        `🔓 <b>Đơn mở khóa App đã thanh toán</b>\n• Mã: <code>${escapeTgHtml(order.unlock_key)}</code>\n• App: ${escapeTgHtml(order.app_title)}\n• Tiền: <b>${pay.formatVnd(order.amount_vnd)}</b>`
      );
    }
  } catch { /* never break payment flow */ }
}

async function notifyAdminNewQuestion(db, { senderName, specialty, question }, cfgOverride) {
  try {
    const cfg = cfgOverride || await getTelegramConfig(db);
    if (!cfg.botToken || !cfg.adminChatId) return;
    const shortQ = String(question || '').slice(0, 500);
    await sendMessage(cfg, cfg.adminChatId,
      `📩 <b>Câu hỏi bạn đọc mới (${escapeTgHtml(specialty || 'Web')})</b>\n• Người gửi: <b>${escapeTgHtml(senderName || 'Ẩn danh')}</b>\n• Nội dung: ${escapeTgHtml(shortQ)}`
    );
  } catch { /* ignore */ }
}

module.exports = {
  getTelegramConfig,
  escapeTgHtml,
  tgCall,
  sendMessage,
  sendPhoto,
  sendDocumentBuffer,
  registerWebhookAndCommands,
  handleUpdate,
  notifyAdminNewBookOrder,
  notifyAdminNewAppOrder,
  notifyAdminPaymentIssue,
  notifyBookOrderFailed,
  notifyAdminWorkerOfflineForPaidOrder,
  notifyAdminStuckBookOrder,
  checkStuckPaidOrders,
  notifyBookOrderPaid,
  notifyBookOrderCompleted,
  notifyAppOrderPaid,
  notifyAdminNewQuestion,
  BOT_COMMANDS
};
