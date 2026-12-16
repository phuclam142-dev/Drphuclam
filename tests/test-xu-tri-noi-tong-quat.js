const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const file = path.join(__dirname, '..', 'public', 'apps', 'xu-tri-noi-tong-quat', 'index.html');
const html = fs.readFileSync(file, 'utf8');
assert(html.includes('class="disclaimer-bar"'), 'Thiếu thanh ghi chú .disclaimer-bar ở đầu trang');
assert(/Current Medical Diagnosis/i.test(html) && /chuyên môn y khoa/i.test(html), 'Thiếu nội dung cảnh báo CMDT 2026 & chuyên môn y khoa');
['id="mode-nav"', 'id="view-icd10"', 'id="icd-search-input"', 'id="view-review"', 'id="view-interact"', 'id="view-settings"', 'id="rxTable"', 'id="tt-chips"', 'id="img-lightbox"', 'id="drug-info-popover"', 'id="toamau-pharmacology-data"'].forEach(marker => {
  assert(html.includes(marker), `Thiếu thành phần hợp nhất ${marker} trong index.html`);
});
assert(!html.includes('src="rules.js"'), 'index.html không được phụ thuộc file ngoài rules.js');
assert(!html.includes('btn-save-offline') && !html.includes('Lưu bản HTML'), 'Đã bỏ chức năng lưu bản HTML ngoại tuyến');
assert(!/type=["']password["']/i.test(html), 'Không được dùng type="password" để tránh trình duyệt tự điền admin vào ô tìm bệnh');
assert(/id="search-input"[^>]*type="search"/i.test(html), 'Ô tìm bệnh #search-input phải dùng type="search"');
assert(!fs.existsSync(path.join(__dirname, '..', 'public', 'toa-thuoc')), 'Thư mục app độc lập public/toa-thuoc phải đã được xóa');

// 1. Kiểm tra dữ liệu nhúng #toamau-seed-data
const idx = html.indexOf('id="toamau-seed-data"');
assert(idx >= 0, 'Thiếu thẻ #toamau-seed-data');
const start = html.indexOf('>', idx) + 1;
const end = html.indexOf('</script>', start);
const seed = JSON.parse(html.slice(start, end));

assert.strictEqual(seed.length, 1119, `Phải có đúng 1119 phác đồ (259 Da liễu + 860 Nội), hiện có ${seed.length}`);
const dermCount = seed.filter(x => x.domain === 'da-lieu').length;
const noiCount = seed.filter(x => x.domain === 'noi').length;
const cmdtCount = seed.filter(x => /^CMDT 2026/i.test(x.source || '')).length;
assert.strictEqual(dermCount, 259, `Phải có 259 phác đồ Da liễu, hiện có ${dermCount}`);
assert.strictEqual(noiCount, 860, `Phải có 860 phác đồ Nội khoa (39 BYT + 821 CMDT), hiện có ${noiCount}`);
assert.strictEqual(cmdtCount, 821, `Phải có 821 phác đồ CMDT 2026, hiện có ${cmdtCount}`);

// 1b. Kiểm tra dữ liệu nhúng #toamau-icd10-data (440 mục phác đồ theo ICD-10)
const icdIdx = html.indexOf('id="toamau-icd10-data"');
assert(icdIdx >= 0, 'Thiếu thẻ #toamau-icd10-data');
const icdStart = html.indexOf('>', icdIdx) + 1;
const icdEnd = html.indexOf('</script>', icdStart);
const icdData = JSON.parse(html.slice(icdStart, icdEnd));
assert.strictEqual(icdData.length, 440, `Phải có đúng 440 mục ICD-10, hiện có ${icdData.length}`);
const icdChapters = new Set(icdData.map(x => x.chapter).filter(Boolean));
assert(icdChapters.size >= 12, `Phải có đủ ≥12 chương ICD-10, hiện có ${icdChapters.size}`);
const byt4416Count = icdData.filter(x => x.hasByt4416).length;
assert(byt4416Count >= 70, `Phải có ≥70 mục tích hợp BYT QĐ 4416, hiện có ${byt4416Count}`);
['L01', 'L20', 'I10', 'I21', 'A50-A53'].forEach(code => {
  const item = icdData.find(x => x.code === code);
  assert(item && Array.isArray(item.body) && item.body.length > 0, `Mục ICD-10 ${code} phải tồn tại và có nội dung`);
});

// 2. Kiểm tra schema từng phác đồ chuẩn ToaMẫu
const ids = new Set();
seed.forEach((t, i) => {
  assert(t.id && !ids.has(t.id), `Trùng hoặc thiếu id tại mục #${i}`);
  ids.add(t.id);
  assert(t.diseaseName && t.icdCode && t.category, `${t.id}: thiếu diseaseName / icdCode / category`);
  assert(Array.isArray(t.medications) && t.medications.length >= 1, `${t.id}: phải có ít nhất 1 thuốc`);
  t.medications.forEach((m, mi) => {
    assert(m.name && m.dosage && m.quantity && m.usage, `${t.id} thuốc #${mi}: thiếu trường bắt buộc`);
    assert(['1st', '2nd', '3rd'].includes(m.line), `${t.id} thuốc #${mi}: line không hợp lệ (${m.line})`);
  });
  assert(t.notes && t.warnings && t.source, `${t.id}: thiếu notes / warnings / source`);
  assert.notStrictEqual(t.evidenceLevel, 'N/A', `${t.id}: không được giữ evidenceLevel = 'N/A'`);
});

// 3. Kiểm tra các bệnh Nội tổng quát & Da liễu trọng tâm
const requiredNoi = [
  'I10','I20','I50','I48','E11','E78','M10','E03','E05','E04','J45','J44','J18','J02','J01','J30','J20',
  'K21','K29','B18.1','A09','K76.0','K58','K59.0','K64','N39.0','N18','N40','D50','A97',
  'M54.5','M81','M17','M75','G43','H81','G47.0','F41.1','F32'
];
requiredNoi.forEach(id => assert(ids.has(id), `Thiếu mã bệnh Nội tổng quát ${id}`));

const ad = seed.find(x => x.id === 'atopic-dermatitis');
assert(ad.medications.some(m => m.line === '2nd' && /prednisolon/i.test(m.name)), 'atopic-dermatitis phải có Prednisolone ở 2nd-line');
assert(ad.medications.some(m => m.line === '3rd' && /ciclosporin/i.test(m.name)), 'atopic-dermatitis phải có Ciclosporin ở 3rd-line');

const oa = seed.find(x => x.id === 'M17');
assert(oa.medications.some(m => /celecoxib/i.test(m.name)), 'M17 phải có Celecoxib');
assert(oa.medications.some(m => /tramadol/i.test(m.name) && m.line === '3rd'), 'M17 phải có Tramadol ở 3rd-line');

// Kiểm tra các mục CMDT 2026 tiêu biểu & xử lý trùng ID
['hen-phe-quan-kiem-soat-dai-han', 'sarcoidosis-cmdt', 'cutaneous-larva-migrans-cmdt', 'onchocerciasis-cmdt'].forEach(id => {
  const item = seed.find(x => x.id === id);
  assert(item, `Thiếu phác đồ CMDT 2026: ${id}`);
  assert.strictEqual(item.domain, 'noi', `${id} phải thuộc domain 'noi'`);
});

// Kiểm tra cập nhật Sốt xuất huyết Dengue (A97) theo QĐ 3848/QĐ-BYT (08/12/2026)
const dengue = seed.find(x => x.id === 'A97');
assert(/3848\/QĐ-BYT/.test(dengue.source), 'A97 phải trích nguồn QĐ 3848/QĐ-BYT');
assert(dengue.medications.some(m => m.line === '1st' && /Paracetamol/i.test(m.name) && /4 g\/ngày/.test(m.usage)), 'A97 phải có Paracetamol 1st-line tối đa 4 g/ngày');
assert(dengue.medications.some(m => m.line === '2nd' && /6 mL\/kg\/giờ/.test(m.usage)), 'A97 phải có phác đồ truyền dịch cảnh báo người lớn 6 mL/kg/giờ ở 2nd-line');
assert(dengue.medications.some(m => m.line === '3rd' && /15 mL\/kg\/giờ/.test(m.usage)), 'A97 phải có phác đồ chống sốc người lớn 15 mL/kg/giờ ở 3rd-line');
assert(dengue.medications.some(m => m.line === '3rd' && /Dexamethason/i.test(m.name) && /HLH/.test(m.usage)), 'A97 phải có phác đồ Dexamethason / HLH ở 3rd-line');

// Kiểm tra chống lặp thuốc trong 39 phác đồ Nội BYT
const normName = s => String(s || '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/g, 'd')
  .replace(/\s*\((vien|goi|but|but tiem|ong hit|binh xit|chai rua mui|rua mui|vien ngam)[^)]*\)\s*/gi, ' ')
  .replace(/\s+/g, ' ')
  .trim();
seed.filter(x => x.domain === 'noi' && !/^CMDT 2026/i.test(x.source || '')).forEach(t => {
  const seen = new Set();
  t.medications.forEach(m => {
    const k = normName(m.name) + '||' + String(m.dosage || '').trim().toLowerCase();
    assert(!seen.has(k), `${t.id}: bị lặp thuốc "${m.name}" (${m.dosage})`);
    seen.add(k);
  });
});
const i20 = seed.find(x => x.id === 'I20');
['Aspirin', 'Atorvastatin', 'Bisoprolol', 'Nitroglycerin'].forEach(drug => {
  const cnt = i20.medications.filter(m => new RegExp('^' + drug, 'i').test(m.name)).length;
  assert.strictEqual(cnt, 1, `I20: ${drug} phải xuất hiện đúng 1 lần, hiện có ${cnt}`);
});
const j45 = seed.find(x => x.id === 'J45');
assert(j45.medications.filter(m => /Budesonid\/formoterol/i.test(m.name)).every(m => m.dosage === 'Hít / Xịt đường thở'), 'J45 Budesonid/formoterol phải dùng đường Hít / Xịt đường thở');
const j44 = seed.find(x => x.id === 'J44');
assert(j44.medications.filter(m => /Salbutamol/i.test(m.name)).every(m => m.dosage === 'Hít / Xịt đường thở'), 'J44 Salbutamol phải dùng đường Hít / Xịt đường thở');

// Kiểm tra sắp xếp thuốc Nội khoa theo phân độ / nhóm thuốc (không còn kiểu 1st/2nd/3rd-line)
seed.filter(x => x.domain === 'noi').forEach(t => {
  assert(['stage', 'class'].includes(t.groupType), `${t.id}: thiếu groupType hợp lệ`);
  t.medications.forEach((m, mi) => {
    assert(Array.isArray(m.groups) && m.groups.length >= 1, `${t.id} thuốc #${mi}: thiếu mảng groups`);
  });
});
assert(i20.stageOrder[0].startsWith('CCS I–II') && i20.stageOrder[1].startsWith('CCS II–III') && i20.stageOrder[2].startsWith('CCS IV'), 'I20 phải sắp xếp theo thứ tự CCS I–II -> CCS II–III -> CCS IV');
const i10 = seed.find(x => x.id === 'I10');
assert(i10.stageOrder.findIndex(s => /Độ 1 – nguy cơ thấp/i.test(s)) < i10.stageOrder.findIndex(s => /Độ 1 nguy cơ cao.*Độ 2/i.test(s)), 'I10: Độ 1 thấp phải trước Độ 2');
assert(i10.stageOrder.findIndex(s => /Độ 1 nguy cơ cao.*Độ 2/i.test(s)) < i10.stageOrder.findIndex(s => /^Độ 3$/i.test(s)), 'I10: Độ 2 phải trước Độ 3');
assert(i10.stageOrder.findIndex(s => /^Độ 3$/i.test(s)) < i10.stageOrder.findIndex(s => /Cấp cứu/i.test(s)), 'I10: Độ 3 phải trước THA Cấp cứu');
const mig = seed.find(x => x.id === 'migraine-acute-treatment');
assert(mig.medications.some(m => m.groups.includes('Nhóm Triptan')), 'migraine-acute-treatment phải có Nhóm Triptan');
const ast = seed.find(x => x.id === 'hen-phe-quan-kiem-soat-dai-han');
assert(ast.medications.some(m => m.groups.includes('Hít kiểm soát nền (ICS / ICS-LABA)')), 'hen-phe-quan-kiem-soat-dai-han phải có nhóm Hít kiểm soát nền');

// Kiểm tra an toàn lâm sàng: THA khẩn cấp/cấp cứu, cơn bão giáp, nhiễm khuẩn huyết, thai kỳ, đường dùng hít/xịt
seed.filter(x => x.domain === 'noi').forEach(t => {
  t.medications.forEach(m => {
    if (/(respimat|xịt|hít|khí dung|mdi|dpi|bình xịt|ống hít)/i.test(m.name)) {
      assert.notStrictEqual(m.dosage.trim(), 'Uống', `${t.id}: "${m.name}" không được ghi đường dùng là Uống`);
    }
  });
});
assert(i10.stageOrder.includes('THA nặng không triệu chứng (Khẩn cấp – không tổn thương cơ quan đích)'), 'I10 phải tách riêng phân độ THA khẩn cấp');
assert(i10.stageOrder.includes('THA Cấp cứu (có tổn thương cơ quan đích cấp – ICU / Truyền TM)'), 'I10 phải tách riêng phân độ THA Cấp cứu');
['Nicardipin', 'Labetalol', 'Esmolol', 'Nitroglycerin'].forEach(ivDrug => {
  assert(i10.medications.some(m => new RegExp(ivDrug, 'i').test(m.name) && /tĩnh mạch|TM/i.test(m.dosage)), `I10 THA Cấp cứu phải có ${ivDrug} đường tĩnh mạch`);
});
const cc = seed.find(x => x.id === 'con-tang-huyet-ap-cap-cuu');
assert.strictEqual(cc.icdCode, 'I16.1', 'con-tang-huyet-ap-cap-cuu phải mang mã I16.1');
const ccNtg = cc.medications.find(m => /^Nitroglycerin/i.test(m.name));
assert(/5–200 mcg\/phút/.test(ccNtg.quantity) && /200 mcg\/phút/.test(ccNtg.usage) && !/mcg\/kg\/min/i.test(ccNtg.usage), 'Nitroglycerin trong con-tang-huyet-ap-cap-cuu phải dùng liều 5–200 mcg/phút');
const kc = seed.find(x => x.id === 'tang-huyet-ap-khan-cap');
assert.strictEqual(kc.icdCode, 'I16.0', 'tang-huyet-ap-khan-cap phải mang mã I16.0');
assert(kc.medications.some(m => /Amlodipine/i.test(m.name)), 'tang-huyet-ap-khan-cap phải ưu tiên thuốc uống tác dụng dài');
assert(!kc.medications.some(m => /mỗi giờ đến tối đa 0\.8 mg/i.test(m.usage)), 'tang-huyet-ap-khan-cap không được giữ phác đồ nạp Clonidine mỗi giờ');
const e05 = seed.find(x => x.id === 'E05');
['Propylthiouracil', 'Lugol', 'Hydrocortison'].forEach(d => {
  assert(e05.medications.some(m => new RegExp(d, 'i').test(m.name)), `E05 cơn bão giáp phải có ${d}`);
});
const n39 = seed.find(x => x.id === 'N39.0');
assert(n39.medications.some(m => m.groups.includes('Nặng / nhiễm khuẩn huyết') && /tĩnh mạch/i.test(m.dosage)), 'N39.0 nhiễm khuẩn huyết phải dùng đường tĩnh mạch');
const j18 = seed.find(x => x.id === 'J18');
assert(j18.medications.some(m => /Azithromycin/i.test(m.name) && m.groups.includes('CURB-65 ≥3')), 'J18 CURB-65 ≥3 phải có phối hợp Azithromycin');
const b18 = seed.find(x => x.id === 'B18.1');
const pregMeds = b18.medications.filter(m => m.groups.includes('Phụ nữ có thai'));
assert(pregMeds.length === 1 && /TDF|Tenofovir disoproxil/i.test(pregMeds[0].name) && !/^Entecavir/i.test(pregMeds[0].name), 'B18.1 phụ nữ có thai chỉ dùng TDF, không chứa Entecavir');

// 4. Chạy thử toàn bộ <script> giao diện trong Node vm để chắc chắn không lỗi cú pháp & runtime
const scriptStart = html.lastIndexOf('<script>');
const scriptEnd = html.lastIndexOf('</script>');
const uiCode = html.slice(scriptStart + 8, scriptEnd);
const noopEl = {
  value: '', checked: false, innerHTML: '', textContent: '', hidden: false, children: [],
  style: {}, classList: { toggle: () => {}, add: () => {}, remove: () => {} },
  addEventListener: () => {}, querySelector: () => noopEl, querySelectorAll: () => [],
  appendChild: () => {}, focus: () => {}, select: () => {}
};
const pharmRawMatch = html.match(/<script id="toamau-pharmacology-data" type="application\/json">([\s\S]*?)<\/script>/);
const pharmRaw = pharmRawMatch ? pharmRawMatch[1] : '{"classes":{},"drugs":{},"matchers":[]}';
const elsMap = {};
const elById = id => {
  if (id === 'toamau-seed-data') return { textContent: JSON.stringify(seed) };
  if (id === 'toamau-icd10-data') return { textContent: JSON.stringify(icdData) };
  if (id === 'toamau-pharmacology-data') return { textContent: pharmRaw };
  if (!elsMap[id]) elsMap[id] = Object.assign({}, noopEl);
  return elsMap[id];
};
const ctx = {
  document: {
    getElementById: elById,
    createElement: () => Object.assign({}, noopEl),
    body: noopEl,
    documentElement: { cloneNode: () => ({ querySelector: () => noopEl, outerHTML: '' }) }
  },
  window: { addEventListener: () => {}, print: () => {} },
  localStorage: { getItem: () => null, setItem: () => {} },
  location: { hash: '#L20' },
  history: { replaceState: () => {} },
  navigator: {},
  addEventListener: () => {},
  setTimeout, clearTimeout
};
vm.runInNewContext(uiCode, ctx);
assert(elsMap['detail-root'].innerHTML.includes('stage-grid') && elsMap['detail-root'].innerHTML.includes('med-group-row'), 'Da liễu #L20 phải hiển thị phân độ bệnh (.stage-grid & .med-group-row)');
assert(/\(Lebwohl\)/.test(elsMap['detail-root'].innerHTML) && /1st-line/.test(elsMap['detail-root'].innerHTML), 'Da liễu #L20 phải giữ nhãn 1st/2nd/3rd-line (Lebwohl) bên cạnh thuốc');
assert(elsMap['detail-root'].innerHTML.includes('icd-ref-box'), 'Da liễu #L20 phải hiển thị hộp liên kết phác đồ ICD-10 (.icd-ref-box)');

// Kiểm tra toàn bộ 259 phác đồ Da liễu đã phân theo mức độ & giữ nhãn Lebwohl + sửa các lỗi liều/thuốc lỗi thời
seed.filter(x => x.domain === 'da-lieu').forEach(t => {
  assert.strictEqual(t.groupType, 'stage', `${t.id}: Da liễu phải có groupType = 'stage'`);
  assert(Array.isArray(t.stageOrder) && t.stageOrder.length >= 1, `${t.id}: Da liễu thiếu stageOrder`);
  t.medications.forEach((m, mi) => {
    assert(Array.isArray(m.groups) && m.groups.length >= 1, `${t.id} thuốc #${mi}: thiếu groups`);
    assert(['1st', '2nd', '3rd'].includes(m.line), `${t.id} thuốc #${mi}: phải giữ line Lebwohl`);
  });
});

// Kiểm tra ảnh lâm sàng Da liễu & file tồn tại trên ổ đĩa
const dermTemplates = seed.filter(x => x.domain === 'da-lieu');
const dermWithImage = dermTemplates.filter(x => typeof x.image === 'string' && x.image.startsWith('images/'));
assert(dermWithImage.length >= 230, `Da liễu phải có >= 230 bệnh gắn ảnh (hiện có ${dermWithImage.length}/${dermTemplates.length})`);
dermWithImage.forEach(t => {
  const imgFile = path.join(__dirname, '..', 'public', 'apps', 'xu-tri-noi-tong-quat', t.image);
  assert(fs.existsSync(imgFile), `Thiếu file ảnh ${t.image} cho bệnh ${t.id}`);
});
['acne-vulgaris', 'atopic-dermatitis', 'psoriasis', 'urticaria', 'herpes-zoster', 'syphilis', 'alopecia-areata', 'vitiligo'].forEach(id => {
  const t = seed.find(x => x.id === id);
  assert(t && t.image, `Bệnh da liễu phổ biến ${id} phải có trường image`);
});

assert(seed.find(x => x.id === 'hidradenitis-suppurativa').medications.some(m => /Clindamycin 1%/i.test(m.name)), 'HS phải sửa Clindamycin 0,1% thành 1%');
const ak = seed.find(x => x.id === 'actinic-keratosis');
assert(!ak.medications.some(m => /Ingenol mebutate/i.test(m.name)) && ak.medications.some(m => /Tirbanibulin/i.test(m.name)), 'AK phải bỏ Ingenol mebutate và có Tirbanibulin');
const pn = seed.find(x => x.id === 'prurigo-nodularis');
assert(pn.medications.some(m => /Dupilumab/i.test(m.name)) && pn.medications.some(m => /Nemolizumab/i.test(m.name)) && pn.medications.some(m => /10–20 mg\/mL/.test(m.usage)), 'Prurigo nodularis phải có Dupilumab, Nemolizumab và TAC 10–20 mg/mL');
const gono = seed.find(x => x.id === 'gonorrhea');
assert(gono.medications.some(m => /Ceftriaxone 500 mg/i.test(m.name)) && gono.medications.some(m => /Cefixime 800 mg/i.test(m.name)), 'Gonorrhea phải cập nhật Ceftriaxone 500 mg & Cefixime 800 mg');
assert(seed.find(x => x.id === 'syphilis').medications.some(m => /Procaine penicillin.*2,4 triệu/i.test(m.name)), 'Syphilis phải sửa Procaine PCN 2,4 triệu IU');
assert(seed.find(x => x.id === 'morphea').medications.some(m => /1000 mg\/ngày/.test(m.usage + ' ' + m.quantity)), 'Morphea phải sửa Methylprednisolone xung 1000 mg/ngày');
assert(seed.find(x => x.id === 'hereditary-angioedema').medications.some(m => /Berotralstat 150 mg/i.test(m.name + ' ' + m.usage)), 'HAE phải sửa Berotralstat 150 mg');
assert(seed.find(x => x.id === 'pyoderma-gangrenosum').medications.some(m => /Minocycline/i.test(m.name) && /100 mg/.test(m.usage) && !/200 mg x 2/i.test(m.usage)), 'PG phải sửa Minocycline 100 mg x 2');
assert(!seed.find(x => x.id === 'dermatitis-herpetiformis').medications.some(m => /5–7 mg\/kg/.test(m.usage)), 'DH không được còn Ciclosporin 5–7 mg/kg');
assert(seed.find(x => x.id === 'subacute-cutaneous-lupus-erythematosus').medications.some(m => /Hydroxychloroquine/i.test(m.name) && /cân nặng thực tế/.test(m.usage)), 'SCLE HCQ phải dùng cân nặng thực tế');
const aa = seed.find(x => x.id === 'alopecia-areata');
assert(aa.medications.some(m => /Baricitinib/i.test(m.name)) && aa.medications.some(m => /Ritlecitinib/i.test(m.name)), 'AA phải có Baricitinib & Ritlecitinib');
assert(seed.find(x => x.id === 'vitiligo').medications.some(m => /Ruxolitinib 1,5%/i.test(m.name)), 'Vitiligo phải có Ruxolitinib 1,5%');
assert(seed.find(x => x.id === 'hemangiomas').medications.some(m => /Propranolol/i.test(m.name) && /2–3 mg\/kg\/ngày/.test(m.usage)), 'Hemangiomas phải ghi rõ Propranolol 2–3 mg/kg/ngày');
assert(seed.find(x => x.id === 'squamous-cell-carcinoma').medications.some(m => /Cemiplimab/i.test(m.name) && /350 mg/.test(m.usage)), 'cSCC phải cập nhật Cemiplimab 350 mg');
const preg = seed.find(x => x.id === 'pregnancy-dermatoses');
assert(preg.stageOrder.length === 4 && preg.stageOrder.some(s => /AEP/.test(s)) && preg.stageOrder.some(s => /PEP/.test(s)) && preg.stageOrder.some(s => /PG/.test(s)) && preg.stageOrder.some(s => /ICP/.test(s)), 'Pregnancy dermatoses phải tách đủ 4 thể AEP/PEP/PG/ICP');

// Kiểm tra render Nội khoa (#I20 và #migraine-acute-treatment) trong VM
['#I20', '#migraine-acute-treatment'].forEach(h => {
  const m2 = {};
  const id2 = id => id === 'toamau-seed-data' ? { textContent: JSON.stringify(seed) } : (id === 'toamau-icd10-data' ? { textContent: JSON.stringify(icdData) } : (id === 'toamau-pharmacology-data' ? { textContent: pharmRaw } : (m2[id] || (m2[id] = Object.assign({}, noopEl)))));
  vm.runInNewContext(uiCode, {
    document: { getElementById: id2, createElement: () => Object.assign({}, noopEl), body: noopEl, documentElement: { cloneNode: () => ({ querySelector: () => noopEl, outerHTML: '' }) } },
    window: { addEventListener: () => {}, print: () => {} },
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { hash: h },
    history: { replaceState: () => {} },
    navigator: {},
    addEventListener: () => {},
    setTimeout, clearTimeout
  });
  const htmlOut = m2['detail-root'].innerHTML;
  assert(htmlOut.includes('stage-grid') && htmlOut.includes('med-group-row'), `${h}: phải hiển thị phân độ / nhóm thuốc (.stage-grid & .med-group-row)`);
  assert(!/Line of Therapy|1st-line|2nd-line|3rd-line/.test(htmlOut), `${h}: không được hiển thị 1st-line/2nd-line/3rd-line ở phần Nội khoa`);
});

// v5.0 Clinical reorganization, HTN urgency/emergency, dosing fixes, and exclClasses assertions
const pI10 = seed.find(p => p.id === 'I10');
assert.ok(pI10, 'I10 exists');
assert.ok(pI10.medications[0].name.includes('Captopril 25 mg'), 'I10 priority #1 is Captopril 25 mg');
assert.ok(pI10.notes.includes('cơ quan đích'), 'I10 notes mention target organ evaluation');

const pHtnUrg = seed.find(p => p.id === 'tang-huyet-ap-khan-cap');
assert.ok(pHtnUrg, 'tang-huyet-ap-khan-cap exists');
assert.ok(pHtnUrg.medications[0].name.includes('Captopril 25 mg'), 'tang-huyet-ap-khan-cap #1 is Captopril 25 mg');

const pHtnEmerg = seed.find(p => p.id === 'con-tang-huyet-ap-cap-cuu');
assert.ok(pHtnEmerg, 'con-tang-huyet-ap-cap-cuu exists');
assert.strictEqual(pHtnEmerg.medications[0].name, 'Nicardipine', 'con-tang-huyet-ap-cap-cuu #1 is Nicardipine');
assert.ok(pHtnEmerg.notes.includes('cơ quan đích'), 'con-tang-huyet-ap-cap-cuu emphasizes target organ evaluation');

const medText = (m) => `${m.dosage || ''} ${m.quantity || ''} ${m.usage || ''}`;

const pPsvt = seed.find(p => p.id === 'con-nhip-nhanh-tren-that-kich-phat-psvt');
assert.ok(pPsvt.medications.some(m => m.name.includes('Verapamil') && medText(m).includes('5 mcg/kg/min')), 'PSVT Verapamil fixed to 5 mcg/kg/min');

const pAo = seed.find(p => p.id === 'boc-tach-dong-mach-chu-cap-tinh');
assert.ok(pAo.medications.some(m => m.name.includes('Esmolol') && medText(m).includes('0.05–0.2')), 'Aortic dissection Esmolol fixed to 0.05–0.2 mg/kg/phút');

const pNa = seed.find(p => p.id === 'tang-natri-mau-cap-tinh');
assert.ok(pNa.medications.some(m => m.name.includes('5% dextrose in water (D5W)')), 'Hypernatremia D5W fixed');

const pK = seed.find(p => p.id === 'tang-kali-mau-cap-cuu');
assert.ok(pK.medications.some(m => m.name.includes('Calcium chloride 10%') && medText(m).includes('5–10 mL')), 'Hyperkalemia CaCl2 10% 5–10 mL fixed');

const pIbs = seed.find(p => p.id === 'ibs-pain-bloating-general');
assert.ok(pIbs.medications.some(m => m.name.includes('Hyoscyamine') && medText(m).includes('0.375 mg')), 'IBS Hyoscyamine 0.375 mg fixed');

const pClust = seed.find(p => p.id === 'cluster-headache-symptomatic');
assert.ok(pClust.medications.some(m => m.name.includes('Lidocaine') && medText(m).includes('1 mL')), 'Cluster headache Lidocaine 1 mL fixed');

const pAscvd = seed.find(p => p.id === 'benh-tim-mach-xo-vua-nguy-co-rat-cao');
assert.ok(pAscvd.medications.some(m => medText(m).includes('[1.4 mmol/L]')) || (pAscvd.notes || '').includes('[1.4 mmol/L]'), 'ASCVD 55 mg/dL [1.4 mmol/L] fixed');

const pPerPar = seed.find(p => p.id === 'periodic-paralysis');
assert.ok(pPerPar.stageOrder.includes('Liệt định kỳ hạ kali máu') && pPerPar.stageOrder.includes('Liệt định kỳ tăng kali máu'), 'periodic-paralysis split into hypo/hyperkalemic');

const pMening = seed.find(p => p.id === 'viem-mang-nao-mu');
assert.ok(pMening.medications.some(m => m.name.includes('Dexamethasone')), 'viem-mang-nao-mu includes Dexamethasone');

const pDka = seed.find(p => p.id === 'dka-insulin-therapy');
assert.ok(pDka.medications[0].name.includes('Dịch đẳng trương'), 'DKA has Isotonic fluids #1');

const pAmyloid = seed.find(p => p.id === 'benh-co-tim-han-che-amyloidosis');
assert.ok(!pAmyloid.medications.some(m => m.name.includes('Digoxin')), 'Digoxin removed from cardiac amyloidosis');

// exclClasses checks
const perAml = pI10.medications.find(m => m.name.includes('Perindopril/Amlodipin'));
assert.ok(perAml && perAml.exclClasses.includes('raas') && perAml.exclClasses.includes('ccb'), 'Perindopril/Amlodipin has raas + ccb exclClasses');

const pI48 = seed.find(p => p.id === 'I48');
const apix = pI48.medications.find(m => m.name.includes('Apixaban'));
const warf = pI48.medications.find(m => m.name.includes('Warfarin'));
assert.ok(apix.exclClasses.includes('anticoag_oral') && warf.exclClasses.includes('anticoag_oral'), 'I48 Apixaban & Warfarin share anticoag_oral');

const pStemi = seed.find(p => p.id === 'nhoi-mau-co-tim-cap-stemi-cap-cuu');
const asp = pStemi.medications.find(m => m.name.includes('Aspirin'));
const tica = pStemi.medications.find(m => m.name.includes('Ticagrelor'));
assert.ok(!(asp.exclClasses || []).includes('p2y12') && (tica.exclClasses || []).includes('p2y12'), 'Aspirin does not exclude P2Y12');

// VM render test for exclClasses coloring & non-overlapping initial selection (Nội khoa + Da liễu)
['#I10', '#I48', '#migraine-acute-treatment', '#L20', '#acne-vulgaris', '#psoriasis', '#urticaria', '#syphilis', '#alopecia-areata'].forEach((hashId) => {
  const m2 = {};
  const id2 = id => id === 'toamau-seed-data' ? { textContent: JSON.stringify(seed) } : (id === 'toamau-icd10-data' ? { textContent: JSON.stringify(icdData) } : (id === 'toamau-pharmacology-data' ? { textContent: pharmRaw } : (m2[id] || (m2[id] = Object.assign({}, noopEl)))));
  vm.runInNewContext(uiCode, {
    document: { getElementById: id2, createElement: () => Object.assign({}, noopEl), body: noopEl, documentElement: { cloneNode: () => ({ querySelector: () => noopEl, outerHTML: '' }) } },
    window: { addEventListener: () => {}, print: () => {} },
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { hash: hashId },
    history: { replaceState: () => {} },
    navigator: {},
    addEventListener: () => {},
    setTimeout, clearTimeout
  });
  const detailHtml = m2['detail-root'] ? m2['detail-root'].innerHTML : '';
  const tpl = seed.find(p => '#' + p.id === hashId || String(p.icdCode || '').startsWith(hashId.slice(1)));
  assert.ok(detailHtml.includes('stage-grid') || tpl.stageOrder.length < 2, `${hashId} uses stage UI`);
  assert.ok(detailHtml.includes('med-name-btn') && detailHtml.includes('data-drug-info-idx'), `${hashId} renders clickable drug name button for pharmacology popover`);
  assert.ok(detailHtml.includes('rx-check-bar') && detailHtml.includes('btn-eval-rx') && detailHtml.includes('btn-send-review'), `${hashId} renders prescription review action bar`);
  if (hashId === '#I10' || hashId === '#L20') {
    assert.ok(detailHtml.includes('icd-ref-box'), `${hashId} renders ICD-10 reference cross-link (.icd-ref-box)`);
  }
  if (tpl.domain === 'da-lieu') {
    assert.ok(detailHtml.includes('(Lebwohl)'), `${hashId} preserves Lebwohl 1st/2nd/3rd-line badge`);
    if (tpl.image) {
      assert.ok(detailHtml.includes('derm-thumb-btn') && detailHtml.includes('btn-zoom-derm-img'), `${hashId} renders top-right clinical image thumbnail with zoom button`);
    }
  }
  const checkedMatches = [...detailHtml.matchAll(/data-med-idx="(\d+)"[^>]*checked/g)];
  assert.ok(checkedMatches.length > 0, `${hashId} has initial checked meds`);
  const seenExcl = new Set();
  for (const m of checkedMatches) {
    const idx = Number(m[1]);
    const ecs = (tpl.medications[idx] && tpl.medications[idx].exclClasses) || [];
    for (const ec of ecs) {
      assert.ok(!seenExcl.has(ec), `${hashId} initial selection must not double-select exclClass ${ec}`);
      seenExcl.add(ec);
    }
  }
});

// Kiểm tra tích hợp Đánh giá toa & Tra tương tác qua window.__toamauApi trong VM
assert.ok(ctx.window.__toamauApi, 'window.__toamauApi phải được expose');
const api = ctx.window.__toamauApi;
assert.strictEqual(api.extractActiveIngredients('Captopril 25 mg (viên)'), 'captopril');
assert.strictEqual(api.extractActiveIngredients('Perindopril/Amlodipin 5/5 mg'), 'perindopril + amlodipine');
assert.strictEqual(api.extractActiveIngredients('Paracetamol 500 mg (viên)'), 'acetaminophen');
assert.strictEqual(api.extractActiveIngredients('Prednisolone 5 mg (hoặc Methylprednisolone 16 mg)'), 'prednisolone');

const ix1 = api.checkInteractions(['Isotretinoin 20 mg', 'Doxycycline 100 mg']);
assert.ok(ix1.inter.some(x => x.level === 4), 'Isotretinoin + Doxycycline phải bắt được mức 4 (Chống chỉ định)');
const ix2 = api.checkInteractions(['Nitroglycerin 0,5 mg', 'Sildenafil 50 mg']);
assert.ok(ix2.inter.some(x => x.level === 4), 'Nitroglycerin + Sildenafil phải bắt được mức 4 (Chống chỉ định)');
const ix3 = api.checkInteractions(['Clarithromycin 500 mg', 'Simvastatin 20 mg']);
assert.ok(ix3.inter.some(x => x.level === 4), 'Clarithromycin + Simvastatin phải bắt được mức 4');
const ix4 = api.checkInteractions(['Ibuprofen 400 mg', 'Diclofenac 50 mg']);
assert.ok(ix4.dups.some(d => /NSAID/i.test(d.group)), 'Ibuprofen + Diclofenac phải bắt được trùng nhóm NSAID');
const ix5 = api.checkInteractions(['Methotrexate 2,5 mg', 'Co-trimoxazole']);
assert.ok(ix5.inter.some(x => x.level === 3), 'Methotrexate + Co-trimoxazole phải bắt được mức 3 (Nặng)');

// Kiểm tra dữ liệu & API Dược lý cơ bản khi bấm vào thuốc
const pharmMatch = html.match(/<script id="toamau-pharmacology-data" type="application\/json">([\s\S]*?)<\/script>/);
assert.ok(pharmMatch, 'Thiếu #toamau-pharmacology-data');
const pharmData = JSON.parse(pharmMatch[1]);
assert.ok(Object.keys(pharmData.classes || {}).length >= 45, 'Pharmacology classes phải >= 45');
assert.ok(Object.keys(pharmData.drugs || {}).length >= 120, 'Pharmacology drugs phải >= 120');
assert.strictEqual(typeof api.getDrugPharmacology, 'function', 'window.__toamauApi.getDrugPharmacology phải tồn tại');
[
  ['Captopril 25 mg (viên)', 'Uống'],
  ['Doxycycline 100 mg', 'Uống'],
  ['Isotretinoin 20 mg', 'Uống'],
  ['Methotrexate 2,5 mg', 'Uống'],
  ['Atorvastatin 20 mg', 'Uống'],
  ['Metformin 500 mg', 'Uống'],
  ['Amoxicillin/Clavulanate 875/125 mg', 'Uống'],
  ['Tacrolimus 0.1% ointment', 'Bôi'],
  ['Paracetamol 500 mg (viên)', 'Uống']
].forEach(([name, route]) => {
  const res = api.getDrugPharmacology(name, route);
  assert.ok(res && Array.isArray(res.items) && res.items.length >= 1, `${name}: phải trả về items`);
  res.items.forEach(it => {
    assert.ok(it.found, `${name} (${it.inn}): phải khớp được dữ liệu dược lý offline`);
    assert.ok(it.moa && it.adme && it.adme.abs && it.adme.dist && it.adme.metab && it.adme.elim && it.organs, `${name}: thiếu MOA/ADME/organs`);
    assert.ok(/Dược thư|FDA|DailyMed|AAD|CMDT/i.test(it.source || ''), `${name}: phải ghi rõ nguồn y khoa uy tín`);
  });
});
assert.ok(api.getDrugPharmacology('Isotretinoin 20 mg', 'Uống').items[0].localInteractions.length > 0, 'Isotretinoin phải tự kéo tương tác từ LOCAL_RULES');

// Kiểm tra phân nhóm chính xác, không phân nhóm bừa & không bịa khi thiếu thuốc
assert.strictEqual(api.getDrugPharmacology('Famotidine 20 mg', 'Uống').items[0].classKey, 'h2ra', 'Famotidine phải vào nhóm h2ra');
assert.strictEqual(api.getDrugPharmacology('Sumatriptan 50 mg', 'Uống').items[0].classKey, 'triptan', 'Sumatriptan phải vào nhóm triptan');
assert.strictEqual(api.getDrugPharmacology('Loop diuretics', 'Uống').items[0].classKey, 'diuretic_loop', 'Loop diuretics phải vào nhóm diuretic_loop');
assert.strictEqual(api.getDrugPharmacology('Estradiol 1 mg', 'Uống').items[0].classKey, 'hormone_sex', 'Estradiol phải vào nhóm hormone_sex');
const fakePharm = api.getDrugPharmacology('UnknownFakeDrugXYZ 50 mg', 'Uống').items[0];
assert.strictEqual(fakePharm.found, false, 'Thuốc không có trong dữ liệu không được khớp bừa');
assert.strictEqual(fakePharm.moa, '', 'Thuốc không có trong dữ liệu không được bịa cơ chế tác động');
assert.ok(fs.statSync(path.join(__dirname, '..', 'public', 'apps', 'xu-tri-noi-tong-quat', 'images', 'urticaria.jpg')).size > 10000, 'urticaria.jpg phải tồn tại và > 10 KB');

console.log(`✓ ToaMẫu hợp nhất v6.0: ${seed.length} phác đồ (${dermCount} Da liễu Lebwohl + ${noiCount} Nội khoa [39 BYT + ${cmdtCount} CMDT 2026]) + Đánh giá toa & Tra tương tác sạch.`);
