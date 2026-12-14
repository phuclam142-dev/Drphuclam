const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const file = path.join(__dirname, '..', 'public', 'apps', 'xu-tri-noi-tong-quat', 'index.html');
const html = fs.readFileSync(file, 'utf8');

// 1. Kiểm tra dữ liệu nhúng #toamau-seed-data
const idx = html.indexOf('id="toamau-seed-data"');
assert(idx >= 0, 'Thiếu thẻ #toamau-seed-data');
const start = html.indexOf('>', idx) + 1;
const end = html.indexOf('</script>', start);
const seed = JSON.parse(html.slice(start, end));

assert.strictEqual(seed.length, 298, `Phải có đúng 298 phác đồ (259 Da liễu + 39 Nội), hiện có ${seed.length}`);
const dermCount = seed.filter(x => x.domain === 'da-lieu').length;
const noiCount = seed.filter(x => x.domain === 'noi').length;
assert.strictEqual(dermCount, 259, `Phải có 259 phác đồ Da liễu, hiện có ${dermCount}`);
assert.strictEqual(noiCount, 39, `Phải có 39 phác đồ Nội tổng quát, hiện có ${noiCount}`);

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
const elById = id => id === 'toamau-seed-data' ? { textContent: JSON.stringify(seed) } : Object.assign({}, noopEl);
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

console.log(`✓ ToaMẫu hợp nhất v3.0: ${seed.length} phác đồ (${dermCount} Da liễu Lebwohl + ${noiCount} Nội tổng quát) hợp lệ và chạy sạch.`);
