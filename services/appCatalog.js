'use strict';

const FREE_PERCENT = 50;

const LEARNING_APPS = [
  // === 5 ĐẠI GIÁO TRÌNH (30.000đ · Free 50% nội dung) ===
  { slug: 'bolognia', folder: 'bolognia', title: 'Bolognia Dermatology (3e)', tier: 'textbook', defaultPriceVnd: 30000, totalUnits: 160, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'chapter-files' },
  { slug: 'rook', folder: 'rook', title: "Rook's Textbook of Dermatology (10e)", tier: 'textbook', defaultPriceVnd: 30000, totalUnits: 160, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'chapter-files' },
  { slug: 'fitzpatrick', folder: 'fitzpatrick', title: "Fitzpatrick's Dermatology (9e)", tier: 'textbook', defaultPriceVnd: 30000, totalUnits: 217, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'fitzpatrick-json' },
  { slug: 'harrison', folder: 'harrison', title: "Harrison's Principles of Internal Medicine (2025)", tier: 'textbook', defaultPriceVnd: 30000, totalUnits: 474, freePercent: FREE_PERCENT, category: 'noi-khoa', gateType: 'chapter-files' },
  { slug: 'harper-da-lieu-nhi', folder: 'harper-da-lieu-nhi', title: "Harper's Da Liễu Nhi Khoa (4e)", tier: 'textbook', defaultPriceVnd: 30000, totalUnits: 177, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'book-js' },

  // === 21 APP HỌC (10.000đ · Free 50% nội dung) ===
  // 13 app template book-js
  { slug: 'benh-ly-mong', folder: 'benh-ly-mong', title: 'Bệnh Lý Móng (Baran 3e)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 13, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'book-js' },
  { slug: 'nail-disorders-singal', folder: 'nail-disorders-singal', title: 'Bệnh Lý Móng Toàn Diện (Singal)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 38, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'book-js' },
  { slug: 'phau-thuat-mong-richert', folder: 'phau-thuat-mong-richert', title: 'Phẫu Thuật Móng (Richert)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 15, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'book-js' },
  { slug: 'benh-ly-mong-nhi-khoa-baran', folder: 'benh-ly-mong-nhi-khoa-baran', title: 'Bệnh Lý Móng Nhi Khoa (Baran)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 21, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'book-js' },
  { slug: 'benh-ly-toc-da-dau', folder: 'benh-ly-toc-da-dau', title: 'Bệnh Lý Tóc & Da Đầu (Dawber)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 8, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'book-js' },
  { slug: 'nhiem-trung-da', folder: 'nhiem-trung-da', title: 'Nhiễm Trùng Da (Hall & Hall)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 27, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'book-js' },
  { slug: 'dermatology-diaries', folder: 'dermatology-diaries', title: 'Dermatology Diaries (100 ca)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 100, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'book-js' },
  { slug: 'tang-sac-to-rigopoulos', folder: 'tang-sac-to-rigopoulos', title: 'Tăng Sắc Tố Da (Rigopoulos)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 35, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'book-js' },
  { slug: 'giam-sac-to-nicolaidou', folder: 'giam-sac-to-nicolaidou', title: 'Giảm Sắc Tố Da (Nicolaidou)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 25, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'book-js' },
  { slug: 'da-lieu-std-sardana', folder: 'da-lieu-std-sardana', title: 'Da liễu & STD (Sardana 2e)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 32, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'book-js' },
  { slug: 'dieu-chinh-filler-chao-cotofana', folder: 'dieu-chinh-filler-chao-cotofana', title: 'Điều chỉnh Chất làm đầy (Chao & Cotofana)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 14, freePercent: FREE_PERCENT, category: 'tham-my', gateType: 'book-js' },
  { slug: 'laser-da-lieu', folder: 'laser-da-lieu', title: 'Laser trong Da liễu (Lee 2020)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 12, freePercent: FREE_PERCENT, category: 'tham-my', gateType: 'book-js' },
  { slug: 'botulinum-toxin-benedetto', folder: 'botulinum-toxin', title: 'Botulinum Toxin (Benedetto 3E)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 22, freePercent: FREE_PERCENT, category: 'tham-my', gateType: 'book-js' },

  // Specialized JSON / cases
  { slug: 'baltazar-hampton-ecg', folder: 'baltazar-hampton-ecg', title: 'Baltazar & Hampton ECG', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 27, freePercent: FREE_PERCENT, category: 'noi-khoa', gateType: 'ecg-json' },
  { slug: 'gia-lap-lam-sang', folder: 'gia-lap-lam-sang', title: 'Giả lập lâm sàng Da liễu', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 22, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'gia-lap-cases' },

  // 6 single-file HTML apps
  { slug: '100-ca-lam-sang-da-lieu', folder: '100-ca-lam-sang-da-lieu', title: '100 Ca lâm sàng Da liễu (Morris-Jones)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 100, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'client-dom' },
  { slug: 'sti-clinic-pro', folder: 'sti-clinic-pro', title: 'STI Clinic Pro', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 35, freePercent: FREE_PERCENT, category: 'da-lieu', gateType: 'client-dom' },
  { slug: 'nckh', folder: 'nckh', title: 'NCKH Academy (10 tuần)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 10, freePercent: FREE_PERCENT, category: 'noi-khoa', gateType: 'client-dom' },
  { slug: 'acls', folder: null, exactPath: '/apps/acls-trainer.html', title: 'Thực hành ACLS 2025–2026', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 12, freePercent: FREE_PERCENT, category: 'noi-khoa', gateType: 'client-dom' },
  { slug: 'cap-cuu-115', folder: 'cap-cuu-115', title: 'Cấp cứu 115 (111 ca)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 111, freePercent: FREE_PERCENT, category: 'noi-khoa', gateType: 'client-dom' },
  { slug: 'chat-lam-day-filler', folder: 'chat-lam-day-filler', title: 'Chất làm đầy (Dermal Fillers)', tier: 'standard', defaultPriceVnd: 10000, totalUnits: 19, freePercent: FREE_PERCENT, category: 'tham-my', gateType: 'client-dom' }
];

const BY_SLUG = new Map(LEARNING_APPS.map(a => [a.slug, a]));
const BY_FOLDER = new Map(LEARNING_APPS.filter(a => a.folder).map(a => [a.folder, a]));

function getFreeUnitCount(totalOrApp, percent = FREE_PERCENT) {
  if (totalOrApp && typeof totalOrApp === 'object') {
    const t = Math.max(1, Number(totalOrApp.totalUnits) || 1);
    const pct = Number(totalOrApp.freePercent) || FREE_PERCENT;
    return Math.max(1, Math.ceil((t * pct) / 100));
  }
  const t = Math.max(1, Number(totalOrApp) || 1);
  return Math.max(1, Math.ceil((t * (Number(percent) || FREE_PERCENT)) / 100));
}

function getAppBySlug(slug) {
  return BY_SLUG.get(String(slug || '').trim()) || null;
}

function getAllLearningApps() {
  return LEARNING_APPS.slice();
}

function resolveAppFromRequestPath(reqPath) {
  const clean = String(reqPath || '').split('?')[0];
  if (clean === '/apps/acls-trainer.html') {
    return { app: BY_SLUG.get('acls'), subPath: '/index.html', isExactHtml: true };
  }
  const m = clean.match(/^\/apps\/tu-hoc\/([^/]+)(\/.*)?$/);
  if (!m) return null;
  const folder = m[1];
  const app = BY_FOLDER.get(folder);
  if (!app) return null;
  return { app, subPath: m[2] || '/', isExactHtml: false };
}

function getEffectivePriceVnd(app, settings) {
  if (!app) return 10000;
  const s = settings || {};
  if (app.tier === 'textbook') {
    const v = parseInt(s.app_price_textbook, 10);
    return Number.isFinite(v) && v >= 1000 ? v : app.defaultPriceVnd;
  }
  const v = parseInt(s.app_price_standard, 10);
  return Number.isFinite(v) && v >= 1000 ? v : app.defaultPriceVnd;
}

module.exports = {
  FREE_PERCENT,
  LEARNING_APPS,
  getFreeUnitCount,
  getAppBySlug,
  getAllLearningApps,
  resolveAppFromRequestPath,
  getEffectivePriceVnd
};
