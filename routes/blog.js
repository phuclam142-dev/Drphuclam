const express = require('express');
const path = require('path');
const fs = require('fs');
const { getDb } = require('../db/database');
const db = getDb();
const { isSafeResourceUrl } = require('../middleware/security');
const { extractDriveInfo } = require('../services/googleDrive');
const { renderArticleMarkdown } = require('../services/markdownRenderer');
const { loadApps } = require('../services/appThuVi');
const { loadGuidelines, findGuidelineBySlug } = require('../services/guidelines');
const { getAppBySlug, getEffectivePriceVnd } = require('../services/appCatalog');
const { formatVnd } = require('../services/paymentService');
const siteCache = require('../services/siteCache');
const router = express.Router();

const POST_LIST_COLS = 'p.id, p.title, p.slug, p.excerpt, p.cover_image, p.category_id, p.is_pinned, p.view_count, p.published_at, p.created_at, p.updated_at, p.author_id';

const DERM_STUDY_BOOKS = [
  {
    slug: 'bolognia',
    group: 'core',
    title: 'Tự học Bolognia Dermatology (Ấn bản 3)',
    shortTitle: 'Học Bolognia',
    subtitle: 'Bolognia Dermatology, 3rd ed. — 22 phần · 160 chương',
    badge: 'Đại giáo trình · Bolognia 3e',
    accent: '#3d3a9e',
    stats: '22 phần · 160 chương · 2.107 điểm cốt yếu · 1.858 MCQ · 551 câu nhìn hình',
    appUrl: '/apps/tu-hoc/bolognia/index.html',
    description: 'Ứng dụng tự học toàn bộ 22 phần (160 chương) đại giáo trình Bolognia Dermatology: điểm cốt yếu lặp lại ngắt quãng, trắc nghiệm MCQ, câu hỏi nhìn hình lâm sàng – mô bệnh học – dermoscopy và sổ tay chẩn đoán phân biệt.',
    highlights: [
      '2.107 điểm cốt yếu ôn tập theo lịch lặp lại ngắt quãng (1–90 ngày)',
      '1.858 câu MCQ + 551 câu nhìn hình chẩn đoán có phóng to ảnh',
      'Kèm link bản dịch tiếng Việt từng chương & xuất ghi chú Markdown'
    ]
  },
  {
    slug: 'rook',
    group: 'core',
    title: "Tự học Rook's Textbook of Dermatology (Ấn bản 10 — 2024)",
    shortTitle: 'Học Rook',
    subtitle: "Rook's Textbook of Dermatology, 10th ed. (2024) — 14 phần · 160 chương",
    badge: 'Đại giáo trình · Rook 10e (2024)',
    accent: '#be185d',
    stats: '14 phần · 160 chương · Đọc bản dịch trực tiếp · 2.283 điểm cốt yếu · 2.310 MCQ · 513 câu nhìn hình',
    appUrl: '/apps/tu-hoc/rook/index.html',
    description: "Ứng dụng tự học toàn bộ 14 phần (160 chương) đại giáo trình Rook's Textbook of Dermatology 2024: đọc toàn văn nội dung tiếng Việt kèm hình minh họa ngay trong app, tự kiểm tra điểm cốt yếu, trắc nghiệm và ôn hình.",
    highlights: [
      'Đọc trực tiếp toàn văn tiếng Việt & hình minh họa từng chương trong app',
      '2.283 điểm cốt yếu + 2.310 câu MCQ có trích dẫn chứng cứ từ sách',
      '513 câu nhìn hình chẩn đoán phân loại theo lâm sàng, mô bệnh học, dermoscopy'
    ]
  },
  {
    slug: 'fitzpatrick',
    group: 'core',
    title: "Tự học Fitzpatrick's Dermatology (Ấn bản 9)",
    shortTitle: 'Học Fitzpatrick',
    subtitle: "Fitzpatrick's Dermatology, 9th ed. — 31 phần · 217 chương",
    badge: 'Đại giáo trình · Fitzpatrick 9e',
    accent: '#0f766e',
    stats: '31 phần · 217 chương · 2.251 điểm cốt yếu · 2.086 MCQ · 217 bản dịch tiếng Việt',
    appUrl: '/apps/tu-hoc/fitzpatrick/index.html',
    description: "Ứng dụng tự học toàn bộ 31 phần (217 chương) đại giáo trình Fitzpatrick's Dermatology 9e: sắp xếp theo trình tự lâm sàng hoặc theo sách, tự kiểm tra điểm cốt yếu lặp lại ngắt quãng và post-test từng chương/phần.",
    highlights: [
      'Đủ 217 chương kèm 217 link bản dịch tiếng Việt Google Drive',
      '2.251 điểm cốt yếu ôn tập ngắt quãng + 2.086 câu MCQ post-test',
      'Tùy chọn tách chương dài ≥ 30 trang thành 2 buổi học & sổ tay cá nhân'
    ]
  },
  {
    slug: 'benh-ly-mong',
    group: 'specialized',
    title: 'Tự học Bệnh Lý Móng (Baran 3e)',
    shortTitle: 'Bệnh Lý Móng',
    subtitle: "Baran's Textbook of Nail Disorders — Ấn bản 3",
    badge: 'Móng · Baran 3e',
    accent: '#0d7377',
    stats: '13 chương · 74 slide · 130 MCQ · 45 Spot Test · 26 Tự luận · 250 Flashcards · 75 ảnh gốc',
    appUrl: '/apps/tu-hoc/benh-ly-mong/index.html',
    description: 'Ứng dụng tự học toàn diện 13 chương Bệnh lý Móng (Baran 3e): Giải phẫu đơn vị móng, dấu hiệu thực thể, nhiễm nấm/vi khuẩn/virus, bệnh da viêm, u móng, sinh thiết và phẫu thuật móng.',
    highlights: [
      'Đọc sách đủ ý kèm 75 hình ảnh lâm sàng gốc đối chiếu trực tiếp',
      '130 câu MCQ có giải thích chi tiết & chế độ thi thử tính giờ',
      '45 câu Spot Test hình ảnh OSCE ẩn chú thích gốc + 26 câu Tự luận Rubric 10đ'
    ]
  },
  {
    slug: 'nail-disorders-singal',
    group: 'specialized',
    title: 'Tự học Bệnh Lý Móng: Tiếp Cận Toàn Diện (Singal)',
    shortTitle: 'Bệnh Lý Móng (Singal)',
    subtitle: 'Nail Disorders: A Comprehensive Approach — Singal, Neema & Kumar (12 Phần · 38 Chương)',
    badge: 'Móng · Singal',
    accent: '#0f766e',
    stats: '12 phần (38 chương) · 85 slide · 184 MCQ · 52 Spot Test · 24 Tự luận · 110 Flashcards · 102 ảnh gốc',
    appUrl: '/apps/tu-hoc/nail-disorders-singal/index.html?v=4',
    description: 'Ứng dụng tự học toàn diện 12 phần (38 chương) sách Nail Disorders: A Comprehensive Approach (Singal, Neema & Kumar): giải phẫu, onychoscopy, giải phẫu bệnh móng, vảy nến, lichen phẳng, nấm móng, bệnh toàn thân, u móng và phẫu thuật móng.',
    highlights: [
      'Đọc trọn bộ 12 phần (38 chương) kèm 102 hình ảnh lâm sàng & onychoscopy phóng to Lightbox',
      '184 câu MCQ chuẩn Sau đại học cân bằng 4 đáp án & 52 câu Spot Test OSCE ẩn chú thích gốc',
      '85 Slide bài giảng 16:9, 24 câu Tự luận/Case Rubric 10 điểm và 110 Flashcards Anh–Việt'
    ]
  },
  {
    slug: 'phau-thuat-mong-richert',
    group: 'specialized',
    title: 'Tự học Phẫu Thuật Móng (Bertrand Richert)',
    shortTitle: 'Phẫu Thuật Móng (Richert)',
    subtitle: 'Nail Surgery — Bertrand Richert, Nilton Di Chiacchio & Eckart Haneke (15 Chương)',
    badge: 'Phẫu thuật Móng · Richert',
    accent: '#0369a1',
    stats: '15 chương · 73 slide · 135 MCQ · 42 Spot Test · 24 Tự luận · 91 Flashcards · 90 ảnh gốc',
    appUrl: '/apps/tu-hoc/phau-thuat-mong-richert/index.html?v=4',
    description: 'Ứng dụng tự học chuyên sâu 15 chương Phẫu thuật Móng (Bertrand Richert): giải phẫu phẫu thuật, dụng cụ, vô cảm đơn vị móng, phẫu thuật bản móng, nếp móng, giường móng, mầm móng, xương đốt xa, chấn thương cấp và tạo hình thẩm mỹ.',
    highlights: [
      'Đọc đủ 15 chương kỹ thuật ngoại khoa móng kèm 90 hình ảnh minh họa phẫu thuật gốc',
      '135 câu MCQ phân tích chỉ định, đường mổ & biến chứng + 42 câu Spot Test OSCE ẩn chú thích',
      '73 Slide bài giảng 16:9, 24 câu Tự luận/Case Rubric 10 điểm và 91 Flashcards Anh–Việt'
    ]
  },
  {
    slug: 'benh-ly-mong-nhi-khoa-baran',
    group: 'specialized',
    title: 'Tự học Bệnh Lý Móng Nhi Khoa (Baran)',
    shortTitle: 'Móng Nhi Khoa (Baran)',
    subtitle: 'Pediatric Nail Disorders — Robert Baran, Smail Hadj-Rabia & Robert Silverman (21 Chương)',
    badge: 'Móng Nhi khoa · Baran',
    accent: '#0e7490',
    stats: '21 chương · 88 slide · 156 MCQ · 48 Spot Test · 24 Tự luận · 101 Flashcards · 100 ảnh gốc',
    appUrl: '/apps/tu-hoc/benh-ly-mong-nhi-khoa-baran/index.html?v=4',
    description: 'Ứng dụng tự học chuyên sâu 21 chương Bệnh lý Móng Nhi khoa (Baran, Hadj-Rabia & Silverman): phôi thai và rối loạn di truyền, nấm móng trẻ em, melanonychia dọc & soi da, u móng nhi, điều trị không xâm lấn móng chọc thịt, siêu âm & MRI móng.',
    highlights: [
      'Đọc đủ 21 chương bệnh lý móng trẻ em kèm 100 hình ảnh lâm sàng, dermoscopy, siêu âm & MRI',
      '156 câu MCQ chuẩn Sau đại học & 48 câu Spot Test hình ảnh OSCE ẩn chú thích gốc',
      '88 Slide bài giảng 16:9, 24 câu Tự luận/Case Rubric 10 điểm và 101 Flashcards Anh–Việt'
    ]
  },
  {
    slug: 'benh-ly-toc-da-dau',
    group: 'specialized',
    title: 'Tự học Bệnh Lý Tóc & Da Đầu (Dawber & Van Neste)',
    shortTitle: 'Tóc & Da Đầu',
    subtitle: 'Hair and Scalp Disorders — Dawber & Van Neste',
    badge: 'Tóc & Da đầu · Dawber',
    accent: '#1d4ed8',
    stats: '8 chương · 63 slide · 96 MCQ · 40 Spot Test · 20 Tự luận · 183 Flashcards · 58 ảnh gốc',
    appUrl: '/apps/tu-hoc/benh-ly-toc-da-dau/index.html',
    description: 'Ứng dụng tự học 8 chương Bệnh lý Tóc & Da đầu: Chu kỳ nang tóc, rụng tóc androgenetic, rụng tóc từng mảng, rụng tóc có sẹo/không sẹo, rậm lông, nấm tóc và bệnh lý da đầu.',
    highlights: [
      '8 chương hệ thống hóa từ giải phẫu nang tóc đến điều trị chuyên sâu',
      '96 câu MCQ + 63 Slide bài giảng tóm tắt trực quan',
      '40 câu Spot Test hình ảnh OSCE + 20 câu Tự luận kèm 183 Flashcards'
    ]
  },
  {
    slug: 'nhiem-trung-da',
    group: 'specialized',
    title: 'Tự học Nhiễm Trùng Da (Hall & Hall)',
    shortTitle: 'Nhiễm Trùng Da',
    subtitle: 'Skin Infections: Diagnosis and Treatment — Hall & Hall',
    badge: 'Nhiễm trùng da · Hall',
    accent: '#b45309',
    stats: '27 đơn vị · 102 slide · 162 MCQ · 50 Spot Test · 27 Tự luận · 278 Flashcards · 110 ảnh gốc',
    appUrl: '/apps/tu-hoc/nhiem-trung-da/index.html',
    description: 'Ứng dụng tự học 27 đơn vị (Mở đầu A–B & Chương 1–25) Nhiễm trùng Da: Vi khuẩn, nấm nông/sâu, virus, ký sinh trùng, STI, nhiễm trùng bàn chân đái tháo đường và tiếp cận chẩn đoán phân biệt.',
    highlights: [
      'Phủ trọn 27 đơn vị kiến thức kèm 110 ảnh lâm sàng & vi sinh gốc',
      '162 câu MCQ phân bổ đều đáp án + 102 Slide bài giảng',
      '50 câu Spot Test OSCE + 27 câu Tự luận Rubric 10đ + 278 Flashcards'
    ]
  },
  {
    slug: 'harper-da-lieu-nhi',
    group: 'specialized',
    title: "Tự học Da Liễu Nhi Khoa (Harper's 4e)",
    shortTitle: 'Da Liễu Nhi Khoa',
    subtitle: "Harper's Textbook of Pediatric Dermatology, 4th ed. — 40 phần · 177 chương",
    badge: 'Da liễu Nhi · Harper 4e',
    accent: '#0e7490',
    stats: '40 phần · 177 chương · 141 slide · 267 MCQ · 60 Spot Test · 48 Tự luận · 91 Flashcards · 164 ảnh gốc',
    appUrl: '/apps/tu-hoc/harper-da-lieu-nhi/index.html?v=1',
    description: "Ứng dụng tự học toàn diện đại giáo trình Da liễu Nhi khoa Harper's 4th Edition (40 phần, 177 chương): bệnh lý da trẻ sơ sinh, viêm da cơ địa, nhiễm trùng da, ly thượng bì bọng nước, u máu trẻ nhũ nhi, rối loạn sắc tố – sừng hóa di truyền, viêm mạch và điều trị nhi khoa.",
    highlights: [
      'Đọc tóm tắt tiếng Việt đủ 40 phần (177 chương) kèm 164 hình ảnh lâm sàng phóng to Lightbox',
      '267 câu MCQ chuẩn Sau đại học có giải thích chi tiết & 60 ca Spot Test OSCE ẩn chú thích gốc',
      '141 Slide bài giảng 16:9, 48 câu Tự luận/Case kèm Rubric 10 điểm và 91 Flashcards Anh–Việt'
    ]
  },
  {
    slug: 'dermatology-diaries',
    group: 'specialized',
    title: 'Tự học 100 Ca Lâm Sàng Da Liễu (Dermatology Diaries)',
    shortTitle: 'Dermatology Diaries',
    subtitle: 'Dermatology Diaries: An Illustrated Guide to Common Skin Diseases — Jong Yeong Jeong',
    badge: '100 Ca lâm sàng · Jeong',
    accent: '#7c3aed',
    stats: '10 phần · 100 ca lâm sàng · 101 slide · 200 MCQ · 100 Spot Test · 20 Tự luận · 250 Flashcards · 1.222 ảnh gốc',
    appUrl: '/apps/tu-hoc/dermatology-diaries/index.html',
    description: 'Ứng dụng tự học trọn bộ 100 ca lâm sàng da liễu thường gặp (Dermatology Diaries) kèm 1.222 hình ảnh lâm sàng gốc đối chiếu trực tiếp, từ bệnh lý nang lông, nhiễm trùng, viêm da tiếp xúc đến u da và bệnh móng.',
    highlights: [
      'Đọc đủ 100 ca lâm sàng kèm 1.222 hình ảnh thật phóng to Lightbox',
      '100 câu Spot Test hình ảnh OSCE (1 câu/ca) ẩn chú thích gốc + 200 câu MCQ',
      '101 Slide bài giảng + 20 câu Tự luận Rubric 10đ + 250 Flashcards Anh–Việt'
    ]
  },
  {
    slug: 'tang-sac-to-rigopoulos',
    group: 'specialized',
    title: 'Tự học Tăng Sắc Tố Da (Rigopoulos & Katoulis)',
    shortTitle: 'Tăng Sắc Tố Da',
    subtitle: 'Hyperpigmentation — Dimitris Rigopoulos & Alexander C. Katoulis (4 Phần · 35 Chương)',
    badge: 'Sắc tố · Rigopoulos',
    accent: '#9a3412',
    stats: '35 chương (4 phần) · 132 slide · 246 MCQ · 60 Spot Test · 37 Tự luận · 148 Flashcards · 136 ảnh gốc',
    appUrl: '/apps/tu-hoc/tang-sac-to-rigopoulos/index.html?v=1',
    description: 'Ứng dụng tự học toàn diện 35 chương (4 phần) sách Hyperpigmentation (Rigopoulos & Katoulis): sinh tổng hợp melanin, rám má, tăng sắc tố sau viêm, tăng sắc tố do thuốc, bớt sắc tố, đèn Wood, soi da, mô bệnh học, kính hiển vi đồng tiêu, lưu đồ chẩn đoán và điều trị nội khoa – lột da – laser/IPL.',
    highlights: [
      'Đọc trọn bộ 35 chương tiếng Việt chuẩn Da liễu kèm 136 hình ảnh lâm sàng, soi da & mô bệnh học phóng to Lightbox',
      '246 câu MCQ chuẩn Sau đại học cân bằng 4 đáp án & 60 ca Spot Test OSCE ẩn chú thích gốc',
      '132 Slide bài giảng 16:9, 37 câu Tự luận/Case Rubric 10 điểm và 148 Flashcards Anh–Việt'
    ]
  },
  {
    slug: 'giam-sac-to-nicolaidou',
    group: 'specialized',
    title: 'Tự học Giảm Sắc Tố Da (Nicolaidou & Dessinioti)',
    shortTitle: 'Giảm Sắc Tố Da',
    subtitle: 'Hypopigmentation — Electra Nicolaidou, Clio Dessinioti & Andreas D. Katsambas (25 Chương)',
    badge: 'Sắc tố · Nicolaidou',
    accent: '#0284c7',
    stats: '25 chương · 93 slide · 174 MCQ · 51 Spot Test · 29 Tự luận · 125 Flashcards · 69 ảnh gốc',
    appUrl: '/apps/tu-hoc/giam-sac-to-nicolaidou/index.html?v=1',
    description: 'Ứng dụng tự học chuyên sâu 25 chương sách Hypopigmentation (Nicolaidou, Dessinioti & Katsambas): sinh học tế bào hắc tố, tiếp cận giảm sắc tố, bạch biến (nội khoa, ngoại khoa, quang trị liệu & liệu pháp mới), xơ cứng củ, bạch tạng, thể khảm, nhiễm trùng – phong, bớt halo và giảm sắc tố do thuốc/hóa chất.',
    highlights: [
      'Đọc đủ 25 chương tiếng Việt chuẩn xác kèm 69 hình ảnh lâm sàng, đèn Wood & sơ đồ tiếp cận phóng to Lightbox',
      '174 câu MCQ chuẩn Sau đại học cân bằng 4 đáp án & 51 ca Spot Test OSCE ẩn chú thích gốc',
      '93 Slide bài giảng 16:9, 29 câu Tự luận/Case Rubric 10 điểm và 125 Flashcards Anh–Việt'
    ]
  },
  {
    slug: 'da-lieu-std-sardana',
    group: 'specialized',
    title: 'Tự học Da liễu & Bệnh lây truyền qua đường tình dục (Sardana)',
    shortTitle: 'Da liễu & STD (Sardana)',
    subtitle: 'Textbook of Dermatology and Sexually Transmitted Diseases — Kabir Sardana & Pooja Agarwal (2e · 32 Chương)',
    badge: 'Da liễu & STD · Sardana 2e',
    accent: '#0f766e',
    stats: '32 chương (9 phần) · 147 slide · 256 MCQ · 64 Spot Test · 32 Tự luận · 180 Flashcards · 160 ảnh gốc',
    appUrl: '/apps/tu-hoc/da-lieu-std-sardana/index.html?v=2',
    description: 'Ứng dụng tự học toàn diện 32 chương (9 phần) Giáo trình Da liễu & Bệnh lây truyền qua đường tình dục (Kabir Sardana & Pooja Agarwal, 2e): cấu trúc da, nhiễm trùng da (vi khuẩn, virus, nấm, lao, phong, ký sinh trùng), bệnh da viêm, bọng nước, sắc tố, u da, bệnh mạch máu, phần phụ, bệnh toàn thân, HIV và STI.',
    highlights: [
      'Đọc trọn bộ 32 chương (9 phần) tiếng Việt chuẩn y khoa kèm 160 hình ảnh lâm sàng & sơ đồ phóng to Lightbox',
      '256 câu MCQ chuẩn Sau đại học cân bằng 4 đáp án & 64 ca Spot Test OSCE ẩn chú thích gốc',
      '147 Slide bài giảng 16:9, 32 câu Tự luận/Case Rubric 10 điểm và 180 Flashcards Anh–Việt'
    ]
  },
  {
    slug: '100-ca-lam-sang-da-lieu',
    group: 'specialized',
    title: 'Trắc nghiệm 100 Ca lâm sàng Da liễu (Morris-Jones)',
    shortTitle: '100 Ca Da liễu',
    subtitle: '100 Cases in Dermatology — Rachael Morris-Jones, Ann-Marie Powell & Emma Benton (100 Ca · 200 MCQ)',
    badge: 'Trắc nghiệm Ca lâm sàng · 100 Ca',
    accent: '#0d7377',
    stats: '100 ca lâm sàng · 9 nhóm chuyên đề · 200 MCQ kèm 122 ảnh lâm sàng · Luyện tập & Thi thử',
    appUrl: '/apps/tu-hoc/100-ca-lam-sang-da-lieu/index.html?v=1',
    description: 'Ứng dụng trắc nghiệm hình ảnh lâm sàng chuyên sâu trọn bộ 100 ca bệnh từ sách 100 Cases in Dermatology (Morris-Jones, Powell & Benton): 200 câu hỏi trắc nghiệm (Chẩn đoán & Xử trí/Cơ chế) đi kèm đầy đủ bệnh sử, thăm khám, bảng cận lâm sàng, 122 ảnh lâm sàng phóng to Lightbox và giải thích chi tiết.',
    highlights: [
      'Đủ 100/100 ca lâm sàng Da liễu chia thành 9 nhóm chuyên đề kèm 122 ảnh lâm sàng phóng to Lightbox (ẩn chú thích chống lộ đề)',
      '200 câu hỏi trắc nghiệm cân bằng 4 đáp án (Chẩn đoán + Xử trí/Cơ chế) với mô tả bệnh sử, thăm khám và bảng cận lâm sàng đầy đủ',
      '2 chế độ Luyện tập chấm tức thì & Thi thử tính giờ (20/50/100/200 câu), lưu tiến độ tự động và Xuất/Nhập JSON'
    ]
  },
  {
    slug: 'gia-lap-lam-sang',
    group: 'specialized',
    title: 'Giả lập lâm sàng Da liễu',
    shortTitle: 'Giả lập lâm sàng',
    subtitle: 'Điều trị bệnh nhân giả lập qua từng quyết định trắc nghiệm, tư liệu từ 100 Cases in Dermatology',
    badge: 'Giả lập lâm sàng · Có thẩm định',
    accent: '#7c2d12',
    stats: 'Ca giả lập nhiều bước · Bệnh nhân thay đổi theo lựa chọn · Ghi nguồn & trạng thái thẩm định từng ca',
    appUrl: '/apps/tu-hoc/gia-lap-lam-sang/index.html?v=1',
    description: 'Mô hình giả lập lâm sàng: bạn khám, chọn xét nghiệm và điều trị qua từng bước trắc nghiệm có hình ảnh bệnh nhân; mỗi lựa chọn làm tình trạng bệnh nhân thay đổi và dẫn tới kết cục khác nhau. Mỗi ca ghi rõ nguồn trích và người thẩm định.',
    highlights: [
      'Ra quyết định từng bước: chẩn đoán, cận lâm sàng, xử trí, theo dõi biến chứng',
      'Tình trạng bệnh nhân và kết cục thay đổi theo lựa chọn, có phản hồi và giải thích từng bước',
      'Mỗi ca ghi nguồn trích dẫn, người biên soạn, người thẩm định và trạng thái duyệt'
    ]
  },
  {
    slug: 'sti-clinic-pro',
    group: 'specialized',
    title: 'STI Clinic Pro — Mô phỏng Phòng khám Da liễu & Hoa liễu',
    shortTitle: 'STI Clinic Pro',
    subtitle: 'Mô phỏng phòng khám STI chuẩn thực chứng CDC 2024, WHO 2026 & Bộ Y tế VN (35 Ca · 10 Hội chứng)',
    badge: 'Mô phỏng STI · CDC/WHO/BYT',
    accent: '#115e59',
    stats: '35 ca lâm sàng · 10 nhóm hội chứng STI · Khai thác bệnh sử, xét nghiệm & kê đơn chuẩn CDC 2024 / WHO 2026 / BYT',
    appUrl: '/apps/tu-hoc/sti-clinic-pro/index.html?v=2',
    description: 'Ứng dụng mô phỏng phòng khám Da liễu – Hoa liễu tương tác gồm 35 ca lâm sàng phủ đủ 10 nhóm hội chứng STI (Lậu & biến chứng, NGU & viêm cổ tử cung, đau bìu cấp, phổ Giang mai, Giang mai bẩm sinh, loét sinh dục GUD, tiết dịch âm đạo, PID & HPV, ký sinh trùng/tiêu hóa STI, dự phòng & cấp cứu) theo hướng dẫn CDC 2024, WHO 2026 và Bộ Y tế Việt Nam.',
    highlights: [
      '35 tình huống lâm sàng thực tế chia thành 10 nhóm hội chứng STI từ thường gặp đến biến chứng & cấp cứu',
      'Thực hành trọn quy trình phòng khám: hỏi bệnh, thăm khám, chỉ định xét nghiệm, chẩn đoán & kê phác đồ',
      'Đối chiếu chuẩn thực chứng CDC 2024, WHO 2026 & Bộ Y tế VN, chạy độc lập mượt mà trên máy tính và di động'
    ]
  }
];

const INTERNAL_MED_MODULES = [
  {
    slug: 'harrison',
    title: "Tự học Harrison's Principles of Internal Medicine (2025)",
    shortTitle: 'Học Harrison 2025',
    subtitle: "Harrison's Principles of Internal Medicine — 20 phần · 474 chương",
    badge: 'Đại giáo trình · Harrison 2025',
    accent: '#1e3a8a',
    stats: '20 phần · 474 chương · 1.862 điểm cốt yếu · 2.466 MCQ · 108 câu nhìn hình · 1.610 hình minh họa',
    appUrl: '/apps/tu-hoc/harrison/index.html',
    description: "Ứng dụng tự học trọn bộ 20 phần (474 chương) đại giáo trình Nội khoa Harrison 2025 bản dịch tiếng Việt: đọc trực tiếp toàn văn kèm hình minh họa, ôn tập lặp lại ngắt quãng (SRS), trắc nghiệm lâm sàng có trích dẫn sách, nhìn hình chẩn đoán và sổ tay cá nhân.",
    highlights: [
      'Đọc trực tiếp toàn văn tiếng Việt đủ 20 phần (474 chương) & 1.610 hình minh họa phóng to',
      'Hoàn thiện 100% (474/474 chương): 1.862 điểm cốt yếu SRS + 2.466 MCQ có trích dẫn sách + 108 câu nhìn hình',
      'Sổ tay chẩn đoán phân biệt, liều thuốc, xuất Markdown Obsidian và lưu tiến độ trên trình duyệt'
    ]
  },
  {
    slug: 'baltazar-hampton-ecg',
    title: 'Baltazar & Hampton ECG — Giáo trình Đầy đủ, 150 Ca ECG & Công cụ tính',
    shortTitle: 'Tự học ECG (Baltazar & Hampton)',
    subtitle: '26 chương + Phụ lục sách gốc Baltazar · 150 ca ECG Hampton · 22 ca lâm sàng',
    badge: 'Tim mạch · Điện tâm đồ',
    accent: '#0284c7',
    stats: '27 bài (151 tiểu mục chi tiết) · 110 bài tập · 22 ca Baltazar · 150 ca ECG Hampton · 257 hình · 4 công cụ tính',
    appUrl: '/apps/tu-hoc/baltazar-hampton-ecg/index.html?v=1',
    description: 'Ứng dụng tự học Điện tâm đồ toàn diện từ giáo trình Basic and Bedside Electrocardiography (Romulo F. Baltazar) và bộ 150 ca ECG Hampton: 27 bài chi tiết kèm bảng so sánh tiêu chuẩn & ngọc lâm sàng tại giường, 110 bài tập cuối chương, 22 ca lâm sàng Baltazar, 150 ca ECG Hampton có phóng to lưới 1mm và 4 công cụ tính ECG.',
    highlights: [
      '27 bài giáo trình Baltazar (151 tiểu mục chi tiết + bảng tiêu chuẩn định lượng + ngọc lâm sàng) & 110 câu thực hành',
      '150 ca ECG Hampton (lọc độ khó, nhóm bệnh, trạng thái đã làm; chế độ Trắc nghiệm & Tự đọc đối chiếu; zoom 100%–250%)',
      '22 ca lâm sàng Baltazar + 4 công cụ tính ECG (Tần số tim đồng bộ, QTc 4 công thức theo giới, Trục điện tim có SVG, LVH)'
    ]
  },
  {
    slug: 'nckh',
    title: 'NCKH Academy — Tự học Nghiên cứu Khoa học Y – Dược – Sinh học',
    shortTitle: 'NCKH Academy',
    subtitle: 'Lộ trình 10 tuần · 5 giai đoạn · làm trọn 1 đề tài thực tế',
    badge: 'Nghiên cứu khoa học · Y – Dược',
    accent: '#2563eb',
    stats: '10 tuần · 5 giai đoạn · Quiz tự kiểm tra · 7 biểu mẫu · Từ điển thuật ngữ · Đề tài mẫu',
    appUrl: '/apps/tu-hoc/nckh/index.html',
    description: 'Khóa tự học Nghiên cứu khoa học từ con số 0: câu hỏi PICO/FINER, tra cứu y văn, thiết kế nghiên cứu, cỡ mẫu & codebook, đạo đức & đề cương, thống kê với Jamovi, viết IMRaD, liêm chính học thuật và bảo vệ trước hội đồng.',
    highlights: [
      'Giáo trình 10 tuần kèm quiz cuối tuần và theo dõi tiến độ trên trình duyệt',
      '7 biểu mẫu sẵn dùng: PICO/FINER, ma trận y văn, codebook, đề cương, STROBE, consent/CRF, slide bảo vệ',
      'Từ điển thuật ngữ, bảng tra nhanh thống kê, đề tài mẫu hoàn chỉnh, chạy offline'
    ]
  },
  {
    slug: 'acls',
    title: 'Thực hành Hồi sinh tim phổi nâng cao (ACLS 2025–2026)',
    shortTitle: 'Thực hành ACLS',
    subtitle: 'ILCOR CoSTR 2025 · AHA 2025 · ERC 2025',
    badge: 'Cấp cứu · Hồi sức',
    accent: '#0f4c81',
    stats: 'Cốt lõi ACLS · 12 ca lâm sàng thực chiến · Sổ tay tự suy ngẫm',
    appUrl: '/apps/acls-trainer.html',
    articleUrl: '/post/hoi-sinh-tim-phoi-nang-cao-acls-cap-nhat-2025-2026',
    articleLabel: '← Đọc bài tổng quan ACLS',
    description: 'Phần mềm tương tác học cốt lõi Hồi sinh tim phổi nâng cao (ACLS 2025–2026): lưu đồ phân nhánh nhịp sốc được/không sốc được, 5H–5T, thực chiến 12 ca lâm sàng mô phỏng và sổ tay tự suy ngẫm.',
    highlights: [
      'Hệ thống hóa cốt lõi ACLS 2025–2026 (BLS chất lượng cao, thuốc, lưu đồ & 5H–5T)',
      '12 ca lâm sàng thực chiến tương tác có phản hồi và giải thích chi tiết',
      'Sổ tay tự suy ngẫm lâm sàng có thể lưu trên trình duyệt và xuất Markdown'
    ]
  },
  {
    slug: 'cap-cuu-115',
    title: 'Cấp cứu 115 — Giả lập lâm sàng cấp cứu',
    shortTitle: 'Cấp cứu 115',
    subtitle: '111 ca cấp cứu · cây quyết định nhiều nhánh · nhiều kết cục',
    badge: 'Cấp cứu · Giả lập lâm sàng',
    accent: '#b91c1c',
    stats: '111 ca lâm sàng · Monitor ECG động · Dải ECG in giấy · Chấm điểm & sơ đồ cây',
    appUrl: '/apps/tu-hoc/cap-cuu-115/index.html?v=5',
    description: 'Giả lập lâm sàng 111 ca cấp cứu thường gặp (toàn bộ sách Case Studies in Emergency Medicine) (rối loạn đường huyết, rối loạn nhịp, ngừng tim, đột quỵ, hen, suy tim, COPD, đa chấn thương, phản vệ, ngộ độc, STEMI, sốc, bóc tách động mạch chủ, động kinh, xuất huyết tiêu hoá, thai ngoài tử cung, say nắng, sản phụ khoa, nhi khoa, mắt – tai mũi họng, đau lưng, đau đầu…): chọn phác đồ ở từng bước, cây quyết định nhiều nhánh dẫn tới các kết cục khác nhau.',
    highlights: [
      'Monitor sinh hiệu và ECG động thay đổi theo từng quyết định; dải ECG in giấy để tập đọc',
      'Phản hồi từng lựa chọn kèm liều thuốc và hướng dẫn (AHA, ESC, ADA, GINA, GOLD, ATLS, SSC, Thông tư 51/2017)',
      'Chấm điểm, checklist hành động then chốt, sơ đồ cây toàn ca và chế độ thi ẩn phản hồi'
    ]
  }
];

// Danh sách chuyên đề Tự học Thẩm mỹ nội khoa
// Cấu trúc mỗi mục: { slug, title, shortTitle, subtitle, badge, accent, stats, appUrl, articleUrl?, articleLabel?, description, highlights: [] }
const AESTHETIC_STUDY_MODULES = [
  {
    slug: 'botulinum-toxin-benedetto',
    title: 'Botulinum Toxin Lâm Sàng (Benedetto 3E) — Tự học & Giả lập Tiêm',
    shortTitle: 'Botulinum Toxin (Benedetto 3E)',
    subtitle: 'Trọn bộ Tập 1 & Tập 2 · 22 chương/phụ lục · 18 ca Giả lập Khám–Tiêm Botox',
    badge: 'Thẩm mỹ nội khoa · Benedetto 3E',
    accent: '#6d28d9',
    stats: '22 chương/phụ lục · 18 ca Giả lập Khám–Tiêm · 172 MCQ (24 Giải phẫu cơ + 24 Mẹo tiêm) · 60 Slide · 19 Tự luận · 107 Thuật ngữ',
    appUrl: '/apps/tu-hoc/botulinum-toxin/index.html?v=2',
    articleUrl: '/post/giai-phau-vung-mat-trong-tiem-botulinum-toxin',
    articleLabel: '← Đọc bài Giải phẫu tiêm BoNT',
    description: 'Ứng dụng tự học toàn diện 2 tập sách Botulinum Toxins in Clinical Aesthetic Practice 3E (Anthony V. Benedetto): hệ thống giả lập khám bệnh nhân, chọn vị trí & độ sâu trên bản đồ giải phẫu SVG tương tác, tính liều Ona/Abo/IncoBTX-A và phòng tránh vùng nguy hiểm.',
    highlights: [
      '18 ca Giả lập Khám & Tiêm Botox các vùng (Mặt trên, Mặt giữa, Mặt dưới–Cổ, Châu Á, Tăng tiết mồ hôi & Biến chứng) + Bảng tra nhanh phác đồ',
      '172 câu MCQ bám sát sách, gồm bộ chuyên sâu 24 câu Giải phẫu cơ & 24 câu Mẹo/Lưu ý an toàn khi tiêm',
      '60 Slide bài giảng 16:9, 19 Case tự luận kèm Rubric 10 điểm và 107 Flashcards 3D thuật ngữ Anh–Việt'
    ]
  },
  {
    slug: 'chat-lam-day-filler',
    title: 'Chất làm đầy (Dermal Fillers) — Giải phẫu vùng mặt & Kỹ thuật tiêm: Tự học & Giả lập Tiêm',
    shortTitle: 'Chất làm đầy · Giải phẫu & Kỹ thuật tiêm',
    subtitle: 'Trọn bộ 19 chương · 16 ca Giả lập Khám–Chọn filler–Tiêm theo từng vùng mặt',
    badge: 'Thẩm mỹ nội khoa · Dermal Fillers',
    accent: '#0d7377',
    stats: '19 chương · 16 ca Giả lập Tiêm · 188 MCQ · 87 Slide · 55 Spot Test · 36 Tự luận · 81 Thuật ngữ · 515 hình',
    appUrl: '/apps/tu-hoc/chat-lam-day-filler/index.html?v=4',
    description: 'Ứng dụng tự học toàn diện sách Dermal Fillers – Facial Anatomy and Injection Techniques: giải phẫu vùng mặt, đặc tính HA, kỹ thuật tiêm từng vùng, biến chứng và vùng nguy hiểm, kèm hệ thống giả lập bệnh nhân: khám gì, đánh giá gì, chọn filler gì, tiêm như thế nào.',
    highlights: [
      '16 ca Giả lập lâm sàng theo từng vùng mặt (thái dương, cung mày, trán, gian mày, má, rãnh lệ, mũi, môi, cằm, biến chứng...) theo 4 bước Khám → Đánh giá → Chọn filler → Tiêm',
      '188 câu MCQ, 55 ca Spot Test OSCE và Atlas 515 hình giải phẫu & kỹ thuật tiêm',
      '87 Slide bài giảng, 36 câu Tự luận kèm Rubric 10 điểm và 81 Flashcards thuật ngữ Anh–Việt'
    ]
  },
  {
    slug: 'dieu-chinh-filler-chao-cotofana',
    title: 'Điều chỉnh Chất làm đầy trong Thực hành Lâm sàng (Chao & Cotofana 2022) — Tự học',
    shortTitle: 'Điều chỉnh Chất làm đầy (Chao & Cotofana)',
    subtitle: 'Trọn bộ 14 chương (1–10, 11A–11C, 12) · Giải phẫu phân lớp, Kỹ thuật tiêm & Biến chứng',
    badge: 'Thẩm mỹ nội khoa · Chao & Cotofana',
    accent: '#0369a1',
    stats: '14 chương · 97 slide · 178 MCQ · 55 Spot Test · 29 Tự luận · 111 Thuật ngữ · 256 hình',
    appUrl: '/apps/tu-hoc/dieu-chinh-filler-chao-cotofana/index.html?v=1',
    description: 'Ứng dụng tự học toàn diện giáo trình Adapting Dermal Fillers in Clinical Practice (Chao, Cotofana & cs., 2022): nguyên lý chuẩn bị vật liệu, kỹ thuật tiêm cơ bản–nâng cao–mới, điều chỉnh theo 26 vùng giải phẫu, chỉ định đặc biệt, vật liệu, giới tính, độ tuổi, dân tộc (Âu–Á–Phi–Ấn) và phòng ngừa – xử trí biến chứng.',
    highlights: [
      'Đọc trọn bộ 14 chương tiếng Việt y khoa chuẩn xác kèm 256 hình phẫu tích xác, sơ đồ phân lớp & ảnh lâm sàng phóng to Lightbox',
      '178 câu MCQ chuẩn Sau đại học cân bằng 4 đáp án & 55 ca Spot Test OSCE ẩn chú thích gốc',
      '97 Slide bài giảng 16:9, 29 câu Tự luận/Case kèm Rubric 10 điểm và 111 Flashcards thuật ngữ Anh–Việt'
    ]
  },
  {
    slug: 'laser-da-lieu',
    title: 'Nguyên lý & Lựa chọn Điều trị Laser trong Da liễu (Lee 2020) — Tự học',
    shortTitle: 'Laser trong Da liễu (Lee 2020)',
    subtitle: 'Principles and Choice of Laser Treatment in Dermatology (bản dịch DA LIỄU THẨM MỸ GROUP) · 12 chương · Chú trọng da châu Á',
    badge: 'Thẩm mỹ nội khoa · Laser',
    accent: '#b45309',
    stats: '12 chương · 115 slide · 285 MCQ · 70 ca lâm sàng · 46 tự luận · 247 thuật ngữ · 161 hình',
    appUrl: '/apps/tu-hoc/laser-da-lieu/index.html?v=1',
    description: 'Ứng dụng tự học 12 chương về laser trong da liễu, chú trọng da châu Á: nguyên lý laser, tương tác laser–mô, quang nhiệt chọn lọc, tăng sắc tố sau viêm, da sẫm màu, laser mạch máu, sắc tố, triệt lông, trẻ hóa không xâm lấn, laser xâm lấn & vi điểm, sẹo và nám.',
    highlights: [
      'Tóm tắt có cấu trúc 12 chương, bảng thông số và lưu ý lâm sàng kèm 161 hình minh họa',
      '285 câu MCQ cân bằng 4 đáp án & 70 ca lâm sàng chọn laser/thông số',
      '115 slide, 46 câu tự luận kèm rubric 10 điểm và 247 flashcards Anh–Việt'
    ]
  }
];

const NOT_PLACEHOLDER_GDRIVE_SQL = "NOT (TRIM(REPLACE(REPLACE(COALESCE(content, ''), char(13), ''), char(10), '')) LIKE '[gdrive:%]' AND LENGTH(TRIM(REPLACE(REPLACE(COALESCE(content, ''), char(13), ''), char(10), ''))) <= 120)";
const NOT_PLACEHOLDER_GDRIVE_P_SQL = "NOT (TRIM(REPLACE(REPLACE(COALESCE(p.content, ''), char(13), ''), char(10), '')) LIKE '[gdrive:%]' AND LENGTH(TRIM(REPLACE(REPLACE(COALESCE(p.content, ''), char(13), ''), char(10), ''))) <= 120)";

function isPlaceholderGdriveContent(content) {
  const s = String(content || '').replace(/\r|\n/g, '').trim();
  return /^\[gdrive:[a-zA-Z0-9_-]{10,80}\]$/i.test(s);
}

function dedupeDocuments(rows) {
  const seen = new Map();
  for (const r of (rows || [])) {
    const key = `${String(r.title || '').trim().toLowerCase()}||${String(r.file_path || '').trim()}||${String(r.external_url || '').trim()}`;
    if (!seen.has(key)) {
      seen.set(key, r);
    } else {
      const prev = seen.get(key);
      if ((Number(r.download_count) || 0) > (Number(prev.download_count) || 0)) {
        seen.set(key, r);
      }
    }
  }
  return [...seen.values()];
}

const DERM_CATALOG_META = {
  'bolognia': { needGroup: 'nen-tang', topic: 'nen-tang', audience: 'bac-si', level: 'sau-dai-hoc', keywords: 'bolognia dermatology dai giao trinh nen tang da lieu srs mcq hinh anh' },
  'rook': { needGroup: 'nen-tang', topic: 'nen-tang', audience: 'bac-si', level: 'sau-dai-hoc', keywords: 'rook textbook dermatology 2024 dai giao trinh nen tang da lieu ban dich' },
  'fitzpatrick': { needGroup: 'nen-tang', topic: 'nen-tang', audience: 'bac-si', level: 'sau-dai-hoc', keywords: 'fitzpatrick dermatology 9e dai giao trinh nen tang da lieu srs mcq' },
  'gia-lap-lam-sang': { needGroup: 'luyen-ca', topic: 'ca-lam-sang', audience: 'bac-si', level: 'sau-dai-hoc', keywords: 'gia lap lam sang clinical simulation ca benh tham dinh 100 cases dermatology' },
  'sti-clinic-pro': { needGroup: 'luyen-ca', topic: 'ca-lam-sang', extraTopics: ['sti-nhiem-trung'], audience: 'bac-si', level: 'sau-dai-hoc', keywords: 'sti clinic pro hoa lieu phong kham giang mai lau chlamydia hpv cdc who byt' },
  '100-ca-lam-sang-da-lieu': { needGroup: 'luyen-ca', topic: 'ca-lam-sang', audience: 'bac-si', level: 'co-ban', keywords: '100 ca lam sang da lieu morris jones cases in dermatology trac nghiem mcq' },
  'dermatology-diaries': { needGroup: 'luyen-ca', topic: 'ca-lam-sang', audience: 'bac-si', level: 'co-ban', keywords: 'dermatology diaries 100 ca lam sang jeong hinh anh spot test osce' },
  'benh-ly-mong': { needGroup: 'chuyen-de', topic: 'mong-toc', audience: 'bac-si', level: 'chuyen-sau', keywords: 'benh ly mong baran nail disorders onychomycosis sinh thiet phau thuat mong' },
  'nail-disorders-singal': { needGroup: 'chuyen-de', topic: 'mong-toc', audience: 'bac-si', level: 'chuyen-sau', keywords: 'nail disorders singal benh ly mong toan dien onychoscopy vay nen lichen' },
  'phau-thuat-mong-richert': { needGroup: 'chuyen-de', topic: 'mong-toc', audience: 'bac-si', level: 'chuyen-sau', keywords: 'phau thuat mong nail surgery richert haneke ngoai khoa mong vo cam' },
  'benh-ly-mong-nhi-khoa-baran': { needGroup: 'chuyen-de', topic: 'mong-toc', extraTopics: ['sac-to-nhi'], audience: 'bac-si', level: 'chuyen-sau', keywords: 'benh ly mong nhi khoa pediatric nail disorders baran tre em melanonychia' },
  'benh-ly-toc-da-dau': { needGroup: 'chuyen-de', topic: 'mong-toc', audience: 'bac-si', level: 'chuyen-sau', keywords: 'benh ly toc da dau hair scalp dawber rung toc trichology nam toc' },
  'nhiem-trung-da': { needGroup: 'chuyen-de', topic: 'sti-nhiem-trung', audience: 'bac-si', level: 'sau-dai-hoc', keywords: 'nhiem trung da skin infections hall vi khuan nam virus ky sinh trung sti' },
  'da-lieu-std-sardana': { needGroup: 'chuyen-de', topic: 'sti-nhiem-trung', audience: 'bac-si', level: 'sau-dai-hoc', keywords: 'da lieu std sardana sexually transmitted diseases hiv sti nam phong lao da' },
  'harper-da-lieu-nhi': { needGroup: 'chuyen-de', topic: 'sac-to-nhi', audience: 'bac-si', level: 'chuyen-sau', keywords: 'harper da lieu nhi khoa pediatric dermatology so sinh viem da co dia u mau' },
  'tang-sac-to-rigopoulos': { needGroup: 'chuyen-de', topic: 'sac-to-nhi', audience: 'bac-si', level: 'chuyen-sau', keywords: 'tang sac to da hyperpigmentation rigopoulos ram ma nam melanin wood laser' },
  'giam-sac-to-nicolaidou': { needGroup: 'chuyen-de', topic: 'sac-to-nhi', audience: 'bac-si', level: 'chuyen-sau', keywords: 'giam sac to da hypopigmentation nicolaidou bach bien vitiligo bach tang phong' }
};

const INTERNAL_CATALOG_META = {
  'harrison': { topic: 'noi-khoa', audience: 'bac-si', level: 'sau-dai-hoc', keywords: 'harrison internal medicine 2025 noi khoa dai giao trinh srs mcq' },
  'baltazar-hampton-ecg': { topic: 'noi-khoa', audience: 'bac-si', level: 'sau-dai-hoc', keywords: 'baltazar hampton ecg dien tam do tim mach 150 ca stemi loan nhip block qtc truc dien tim lvh' },
  'nckh': { topic: 'nckh', audience: 'bac-si', level: 'co-ban', keywords: 'nckh academy nghien cuu khoa hoc pico finer jamovi imrad strobe' },
  'acls': { topic: 'cap-cuu', audience: 'bac-si', level: 'co-ban', keywords: 'acls 2025 2026 hoi sinh tim phoi cap cuu aha erc ilcor 5h 5t' },
  'cap-cuu-115': { topic: 'cap-cuu', audience: 'bac-si', level: 'sau-dai-hoc', keywords: 'cap cuu 115 emergency medicine ecg stemi soc phan ve dot quy gia lap' }
};

const AESTHETIC_CATALOG_META = {
  'botulinum-toxin-benedetto': { topic: 'tham-my', audience: 'bac-si', level: 'sau-dai-hoc', keywords: 'botulinum toxin botox benedetto giai phau co gia lap tiem ona abo inco' },
  'chat-lam-day-filler': { topic: 'tham-my', audience: 'bac-si', level: 'sau-dai-hoc', keywords: 'dermal fillers chat lam day ha tiem filler giai phau vung mat bien chung' },
  'dieu-chinh-filler-chao-cotofana': { topic: 'tham-my', audience: 'bac-si', level: 'chuyen-sau', keywords: 'adapting dermal fillers chao cotofana 2022 phan lop da chau a bien chung' },
  'laser-da-lieu': { topic: 'tham-my', audience: 'bac-si', level: 'chuyen-sau', keywords: 'laser dermatology lee 2020 da chau a pih nam seo quang nhiet chon loc' }
};

for (const b of DERM_STUDY_BOOKS) Object.assign(b, DERM_CATALOG_META[b.slug] || { needGroup: 'chuyen-de', topic: 'nen-tang', audience: 'bac-si', level: 'sau-dai-hoc', keywords: '' });
for (const m of INTERNAL_MED_MODULES) Object.assign(m, INTERNAL_CATALOG_META[m.slug] || { topic: 'noi-khoa', audience: 'bac-si', level: 'sau-dai-hoc', keywords: '' });
for (const m of AESTHETIC_STUDY_MODULES) Object.assign(m, AESTHETIC_CATALOG_META[m.slug] || { topic: 'tham-my', audience: 'bac-si', level: 'sau-dai-hoc', keywords: '' });

const asyncHandler = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function resolveUploadFilePath(req, urlPath) {
  const uploadRoot = req.app.locals.uploadRoot || path.join(__dirname, '..', 'public', 'uploads');
  const rel = String(urlPath || '').replace(/^\/uploads\/?/, '');
  return path.join(uploadRoot, rel);
}

function toAbsoluteUrl(baseUrl, target) {
  if (!target) return '';
  if (/^https?:\/\//i.test(target)) return target;
  return baseUrl + (target.startsWith('/') ? target : '/' + target);
}

async function getAuthor() {
  return db.prepare('SELECT display_name, bio, avatar FROM users LIMIT 1').get();
}

// Chuẩn hóa URL công khai: bỏ dấu gạch chéo cuối (trừ trang chủ) bằng redirect 301.
router.use((req, res, next) => {
  if ((req.method === 'GET' || req.method === 'HEAD') && req.path.length > 1 && req.path.endsWith('/')) {
    const cleanPath = req.path.replace(/\/+$/, '') || '/';
    const qsIndex = req.originalUrl.indexOf('?');
    const query = qsIndex >= 0 ? req.originalUrl.slice(qsIndex) : '';
    return res.redirect(301, cleanPath + query);
  }
  next();
});

// Shared layout data for all public blog pages (batched & cached 60s)
router.use(asyncHandler(async (req, res, next) => {
  if (
    req.path === '/robots.txt' ||
    req.path === '/sitemap.xml' ||
    /^\/documents\/\d+\/download$/.test(req.path)
  ) {
    return next();
  }
  const settings = res.locals.settings || {};
  const layout = await siteCache.getOrLoad('layout', 60000, async () => {
    const [authorRows, categories, recentPosts, popularPosts] = await db.batch([
      { sql: 'SELECT display_name, bio, avatar FROM users LIMIT 1' },
      {
        sql: `
          SELECT c.*, COUNT(p.id) as post_count 
          FROM categories c LEFT JOIN posts p ON c.id = p.category_id AND p.status = 'published' AND ${NOT_PLACEHOLDER_GDRIVE_P_SQL}
          GROUP BY c.id ORDER BY c.sort_order, c.id
        `
      },
      {
        sql: `
          SELECT id, title, slug, cover_image, published_at, view_count
          FROM posts WHERE status = 'published' AND ${NOT_PLACEHOLDER_GDRIVE_SQL}
          ORDER BY published_at DESC LIMIT 8
        `
      },
      {
        sql: `
          SELECT id, title, slug, cover_image, published_at, view_count
          FROM posts WHERE status = 'published' AND ${NOT_PLACEHOLDER_GDRIVE_SQL}
          ORDER BY view_count DESC, published_at DESC LIMIT 8
        `
      }
    ]);
    return {
      author: authorRows[0] || null,
      categories,
      recentPosts,
      popularPosts
    };
  });

  res.locals.author = layout.author;
  res.locals.categories = layout.categories;
  res.locals.recentPosts = layout.recentPosts;
  res.locals.popularPosts = layout.popularPosts;
  res.locals.allowComments = settings.allow_comments !== '0';
  res.locals.allowQuestions = true; // Reopened by BS. Lam on 2026-12-24
  res.locals.allowSocialSharing = settings.allow_social_sharing !== '0';
  res.locals.ogImage = toAbsoluteUrl(res.locals.baseUrl || '', '/images/banner.jpg');
  res.locals.ogType = 'website';
  const cleanPath = req.path.length > 1 ? req.path.replace(/\/+$/, '') : req.path;
  res.locals.canonicalUrl = (res.locals.baseUrl || '') + cleanPath;
  next();
}));

// SEO: robots.txt & sitemap.xml
router.get('/robots.txt', (req, res) => {
  const settings = res.locals.settings || {};
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('text/plain');
  if (settings.site_maintenance_mode === '1') {
    return res.send('User-agent: *\nDisallow: /\n');
  }
  res.send(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /auth\nDisallow: /api/\nSitemap: ${res.locals.baseUrl}/sitemap.xml\n`);
});

router.get('/sitemap.xml', asyncHandler(async (req, res) => {
  const baseUrl = res.locals.baseUrl || '';
  const xml = await siteCache.getOrLoad('sitemap:' + baseUrl, 300000, async () => {
    const [posts, cats] = await db.batch([
      { sql: `SELECT slug, updated_at, published_at FROM posts WHERE status = 'published' AND ${NOT_PLACEHOLDER_GDRIVE_SQL} ORDER BY published_at DESC` },
      { sql: 'SELECT slug FROM categories' }
    ]);

    const urls = [
      { loc: `${baseUrl}/`, priority: '1.0' },
      { loc: `${baseUrl}/gioi-thieu`, priority: '0.8' },
      { loc: `${baseUrl}/hoi-dap`, priority: '0.8' },
      { loc: `${baseUrl}/documents`, priority: '0.8' },
      { loc: `${baseUrl}/app-thu-vi`, priority: '0.7' },
      { loc: `${baseUrl}/tu-hoc-noi-khoa`, priority: '0.8' },
      ...INTERNAL_MED_MODULES.map(m => ({ loc: `${baseUrl}/tu-hoc-noi-khoa/${m.slug}`, priority: '0.8' })),
      { loc: `${baseUrl}/tu-hoc-tham-my-noi-khoa`, priority: '0.8' },
      ...AESTHETIC_STUDY_MODULES.map(m => ({ loc: `${baseUrl}/tu-hoc-tham-my-noi-khoa/${m.slug}`, priority: '0.8' })),
      { loc: `${baseUrl}/tu-hoc`, priority: '0.8' },
      ...DERM_STUDY_BOOKS.map(b => ({ loc: `${baseUrl}/tu-hoc/${b.slug}`, priority: '0.8' })),
      ...loadGuidelines().items.map(g => ({ loc: `${baseUrl}/guideline-moi/xem/${g.slug}`, priority: '0.7' }))
    ];
    cats.forEach(c => urls.push({ loc: `${baseUrl}/category/${c.slug}`, priority: '0.7' }));
    posts.forEach(p => {
      const rawDate = String(p.updated_at || p.published_at || '').slice(0, 10);
      const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : '';
      urls.push({
        loc: `${baseUrl}/post/${p.slug}`,
        lastmod,
        priority: '0.9'
      });
    });

    const uniqueUrls = [...new Map(urls.map(u => [u.loc, u])).values()];
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      uniqueUrls.map(u => `  <url><loc>${u.loc.replace(/&/g, '&amp;')}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}<priority>${u.priority}</priority></url>`).join('\n') +
      `\n</urlset>`;
  });
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('application/xml').send(xml);
}));

// Home page (single batched query & cached 60s, no N+1 or SELECT p.*)
router.get('/', asyncHandler(async (req, res) => {
  const { settings, categories } = res.locals;

  const homeData = await siteCache.getOrLoad('home', 60000, async () => {
    const [pinnedPosts, rankedCatPosts, uncategorizedPosts, latestDocuments] = await db.batch([
      {
        sql: `
          SELECT ${POST_LIST_COLS}, c.name as category_name, c.slug as category_slug, c.color as category_color,
                 u.display_name as author_name
          FROM posts p
          LEFT JOIN categories c ON p.category_id = c.id
          LEFT JOIN users u ON p.author_id = u.id
          WHERE p.status = 'published' AND p.is_pinned = 1 AND ${NOT_PLACEHOLDER_GDRIVE_P_SQL}
          ORDER BY p.published_at DESC LIMIT 3
        `
      },
      {
        sql: `
          SELECT * FROM (
            SELECT p.id, p.title, p.slug, p.excerpt, p.cover_image, p.category_id, p.is_pinned, p.view_count, p.published_at,
                   u.display_name as author_name,
                   ROW_NUMBER() OVER (PARTITION BY p.category_id ORDER BY p.is_pinned DESC, p.published_at DESC) as rn
            FROM posts p
            LEFT JOIN users u ON p.author_id = u.id
            WHERE p.status = 'published' AND p.category_id IS NOT NULL AND ${NOT_PLACEHOLDER_GDRIVE_P_SQL}
          ) ranked WHERE rn <= 5 ORDER BY is_pinned DESC, published_at DESC
        `
      },
      {
        sql: `
          SELECT p.id, p.title, p.slug, p.excerpt, p.cover_image, p.category_id, p.is_pinned, p.view_count, p.published_at,
                 u.display_name as author_name
          FROM posts p
          LEFT JOIN users u ON p.author_id = u.id
          WHERE p.status = 'published' AND p.category_id IS NULL AND ${NOT_PLACEHOLDER_GDRIVE_P_SQL}
          ORDER BY p.published_at DESC LIMIT 5
        `
      },
      {
        sql: `
          SELECT id, title, description, file_path, file_name, file_size, file_type, external_url, category, download_count, created_at
          FROM documents ORDER BY created_at DESC, id ASC LIMIT 24
        `
      }
    ]);

    const byCat = new Map();
    for (const row of rankedCatPosts) {
      if (!byCat.has(row.category_id)) byCat.set(row.category_id, []);
      byCat.get(row.category_id).push(row);
    }

    return {
      pinnedPosts,
      byCat,
      uncategorizedPosts,
      latestDocuments: dedupeDocuments(latestDocuments).slice(0, 6)
    };
  });

  const categorySections = categories
    .map(cat => ({ category: cat, posts: homeData.byCat.get(cat.id) || [] }))
    .filter(sec => sec.posts.length > 0);

  res.render('blog/home', {
    title: settings.blog_name || 'BS. Ngô Văn Phúc Lâm',
    isHomePage: true,
    pinnedPosts: homeData.pinnedPosts,
    categorySections,
    uncategorizedPosts: homeData.uncategorizedPosts,
    latestDocuments: homeData.latestDocuments
  });
}));

// Redirect cũ & trang thư viện Guideline mới (43 PDF tiếng Việt + bài tóm tắt)
router.get('/category/guideline-da-lieu', (req, res) => {
  const qsIdx = req.originalUrl.indexOf('?');
  const qs = qsIdx >= 0 ? req.originalUrl.slice(qsIdx) : '';
  res.redirect(301, '/category/guideline-moi' + qs);
});

router.get('/guideline-moi', (req, res) => {
  const qsIdx = req.originalUrl.indexOf('?');
  const qs = qsIdx >= 0 ? req.originalUrl.slice(qsIdx) : '';
  res.redirect(301, '/category/guideline-moi' + qs);
});

router.get('/guideline-da-lieu', (req, res) => {
  const qsIdx = req.originalUrl.indexOf('?');
  const qs = qsIdx >= 0 ? req.originalUrl.slice(qsIdx) : '';
  res.redirect(301, '/category/guideline-moi' + qs);
});

router.get('/category/kien-thuc-y-khoa', (req, res) => res.redirect(301, '/category/noi-khoa'));
router.get('/category/suc-khoe-cong-dong', (req, res) => res.redirect(301, '/category/noi-khoa'));
router.get('/category/ca-lam-sang', (req, res) => res.redirect(301, '/tu-hoc/gia-lap-lam-sang'));

router.get('/guideline-moi/xem/:slug', (req, res) => {
  const item = findGuidelineBySlug(req.params.slug);
  if (!item) {
    return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Tài liệu Guideline không tồn tại.' });
  }
  res.render('blog/guideline-viewer', {
    title: `${item.title} — Guideline mới`,
    metaDescription: item.description || `${item.title} (${item.org}, ${item.year})`,
    item
  });
});

router.get('/category/guideline-moi', asyncHandler(async (req, res) => {
  const category = await db.prepare('SELECT * FROM categories WHERE slug = ?').get('guideline-moi')
    || { name: 'Guideline mới', slug: 'guideline-moi', description: 'Thư viện phác đồ Bộ Y tế Việt Nam & bản dịch tiếng Việt các Guideline quốc tế mới nhất.' };

  const lib = loadGuidelines();
  const validSpecialties = new Set(lib.specialties.map(s => s.id));
  const currentSpecialty = validSpecialties.has(req.query.specialty) ? req.query.specialty : 'all';
  const currentSource = (req.query.source === 'intl' || req.query.source === 'byt') ? req.query.source : 'all';

  const groupedSpecialties = lib.specialties
    .filter(sp => currentSpecialty === 'all' || sp.id === currentSpecialty)
    .map(sp => {
      const items = lib.items.filter(it =>
        it.specialty === sp.id &&
        (currentSource === 'all' || it.sourceType === currentSource)
      );
      return { specialty: sp, items };
    })
    .filter(g => g.items.length > 0);

  let posts = [];
  if (category.id) {
    posts = await db.prepare(`
      SELECT ${POST_LIST_COLS}, c.name as category_name, c.slug as category_slug, c.color as category_color,
             u.display_name as author_name,
             (SELECT COUNT(*) FROM comments WHERE post_id = p.id AND status = 'approved') as comment_count
      FROM posts p 
      LEFT JOIN categories c ON p.category_id = c.id 
      LEFT JOIN users u ON p.author_id = u.id
      WHERE p.status = 'published' AND p.category_id = ? AND ${NOT_PLACEHOLDER_GDRIVE_P_SQL}
      ORDER BY p.is_pinned DESC, p.published_at DESC
    `).all(category.id);
  }

  res.render('blog/guidelines', {
    title: category.name,
    metaDescription: category.description || res.locals.settings.blog_description,
    category,
    posts,
    specialties: lib.specialties,
    counts: lib.counts,
    groupedSpecialties,
    currentSpecialty,
    currentSource
  });
}));

// Category page
router.get('/category/:slug', asyncHandler(async (req, res) => {
  const category = await db.prepare('SELECT * FROM categories WHERE slug = ?').get(req.params.slug);
  if (!category) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Danh mục không tồn tại.' });

  if (req.query.page === '1') {
    return res.redirect(301, `/category/${encodeURIComponent(category.slug)}`);
  }

  const perPage = parseInt(res.locals.settings.posts_per_page) || 10;
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const offset = (page - 1) * perPage;

  const [countRows, posts] = await db.batch([
    {
      sql: `SELECT COUNT(*) as count FROM posts WHERE status = 'published' AND category_id = ? AND ${NOT_PLACEHOLDER_GDRIVE_SQL}`,
      args: [category.id]
    },
    {
      sql: `
        SELECT ${POST_LIST_COLS}, c.name as category_name, c.slug as category_slug, c.color as category_color,
               u.display_name as author_name,
               (SELECT COUNT(*) FROM comments WHERE post_id = p.id AND status = 'approved') as comment_count
        FROM posts p 
        LEFT JOIN categories c ON p.category_id = c.id 
        LEFT JOIN users u ON p.author_id = u.id
        WHERE p.status = 'published' AND p.category_id = ? AND ${NOT_PLACEHOLDER_GDRIVE_P_SQL}
        ORDER BY p.is_pinned DESC, p.published_at DESC
        LIMIT ? OFFSET ?
      `,
      args: [category.id, perPage, offset]
    }
  ]);

  const totalPosts = countRows[0] ? countRows[0].count : 0;
  const totalPages = Math.ceil(totalPosts / perPage);

  if (page > 1 && (totalPages === 0 || page > totalPages)) {
    return res.status(404).render('error', {
      title: 'Không tìm thấy',
      message: 'Trang danh mục không tồn tại.',
      metaRobots: 'noindex, nofollow',
      canonicalUrl: ''
    });
  }

  const canonicalUrl = page > 1
    ? `${res.locals.baseUrl}/category/${category.slug}?page=${page}`
    : `${res.locals.baseUrl}/category/${category.slug}`;

  res.render('blog/category', {
    title: page > 1 ? `${category.name} — Trang ${page}` : category.name,
    metaDescription: category.description || res.locals.settings.blog_description,
    canonicalUrl,
    category,
    posts,
    page,
    totalPages
  });
}));

const LEGACY_POST_REDIRECTS = {
  'ung-dung-hoc-va-thuc-chien-acls-2025-2026': '/post/hoi-sinh-tim-phoi-nang-cao-acls-cap-nhat-2025-2026',
  'nhung-dem-truc-binh-yen-va-ly-ca-phe-sang': '/category/tan-man-cuoc-song',
  'lang-nghe-benh-nhan-truoc-khi-dat-but-ke-don': '/post/chao-mung-den-voi-website-bs-lam',
  'bai-viet-co-nhung-google-drive': '/documents'
};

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

  if (!post || isPlaceholderGdriveContent(post.content)) {
    const slugParam = String(req.params.slug || '');
    if (LEGACY_POST_REDIRECTS[slugParam]) {
      return res.redirect(301, LEGACY_POST_REDIRECTS[slugParam]);
    }
    if (/^bai-viet-co-nhung-google-drive-\d+$/.test(slugParam) || (post && isPlaceholderGdriveContent(post.content))) {
      return res.redirect(301, '/documents');
    }
    return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Bài viết không tồn tại.' });
  }

  // Fire-and-forget view count increment so rendering is never blocked by a DB write
  db.prepare('UPDATE posts SET view_count = view_count + 1 WHERE id = ?').run(post.id).catch(() => {});
  post.view_count = (post.view_count || 0) + 1;

  const batchQueries = [
    {
      sql: "SELECT * FROM comments WHERE post_id = ? AND status = 'approved' ORDER BY created_at DESC",
      args: [post.id]
    },
    {
      sql: `
        SELECT p.id, p.title, p.slug, p.excerpt, p.cover_image, p.published_at, p.view_count,
               c.name as category_name, c.color as category_color
        FROM posts p LEFT JOIN categories c ON p.category_id = c.id
        WHERE p.status = 'published' AND ${NOT_PLACEHOLDER_GDRIVE_P_SQL} AND p.id != ?
        ORDER BY p.published_at DESC LIMIT 6
      `,
      args: [post.id]
    }
  ];
  if (post.category_id) {
    batchQueries.push({
      sql: `
        SELECT p.id, p.title, p.slug, p.excerpt, p.cover_image, p.published_at, p.view_count,
               c.name as category_name, c.color as category_color
        FROM posts p LEFT JOIN categories c ON p.category_id = c.id
        WHERE p.status = 'published' AND ${NOT_PLACEHOLDER_GDRIVE_P_SQL} AND p.id != ? AND p.category_id = ?
        ORDER BY p.published_at DESC LIMIT 6
      `,
      args: [post.id, post.category_id]
    });
  }

  const batchResults = await db.batch(batchQueries);
  const comments = batchResults[0];
  const fallbackRelated = batchResults[1];
  const categoryRelated = batchResults[2] || [];
  const relatedPosts = categoryRelated.length > 0 ? categoryRelated : fallbackRelated;

  const { html: rawHtml, toc } = renderArticleMarkdown(post.content, { withToc: true });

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
    metaDescription: 'Giới thiệu BS. Ngô Văn Phúc Lâm, bác sĩ chuyên khoa Da liễu với nền tảng Nội khoa, cùng định hướng chia sẻ kiến thức y khoa và thẩm mỹ nội khoa.',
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
    metaDescription: 'Đặt câu hỏi Da liễu, Nội khoa và thẩm mỹ nội khoa cho BS. Ngô Văn Phúc Lâm; câu trả lời được bác sĩ duyệt trước khi gửi, không thay thế khám trực tiếp hay cấp cứu.',
    faqs,
    specialties,
    currentSpecialty: specialty,
    sent: req.query.sent === '1',
    error: req.query.error || null
  });
}));

// Các app thú vị (Công cụ bổ trợ): dữ liệu ở data/app-thu-vi.json
router.get('/app-thu-vi', (req, res) => {
  res.render('blog/app-thu-vi', {
    title: 'Các app thú vị',
    metaDescription: 'Các ứng dụng và công cụ trực tuyến do BS. Ngô Văn Phúc Lâm phát triển phục vụ học tập, tra cứu và hỗ trợ thực hành y khoa.',
    apps: loadApps()
  });
});

// Documents & Sharing page
router.get('/documents', asyncHandler(async (req, res) => {
  const category = req.query.category || 'all';

  let documents;
  if (category !== 'all') {
    documents = await db.prepare('SELECT * FROM documents WHERE category = ? ORDER BY created_at DESC, id DESC').all(category);
  } else {
    documents = await db.prepare('SELECT * FROM documents ORDER BY created_at DESC, id DESC').all();
  }

  documents = dedupeDocuments(documents).map(d => {
    const drive = d.external_url ? extractDriveInfo(d.external_url) : { isDrive: false };
    return { ...d, drive };
  });

  const docCategories = await db.prepare('SELECT DISTINCT category FROM documents ORDER BY category').all();

  res.render('blog/documents', {
    title: 'Tài liệu & Chia sẻ',
    metaDescription: 'Kho tài liệu chuyên môn Nội khoa, Da liễu, thẩm mỹ nội khoa, bài giảng và liên kết hữu ích do BS. Ngô Văn Phúc Lâm chia sẻ.',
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

// Legacy ACLS trainer URL redirect to Internal Medicine self-study hub
router.get('/acls-trainer', (req, res) => {
  res.redirect(301, '/tu-hoc-noi-khoa/acls');
});

function attachPricingMeta(list, settings) {
  return (list || []).map(item => {
    const app = getAppBySlug(item.slug);
    const priceVnd = getEffectivePriceVnd(app, settings);
    return {
      ...item,
      priceVnd,
      priceFormatted: formatVnd(priceVnd),
      isTextbook: Boolean(app && app.tier === 'textbook'),
      freeChapters: (app && app.freeChapters) || 3
    };
  });
}

// Public Internal Medicine self-study hub & viewer pages
router.get('/tu-hoc-noi-khoa', (req, res) => {
  res.render('blog/tu-hoc-noi-khoa', {
    title: 'Trung tâm Tự học Nội khoa',
    metaDescription: 'Không gian tự học Nội khoa tương tác dành cho bác sĩ và nhân viên y tế: Thực hành Hồi sinh tim phổi nâng cao (ACLS 2025–2026), giả lập lâm sàng Cấp cứu 115 và các chuyên đề Nội khoa chuyên sâu.',
    modules: attachPricingMeta(INTERNAL_MED_MODULES, res.locals.settings)
  });
});

router.get('/tu-hoc-noi-khoa/:slug', (req, res) => {
  const mods = attachPricingMeta(INTERNAL_MED_MODULES, res.locals.settings);
  const mod = mods.find(m => m.slug === req.params.slug);
  if (!mod) {
    return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Chuyên đề tự học Nội khoa không tồn tại.' });
  }
  res.render('blog/tu-hoc-noi-khoa-viewer', {
    title: mod.title,
    metaDescription: mod.description,
    mod,
    modules: mods
  });
});

// Public Aesthetic Medicine self-study hub & viewer pages
router.get('/tu-hoc-tham-my-noi-khoa', (req, res) => {
  res.render('blog/tu-hoc-tham-my-noi-khoa', {
    title: 'Trung tâm Tự học Thẩm mỹ nội khoa',
    metaDescription: 'Không gian tự học Thẩm mỹ nội khoa tương tác dành cho bác sĩ: giải phẫu vùng mặt, botulinum toxin, chất làm đầy HA, biostimulators, mesotherapy, peel hóa học và thiết bị năng lượng.',
    modules: attachPricingMeta(AESTHETIC_STUDY_MODULES, res.locals.settings)
  });
});

router.get('/tu-hoc-tham-my-noi-khoa/:slug', (req, res) => {
  const mods = attachPricingMeta(AESTHETIC_STUDY_MODULES, res.locals.settings);
  const mod = mods.find(m => m.slug === req.params.slug);
  if (!mod) {
    return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Chuyên đề tự học Thẩm mỹ nội khoa không tồn tại.' });
  }
  res.render('blog/tu-hoc-tham-my-noi-khoa-viewer', {
    title: mod.title,
    metaDescription: mod.description,
    mod,
    modules: mods
  });
});

// Public Dermatology self-study hub & viewer pages
router.get('/tu-hoc', (req, res) => {
  res.render('blog/tu-hoc', {
    title: 'Trung tâm Tự học Da liễu',
    metaDescription: 'Bộ 7 ứng dụng tự học Bệnh học Da liễu tương tác (Bolognia, Rook, Fitzpatrick, Baran, Dawber, Hall, Dermatology Diaries): Điểm cốt yếu lặp lại ngắt quãng, MCQ, câu hỏi nhìn hình, Spot Test OSCE, Slide và Flashcards.',
    books: attachPricingMeta(DERM_STUDY_BOOKS, res.locals.settings)
  });
});

router.get('/tu-hoc/:slug', (req, res) => {
  const books = attachPricingMeta(DERM_STUDY_BOOKS, res.locals.settings);
  const book = books.find(b => b.slug === req.params.slug);
  if (!book) {
    return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Ứng dụng tự học không tồn tại.' });
  }
  res.render('blog/tu-hoc-viewer', {
    title: book.title,
    metaDescription: book.description,
    book,
    books
  });
});

// Search
router.get('/search', asyncHandler(async (req, res) => {
  const q = req.query.q || '';

  let posts = [];
  if (q.trim()) {
    posts = await db.prepare(`
      SELECT ${POST_LIST_COLS}, c.name as category_name, c.slug as category_slug, c.color as category_color,
             u.display_name as author_name,
             (SELECT COUNT(*) FROM comments WHERE post_id = p.id AND status = 'approved') as comment_count
      FROM posts p 
      LEFT JOIN categories c ON p.category_id = c.id 
      LEFT JOIN users u ON p.author_id = u.id
      WHERE p.status = 'published' AND ${NOT_PLACEHOLDER_GDRIVE_P_SQL} AND (p.title LIKE ? OR p.content LIKE ? OR p.excerpt LIKE ?)
      ORDER BY p.published_at DESC
    `).all(`%${q}%`, `%${q}%`, `%${q}%`);
  }

  res.render('blog/search', { title: 'Tìm kiếm', metaRobots: 'noindex, follow', canonicalUrl: '', posts, query: q });
}));

module.exports = router;
