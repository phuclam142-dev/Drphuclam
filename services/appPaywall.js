'use strict';
const fs = require('fs');
const path = require('path');
const { resolveAppFromRequestPath, getEffectivePriceVnd } = require('./appCatalog');
const { getPaymentConfig, getUnlockedSlugsFromReq, formatVnd } = require('./paymentService');
const { ASSETS_BASE } = require('./assetProxy');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const FILTERED_CACHE = new Map();
const FILTERED_CACHE_TTL_MS = 10 * 60 * 1000;

function cacheGet(key) {
  const hit = FILTERED_CACHE.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    FILTERED_CACHE.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(key, value) {
  if (FILTERED_CACHE.size > 120) {
    const firstKey = FILTERED_CACHE.keys().next().value;
    if (firstKey) FILTERED_CACHE.delete(firstKey);
  }
  FILTERED_CACHE.set(key, { value, expiresAt: Date.now() + FILTERED_CACHE_TTL_MS });
}

async function readLocalOrRemoteText(publicRelPath) {
  const cleanRel = String(publicRelPath || '').replace(/^\/+/, '');
  const localPath = path.resolve(PUBLIC_DIR, cleanRel);
  const publicPrefix = path.resolve(PUBLIC_DIR) + path.sep;
  if (localPath.startsWith(publicPrefix) && fs.existsSync(localPath)) {
    return { text: fs.readFileSync(localPath, 'utf8'), found: true, source: 'local' };
  }
  try {
    const url = `${ASSETS_BASE}/${cleanRel}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) return { text: '', found: false, source: 'remote' };
    return { text: await r.text(), found: true, source: 'remote' };
  } catch {
    return { text: '', found: false, source: 'remote' };
  }
}

function filterEcgDataJson(rawText, app, priceVnd) {
  const data = JSON.parse(rawText);
  const freeN = app.freeChapters || 3;
  const priceText = formatVnd(priceVnd);
  const lockMsg = `Bạn đang dùng thử miễn phí ${freeN} bài đầu. Mở khóa trọn bộ chỉ với ${priceText} để học toàn bộ giáo trình, 150 ca ECG Hampton và ngân hàng ca lâm sàng Baltazar.`;

  if (Array.isArray(data.chapters)) {
    data.chapters = data.chapters.map((ch, idx) => {
      if (idx < freeN) return ch;
      return {
        ...ch,
        _locked: true,
        summary: `🔒 Nội dung khóa — Mở khóa trọn bộ với ${priceText}`,
        mechanism: lockMsg,
        mechanismSteps: [],
        bedsideCorrelation: '',
        commonMistakes: [],
        treatmentPrognosis: '',
        ecgFindings: [],
        keyThresholds: [],
        bookFigures: [],
        detailedSections: [
          { heading: '🔒 Nội dung cần mở khóa', content: lockMsg, clinicalPearl: '' },
          { heading: 'Miễn phí 3 bài đầu', content: 'Bạn có thể đọc và thực hành đầy đủ 3 bài đầu tiên trước khi quyết định mở khóa.', clinicalPearl: '' },
          { heading: `Giá mở khóa trọn bộ: ${priceText}`, content: 'Thanh toán qua mã VietQR ngay trong ứng dụng, mở khóa tự động sau vài giây.', clinicalPearl: '' },
          { heading: 'Dùng lại trên nhiều thiết bị', content: 'Sau khi thanh toán bạn sẽ nhận một mã mở khóa để dùng lại trên điện thoại, máy tính bảng và máy tính.', clinicalPearl: '' }
        ]
      };
    });
  }

  if (Array.isArray(data.chapterExercises)) {
    data.chapterExercises = data.chapterExercises.filter((ex, idx) => {
      const chNum = Number(ex && (ex.chapterNumber || ex.chapter || ex.ch));
      if (Number.isFinite(chNum) && chNum > 0) return chNum <= freeN;
      return idx < freeN;
    });
  }

  if (Array.isArray(data.hampton150)) {
    data.hampton150 = data.hampton150.map((item, idx) => {
      if (idx < freeN) return item;
      return {
        id: item.id,
        difficulty: item.difficulty,
        category: item.category,
        ecgSrc: '',
        cxrSrc: '',
        promptVi: `🔒 Ca ECG #${idx + 1} đã khóa — Mở khóa trọn bộ 150 ca với ${priceText}.`,
        ecgShowsVi: '',
        clinicalInterpretationVi: lockMsg,
        whatToDoVi: '',
        summaryVi: `🔒 Mở khóa với ${priceText}`,
        summaryEn: 'Locked',
        options: [`Mở khóa trọn bộ (${priceText})`],
        correctIndex: 0,
        _locked: true
      };
    });
  }

  if (Array.isArray(data.quizBank)) {
    data.quizBank = data.quizBank.map((item, idx) => {
      if (idx < freeN) return item;
      return {
        id: item.id,
        chapterNumber: item.chapterNumber,
        partId: item.partId,
        category: item.category,
        stem: `🔒 Ca lâm sàng #${idx + 1} đã khóa — Mở khóa trọn bộ với ${priceText}.`,
        bedsideClue: '',
        bookFigureSrc: '',
        bookFigureRef: '',
        waveformPresetId: '',
        options: [`Mở khóa trọn bộ (${priceText})`],
        correctIndex: 0,
        explanation: lockMsg,
        baltazarPearl: '',
        _locked: true
      };
    });
  }

  return JSON.stringify(data);
}

function filterFitzpatrickLessonsJson(rawText, app, priceVnd) {
  const data = JSON.parse(rawText);
  const freeN = app.freeChapters || 3;
  const priceText = formatVnd(priceVnd);
  if (Array.isArray(data)) {
    return JSON.stringify(data.map((ch, idx) => {
      if (idx < freeN) return ch;
      const keep = { _locked: true, lockedMessage: `Miễn phí ${freeN} chương đầu · Mở khóa trọn bộ với ${priceText}` };
      for (const k of ['id', 'ch', 'num', 'number', 'part', 'partTitle', 'title', 'en', 'vi', 'pages', 'slug']) {
        if (ch && ch[k] !== undefined) keep[k] = ch[k];
      }
      return keep;
    }));
  }
  return rawText;
}

function extractAssignedJson(rawJs, varName) {
  const re = new RegExp(`(window\\.${varName}\\s*=\\s*)`);
  const m = re.exec(rawJs);
  if (!m) return null;
  const start = m.index + m[0].length;
  let end = rawJs.lastIndexOf(';');
  if (end <= start) end = rawJs.length;
  const jsonPart = rawJs.slice(start, end).trim();
  try {
    return { prefix: rawJs.slice(0, start), data: JSON.parse(jsonPart), suffix: rawJs.slice(end) };
  } catch {
    return null;
  }
}

function getItemChapterNumber(item) {
  if (!item || typeof item !== 'object') return NaN;
  for (const k of ['chapter', 'chapterNumber', 'chapterNum', 'ch', 'chNum', 'unit']) {
    const v = item[k];
    if (v === undefined || v === null || v === '') continue;
    const n = parseInt(String(v).replace(/[^\d]/g, ''), 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return NaN;
}

function filterBookJsFile(fileName, rawJs, app, priceVnd) {
  const freeN = app.freeChapters || 3;
  const priceText = formatVnd(priceVnd);

  if (fileName === 'book_content.js') {
    const parsed = extractAssignedJson(rawJs, 'BOOK_CHAPTERS');
    if (!parsed || !Array.isArray(parsed.data)) return rawJs;
    const filtered = parsed.data.map((ch, idx) => {
      if (idx < freeN) return ch;
      return {
        ...ch,
        _locked: true,
        meta: `🔒 Đã khóa — Mở khóa trọn bộ với ${priceText}`,
        sections: [{
          id: `locked_ch_${idx + 1}`,
          code: '🔒',
          title: 'Nội dung cần mở khóa',
          blocks: [{
            type: 'callout',
            text: `Bạn đang dùng thử miễn phí ${freeN} chương đầu. Mở khóa trọn bộ chỉ với ${priceText} để đọc toàn bộ sách, slide, MCQ, Spot Test và Flashcards.`
          }]
        }]
      };
    });
    return parsed.prefix + JSON.stringify(filtered) + parsed.suffix;
  }

  const mapVar = {
    'slides_data.js': 'SLIDES_DATA',
    'mcq_data.js': 'MCQ_DATA',
    'image_quiz_data.js': 'IMAGE_QUIZ_DATA',
    'essay_data.js': 'ESSAY_DATA',
    'simulator_data.js': 'SIM_CASES'
  };
  const varName = mapVar[fileName];
  if (!varName) return rawJs;
  const parsed = extractAssignedJson(rawJs, varName);
  if (!parsed || !Array.isArray(parsed.data)) return rawJs;
  const filtered = parsed.data.filter((item, idx) => {
    const chNum = getItemChapterNumber(item);
    if (Number.isFinite(chNum)) return chNum <= freeN;
    return idx < Math.min(freeN * 2, 6);
  });
  return parsed.prefix + JSON.stringify(filtered) + parsed.suffix;
}

function injectPaywallGate(html, config) {
  const safeJson = JSON.stringify(config).replace(/</g, '\\u003c');
  const snippet = `\n<script>window.__BSL_PAYWALL__=${safeJson};</script>\n<script src="/js/app-paywall-gate.js?v=1"></script>\n`;
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, snippet + '</body>');
  }
  return html + snippet;
}

function createAppPaywallMiddleware(db, sessionMiddleware) {
  return function appPaywallMiddleware(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const resolved = resolveAppFromRequestPath(req.path);
    if (!resolved || !resolved.app) return next();

    const { app, subPath, isExactHtml } = resolved;
    const isHtmlEntry = isExactHtml || subPath === '/' || subPath === '/index.html';
    const isGatedDataCandidate = (
      (app.gateType === 'chapter-files' && /^\/(lessons|figs|imgp|text)\/c(\d+)\.(json|txt)$/i.test(subPath)) ||
      (app.gateType === 'fitzpatrick-json' && /^\/data\/lessons\.json$/i.test(subPath)) ||
      (app.gateType === 'book-js' && /^\/data\/(book_content|slides_data|mcq_data|image_quiz_data|essay_data|simulator_data)\.js$/i.test(subPath)) ||
      (app.gateType === 'ecg-json' && /^\/data\/ecg-data\.json$/i.test(subPath)) ||
      (app.gateType === 'gia-lap-cases' && /^\/cases\/ca-(\d+)\.json$/i.test(subPath))
    );

    if (!isHtmlEntry && !isGatedDataCandidate) return next();

    sessionMiddleware(req, res, async (sessErr) => {
      if (sessErr) return next(sessErr);
      try {
        const payCfg = await getPaymentConfig(db);
        const settingsObj = {
          app_price_standard: String(payCfg.appPriceStandard),
          app_price_textbook: String(payCfg.appPriceTextbook)
        };
        const priceVnd = getEffectivePriceVnd(app, settingsObj);
        const isAdmin = Boolean(req.session && req.session.user);
        const unlockedSlugs = getUnlockedSlugsFromReq(req);
        const unlocked = !payCfg.paywallEnabled || isAdmin || unlockedSlugs.has(app.slug) || unlockedSlugs.has('all-apps');

        if (isHtmlEntry) {
          const relPath = isExactHtml ? '/apps/acls-trainer.html' : `/apps/tu-hoc/${app.folder}/index.html`;
          const loaded = await readLocalOrRemoteText(relPath);
          if (!loaded.found) return next();
          const injected = injectPaywallGate(loaded.text, {
            slug: app.slug,
            title: app.title,
            tier: app.tier,
            priceVnd,
            priceFormatted: formatVnd(priceVnd),
            freeChapters: app.freeChapters || 3,
            gateType: app.gateType,
            unlocked,
            isAdmin,
            paywallEnabled: payCfg.paywallEnabled
          });
          res.setHeader('Cache-Control', 'private, no-store');
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          if (req.method === 'HEAD') return res.end();
          return res.send(injected);
        }

        // Gated data endpoints
        res.setHeader('Cache-Control', 'private, no-store');
        if (unlocked) return next();

        if (app.gateType === 'chapter-files') {
          const m = subPath.match(/^\/(lessons|figs|imgp|text)\/c(\d+)\.(json|txt)$/i);
          if (m && Number(m[2]) > (app.freeChapters || 3)) {
            const payload = {
              _locked: true,
              slug: app.slug,
              chapter: Number(m[2]),
              priceVnd,
              message: `Bạn đang dùng thử miễn phí ${app.freeChapters} chương đầu. Mở khóa trọn bộ ${app.title} chỉ với ${formatVnd(priceVnd)}.`
            };
            if (m[3].toLowerCase() === 'txt') {
              return res.status(402).type('text/plain; charset=utf-8').send(`🔒 ${payload.message}`);
            }
            return res.status(402).json(payload);
          }
          return next();
        }

        if (app.gateType === 'gia-lap-cases') {
          const m = subPath.match(/^\/cases\/ca-(\d+)\.json$/i);
          if (m && Number(m[1]) > (app.freeChapters || 3)) {
            return res.status(402).json({
              _locked: true,
              slug: app.slug,
              caseNumber: Number(m[1]),
              priceVnd,
              message: `Miễn phí ${app.freeChapters} ca đầu. Mở khóa trọn bộ chỉ với ${formatVnd(priceVnd)}.`
            });
          }
          return next();
        }

        const relDataPath = `/apps/tu-hoc/${app.folder}${subPath}`;
        const cacheKey = `${app.slug}:${subPath}:${priceVnd}`;
        let filteredText = cacheGet(cacheKey);

        if (!filteredText) {
          const loaded = await readLocalOrRemoteText(relDataPath);
          if (!loaded.found) return next();
          if (app.gateType === 'ecg-json') {
            filteredText = filterEcgDataJson(loaded.text, app, priceVnd);
          } else if (app.gateType === 'fitzpatrick-json') {
            filteredText = filterFitzpatrickLessonsJson(loaded.text, app, priceVnd);
          } else if (app.gateType === 'book-js') {
            filteredText = filterBookJsFile(path.basename(subPath), loaded.text, app, priceVnd);
          } else {
            return next();
          }
          cacheSet(cacheKey, filteredText);
        }

        if (subPath.toLowerCase().endsWith('.js')) {
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        } else {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
        }
        if (req.method === 'HEAD') return res.end();
        return res.send(filteredText);
      } catch (err) {
        console.warn('[paywall] Error filtering', req.path, err.message);
        return next();
      }
    });
  };
}

module.exports = {
  createAppPaywallMiddleware,
  filterEcgDataJson,
  filterBookJsFile,
  filterFitzpatrickLessonsJson,
  injectPaywallGate
};
