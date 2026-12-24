// Kiểm thử DermaSpec VN v2.0:
// 1. Kiểm tra tĩnh & cú pháp bundle public/apps/dermaspec/index.html (98 bệnh, 99 data:image/, không còn a=!0, có gemini-study.js)
// 2. Kiểm tra public/js/gemini-study.js bật cho /apps/dermaspec/
// 3. Kiểm tra E2E HTTP cho 5 endpoint trong routes/dermaspec.js với mock Gemini HTTP server cục bộ (không gọi mạng ngoài)
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const vm = require('vm');
const express = require('express');

async function run() {
  // --- Phần 1: Kiểm tra tĩnh public/apps/dermaspec/index.html ---
  const htmlPath = path.join(__dirname, '..', 'public', 'apps', 'dermaspec', 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');

  assert(html.includes('id="dermaspec-v2-styles"'), 'Thiếu CSS v2 (#dermaspec-v2-styles)');
  assert(html.includes('/js/gemini-study.js'), 'Thiếu script /js/gemini-study.js');
  assert(html.includes('dermaspec-gemini-study-slot'), 'Thiếu khe gắn nút Mời Gemini học cùng');
  assert(html.includes('__dermaspecGetStudyContext'), 'Thiếu hàm __dermaspecGetStudyContext');
  assert(html.includes('__dsComputeLearningBoost'), 'Thiếu hàm __dsComputeLearningBoost');
  assert(html.includes('__dsOpenGeminiSideTab'), 'Thiếu hàm __dsOpenGeminiSideTab');
  assert(!html.includes('split(/s+/)'), 'Không được để regex split(/s+/) bị mất backslash');
  assert(html.includes('/api/dermaspec/feedback'), 'Thiếu kết nối /api/dermaspec/feedback');
  assert(html.includes('/api/dermaspec/learning-memory'), 'Thiếu kết nối /api/dermaspec/learning-memory');

  // --- Phần 1b: Chạy thật bk() và wb() trong sandbox vm (bắt lỗi TDZ/runtime Ngoại tuyến) ---
  const iDn = html.indexOf('var Dn=[{id:"vay-nen-mang"');
  const iJxg = html.indexOf('u-hat-vang-tre-em-jxg', iDn);
  const iDnEnd = html.indexOf('];', iJxg) + 2;
  const iDollarY = html.indexOf('function $y(');
  const iKl = html.indexOf('async function kl(');
  const iFk = html.indexOf('function fk(');
  const iPk = html.indexOf('var pk=[');
  const iYk = html.indexOf('function yk(');
  const iWbEnd = html.indexOf('var L=un(Nn(),1)', iYk);
  const iHd = html.indexOf('function hd(){', iWbEnd);
  const iKk = html.indexOf('async function kk(', iHd);

  const storage = {};
  const sandbox = {
    window: null,
    localStorage: {
      getItem: k => (k in storage ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); },
      removeItem: k => { delete storage[k]; }
    },
    kl: async imgs => (imgs && imgs.length ? {
      analyzedCount: imgs.length, usedRoiCount: 1,
      erythemaIndex: 62, scaleRoughnessIndex: 55, whiteDepigmentationRatio: 12,
      yellowCrustRatio: 8, annularRingScore: 48, specularVesicleScore: 6,
      borderContrastScore: 58, darkPigmentRatio: 14, hypopigmentationContrast: 10,
      summaryNotes: ['Đo ảnh giả lập thành công.']
    } : null)
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  const iPkOnlyEnd = html.indexOf('function yk(', iPk);
  const cleanEngine = [
    html.slice(iDn, iDnEnd),
    html.slice(iDollarY, iKl),
    html.slice(iFk, iPk),
    html.slice(iPk, iPkOnlyEnd),
    html.slice(iYk, iWbEnd),
    html.slice(iHd, iKk)
  ].join('\n');
  vm.runInContext(cleanEngine, sandbox);

  // Test 1b-1: Chỉ có ảnh, chưa tích sang thương & chưa chọn vị trí (trường hợp từng bị TDZ ReferenceError)
  const imgOnlyRes = await sandbox.wb([{ dataUrl: 'data:image/jpeg;base64,AA==' }], sandbox.hd());
  assert(imgOnlyRes && Array.isArray(imgOnlyRes.chanDoanSoBo) && imgOnlyRes.chanDoanSoBo.length === 4, 'wb() ảnh-only phải trả 4 chẩn đoán');
  assert(imgOnlyRes.sangThuongNguyenPhat.length >= 1, 'bk() phải tự suy luận sang thương nguyên phát từ ảnh');
  assert(imgOnlyRes.sangThuongThuPhat.length >= 1, 'bk() phải tự suy luận sang thương thứ phát từ ảnh');
  assert(imgOnlyRes.huongDieuTri && Array.isArray(imgOnlyRes.huongDieuTri.dieuTriTaiCho), 'phacDoBoYTe phải được chuẩn hóa cho cả 76 bệnh');

  // Test 1b-2: Dạy 1 ca vào localStorage -> wb() cộng điểm học hỏi
  sandbox.window.__dsAddLearnedCase({
    confirmedDiseaseId: 'nam-da-than',
    confirmedDiseaseName: 'Nấm da thân',
    bodySites: ['Cẳng tay phải'],
    primaryLesions: ['Mảng hình khuyên bờ gờ cao'],
    pixelVector: [62, 55, 12, 8, 48, 6, 58, 14, 10],
    clinicalPearl: 'Soi KOH dương tính'
  });
  const intake2 = sandbox.hd();
  intake2.bodySites = ['Cẳng tay phải'];
  intake2.primaryLesions = ['Mảng hình khuyên bờ gờ cao'];
  const learnedRes = await sandbox.wb([{ dataUrl: 'data:image/jpeg;base64,AA==' }], intake2);
  assert.strictEqual(learnedRes.chanDoanSoBo[0].maTuDienKhuyenNghi, 'nam-da-than');
  assert(
    learnedRes.chanDoanSoBo[0].luanDiemUngHo.some(x => x.includes('Học từ 1 ca đã xác nhận')),
    'wb() phải ghi nhận luận điểm học từ ca đã xác nhận'
  );
  assert(!html.includes('function rd(){let[n,t]=(0,Rn.useState)("assess"),a=!0,'), 'Không được gán cứng a=!0 trong rd()');
  assert(html.includes('window.location.protocol==="file:"'), 'Thiếu kiểm tra protocol file: động');

  // Không có input type="password" mới ngoài 3 ô PIN sẵn có của Kho ca
  const pwInputs = [...html.matchAll(/type:"password"/g)];
  assert.strictEqual(pwInputs.length, 3, `Chỉ được có 3 input type="password" của Kho ca, tìm thấy ${pwInputs.length}`);

  // Bảo toàn 98 bệnh & 99 chuỗi data:image/
  const imgCount = (html.match(/data:image\//g) || []).length;
  assert.strictEqual(imgCount, 99, `Phải bảo toàn đủ 99 data:image/, hiện có ${imgCount}`);

  const stripped = html.replace(/data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+/g, 'DATA_IMG');
  const diseaseIds = [...stripped.matchAll(/(?:id:"([^"]+)",tenBenh:|"id"\s*:\s*"([^"]+)"\s*,\s*"tenBenh"\s*:)/g)];
  assert.strictEqual(diseaseIds.length, 98, `Phải bảo toàn đủ 98 bệnh, hiện có ${diseaseIds.length}`);

  // Biên dịch toàn bộ <script> inline bằng vm.Script để bảo đảm 0 lỗi cú pháp
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  let compiled = 0;
  for (const m of scripts) {
    if (/\bsrc\s*=/.test(m[1])) continue;
    const code = m[2].trim();
    if (!code) continue;
    new vm.Script(code, { filename: `dermaspec-inline-${compiled}.js` });
    compiled++;
  }
  assert(compiled >= 1, 'Phải biên dịch được ít nhất 1 khối <script> inline');

  // --- Phần 2: Kiểm tra gemini-study.js ---
  const studyJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'gemini-study.js'), 'utf8');
  assert(studyJs.includes('dermaspec'), 'gemini-study.js phải nhận diện /apps/dermaspec/');
  assert(studyJs.includes('DERMASPEC_MODES'), 'gemini-study.js phải có DERMASPEC_MODES');

  // --- Phần 3: Kiểm tra E2E HTTP routes/dermaspec.js với mock Gemini server ---
  let lastMockReq = null;
  let failPrimaryModel429 = false;
  const mockGemini = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      lastMockReq = { url: req.url, headers: req.headers, body: JSON.parse(raw || '{}') };
      if (failPrimaryModel429 && req.url.includes('/models/gemini-2.5-flash:')) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Quota exceeded, limit: 0, model: gemini-2.5-flash' } }));
        return;
      }
      const txt = JSON.stringify(lastMockReq.body);
      let payload;
      if (txt.includes('BÀI TỰ PHÂN TÍCH & ĐỐI CHIẾU CẢ 2')) {
        payload = {
          diemTuDuyLamSang: 88,
          xepLoai: 'Vững tư duy hình thái học',
          nhanXetTongQuan: 'Bạn mô tả chính xác mảng hồng ban hình khuyên.',
          diemBanPhanTichDung: ['Nhận diện đúng bờ gờ cao và xu hướng lành giữa'],
          chiTietBoSotHoacCanChinh: ['Cần hỏi thêm tiền sử bôi corticoid'],
          phanTichCaHaiGocNhin: 'App và Gemini đều đồng thuận hướng nấm da thân.',
          cauHoiVanDapTiepTheo: 'Nếu soi KOH âm tính giả do bôi kem trước đó, bạn làm gì tiếp?',
          goiYTuDuy: 'Ngưng bôi ít nhất 1 tuần rồi cạo vảy rìa tổn thương.'
        };
      } else if (txt.includes('CÂU HỎI CỦA NGƯỜI HỌC')) {
        payload = {
          reply: 'Vảy mịn ở rìa bờ tiến triển là dấu hiệu gợi ý nấm da thân.',
          goiYCauHoiTiep: ['Cạo vảy ở vị trí nào cho tỷ lệ dương tính cao nhất?']
        };
      } else if (txt.includes('CHUYÊN KHOA TÓC')) {
        payload = {
          dauHieuCanhBaoDo: [],
          nhanDinhHinhAnhVaDaDau: 'Mảng rụng tóc tròn ranh giới rõ.',
          danhGiaDoKhoCaBenh: 'Trung bình',
          danhGiaNguyCoRungTocCoSeo: 'Thấp, còn lỗ nang tóc.',
          soSanhVoiKetQuaNgoaiTuyen: 'Đồng thuận với kết quả ngoại tuyến.',
          phanTichSoiTocGoiY: ['Tóc chấm than (!)', 'Chấm vàng'],
          chanDoanHoiChan: [{
            tenBenh: 'Rụng tóc từng mảng',
            maBenhTocKhuyenNghi: 'rung-toc-tung-mang',
            doTuTinPhanTram: 84,
            mucDoPhuHop: 'Khả năng cao',
            luanDiemChuyenSau: ['Mảng tròn nhẵn không sẹo'],
            diemCanPhanBiet: ['Nấm da đầu']
          }],
          huongDanXetNghiemVaSinhThiet: ['Soi KOH nếu có vảy'],
          phacDoDieuTriChuyenKhoa: {
            nguyenTac: 'Ức chế viêm tại nang tóc.',
            dieuTriTaiCho: ['Corticoid bôi hoặc tiêm nội tổn thương'],
            dieuTriToanThan: ['Cân nhắc khi rụng lan rộng'],
            theoDoiVaChongChiDinh: 'Theo dõi teo da tại chỗ tiêm.'
          },
          luuYChuyenMon: 'Mock test Tóc.'
        };
      } else if (txt.includes('CHUYÊN KHOA MÓNG')) {
        payload = {
          dauHieuCanhBaoDo: ['Kiểm tra dấu hiệu Hutchinson'],
          nhanDinhHinhAnhVaGiaiPhau: 'Dải sắc tố dọc bản móng.',
          soSanhVoiKetQuaNgoaiTuyen: 'Đồng thuận.',
          phanTichSoiMongGoiY: ['Dải sắc tố không đều'],
          danhGiaDoKhoCaBenh: 'Ca khó cần loại trừ ác tính',
          danhGiaAbcdefVaUHatTo: 'Cần theo dõi sát.',
          chanDoanHoiChan: [{
            tenBenh: 'Sọc đen dọc móng / U hắc tố dưới móng',
            maBenhMongKhuyenNghi: 'soc-den-doc-mong-u-hac-to',
            doTuTinPhanTram: 75,
            mucDoPhuHop: 'Cần cân nhắc',
            luanDiemChuyenSau: ['Sọc sắc tố dọc đơn độc'],
            diemCanPhanBiet: ['Tụ máu dưới móng']
          }],
          huongDanLayBenhPhamVaCanLamSang: ['Sinh thiết mầm móng nếu nghi ngờ'],
          phacDoDieuTriChuyenKhoa: {
            nguyenTac: 'Loại trừ u hắc tố.',
            dieuTriTaiCho: ['Không tự ý đốt/mài móng'],
            dieuTriToanThan: ['Theo chuyên khoa Ung bướu / Da liễu'],
            theoDoiVaChongChiDinh: 'Không trì hoãn sinh thiết.'
          },
          luuYChuyenMon: 'Mock test Móng.'
        };
      } else {
        payload = {
          tomTatHinhAnhVaChatLuong: 'Ảnh rõ, thấy mảng hồng ban hình khuyên ở cẳng tay.',
          sangThuongNguyenPhat: [{
            tenSangThuong: 'Mảng hồng ban hình khuyên',
            moTaChiTiet: 'Bờ gờ cao rõ, trung tâm nhạt màu.',
            boGioiHanVaMauSac: 'Giới hạn rõ, đỏ hồng.',
            yNghiaLamSang: 'Điển hình nấm da thân.'
          }],
          sangThuongThuPhat: [{
            tenSangThuong: 'Vảy cám mịn ngoại vi',
            moTaChiTiet: 'Vảy mỏng tập trung ở rìa bờ tiến triển.',
            boGioiHanVaMauSac: 'Trắng mịn.',
            yNghiaLamSang: 'Hoạt động nấm ngoại vi.'
          }],
          phanBoVaViTri: {
            moHinhPhanBo: 'Khu trú đơn độc',
            viTriGiaiPhauGhiNhan: ['Cẳng tay'],
            nhanDinhTuongHop: 'Phù hợp nấm da thân.'
          },
          chanDoanSoBo: [{
            tenBenh: 'Nấm da thân',
            maTuDienKhuyenNghi: 'nam-da-than',
            doTuTinPhanTram: 88,
            mucDoPhuHop: 'Khả năng cao',
            luanDiemUngHo: ['Mảng hình khuyên bờ gờ cao'],
            diemCanLoaiTru: ['Chàm đồng tiền']
          }],
          canLamSangDeXuat: [{
            tenXetNghiem: 'Soi tươi KOH 10-20%',
            mucDoUuTien: 'Thiết yếu',
            mucDichChiDinh: 'Tìm sợi tơ nấm',
            ketQuaKyVong: 'Thấy sợi tơ nấm có vách ngăn'
          }],
          huongDieuTri: {
            nguyenTacXuTri: 'Kháng nấm tại chỗ.',
            dieuTriTaiCho: ['Terbinafine hoặc Ketoconazole kem bôi'],
            dieuTriToanThan: ['Itraconazole khi lan rộng'],
            chamSocVaDuPhong: ['Giữ khô thoáng, tránh bôi corticoid'],
            theoDoiVaChongChiDinh: 'Ngưng corticoid ngay.'
          },
          dauHieuCanhBaoDo: [],
          taiLieuThamKhaoGoiY: ['QĐ 75/QĐ-BYT'],
          luuYChuyenMon: 'Mock test Da liễu.',
          goiYSangThuongTuAnh: {
            viTriCoThe: ['Cẳng tay phải'],
            sangThuongNguyenPhatGoiY: ['Mảng hình khuyên bờ gờ cao'],
            sangThuongThuPhatGoiY: ['Vảy cám mịn / da khô bong vảy'],
            moHinhPhanBoGoiY: ['Hình khuyên hoặc hình vòng']
          }
        };
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }]
      }));
    });
  });

  await new Promise(resolve => mockGemini.listen(0, '127.0.0.1', resolve));
  const mockPort = mockGemini.address().port;

  process.env.GEMINI_API_KEY = 'test-server-key';
  process.env.GEMINI_API_BASE = `http://127.0.0.1:${mockPort}`;
  process.env.DERMASPEC_DAILY_LIMIT = '10';

  const dermaspecRouter = require('../routes/dermaspec');
  const app = express();
  app.use((req, _res, next) => {
    if (req.headers['x-test-admin'] === '1') {
      req.session = { user: { id: 1, username: 'admin' } };
    }
    next();
  });
  app.use('/api', dermaspecRouter);

  const apiServer = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const apiPort = apiServer.address().port;
  const base = `http://127.0.0.1:${apiPort}/api`;

  const TINY_IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

  try {
    // 1. GET /api/health
    let r = await fetch(`${base}/health`);
    assert.strictEqual(r.status, 200);
    let j = await r.json();
    assert.strictEqual(j.aiAvailable, true);
    assert.strictEqual(j.dailyLimitPerIp, 10);
    assert.strictEqual(j.remainingToday, 10);

    // 2. Chặn Origin lạ & cross-site (403)
    r = await fetch(`${base}/dermatology/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example.com' },
      body: JSON.stringify({ images: [{ dataUrl: TINY_IMG }] })
    });
    assert.strictEqual(r.status, 403);

    r = await fetch(`${base}/dermatology/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
      body: JSON.stringify({ images: [{ dataUrl: TINY_IMG }] })
    });
    assert.strictEqual(r.status, 403);

    // 3. POST /api/dermatology/analyze chỉ với 1 ảnh + ROI (kèm thử giả X-Forwarded-For không vượt được quota)
    r = await fetch(`${base}/dermatology/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '9.9.9.9' },
      body: JSON.stringify({
        images: [{ dataUrl: TINY_IMG, lesionRoi: { x: 0.1, y: 0.2, width: 0.5, height: 0.5 } }],
        intake: {}
      })
    });
    assert.strictEqual(r.status, 200);
    j = await r.json();
    assert.strictEqual(j.analysis.chanDoanSoBo[0].maTuDienKhuyenNghi, 'nam-da-than');
    assert.strictEqual(j.quota.remaining, 9);
    assert.strictEqual(lastMockReq.headers['x-goog-api-key'], 'test-server-key');

    // 4. POST /api/hair/analyze
    r = await fetch(`${base}/hair/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ images: [{ dataUrl: TINY_IMG }], intake: { pattern: 'Từng mảng' } })
    });
    assert.strictEqual(r.status, 200);
    j = await r.json();
    assert.strictEqual(j.consultation.chanDoanHoiChan[0].maBenhTocKhuyenNghi, 'rung-toc-tung-mang');
    assert.strictEqual(j.quota.remaining, 8);

    // 5. POST /api/nail/analyze
    r = await fetch(`${base}/nail/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ images: [{ dataUrl: TINY_IMG }], intake: { colors: ['Sọc đen'] } })
    });
    assert.strictEqual(r.status, 200);
    j = await r.json();
    assert.strictEqual(j.consultation.chanDoanHoiChan[0].maBenhMongKhuyenNghi, 'soc-den-doc-mong-u-hac-to');
    assert.strictEqual(j.quota.remaining, 7);

    // 6. POST /api/dermaspec/co-learn (review-both) dùng x-gemini-api-key cá nhân -> không trừ quota máy chủ
    r = await fetch(`${base}/dermaspec/co-learn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-gemini-api-key': 'user-personal-key' },
      body: JSON.stringify({
        mode: 'review-both',
        specialty: 'da-lieu',
        images: [{ dataUrl: TINY_IMG }],
        userAnalysis: { lesionDescription: 'Mảng hình khuyên bờ gờ cao' }
      })
    });
    assert.strictEqual(r.status, 200);
    j = await r.json();
    assert.strictEqual(j.review.diemTuDuyLamSang, 88);
    assert.strictEqual(j.quota.remaining, 7, 'Dùng khóa cá nhân không được trừ hạn mức máy chủ');
    assert.strictEqual(lastMockReq.headers['x-goog-api-key'], 'user-personal-key');

    // 7. POST /api/dermaspec/co-learn (chat)
    r = await fetch(`${base}/dermaspec/co-learn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'chat',
        specialty: 'da-lieu',
        images: [{ dataUrl: TINY_IMG }],
        caseContextText: 'Ca nấm da thân',
        messages: [{ role: 'user', text: 'Vảy ở rìa có ý nghĩa gì?' }]
      })
    });
    assert.strictEqual(r.status, 200);
    j = await r.json();
    assert(j.reply.includes('nấm da thân'));
    assert.strictEqual(j.quota.remaining, 6);

    // 8. POST /api/dermaspec/feedback — chặn khách chưa đăng nhập (403 localOnly), validation (400), Origin lạ (403), và admin lưu thành công
    r = await fetch(`${base}/dermaspec/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmedDiseaseName: 'Nấm da thân' })
    });
    assert.strictEqual(r.status, 403);
    j = await r.json();
    assert.strictEqual(j.localOnly, true);

    r = await fetch(`${base}/dermaspec/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-admin': '1' },
      body: JSON.stringify({ confirmedDiseaseName: '' })
    });
    assert.strictEqual(r.status, 400);

    r = await fetch(`${base}/dermaspec/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example.com', 'x-test-admin': '1' },
      body: JSON.stringify({ confirmedDiseaseName: 'Nấm da thân' })
    });
    assert.strictEqual(r.status, 403);

    r = await fetch(`${base}/dermaspec/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-admin': '1' },
      body: JSON.stringify({
        specialty: 'da-lieu',
        confirmedDiseaseId: 'nam-da-than',
        confirmedDiseaseName: 'Nấm da thân',
        confirmationBasis: 'Soi tươi KOH / Vi sinh',
        appTopId: 'cham-dong-tien',
        appTopName: 'Chàm đồng tiền',
        aiTopId: 'viem-da-co-dia',
        aiTopName: 'Viêm da cơ địa',
        bodySites: ['Cẳng tay phải'],
        primaryLesions: ['Mảng hình khuyên bờ gờ cao'],
        pixelVector: [52, 40, 14, 12, 56, 12, 44, 12, 14],
        clinicalPearl: 'Đã bôi corticoid làm mờ vảy, soi KOH dương tính.'
      })
    });
    assert.strictEqual(r.status, 200);
    j = await r.json();
    assert.strictEqual(j.ok, true);
    assert(j.stats.totalCases >= 1);

    // 9. GET /api/dermaspec/learning-memory
    r = await fetch(`${base}/dermaspec/learning-memory`);
    assert.strictEqual(r.status, 200);
    j = await r.json();
    assert(Array.isArray(j.cases) && j.cases.length >= 1);
    assert.strictEqual(j.cases[0].confirmedDiseaseId, 'nam-da-than');

    // 10. Gọi lại /api/dermatology/analyze -> Gemini nhận được kinh nghiệm đã xác nhận (Few-Shot Calibration) + tự động fallback model khi 429
    failPrimaryModel429 = true;
    r = await fetch(`${base}/dermatology/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        images: [{ dataUrl: TINY_IMG }],
        intake: { bodySites: ['Cẳng tay phải'], primaryLesions: ['Mảng hình khuyên bờ gờ cao'] }
      })
    });
    failPrimaryModel429 = false;
    assert.strictEqual(r.status, 200);
    assert(lastMockReq.url.includes('gemini-2.5-flash-lite'), 'Phải tự động fallback sang gemini-2.5-flash-lite khi model chính trả 429');
    assert(
      JSON.stringify(lastMockReq.body).includes('KINH NGHIỆM LÂM SÀNG ĐÃ ĐƯỢC BÁC SĨ XÁC NHẬN'),
      'Prompt gửi Gemini phải chứa kinh nghiệm lâm sàng đã được xác nhận'
    );

    console.log('✓ dermaspec: 98 bệnh, 99 ảnh, 0 lỗi cú pháp JS, 7/7 API endpoints + vòng lặp học hỏi chuẩn');
  } finally {
    apiServer.close();
    mockGemini.close();
  }
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
