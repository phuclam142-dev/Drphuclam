// Kiểm tra validator Giả lập lâm sàng bắt được các lỗi chính.
'use strict';
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { validateCase } = require('../scripts/validate-gia-lap');

const file = path.join(__dirname, '..', 'public', 'apps', 'tu-hoc', 'gia-lap-lam-sang', 'cases', 'ca-003.json');
const base = JSON.parse(fs.readFileSync(file, 'utf8'));
const ctx = { groups: new Set(['G1']), entry: { cong_khai: true } };
const run = mutate => { const c = JSON.parse(JSON.stringify(base)); mutate(c); return validateCase(c, file, ctx).errors.join('\n'); };

assert.strictEqual(run(() => {}), '', 'ca mẫu phải hợp lệ');
assert.match(run(c => { c.buoc[0].lua_chon[0].tiep = 'khong-co'; }), /không trỏ tới/);
assert.match(run(c => { c.buoc[0].lua_chon.forEach(o => { o.muc = 'duoi-chuan'; o.diem = 0; }); }), /toi-uu/);
assert.match(run(c => { c.buoc[3].lua_chon[0].tiep = 'b2'; }), /vòng lặp/);
assert.match(run(c => { c.buoc[1].lua_chon.forEach(o => { o.tiep = 'kt-xau'; }); c.buoc[0].lua_chon.forEach(o => { if (o.tiep === 'b1x') o.tiep = 'kt-xau'; }); }), /không thể tới được/);
assert.match(run(c => { c.buoc[2].nguon_ref = []; }), /nguon_ref/);
assert.match(run(c => { c.tham_dinh.trang_thai = 'da-tham-dinh'; }), /ít nhất 1 người thẩm định/);
assert.match(run(c => { c.tham_dinh.trang_thai = 'da-tham-dinh'; c.tham_dinh.can_kiem_tra = []; c.tham_dinh.nguoi_tham_dinh = [{ ten: 'Claude', chuc_danh: 'AI', ngay: '2026-12-11', ket_luan: 'dat' }]; }), /không phải AI/);
assert.match(run(c => { c.tieu_de = 'Chàm dạng herpes ở trẻ'; }), /lộ chẩn đoán/);
assert.match(run(c => { c.hinh_anh[0].file = 'images/khong-ton-tai.jpg'; }), /không thấy file/);
assert.match(run(c => { c.buoc[0].lua_chon[1].diem = 2; }), /diem/);
assert.match(run(c => { c.nguon[0].cach_dung = 'nguyen-van-co-phep'; }), /giay_phep/);
assert.match(run(c => { c.tham_dinh.trang_thai = 'nhap'; }), /cong_khai/);
assert.match(run(c => { delete c.buoc[2].lua_chon[0].ket_qua_cls; }), /bước cận lâm sàng phải cho kết quả/);
assert.match(run(c => { c.buoc[2].lua_chon[0].ket_qua_cls = [['PCR', 'Dương tính', 'bia']]; }), /ket_qua_cls\[0\]/);
assert.match(run(c => { c.buoc.forEach(s => s.lua_chon.forEach(o => { delete o.ket_qua_cls; })); c.buoc[2].loai = 'xu-tri'; }), /thiếu dữ kiện cận lâm sàng/);
assert.match(run(c => { c.buoc[0].tinh_huong += ' (xem bảng)'; }), /xem bảng/);
assert.match(run(c => { c.tham_dinh.can_kiem_tra = c.tham_dinh.can_kiem_tra.filter(x => !/giả lập/i.test(x)); }), /giả lập/);
console.log('GIA_LAP_VALIDATOR_TESTS_PASSED');
