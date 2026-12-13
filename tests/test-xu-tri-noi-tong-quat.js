const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const file = path.join(__dirname, '..', 'public', 'apps', 'xu-tri-noi-tong-quat', 'index.html');
const html = fs.readFileSync(file, 'utf8');
const m = html.match(/<script>([\s\S]*)<\/script>/);
assert(m, 'Không tìm thấy thẻ <script> trong index.html');

// Cắt phần DOM bootstrap cuối file để chạy thuần logic trong Node vm
const script = m[1].replace(/\/\*\s*=+\s*Render giao diện\s*=+\s*\*\/[\s\S]*/, '');
const noopEl = {
  value: '', checked: false, innerHTML: '', textContent: '', placeholder: '', hidden: true,
  querySelector: () => noopEl, querySelectorAll: () => [], addEventListener: () => {},
  appendChild: () => {}, before: () => {}, classList: { add: () => {}, remove: () => {} }
};
const ctx = {
  window: {},
  document: { querySelector: () => noopEl, querySelectorAll: () => [], createElement: () => noopEl, body: noopEl },
  localStorage: { getItem: () => null, setItem: () => {} },
  location: { hash: '' },
  navigator: {},
  addEventListener: () => {},
  esc: s => String(s)
};
vm.runInNewContext(
  script + '\nthis._D=D;this._TOA=TOA;this._DR=DR;this._RU=RU;this._CALC=CALC;this._P=P;' +
  'this._egfrCalc=egfrCalc;this._crclCalc=crclCalc;this._bmiCalc=bmiCalc;' +
  'this._defaultPick=defaultPick;this._rxInteractions=rxInteractions;this._alerts=alerts;',
  ctx
);

const D = ctx._D;
const TOA = ctx._TOA;

// 1. Đủ 50 bệnh và giữ nguyên toàn bộ 45 mã ICD cũ
assert.strictEqual(D.length, 50, `Phải có đúng 50 bệnh, hiện có ${D.length}`);
const requiredIds = [
  'I10','I20','I50','E11','E78','M10','E03','E05','J45','J44','J18','J02','K21','K29','B18.1',
  'A09','N39.0','D50','M54.5','F41.1','I48','N18','K76.0','E04','M81','L20','L23','B35','L70',
  'J01','J30','J20','A97','K58','K59.0','K64','M17','M75','G43','H81','G47.0','F32','L50','B02','L03',
  'L40','L21','B86','B00','N40'
];
requiredIds.forEach(id => assert(D.some(d => d.id === id), `Thiếu mã bệnh ${id}`));

// 2. Không còn ghi chú nháp chưa xác minh/đối chiếu
D.forEach(d => {
  assert(!/chưa xác minh|chưa đối chiếu/i.test(d.note || ''), `${d.id}: còn note nháp`);
  d.src.forEach(s => assert(!/chưa xác minh|chưa đối chiếu/i.test(s[0]), `${d.id}: nguồn còn chữ chưa xác minh`));
  assert(Array.isArray(d.dx) && d.dx.length >= 1, `${d.id}: thiếu mục chẩn đoán & cận lâm sàng (dx)`);
});

// 3. Kiểm tra từng dòng TOA và các quy tắc an toàn mặc định
const psyRegex = /diazepam|alprazolam|zolpidem|clonazepam|lorazepam|bromazepam|phenobarbital/i;
for (const [k, rows] of Object.entries(TOA)) {
  rows.forEach((r, idx) => {
    if (r.length === 1) return;
    assert.strictEqual(r.length, 6, `${k} dòng ${idx} phải có đúng 6 phần tử`);
    assert(r[3] && r[3].trim().length > 0, `${k} dòng ${idx} thiếu số ngày/số lượng`);
    assert(!/kem dưỡng ẩm \+|son dưỡng môi \+/i.test(r[0]), `${k} dòng ${idx} không được gộp 2 chế phẩm`);
    assert(r[5] === 0 || r[5] === 1, `${k} dòng ${idx} thiếu cờ mặc định 0/1`);
  });

  const picks = ctx._defaultPick(rows).map(i => ({ n: rows[i][0] }));
  // Không tích sẵn thuốc hướng thần mẫu H
  picks.forEach(p => assert(!psyRegex.test(p.n), `${k}: không được tích sẵn thuốc hướng thần ${p.n}`));

  // Phác đồ mặc định không được tự gây cảnh báo trùng nhóm hay tương tác chống chỉ định
  const ddis = ctx._rxInteractions(picks).filter(x => x[0] === 'd');
  assert.strictEqual(ddis.length, 0, `${k}: phác đồ mặc định có lỗi tương tác/trùng nhóm: ${JSON.stringify(ddis)}`);
}

// Kiểm tra các ca sửa trọng tâm
assert(ctx._defaultPick(TOA['I10/1']).length >= 1, 'I10/1 phải tích sẵn 1 phác đồ phối hợp');
assert(ctx._defaultPick(TOA['I10/4']).length >= 1, 'I10/4 phải tích sẵn 1 phác đồ hạ áp uống từ từ');
assert(ctx._defaultPick(TOA['J02/1']).length >= 1, 'J02/1 phải tích sẵn đơn');
assert(ctx._defaultPick(TOA['K29/2']).length >= 2, 'K29/2 phải tích sẵn phác đồ 2 thuốc liều cao');

// L20 không tích sẵn Hydroxyzin; L20/2 tích sẵn Prednisolon 5 mg cắt cơn; M17/2 tích sẵn NSAID uống; M54.5/3 không tích sẵn Pregabalin; M10/2 khởi đầu Allopurinol 100 mg
assert(!ctx._defaultPick(TOA['L20/0']).some(i => /hydroxyzin/i.test(TOA['L20/0'][i][0])), 'L20/0 không tích sẵn Hydroxyzin');
assert(!ctx._defaultPick(TOA['L20/1']).some(i => /hydroxyzin/i.test(TOA['L20/1'][i][0])), 'L20/1 không tích sẵn Hydroxyzin');
assert(ctx._defaultPick(TOA['L20/2']).some(i => /prednisolon 5 mg/i.test(TOA['L20/2'][i][0])), 'L20/2 phải tích sẵn Prednisolon 5 mg cắt cơn đợt cấp nặng');
assert(ctx._defaultPick(TOA['M17/2']).some(i => /celecoxib 200 mg/i.test(TOA['M17/2'][i][0])), 'M17/2 phải tích sẵn NSAID uống (Celecoxib 200 mg)');
assert(TOA['M17/2'].some(r => r.length > 1 && /tramadol/i.test(r[0])), 'M17/2 phải có lựa chọn opioid yếu (Tramadol)');
assert(!ctx._defaultPick(TOA['M54.5/3']).some(i => /pregabalin/i.test(TOA['M54.5/3'][i][0])), 'M54.5/3 không tích sẵn Pregabalin');
assert(/allopurinol 100 mg/i.test(TOA['M10/2'][1][0]), 'M10/2 phải khởi trị Allopurinol 100 mg');

// 4. Kiểm thử động cơ dược lâm sàng (eGFR, CrCl, Apixaban ABC, tương tác thuốc)
const egfr = ctx._egfrCalc(110, 82, 'F');
const crcl = ctx._crclCalc(110, 82, 45, 'F');
assert(egfr > 35 && egfr < 60, `eGFR dự kiến 35-60, nhận được ${egfr}`);
assert(crcl < 30, `CrCl ở cụ bà 82t 45kg Cr 110 phải <30 (Cockcroft-Gault), nhận được ${crcl}`);

ctx._P.a = 82; ctx._P.w = 45; ctx._P.cr = 110; ctx._P.sex = 'F'; ctx._P.e = egfr; ctx._P.crcl = crcl;
const apixAlert = ctx._alerts('Apixaban 5 mg');
assert(apixAlert.includes('2,5 mg × 2'), 'Phải cảnh báo giảm liều Apixaban 2,5 mg × 2 theo tiêu chuẩn ABC/CrCl');

const ddiTests = [
  [{ n: 'Perindopril 5 mg' }, { n: 'Losartan 50 mg' }],
  [{ n: 'Perindopril 5 mg' }, { n: 'Furosemid 40 mg' }, { n: 'Celecoxib 200 mg' }],
  [{ n: 'Isotretinoin 20 mg' }, { n: 'Doxycyclin 100 mg' }],
  [{ n: 'Methotrexat 2,5 mg' }, { n: 'Cotrimoxazol 960 mg' }],
  [{ n: 'Colchicin 1 mg' }, { n: 'Clarithromycin 500 mg' }],
  [{ n: 'Atorvastatin 40 mg' }, { n: 'Itraconazol 100 mg' }],
  [{ n: 'Clopidogrel 75 mg' }, { n: 'Esomeprazol 40 mg' }],
  [{ n: 'Paracetamol 325 mg / Tramadol 37,5 mg' }, { n: 'Duloxetin 30 mg' }],
  [{ n: 'Tramadol 50 mg' }, { n: 'Diazepam 5 mg' }]
];
ddiTests.forEach((items, i) => {
  assert(ctx._rxInteractions(items).length >= 1, `Bộ kiểm tra tương tác thuốc #${i + 1} phải phát hiện cảnh báo`);
});

console.log(`✓ xu-tri-noi-tong-quat v2.0: ${D.length} bệnh, ${Object.keys(TOA).length} bảng y lệnh, dược lâm sàng & tương tác thuốc đều đạt.`);
