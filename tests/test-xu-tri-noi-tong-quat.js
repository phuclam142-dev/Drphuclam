const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const file = path.join(__dirname, '..', 'public', 'apps', 'xu-tri-noi-tong-quat', 'index.html');
const html = fs.readFileSync(file, 'utf8');
assert(html.includes('class="disclaimer-bar"'), 'Thiếu thanh ghi chú .disclaimer-bar ở đầu trang');
assert(/Current Medical Diagnosis/i.test(html) && /chuyên môn y khoa/i.test(html), 'Thiếu nội dung cảnh báo CMDT 2026 & chuyên môn y khoa');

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
const elsMap = {};
const elById = id => {
  if (id === 'toamau-seed-data') return { textContent: JSON.stringify(seed) };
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
assert(/Line of Therapy/.test(elsMap['detail-root'].innerHTML), 'Da liễu #L20 phải giữ nguyên Line of Therapy');

// Kiểm tra render Nội khoa (#I20 và #migraine-acute-treatment) trong VM
['#I20', '#migraine-acute-treatment'].forEach(h => {
  const m2 = {};
  const id2 = id => id === 'toamau-seed-data' ? { textContent: JSON.stringify(seed) } : (m2[id] || (m2[id] = Object.assign({}, noopEl)));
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

console.log(`✓ ToaMẫu hợp nhất v4.0: ${seed.length} phác đồ (${dermCount} Da liễu Lebwohl + ${noiCount} Nội khoa [39 BYT + ${cmdtCount} CMDT 2026]) hợp lệ và chạy sạch.`);
