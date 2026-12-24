// Kiểm tra data/app-thu-vi.json hợp lệ và hàm loadApps chuyển link Drive đúng.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadApps, DATA_FILE } = require('../services/appThuVi');

const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
assert(Array.isArray(raw), 'data/app-thu-vi.json phải là một mảng [ ... ]');
raw.forEach((a, i) => {
  assert(a && String(a.ten || '').trim(), `App thứ ${i + 1} thiếu ô "ten"`);
  if (a.link_drive) assert(/^https?:\/\//.test(a.link_drive), `App "${a.ten}": link_drive phải bắt đầu bằng https://`);
});

const tmp = path.join(os.tmpdir(), 'app-thu-vi-test.json');
fs.writeFileSync(tmp, JSON.stringify([
  { ten: 'A', link_drive: 'https://drive.google.com/file/d/abcdefghijklmnopqrstuvwxyz12/view?usp=sharing' },
  { ten: 'B', link_drive: 'https://drive.google.com/drive/folders/abcdefghijklmnop' },
  { ten: 'C', link_drive: 'javascript:alert(1)', anh: 'javascript:x', link_mo: 'javascript:y', link_android: 'javascript:a', link_ios: 'javascript:i' },
  { ten: 'D', link_mo: '/apps/dermaspec/index.html' },
  { mo_ta: 'thiếu tên' }
]));
const apps = loadApps(tmp);
assert.strictEqual(apps.length, 4);
assert.strictEqual(apps[2].openUrl, '');
assert.strictEqual(apps[2].androidUrl, '');
assert.strictEqual(apps[2].iosUrl, '');
assert.strictEqual(apps[3].openUrl, '/apps/dermaspec/index.html');
assert.strictEqual(apps[0].downloadUrl, 'https://drive.google.com/uc?export=download&id=abcdefghijklmnopqrstuvwxyz12');
assert.strictEqual(apps[0].viewUrl, 'https://drive.google.com/file/d/abcdefghijklmnopqrstuvwxyz12/view');
assert.strictEqual(apps[1].downloadUrl, 'https://drive.google.com/drive/folders/abcdefghijklmnop');
assert.strictEqual(apps[2].downloadUrl, '');
assert.strictEqual(apps[2].anh, '');
fs.unlinkSync(tmp);

assert(!raw.some(a => a.link_mo === '/toa-thuoc/'), 'data/app-thu-vi.json không được còn app /toa-thuoc/ đã gộp');
assert(raw.some(a => a.link_mo === '/apps/xu-tri-noi-tong-quat/index.html'), 'data/app-thu-vi.json phải có ToaMẫu Lâm Sàng');
const momcare = raw.find(a => a.link_mo === '/apps/momcare/index.html');
assert(momcare, 'data/app-thu-vi.json phải có MomCare');
assert.strictEqual(momcare.link_android, '/apps/momcare/index.html#/install?os=android');
assert.strictEqual(momcare.link_ios, '/apps/momcare/index.html#/install?os=ios');
assert(momcare.luu_y && momcare.luu_y.includes('không chịu trách nhiệm'), 'MomCare phải có ô luu_y miễn trừ trách nhiệm');
console.log(`✓ app-thu-vi: ${raw.length} app trong data/app-thu-vi.json hợp lệ`);
