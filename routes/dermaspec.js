// Proxy Gemini Vision & Học cùng Gemini cho DermaSpec VN (/apps/dermaspec/index.html)
// Khóa API nằm ở biến môi trường GEMINI_API_KEY (hoặc khóa cá nhân do người dùng gửi qua header x-gemini-api-key).
// Xử lý hoàn toàn trên RAM, không lưu ảnh sang thương hay dữ liệu lâm sàng xuống đĩa.
const express = require('express');
const { createRateLimiter, checkSameOriginApi, createDailyQuota } = require('../middleware/security');
const { getDb } = require('../db/database');

const router = express.Router();
const limiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 35,
  message: 'Bạn gửi yêu cầu phân tích quá nhanh, vui lòng thử lại sau ít phút.'
});
const feedbackLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 20,
  message: 'Bạn gửi phản hồi học hỏi quá nhanh, thử lại sau ít phút.'
});

// Bộ nhớ dự phòng trên RAM khi chạy test cô lập chưa gọi initDb()
const memoryFeedback = [];
let memoryFeedbackSeq = 1;

function sanitizeArr(val, maxItems = 15, maxLen = 120) {
  if (!Array.isArray(val)) return [];
  return val
    .map(x => String(x || '').trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function sanitizeVector(val) {
  if (!Array.isArray(val) || val.length !== 9) return null;
  const nums = val.map(v => Number(v));
  if (nums.some(n => !Number.isFinite(n) || n < 0 || n > 100)) return null;
  return nums.map(n => Math.round(n * 10) / 10);
}

function safeParseJson(str, fallback) {
  try { return JSON.parse(str); } catch { return fallback; }
}

function rowToFeedbackItem(r) {
  return {
    id: r.id,
    specialty: r.specialty || 'da-lieu',
    confirmedDiseaseId: r.confirmed_disease_id || '',
    confirmedDiseaseName: r.confirmed_disease_name || '',
    confirmationBasis: r.confirmation_basis || '',
    appTopId: r.app_top_id || '',
    appTopName: r.app_top_name || '',
    aiTopId: r.ai_top_id || '',
    aiTopName: r.ai_top_name || '',
    bodySites: safeParseJson(r.body_sites_json, []),
    primaryLesions: safeParseJson(r.primary_lesions_json, []),
    secondaryLesions: safeParseJson(r.secondary_lesions_json, []),
    symptoms: safeParseJson(r.symptoms_json, []),
    distributionPatterns: safeParseJson(r.distribution_json, []),
    pixelVector: safeParseJson(r.pixel_vector_json, null),
    clinicalPearl: r.clinical_pearl || '',
    createdAt: r.created_at || ''
  };
}

async function saveFeedbackRow(entry) {
  try {
    const db = getDb();
    if (db) {
      await db.prepare(`
        INSERT INTO dermaspec_feedback (
          specialty, confirmed_disease_id, confirmed_disease_name, confirmation_basis,
          app_top_id, app_top_name, ai_top_id, ai_top_name,
          body_sites_json, primary_lesions_json, secondary_lesions_json,
          symptoms_json, distribution_json, pixel_vector_json, clinical_pearl
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        entry.specialty,
        entry.confirmedDiseaseId,
        entry.confirmedDiseaseName,
        entry.confirmationBasis,
        entry.appTopId,
        entry.appTopName,
        entry.aiTopId,
        entry.aiTopName,
        JSON.stringify(entry.bodySites),
        JSON.stringify(entry.primaryLesions),
        JSON.stringify(entry.secondaryLesions),
        JSON.stringify(entry.symptoms),
        JSON.stringify(entry.distributionPatterns),
        JSON.stringify(entry.pixelVector),
        entry.clinicalPearl
      );
      const row = await db.prepare('SELECT id FROM dermaspec_feedback ORDER BY id DESC LIMIT 1').get();
      return row ? row.id : null;
    }
  } catch {
    // Fallback RAM bên dưới
  }
  const id = memoryFeedbackSeq++;
  memoryFeedback.unshift({
    id,
    specialty: entry.specialty,
    confirmed_disease_id: entry.confirmedDiseaseId,
    confirmed_disease_name: entry.confirmedDiseaseName,
    confirmation_basis: entry.confirmationBasis,
    app_top_id: entry.appTopId,
    app_top_name: entry.appTopName,
    ai_top_id: entry.aiTopId,
    ai_top_name: entry.aiTopName,
    body_sites_json: JSON.stringify(entry.bodySites),
    primary_lesions_json: JSON.stringify(entry.primaryLesions),
    secondary_lesions_json: JSON.stringify(entry.secondaryLesions),
    symptoms_json: JSON.stringify(entry.symptoms),
    distribution_json: JSON.stringify(entry.distributionPatterns),
    pixel_vector_json: JSON.stringify(entry.pixelVector),
    clinical_pearl: entry.clinicalPearl,
    created_at: new Date().toISOString()
  });
  if (memoryFeedback.length > 150) memoryFeedback.length = 150;
  return id;
}

async function loadFeedbackRows(limit = 80) {
  try {
    const db = getDb();
    if (db) {
      const rows = await db.prepare('SELECT * FROM dermaspec_feedback ORDER BY id DESC LIMIT ?').all(limit);
      return (rows || []).map(rowToFeedbackItem);
    }
  } catch {
    // Fallback RAM bên dưới
  }
  return memoryFeedback.slice(0, limit).map(rowToFeedbackItem);
}

function computeFeedbackStats(cases) {
  const totalCases = cases.length;
  let appMeasured = 0;
  let appMatchCount = 0;
  let aiMeasured = 0;
  let aiMatchCount = 0;
  for (const c of cases) {
    const confKey = (c.confirmedDiseaseId || c.confirmedDiseaseName || '').toLowerCase();
    if (c.appTopId || c.appTopName) {
      appMeasured++;
      if ((c.appTopId && c.confirmedDiseaseId && c.appTopId === c.confirmedDiseaseId) ||
          (c.appTopName && c.confirmedDiseaseName && c.appTopName.toLowerCase() === confKey)) {
        appMatchCount++;
      }
    }
    if (c.aiTopId || c.aiTopName) {
      aiMeasured++;
      if ((c.aiTopId && c.confirmedDiseaseId && c.aiTopId === c.confirmedDiseaseId) ||
          (c.aiTopName && c.confirmedDiseaseName && c.aiTopName.toLowerCase() === confKey)) {
        aiMatchCount++;
      }
    }
  }
  return {
    totalCases,
    appMatchCount,
    aiMatchCount,
    appAccuracyPct: appMeasured ? Math.round((appMatchCount / appMeasured) * 100) : 0,
    aiAccuracyPct: aiMeasured ? Math.round((aiMatchCount / aiMeasured) * 100) : 0
  };
}

async function getCalibrationHints(specialty, bodySites = [], primaryLesions = []) {
  const all = await loadFeedbackRows(80);
  const sameSpec = all.filter(c => c.specialty === specialty);
  if (!sameSpec.length) return '';
  const siteSet = new Set((bodySites || []).map(s => String(s).toLowerCase()));
  const primSet = new Set((primaryLesions || []).map(s => String(s).toLowerCase()));
  const scored = sameSpec.map(c => {
    let sc = 0;
    if (c.bodySites.some(s => siteSet.has(String(s).toLowerCase()))) sc += 3;
    if (c.primaryLesions.some(s => primSet.has(String(s).toLowerCase()))) sc += 3;
    if (c.aiTopId && c.confirmedDiseaseId && c.aiTopId !== c.confirmedDiseaseId) sc += 2;
    if (c.clinicalPearl) sc += 1;
    return { c, sc };
  }).sort((a, b) => b.sc - a.sc).slice(0, 4);

  const cleanOneLine = s => String(s || '').replace(/[\r\n\t]+/g, ' ').trim();
  const lines = scored.map(({ c }) => {
    const confName = cleanOneLine(c.confirmedDiseaseName);
    const aiName = cleanOneLine(c.aiTopName);
    const pearl = cleanOneLine(c.clinicalPearl);
    const misNote = aiName && aiName !== confName
      ? ` (AI từng đoán nhầm "${aiName}")`
      : '';
    const siteTxt = c.bodySites.length ? ` tại [${c.bodySites.map(cleanOneLine).join(', ')}]` : '';
    const primTxt = c.primaryLesions.length ? `, sang thương [${c.primaryLesions.map(cleanOneLine).join(', ')}]` : '';
    const pearlTxt = pearl ? ` — Lưu ý: ${pearl}` : '';
    return `  • Chẩn đoán xác nhận: "${confName}"${c.confirmedDiseaseId ? ` (${cleanOneLine(c.confirmedDiseaseId)})` : ''}${siteTxt}${primTxt}${misNote}${pearlTxt}`;
  });
  return `KINH NGHIỆM LÂM SÀNG ĐÃ ĐƯỢC BÁC SĨ XÁC NHẬN TRÊN HỆ THỐNG (tham khảo để tránh lặp lại nhầm lẫn cũ):\n${lines.join('\n')}`;
}

const MODEL_RE = /^[a-z0-9.\-]+$/i;
const DEFAULT_MODEL = 'gemini-2.5-flash';
const FALLBACK_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];
const DAILY_LIMIT = Math.max(1, Number(process.env.DERMASPEC_DAILY_LIMIT) || 30);
const GLOBAL_DAILY_LIMIT = Math.max(DAILY_LIMIT, Number(process.env.DERMASPEC_GLOBAL_DAILY_LIMIT) || 300);

const SKIN_IDS = [
  'vay-nen-mang', 'viem-da-co-dia', 'nam-da-than', 'zona-than-kinh', 'me-day',
  'ung-thu-bieu-mo-te-bao-day', 'viem-da-tiep-xuc-di-ung', 'viem-da-tiet-ba',
  'trung-ca-thong-thuong', 'choc-lay', 'bach-bien', 'hong-ban-da-dang', 'lang-ben',
  'benh-ghe', 'viem-da-kien-ba-khoang', 'vay-phan-hong-gibert', 'herpes-simplex',
  'viem-nang-long', 'hat-com-thong-thuong', 'day-sung-tiet-ba', 'cham-to-dia',
  'viem-quanh-mong', 'nam-ban-tay-nam-mong', 'giang-mai-thoi-ky-1', 'giang-mai-thoi-ky-2',
  'sui-mao-ga-hpv', 'benh-lau-gonorrhea', 'ha-cam-mem-chancroid', 'u-mem-lay-molluscum',
  'ran-mu-pediculosis-pubis', 'benh-kawasaki', 'gian-mao-mach-telangiectasia',
  'nhiem-bac-da-argyria', 'choc-loet-ecthyma', 'ap-xe-da-mrsa',
  'hoi-chung-soc-nhiem-doc-tss', 'day-sung-ro-long-ban-chan',
  'nam-long-nach-trichomycosis', 'viem-quang-lon-erysipeloid',
  'ban-xuat-huyet-nao-mo-cau', 'benh-than-the-da', 'benh-whitmore-the-da',
  'loet-nhiet-doi-tropical-ulcer', 'loet-buruli', 'loan-san-thuong-bi-dang-mun-coc',
  'au-trung-giun-luon-di-chuyen', 'phu-chan-voi-giun-chi', 'benh-gioi-da-myiasis',
  'bo-chet-cat-tungiasis', 'giang-mai-bam-sinh', 'nhiem-chlamydia-sinh-duc',
  'benh-hach-xoai-lgv', 'u-hat-ben-donovanosis', 'herpes-sinh-duc',
  'viem-am-dao-do-vi-khuan', 'bot-becker-naevus', 'tang-sac-to-quanh-mat',
  'bach-tang-cuc-bo-piebaldism', 'trung-ca-mach-luon-conglobata', 'ro-nang-long-cung-cut',
  'chung-nho-toc-trichotillomania', 'mong-vuot-chim-onychogryphosis',
  'soc-sac-to-mong-melanonychia', 'u-nhay-niem-mac-mieng', 'viem-quy-dau-balanitis',
  'chuoi-hat-ngoc-duong-vat', 'u-so-than-kinh-nf1', 'hoi-chung-peutz-jeghers',
  'cuoc-tay-chan-chilblains', 'u-vang-xanthoma', 'ban-vang-mi-mat-xanthelasma',
  'lang-dong-canxi-da', 'bot-tuyen-ba-naevus-sebaceus', 'bot-cham-naevus-spilus',
  'u-mach-sung-hoa-angiokeratoma', 'u-hat-vang-tre-em-jxg'
];

const HAIR_IDS = [
  'rung-toc-noi-tiet-aga', 'rung-toc-tung-mang', 'rung-toc-telogen',
  'nam-da-dau-tinea-capitis', 'viem-da-tiet-ba-da-dau', 'vay-nen-da-dau',
  'viem-nang-long-da-dau', 'lichen-phang-nang-long-lpp',
  'lupus-ban-do-dang-dia-da-dau', 'nho-toc-va-rung-toc-keo-cang'
];

const NAIL_IDS = [
  'nam-mong-onychomycosis', 'vay-nen-mong', 'viem-quanh-mong-cap',
  'viem-quanh-mong-man', 'hoi-chung-mong-xanh', 'soc-den-doc-mong-u-hac-to',
  'tu-mau-duoi-mong', 'mong-choc-thit', 'lichen-phang-mong',
  'ly-mong-onycholysis', 'ranh-ngang-beau-onychomadesis', 'mong-thia-va-mong-gion'
];

// Bộ đếm hạn mức theo ngày trên từng IP & tổng toàn server (reset mỗi ngày UTC+7, dùng req.ip chuẩn Express)
const dailyQuota = createDailyQuota({ perIpLimit: DAILY_LIMIT, globalLimit: GLOBAL_DAILY_LIMIT });
function getRemainingQuota(req) {
  return dailyQuota.getRemaining(req).remaining;
}
function consumeQuota(req) {
  return dailyQuota.consume(req).remaining;
}

function setNoCacheHeaders(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
}

function checkSameOrigin(req, res) {
  return checkSameOriginApi(req, res);
}

async function checkMaintenanceMode(req, res) {
  try {
    const db = getDb();
    if (!db) return true;
    const row = await db.prepare('SELECT value FROM settings WHERE key = ?').get('site_maintenance_mode');
    if (row && row.value === '1' && !(req.session && req.session.user)) {
      res.status(503).json({ error: 'Website đang tạm bảo trì.' });
      return false;
    }
  } catch {
    // Bỏ qua nếu chạy test cô lập chưa initDb()
  }
  return true;
}

function parseDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  return { mime_type: mimeType, data: match[2] };
}

function extractImages(rawImages) {
  const list = Array.isArray(rawImages) ? rawImages.slice(0, 4) : [];
  const imageParts = [];
  const roiLines = [];
  list.forEach((item, idx) => {
    const parsed = parseDataUrl(item && item.dataUrl);
    if (!parsed) return;
    imageParts.push({ inline_data: parsed });
    const r = item && item.lesionRoi;
    if (r && typeof r.width === 'number' && typeof r.height === 'number' && r.width >= 0.04 && r.height >= 0.04) {
      const pct = v => `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
      roiLines.push(
        `Ảnh #${idx + 1} có vùng khoanh sang thương (ROI): từ (${pct(r.x)}, ${pct(r.y)}), rộng ${pct(r.width)}, cao ${pct(r.height)} — ưu tiên đọc hình thái trong vùng này.`
      );
    }
  });
  return { imageParts, roiLines };
}

function resolveGeminiAuth(req, res) {
  const userKey = String(req.get('x-gemini-api-key') || '').trim();
  if (userKey) return { apiKey: userKey, isUserKey: true };
  const serverKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!serverKey) {
    res.status(503).json({
      error: 'Máy chủ chưa cài GEMINI_API_KEY. Bạn có thể nhập Khóa Gemini cá nhân ở nút 🔑 Khóa AI hoặc dùng chế độ Ngoại tuyến.'
    });
    return null;
  }
  const q = dailyQuota.getRemaining(req);
  if (q.globalRemaining <= 0) {
    res.status(429).json({
      error: 'Hệ thống đã chạm hạn mức AI miễn phí toàn máy chủ hôm nay. Bạn có thể nhập Khóa Gemini cá nhân ở nút 🔑 Khóa AI hoặc dùng Phân tích Ngoại tuyến.',
      quota: { limit: DAILY_LIMIT, remaining: 0 }
    });
    return null;
  }
  if (q.ipRemaining <= 0) {
    res.status(429).json({
      error: `Đã hết ${DAILY_LIMIT} lượt AI miễn phí hôm nay trên IP này. Bạn có thể nhập Khóa Gemini cá nhân ở nút 🔑 Khóa AI hoặc dùng Phân tích Ngoại tuyến.`,
      quota: { limit: DAILY_LIMIT, remaining: 0 }
    });
    return null;
  }
  return { apiKey: serverKey, isUserKey: false };
}

function buildModelChain() {
  const envModel = String(process.env.GEMINI_MODEL || '').trim();
  const list = [];
  if (envModel && envModel !== 'gemini-pro-latest' && MODEL_RE.test(envModel)) {
    list.push(envModel);
  }
  for (const m of FALLBACK_MODELS) {
    if (!list.includes(m)) list.push(m);
  }
  return list;
}

async function callGemini({ apiKey, systemInstruction, contents, schema, temperature = 0.2 }) {
  const models = buildModelChain();
  const baseUrl = String(process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
  const body = {
    contents,
    generationConfig: { temperature }
  };
  if (systemInstruction) {
    body.systemInstruction = { parts: [{ text: systemInstruction }] };
  }
  if (schema && typeof schema === 'object') {
    body.generationConfig.responseMimeType = 'application/json';
    body.generationConfig.responseSchema = schema;
  }

  let lastRes = null;
  let lastJson = {};
  let sawBusy = false;

  for (let round = 0; round < 2; round++) {
    for (const model of models) {
      lastRes = await fetch(`${baseUrl}/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(110000)
      });
      lastJson = await lastRes.json().catch(() => ({}));
      if (lastRes.ok) {
        const parts = lastJson?.candidates?.[0]?.content?.parts || [];
        const text = parts.filter(p => !p.thought).map(p => p.text || '').join('').trim();
        if (text) return text;
        const reason = lastJson?.candidates?.[0]?.finishReason || lastJson?.promptFeedback?.blockReason || 'không rõ';
        throw Object.assign(new Error(`AI không trả nội dung (${reason})`), { status: 502 });
      }
      if (lastRes.status === 503) sawBusy = true;
      if (![429, 404, 503].includes(lastRes.status)) break;
    }
    if (!sawBusy || lastRes?.status !== 503) break;
    await new Promise(ok => setTimeout(ok, 1500));
  }

  const msg = lastJson?.error?.message || `Gemini trả về mã HTTP ${lastRes?.status || 502}`;
  throw Object.assign(new Error(msg), { status: lastRes?.status || 502 });
}

function parseJsonResponse(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

// Schemas JSON cho 4 API phân tích & học cùng
const DERMATOLOGY_SCHEMA = {
  type: 'OBJECT',
  required: [
    'tomTatHinhAnhVaChatLuong', 'sangThuongNguyenPhat', 'sangThuongThuPhat',
    'phanBoVaViTri', 'chanDoanSoBo', 'canLamSangDeXuat', 'huongDieuTri',
    'dauHieuCanhBaoDo', 'taiLieuThamKhaoGoiY', 'luuYChuyenMon', 'goiYSangThuongTuAnh'
  ],
  properties: {
    tomTatHinhAnhVaChatLuong: { type: 'STRING' },
    sangThuongNguyenPhat: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['tenSangThuong', 'moTaChiTiet', 'boGioiHanVaMauSac', 'yNghiaLamSang'],
        properties: {
          tenSangThuong: { type: 'STRING' },
          moTaChiTiet: { type: 'STRING' },
          boGioiHanVaMauSac: { type: 'STRING' },
          yNghiaLamSang: { type: 'STRING' }
        }
      }
    },
    sangThuongThuPhat: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['tenSangThuong', 'moTaChiTiet', 'boGioiHanVaMauSac', 'yNghiaLamSang'],
        properties: {
          tenSangThuong: { type: 'STRING' },
          moTaChiTiet: { type: 'STRING' },
          boGioiHanVaMauSac: { type: 'STRING' },
          yNghiaLamSang: { type: 'STRING' }
        }
      }
    },
    phanBoVaViTri: {
      type: 'OBJECT',
      required: ['moHinhPhanBo', 'viTriGiaiPhauGhiNhan', 'nhanDinhTuongHop'],
      properties: {
        moHinhPhanBo: { type: 'STRING' },
        viTriGiaiPhauGhiNhan: { type: 'ARRAY', items: { type: 'STRING' } },
        nhanDinhTuongHop: { type: 'STRING' }
      }
    },
    chanDoanSoBo: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['tenBenh', 'maTuDienKhuyenNghi', 'doTuTinPhanTram', 'mucDoPhuHop', 'luanDiemUngHo', 'diemCanLoaiTru'],
        properties: {
          tenBenh: { type: 'STRING' },
          maTuDienKhuyenNghi: { type: 'STRING' },
          doTuTinPhanTram: { type: 'INTEGER' },
          mucDoPhuHop: { type: 'STRING' },
          luanDiemUngHo: { type: 'ARRAY', items: { type: 'STRING' } },
          diemCanLoaiTru: { type: 'ARRAY', items: { type: 'STRING' } }
        }
      }
    },
    canLamSangDeXuat: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['tenXetNghiem', 'mucDoUuTien', 'mucDichChiDinh', 'ketQuaKyVong'],
        properties: {
          tenXetNghiem: { type: 'STRING' },
          mucDoUuTien: { type: 'STRING' },
          mucDichChiDinh: { type: 'STRING' },
          ketQuaKyVong: { type: 'STRING' }
        }
      }
    },
    huongDieuTri: {
      type: 'OBJECT',
      required: ['nguyenTacXuTri', 'dieuTriTaiCho', 'dieuTriToanThan', 'chamSocVaDuPhong', 'theoDoiVaChongChiDinh'],
      properties: {
        nguyenTacXuTri: { type: 'STRING' },
        dieuTriTaiCho: { type: 'ARRAY', items: { type: 'STRING' } },
        dieuTriToanThan: { type: 'ARRAY', items: { type: 'STRING' } },
        chamSocVaDuPhong: { type: 'ARRAY', items: { type: 'STRING' } },
        theoDoiVaChongChiDinh: { type: 'STRING' }
      }
    },
    dauHieuCanhBaoDo: { type: 'ARRAY', items: { type: 'STRING' } },
    taiLieuThamKhaoGoiY: { type: 'ARRAY', items: { type: 'STRING' } },
    luuYChuyenMon: { type: 'STRING' },
    goiYSangThuongTuAnh: {
      type: 'OBJECT',
      required: ['viTriCoThe', 'sangThuongNguyenPhatGoiY', 'sangThuongThuPhatGoiY', 'moHinhPhanBoGoiY'],
      properties: {
        viTriCoThe: { type: 'ARRAY', items: { type: 'STRING' } },
        sangThuongNguyenPhatGoiY: { type: 'ARRAY', items: { type: 'STRING' } },
        sangThuongThuPhatGoiY: { type: 'ARRAY', items: { type: 'STRING' } },
        moHinhPhanBoGoiY: { type: 'ARRAY', items: { type: 'STRING' } }
      }
    }
  }
};

const HAIR_SCHEMA = {
  type: 'OBJECT',
  required: [
    'dauHieuCanhBaoDo', 'nhanDinhHinhAnhVaDaDau', 'danhGiaDoKhoCaBenh',
    'danhGiaNguyCoRungTocCoSeo', 'soSanhVoiKetQuaNgoaiTuyen', 'phanTichSoiTocGoiY',
    'chanDoanHoiChan', 'huongDanXetNghiemVaSinhThiet', 'phacDoDieuTriChuyenKhoa', 'luuYChuyenMon'
  ],
  properties: {
    dauHieuCanhBaoDo: { type: 'ARRAY', items: { type: 'STRING' } },
    nhanDinhHinhAnhVaDaDau: { type: 'STRING' },
    danhGiaDoKhoCaBenh: { type: 'STRING' },
    danhGiaNguyCoRungTocCoSeo: { type: 'STRING' },
    soSanhVoiKetQuaNgoaiTuyen: { type: 'STRING' },
    phanTichSoiTocGoiY: { type: 'ARRAY', items: { type: 'STRING' } },
    chanDoanHoiChan: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['tenBenh', 'maBenhTocKhuyenNghi', 'doTuTinPhanTram', 'mucDoPhuHop', 'luanDiemChuyenSau', 'diemCanPhanBiet'],
        properties: {
          tenBenh: { type: 'STRING' },
          maBenhTocKhuyenNghi: { type: 'STRING' },
          doTuTinPhanTram: { type: 'INTEGER' },
          mucDoPhuHop: { type: 'STRING' },
          luanDiemChuyenSau: { type: 'ARRAY', items: { type: 'STRING' } },
          diemCanPhanBiet: { type: 'ARRAY', items: { type: 'STRING' } }
        }
      }
    },
    huongDanXetNghiemVaSinhThiet: { type: 'ARRAY', items: { type: 'STRING' } },
    phacDoDieuTriChuyenKhoa: {
      type: 'OBJECT',
      required: ['nguyenTac', 'dieuTriTaiCho', 'dieuTriToanThan', 'theoDoiVaChongChiDinh'],
      properties: {
        nguyenTac: { type: 'STRING' },
        dieuTriTaiCho: { type: 'ARRAY', items: { type: 'STRING' } },
        dieuTriToanThan: { type: 'ARRAY', items: { type: 'STRING' } },
        theoDoiVaChongChiDinh: { type: 'STRING' }
      }
    },
    luuYChuyenMon: { type: 'STRING' }
  }
};

const NAIL_SCHEMA = {
  type: 'OBJECT',
  required: [
    'dauHieuCanhBaoDo', 'nhanDinhHinhAnhVaGiaiPhau', 'soSanhVoiKetQuaNgoaiTuyen',
    'phanTichSoiMongGoiY', 'danhGiaDoKhoCaBenh', 'danhGiaAbcdefVaUHatTo',
    'chanDoanHoiChan', 'huongDanLayBenhPhamVaCanLamSang', 'phacDoDieuTriChuyenKhoa', 'luuYChuyenMon'
  ],
  properties: {
    dauHieuCanhBaoDo: { type: 'ARRAY', items: { type: 'STRING' } },
    nhanDinhHinhAnhVaGiaiPhau: { type: 'STRING' },
    soSanhVoiKetQuaNgoaiTuyen: { type: 'STRING' },
    phanTichSoiMongGoiY: { type: 'ARRAY', items: { type: 'STRING' } },
    danhGiaDoKhoCaBenh: { type: 'STRING' },
    danhGiaAbcdefVaUHatTo: { type: 'STRING' },
    chanDoanHoiChan: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['tenBenh', 'maBenhMongKhuyenNghi', 'doTuTinPhanTram', 'mucDoPhuHop', 'luanDiemChuyenSau', 'diemCanPhanBiet'],
        properties: {
          tenBenh: { type: 'STRING' },
          maBenhMongKhuyenNghi: { type: 'STRING' },
          doTuTinPhanTram: { type: 'INTEGER' },
          mucDoPhuHop: { type: 'STRING' },
          luanDiemChuyenSau: { type: 'ARRAY', items: { type: 'STRING' } },
          diemCanPhanBiet: { type: 'ARRAY', items: { type: 'STRING' } }
        }
      }
    },
    huongDanLayBenhPhamVaCanLamSang: { type: 'ARRAY', items: { type: 'STRING' } },
    phacDoDieuTriChuyenKhoa: {
      type: 'OBJECT',
      required: ['nguyenTac', 'dieuTriTaiCho', 'dieuTriToanThan', 'theoDoiVaChongChiDinh'],
      properties: {
        nguyenTac: { type: 'STRING' },
        dieuTriTaiCho: { type: 'ARRAY', items: { type: 'STRING' } },
        dieuTriToanThan: { type: 'ARRAY', items: { type: 'STRING' } },
        theoDoiVaChongChiDinh: { type: 'STRING' }
      }
    },
    luuYChuyenMon: { type: 'STRING' }
  }
};

const CO_LEARN_REVIEW_SCHEMA = {
  type: 'OBJECT',
  required: [
    'diemTuDuyLamSang', 'xepLoai', 'nhanXetTongQuan',
    'diemBanPhanTichDung', 'chiTietBoSotHoacCanChinh',
    'phanTichCaHaiGocNhin', 'cauHoiVanDapTiepTheo', 'goiYTuDuy'
  ],
  properties: {
    diemTuDuyLamSang: { type: 'INTEGER' },
    xepLoai: { type: 'STRING' },
    nhanXetTongQuan: { type: 'STRING' },
    diemBanPhanTichDung: { type: 'ARRAY', items: { type: 'STRING' } },
    chiTietBoSotHoacCanChinh: { type: 'ARRAY', items: { type: 'STRING' } },
    phanTichCaHaiGocNhin: { type: 'STRING' },
    cauHoiVanDapTiepTheo: { type: 'STRING' },
    goiYTuDuy: { type: 'STRING' }
  }
};

const CO_LEARN_CHAT_SCHEMA = {
  type: 'OBJECT',
  required: ['reply', 'goiYCauHoiTiep'],
  properties: {
    reply: { type: 'STRING' },
    goiYCauHoiTiep: { type: 'ARRAY', items: { type: 'STRING' } }
  }
};

// 1. Kiểm tra trạng thái & hạn mức AI cho DermaSpec
router.get('/health', (req, res) => {
  setNoCacheHeaders(res);
  res.json({
    status: 'ok',
    ok: true,
    statelessPrivacyMode: true,
    aiAvailable: Boolean(process.env.GEMINI_API_KEY),
    model: buildModelChain()[0],
    dailyLimitPerIp: DAILY_LIMIT,
    remainingToday: getRemainingQuota(req)
  });
});

// 2. Phân tích sang thương Da liễu & STI trực tiếp từ ảnh + lâm sàng
router.post('/dermatology/analyze', limiter, express.json({ limit: '12mb' }), async (req, res) => {
  setNoCacheHeaders(res);
  if (!checkSameOrigin(req, res)) return;
  if (!(await checkMaintenanceMode(req, res))) return;

  const auth = resolveGeminiAuth(req, res);
  if (!auth) return;

  try {
    const body = req.body || {};
    const { imageParts, roiLines } = extractImages(body.images);
    const intake = body.intake || {};
    const pixelMetrics = body.pixelMetrics || null;

    const hasClinicalText =
      (Array.isArray(intake.bodySites) && intake.bodySites.length > 0) ||
      (Array.isArray(intake.primaryLesions) && intake.primaryLesions.length > 0) ||
      (Array.isArray(intake.secondaryLesions) && intake.secondaryLesions.length > 0) ||
      (Array.isArray(intake.symptoms) && intake.symptoms.length > 0) ||
      (typeof intake.duration === 'string' && intake.duration.trim().length > 0) ||
      (typeof intake.triggersAndHistory === 'string' && intake.triggersAndHistory.trim().length > 0) ||
      (typeof intake.doctorNotes === 'string' && intake.doctorNotes.trim().length > 0);

    if (imageParts.length === 0 && !hasClinicalText) {
      return res.status(400).json({
        error: 'Vui lòng tải ít nhất 1 ảnh sang thương hoặc nhập thông tin lâm sàng để phân tích.'
      });
    }

    const systemInstruction = [
      'Bạn là Giảng viên Bác sĩ Chuyên khoa II Da liễu lâm sàng (Đại học Y Hà Nội / BV Da liễu TW), đồng thời là trợ lý học tập hình thái học cho bác sĩ và học viên y khoa.',
      'QUY TẮC BẮT BUỘC:',
      '1. Đọc trực tiếp ảnh sang thương (nhận diện bộ phận cơ thể trên ảnh, mô tả chính xác sang thương cơ bản NGUYÊN PHÁT và THỨ PHÁT, bờ giới hạn, màu sắc, bề mặt, kiểu phân bố). Nếu người dùng chỉ tải ảnh mà chưa điền form, vẫn phải phân tích trọn vẹn từ hình ảnh.',
      '2. Dùng 100% tiếng Việt y khoa chuẩn theo QĐ 75/QĐ-BYT, QĐ 5185–5186/QĐ-BYT, Bolognia Dermatology, DermNet (chỉ giữ thuật ngữ quốc tế khi là tên hoạt chất thuốc hoặc ký hiệu xét nghiệm như KOH, PCR, IgE, Wood, Tzanck, PAS).',
      '3. Đưa ra 3–4 chẩn đoán sơ bộ/phân biệt theo độ tự tin giảm dần (0–100). Ánh xạ maTuDienKhuyenNghi về đúng 1 trong 76 mã sau nếu khớp (ngoài danh sách trả ""):',
      SKIN_IDS.join(', '),
      '4. Điền thêm trường goiYSangThuongTuAnh để app có thể tự điền nhanh vị trí cơ thể, sang thương nguyên phát, sang thương thứ phát và mô hình phân bố quan sát thấy trên ảnh.'
    ].join('\n');

    const clinicalSummary = [
      'HỒ SƠ LÂM SÀNG ẨN DANH:',
      `- Nhóm tuổi: ${String(intake.ageGroup || 'Chưa ghi nhận')}`,
      `- Giới tính sinh học: ${String(intake.sex || 'Chưa ghi nhận')}`,
      `- Thời gian diễn tiến: ${String(intake.duration || 'Chưa ghi nhận')}`,
      `- Sang thương nguyên phát người học tự tích: ${Array.isArray(intake.primaryLesions) && intake.primaryLesions.length ? intake.primaryLesions.join(', ') : 'Chưa chọn (hãy tự đọc từ ảnh)'}`,
      `- Sang thương thứ phát người học tự tích: ${Array.isArray(intake.secondaryLesions) && intake.secondaryLesions.length ? intake.secondaryLesions.join(', ') : 'Chưa chọn (hãy tự đọc từ ảnh)'}`,
      `- Vị trí giải phẫu: ${Array.isArray(intake.bodySites) && intake.bodySites.length ? intake.bodySites.join(', ') : 'Chưa đánh dấu (hãy nhận diện từ ảnh nếu thấy rõ)'}`,
      `- Mô hình phân bố: ${Array.isArray(intake.distributionPatterns) && intake.distributionPatterns.length ? intake.distributionPatterns.join(', ') : 'Chưa xác định'}`,
      `- Triệu chứng cơ năng: ${Array.isArray(intake.symptoms) && intake.symptoms.length ? intake.symptoms.join(', ') : 'Chưa ghi nhận'}`,
      `- Tiền sử, yếu tố khởi phát & dịch tễ: ${String(intake.triggersAndHistory || 'Không ghi nhận')}`,
      `- Thuốc đã dùng trước khám: ${String(intake.priorTreatments || 'Chưa rõ')}`,
      `- Dấu hiệu toàn thân & ghi chú khám: ${String(intake.doctorNotes || intake.systemicSigns || 'Không có')}`,
      roiLines.length ? `- Vùng khoanh sang thương:\n  ${roiLines.join('\n  ')}` : '',
      pixelMetrics ? `- Chỉ số đo ảnh cục bộ (0–100): hồng ban=${pixelMetrics.erythemaIndex}, nhám/vảy=${pixelMetrics.scaleRoughnessIndex}, viền khuyên=${pixelMetrics.annularRingScore}, vảy vàng/mủ=${pixelMetrics.yellowCrustRatio}, phản quang mụn nước=${pixelMetrics.specularVesicleScore}, sắc tố sẫm=${pixelMetrics.darkPigmentRatio}, mất sắc tố=${pixelMetrics.whiteDepigmentationRatio}.` : '',
      await getCalibrationHints('da-lieu', intake.bodySites, intake.primaryLesions),
      'Hãy phân tích toàn diện sang thương và trả JSON đúng schema.'
    ].filter(Boolean).join('\n');

    const text = await callGemini({
      apiKey: auth.apiKey,
      systemInstruction,
      contents: [{ role: 'user', parts: [...imageParts, { text: clinicalSummary }] }],
      schema: DERMATOLOGY_SCHEMA,
      temperature: 0.2
    });

    const analysis = parseJsonResponse(text);
    const remaining = auth.isUserKey ? getRemainingQuota(req) : consumeQuota(req);
    res.json({
      analysis,
      quota: { limit: DAILY_LIMIT, remaining }
    });
  } catch (err) {
    res.status(err.status || 502).json({
      error: err.message || 'Không thể hoàn tất phân tích sang thương bằng Gemini lúc này.'
    });
  }
});

// 3. Hội chẩn AI Chuyên khoa Tóc & Da đầu
router.post('/hair/analyze', limiter, express.json({ limit: '12mb' }), async (req, res) => {
  setNoCacheHeaders(res);
  if (!checkSameOrigin(req, res)) return;
  if (!(await checkMaintenanceMode(req, res))) return;

  const auth = resolveGeminiAuth(req, res);
  if (!auth) return;

  try {
    const body = req.body || {};
    const { imageParts, roiLines } = extractImages(body.images);
    const intake = body.intake || {};
    const offlineSummary = body.offlineSummary || null;

    if (imageParts.length === 0 && !intake.pattern && !intake.triggersAndSystemic) {
      return res.status(400).json({ error: 'Vui lòng cung cấp ảnh da đầu/tóc hoặc thông tin lâm sàng.' });
    }

    const systemInstruction = [
      'Bạn là Bác sĩ Chuyên khoa II Da liễu — Chuyên ngành Rụng tóc & Bệnh lý Da đầu (Trichology).',
      'Phân tích hình ảnh da đầu/thân tóc, nhận định dấu hiệu Trichoscopy gợi ý, đánh giá nguy cơ rụng tóc có sẹo (Cicatricial Alopecia), đối chiếu và phản biện kết quả ngoại tuyến.',
      `Ánh xạ maBenhTocKhuyenNghi về đúng 1 trong 10 mã sau nếu khớp (ngoài danh sách trả ""): ${HAIR_IDS.join(', ')}.`,
      'Trả về JSON chuẩn 100% tiếng Việt y khoa.'
    ].join('\n');

    const prompt = [
      'HỒ SƠ CHUYÊN KHOA TÓC:',
      `- Kiểu hình rụng tóc: ${intake.pattern || 'Chưa rõ'}`,
      `- Vùng da đầu: ${Array.isArray(intake.zones) && intake.zones.length ? intake.zones.join(', ') : 'Chưa chọn'}`,
      `- Thời gian diễn tiến: ${intake.duration || 'Chưa rõ'} | Pull test: ${intake.pullTest || 'Chưa rõ'}`,
      `- Dấu hiệu da đầu: ${Array.isArray(intake.scalpSigns) && intake.scalpSigns.length ? intake.scalpSigns.join(', ') : 'Không'}`,
      `- Dấu hiệu thân tóc / Trichoscopy: ${Array.isArray(intake.shaftAndTrichoscopySigns) && intake.shaftAndTrichoscopySigns.length ? intake.shaftAndTrichoscopySigns.join(', ') : 'Không'}`,
      `- Yếu tố khởi phát & toàn thân: ${intake.triggersAndSystemic || 'Không'}`,
      `- Thói quen chăm sóc/kéo căng: ${intake.hairCareAndTraction || 'Không'}`,
      roiLines.length ? `- ROI:\n  ${roiLines.join('\n  ')}` : '',
      offlineSummary ? `- Kết quả ngoại tuyến của App: ${JSON.stringify(offlineSummary)}` : '',
      await getCalibrationHints('toc', intake.zones, intake.scalpSigns)
    ].filter(Boolean).join('\n');

    const text = await callGemini({
      apiKey: auth.apiKey,
      systemInstruction,
      contents: [{ role: 'user', parts: [...imageParts, { text: prompt }] }],
      schema: HAIR_SCHEMA,
      temperature: 0.2
    });

    const consultation = parseJsonResponse(text);
    const remaining = auth.isUserKey ? getRemainingQuota(req) : consumeQuota(req);
    res.json({ consultation, quota: { limit: DAILY_LIMIT, remaining } });
  } catch (err) {
    res.status(err.status || 502).json({ error: err.message || 'Lỗi hội chẩn AI chuyên khoa Tóc.' });
  }
});

// 4. Hội chẩn AI Chuyên khoa Móng
router.post('/nail/analyze', limiter, express.json({ limit: '12mb' }), async (req, res) => {
  setNoCacheHeaders(res);
  if (!checkSameOrigin(req, res)) return;
  if (!(await checkMaintenanceMode(req, res))) return;

  const auth = resolveGeminiAuth(req, res);
  if (!auth) return;

  try {
    const body = req.body || {};
    const { imageParts, roiLines } = extractImages(body.images);
    const intake = body.intake || {};
    const offlineSummary = body.offlineSummary || null;

    if (imageParts.length === 0 && (!Array.isArray(intake.colors) || !intake.colors.length) && (!Array.isArray(intake.signs) || !intake.signs.length)) {
      return res.status(400).json({ error: 'Vui lòng cung cấp ảnh móng hoặc thông tin lâm sàng.' });
    }

    const systemInstruction = [
      'Bạn là Bác sĩ Chuyên khoa II Da liễu — Chuyên ngành Bệnh lý Móng (Onychology).',
      'Phân tích hình ảnh đơn vị móng (bản móng, giường móng, mầm móng, nếp móng), gợi ý dấu hiệu Onychoscopy, sàng lọc quy tắc ABCDEF nghi ngờ u hắc tố dưới móng, phản biện kết quả ngoại tuyến.',
      `Ánh xạ maBenhMongKhuyenNghi về đúng 1 trong 12 mã sau nếu khớp (ngoài danh sách trả ""): ${NAIL_IDS.join(', ')}.`,
      'Trả về JSON chuẩn 100% tiếng Việt y khoa.'
    ].join('\n');

    const prompt = [
      'HỒ SƠ CHUYÊN KHOA MÓNG:',
      `- Phạm vi ngón: ${intake.digitScope || 'Chưa rõ'} | Thời gian: ${intake.duration || 'Chưa rõ'}`,
      `- Cấu trúc giải phẫu bị ảnh hưởng: ${Array.isArray(intake.structures) && intake.structures.length ? intake.structures.join(', ') : 'Chưa chọn'}`,
      `- Màu sắc bất thường: ${Array.isArray(intake.colors) && intake.colors.length ? intake.colors.join(', ') : 'Không'}`,
      `- Dấu hiệu lâm sàng móng: ${Array.isArray(intake.signs) && intake.signs.length ? intake.signs.join(', ') : 'Không'}`,
      `- Phơi nhiễm & tiền sử: ${intake.exposureAndHistory || 'Không'}`,
      roiLines.length ? `- ROI:\n  ${roiLines.join('\n  ')}` : '',
      offlineSummary ? `- Kết quả ngoại tuyến của App: ${JSON.stringify(offlineSummary)}` : '',
      await getCalibrationHints('mong', intake.structures, intake.signs)
    ].filter(Boolean).join('\n');

    const text = await callGemini({
      apiKey: auth.apiKey,
      systemInstruction,
      contents: [{ role: 'user', parts: [...imageParts, { text: prompt }] }],
      schema: NAIL_SCHEMA,
      temperature: 0.2
    });

    const consultation = parseJsonResponse(text);
    const remaining = auth.isUserKey ? getRemainingQuota(req) : consumeQuota(req);
    res.json({ consultation, quota: { limit: DAILY_LIMIT, remaining } });
  } catch (err) {
    res.status(err.status || 502).json({ error: err.message || 'Lỗi hội chẩn AI chuyên khoa Móng.' });
  }
});

// 5. Gemini Học cùng: chấm & phản biện khi người dùng phân tích Cả 2 (mode: 'review-both') hoặc thảo luận Socratic (mode: 'chat')
router.post('/dermaspec/co-learn', limiter, express.json({ limit: '12mb' }), async (req, res) => {
  setNoCacheHeaders(res);
  if (!checkSameOrigin(req, res)) return;
  if (!(await checkMaintenanceMode(req, res))) return;

  const auth = resolveGeminiAuth(req, res);
  if (!auth) return;

  try {
    const body = req.body || {};
    const mode = body.mode === 'chat' ? 'chat' : 'review-both';
    const specialty = String(body.specialty || 'da-lieu');
    const { imageParts, roiLines } = extractImages(body.images);

    if (mode === 'review-both') {
      const userAnalysis = body.userAnalysis || {};
      const hasUserInput = [
        userAnalysis.lesionDescription,
        userAnalysis.diagnosisAndDd,
        userAnalysis.workupAndPlan,
        userAnalysis.comparisonNote
      ].some(v => typeof v === 'string' && v.trim().length > 0);

      if (!hasUserInput) {
        return res.status(400).json({
          error: 'Hãy nhập ít nhất 1 phần nhận định của bạn (mô tả sang thương, chẩn đoán hoặc đối chiếu cả 2 kết quả) trước khi nhờ Gemini Học cùng chấm phản biện.'
        });
      }

      const systemInstruction = [
        'Bạn là Giảng viên Da liễu đồng hành (Socratic Mentor) của bác sĩ/học viên y khoa trên nền tảng DermaSpec VN.',
        'Nhiệm vụ: Đánh giá bài tự phân tích của người học khi họ ĐỐI CHIẾU CẢ 2 KẾT QUẢ (1: Bộ máy Hình thái – Giải phẫu của App DermaSpec; 2: AI Thị giác Gemini) trên cùng một ca sang thương.',
        'Hãy chấm công tâm, khen đúng điểm mạnh hình thái học, chỉ rõ chi tiết bị bỏ sót trên ảnh thật, phân tích ngắn gọn vì sao 2 hệ thống giống hoặc khác nhau và chốt 1 câu hỏi vấn đáp Socratic tiếp theo.'
      ].join('\n');

      const prompt = [
        `CHUYÊN KHOA: ${specialty}`,
        roiLines.length ? `ROI:\n${roiLines.join('\n')}` : '',
        body.intake ? `HỒ SƠ LÂM SÀNG:\n${JSON.stringify(body.intake).slice(0, 4000)}` : '',
        body.offlineAnalysis ? `KẾT QUẢ #1 (APP DERMASPEC NGOẠI TUYẾN):\n${JSON.stringify(body.offlineAnalysis).slice(0, 6000)}` : 'KẾT QUẢ #1 (APP): Chưa chạy.',
        body.aiAnalysis ? `KẾT QUẢ #2 (GEMINI THỊ GIÁC):\n${JSON.stringify(body.aiAnalysis).slice(0, 6000)}` : 'KẾT QUẢ #2 (GEMINI): Chưa chạy.',
        'BÀI TỰ PHÂN TÍCH & ĐỐI CHIẾU CẢ 2 CỦA NGƯỜI HỌC:',
        `- Mô tả sang thương tự đọc: ${String(userAnalysis.lesionDescription || '(Chưa nhập)')}`,
        `- Chẩn đoán sơ bộ & phân biệt: ${String(userAnalysis.diagnosisAndDd || '(Chưa nhập)')}`,
        `- Cận lâm sàng & hướng xử trí: ${String(userAnalysis.workupAndPlan || '(Chưa nhập)')}`,
        `- Nhận định đối chiếu Cả 2 (App vs Gemini): ${String(userAnalysis.comparisonNote || '(Chưa nhập)')}`
      ].filter(Boolean).join('\n\n');

      const text = await callGemini({
        apiKey: auth.apiKey,
        systemInstruction,
        contents: [{ role: 'user', parts: [...imageParts, { text: prompt }] }],
        schema: CO_LEARN_REVIEW_SCHEMA,
        temperature: 0.3
      });

      const review = parseJsonResponse(text);
      const remaining = auth.isUserKey ? getRemainingQuota(req) : consumeQuota(req);
      return res.json({ review, quota: { limit: DAILY_LIMIT, remaining } });
    }

    // Chế độ thảo luận Socratic nhiều lượt (chat)
    const rawMsgs = Array.isArray(body.messages) ? body.messages.slice(-12) : [];
    const cleanMsgs = rawMsgs
      .filter(m => m && (m.role === 'user' || m.role === 'model') && typeof m.text === 'string' && m.text.trim())
      .map(m => ({ role: m.role, parts: [{ text: m.text.trim().slice(0, 4000) }] }));

    if (!cleanMsgs.length) {
      return res.status(400).json({ error: 'Vui lòng nhập câu hỏi thảo luận với Gemini.' });
    }

    const contextHeader = [
      `NGỮ CẢNH CA BỆNH DERMASPEC (${specialty}):`,
      roiLines.length ? roiLines.join('\n') : '',
      String(body.caseContextText || '').slice(0, 8000)
    ].filter(Boolean).join('\n');

    // Gắn ảnh + ngữ cảnh vào lượt đầu tiên của hội thoại
    const contents = cleanMsgs.map((m, idx) => {
      if (idx === 0 && m.role === 'user') {
        return {
          role: 'user',
          parts: [...imageParts, { text: `${contextHeader}\n\nCÂU HỎI CỦA NGƯỜI HỌC:\n${m.parts[0].text}` }]
        };
      }
      return m;
    });

    const systemInstruction = [
      'Bạn là Giảng viên Da liễu học cùng (Gemini Socratic Tutor) trong app DermaSpec VN.',
      'Trả lời súc tích, thực chứng (QĐ 75/QĐ-BYT, Bolognia, DermNet), bám sát ảnh sang thương và đối chiếu giữa App + Gemini + nhận định của người học. Kết thúc bằng gợi ý 2–3 câu hỏi đào sâu tiếp theo.'
    ].join('\n');

    const text = await callGemini({
      apiKey: auth.apiKey,
      systemInstruction,
      contents,
      schema: CO_LEARN_CHAT_SCHEMA,
      temperature: 0.35
    });

    const parsed = parseJsonResponse(text);
    const remaining = auth.isUserKey ? getRemainingQuota(req) : consumeQuota(req);
    res.json({
      reply: parsed.reply,
      goiYCauHoiTiep: Array.isArray(parsed.goiYCauHoiTiep) ? parsed.goiYCauHoiTiep : [],
      quota: { limit: DAILY_LIMIT, remaining }
    });
  } catch (err) {
    res.status(err.status || 502).json({ error: err.message || 'Lỗi kết nối Gemini Học cùng.' });
  }
});

// 6. Tiếp nhận chẩn đoán chính xác từ bác sĩ/người dùng để App & Gemini học hỏi (ẩn danh, không lưu ảnh)
router.post('/dermaspec/feedback', feedbackLimiter, express.json({ limit: '100kb' }), async (req, res) => {
  setNoCacheHeaders(res);
  if (!checkSameOrigin(req, res)) return;
  if (!(await checkMaintenanceMode(req, res))) return;
  if (!(req.session && req.session.user)) {
    return res.status(403).json({
      error: 'Chỉ bác sĩ quản trị đã đăng nhập mới được lưu vào bộ nhớ học hỏi chung trên máy chủ. Dữ liệu vẫn được lưu cục bộ trên trình duyệt của bạn.',
      localOnly: true
    });
  }

  try {
    const b = req.body || {};
    const confirmedDiseaseName = String(b.confirmedDiseaseName || '').trim().slice(0, 160);
    if (!confirmedDiseaseName) {
      return res.status(400).json({ error: 'Vui lòng chọn hoặc nhập tên chẩn đoán chính xác.' });
    }

    const entry = {
      specialty: ['da-lieu', 'toc', 'mong'].includes(b.specialty) ? b.specialty : 'da-lieu',
      confirmedDiseaseId: String(b.confirmedDiseaseId || '').trim().slice(0, 80),
      confirmedDiseaseName,
      confirmationBasis: String(b.confirmationBasis || '').trim().slice(0, 120),
      appTopId: String(b.appTopId || '').trim().slice(0, 80),
      appTopName: String(b.appTopName || '').trim().slice(0, 160),
      aiTopId: String(b.aiTopId || '').trim().slice(0, 80),
      aiTopName: String(b.aiTopName || '').trim().slice(0, 160),
      bodySites: sanitizeArr(b.bodySites),
      primaryLesions: sanitizeArr(b.primaryLesions),
      secondaryLesions: sanitizeArr(b.secondaryLesions),
      symptoms: sanitizeArr(b.symptoms),
      distributionPatterns: sanitizeArr(b.distributionPatterns),
      pixelVector: sanitizeVector(b.pixelVector),
      clinicalPearl: String(b.clinicalPearl || '').trim().slice(0, 600)
    };

    const id = await saveFeedbackRow(entry);
    const cases = await loadFeedbackRows(80);
    const stats = computeFeedbackStats(cases);
    res.json({ ok: true, id, stats });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Không thể lưu phản hồi học hỏi.' });
  }
});

// 7. Lấy bộ nhớ học hỏi ẩn danh & thống kê độ chính xác để đồng bộ xuống App Ngoại tuyến
router.get('/dermaspec/learning-memory', async (req, res) => {
  setNoCacheHeaders(res);
  if (!(await checkMaintenanceMode(req, res))) return;
  try {
    const cases = await loadFeedbackRows(80);
    const stats = computeFeedbackStats(cases);
    res.json({ stats, cases });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Không thể đọc bộ nhớ học hỏi.' });
  }
});

module.exports = router;
