#!/usr/bin/env node
// Kiểm định ca Giả lập lâm sàng Da liễu.
// Cách dùng:  node scripts/validate-gia-lap.js            (kiểm toàn bộ ca trong index.json)
//             node scripts/validate-gia-lap.js ca-003     (chỉ kiểm 1 ca)
//             node scripts/validate-gia-lap.js --strict   (coi cảnh báo là lỗi)
// Quy tắc: docs/gia-lap-lam-sang/QUY-TAC-BIEN-SOAN.md
// Thoát mã 1 nếu có LỖI (hoặc có CẢNH BÁO khi dùng --strict).
'use strict';
const fs = require('fs');
const path = require('path');

const APP_DIR = path.join(__dirname, '..', 'public', 'apps', 'tu-hoc', 'gia-lap-lam-sang');
const CASES_DIR = path.join(APP_DIR, 'cases');

const ENUM = {
  tinh_trang: ['on-dinh', 'cai-thien', 'nang-len', 'nguy-kich', 'khoi'],
  loai_buoc: ['chan-doan', 'can-lam-sang', 'xu-tri', 'theo-doi', 'tu-van'],
  muc: ['toi-uu', 'chap-nhan', 'duoi-chuan', 'nguy-hiem'],
  loai_ket_thuc: ['tot', 'trung-binh', 'xau'],
  trang_thai_tham_dinh: ['nhap', 'cho-tham-dinh', 'can-sua', 'da-tham-dinh', 'ngung'],
  loai_nguon: ['sach', 'bai-bao', 'huong-dan', 'khac'],
  cach_dung: ['bien-soan-lai', 'trich-dan-ngan', 'nguyen-van-co-phep'],
  ban_quyen: ['tu-chup-co-dong-y', 'co-phep-nxb', 'giay-phep-mo', 'sach-goc-chua-xin-phep'],
  gioi: ['nam', 'nữ']
};
const DIEM = { 'toi-uu': [1, 3], 'chap-nhan': [0, 2], 'duoi-chuan': [-1, 0], 'nguy-hiem': [-3, -1] };
const MAX_IMG_BYTES = 400 * 1024;
const ID_RE = /^ca-\d{3}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function validateCase(c, file, ctx) {
  const errors = [];
  const warns = [];
  const E = m => errors.push(m);
  const W = m => warns.push(m);
  const isStr = v => typeof v === 'string' && v.trim().length > 0;
  const req = (obj, key, where) => { if (!isStr(obj && obj[key])) E(`${where}.${key}: bắt buộc, chuỗi không rỗng`); };

  if (c.schema_version !== '1.0') E('schema_version phải là "1.0"');
  if (!ID_RE.test(c.id || '')) E(`id "${c.id}" phải dạng ca-NNN`);
  if (path.basename(file) !== `${c.id}.json`) E(`tên file ${path.basename(file)} phải trùng id (${c.id}.json)`);
  for (const k of ['tieu_de', 'chan_doan_cuoi', 'benh_su', 'kham', 'buoc_dau']) req(c, k, 'ca');
  if (ctx.groups && !ctx.groups.has(c.chuyen_de)) E(`chuyen_de "${c.chuyen_de}" không có trong index.json`);
  if (![1, 2, 3].includes(c.do_kho)) E('do_kho phải là 1, 2 hoặc 3');

  // Tiêu đề không được lộ chẩn đoán
  if (isStr(c.tieu_de) && isStr(c.chan_doan_cuoi)) {
    const head = c.chan_doan_cuoi.split(/[(,:]/)[0].trim().toLowerCase();
    if (head.length > 4 && c.tieu_de.toLowerCase().includes(head)) E('tieu_de làm lộ chẩn đoán cuối');
  }

  // Nguồn
  const srcIds = new Set();
  if (!Array.isArray(c.nguon) || c.nguon.length === 0) E('nguon: cần ít nhất 1 nguồn');
  (c.nguon || []).forEach((s, i) => {
    const w = `nguon[${i}]`;
    if (!isStr(s.id)) E(`${w}.id bắt buộc`); else if (srcIds.has(s.id)) E(`${w}.id trùng "${s.id}"`); else srcIds.add(s.id);
    if (!ENUM.loai_nguon.includes(s.loai)) E(`${w}.loai phải thuộc ${ENUM.loai_nguon.join('|')}`);
    req(s, 'ten', w);
    req(s, 'tac_gia', w);
    if (!ENUM.cach_dung.includes(s.cach_dung)) E(`${w}.cach_dung phải thuộc ${ENUM.cach_dung.join('|')}`);
    if (s.loai === 'sach') {
      if (!Number.isInteger(s.ca_so)) W(`${w}.ca_so chưa ghi (số ca trong sách)`);
      if (!s.trang) W(`${w}.trang chưa ghi số trang`);
      if (!s.lan_xuat_ban || !s.nam) W(`${w}: chưa ghi lần xuất bản/năm`);
    }
    if (s.cach_dung === 'nguyen-van-co-phep' && !isStr(s.giay_phep)) E(`${w}: dùng nguyên văn phải ghi giay_phep (văn bản cho phép)`);
  });
  const checkRefs = (refs, where) => (refs || []).forEach(r => { if (!srcIds.has(r)) E(`${where}: nguon_ref "${r}" không tồn tại`); });

  // Bệnh nhân & trạng thái
  if (!c.benh_nhan) E('benh_nhan bắt buộc');
  else {
    req(c.benh_nhan, 'tuoi', 'benh_nhan');
    req(c.benh_nhan, 'ly_do_kham', 'benh_nhan');
    if (!ENUM.gioi.includes(c.benh_nhan.gioi)) E('benh_nhan.gioi phải là "nam" hoặc "nữ"');
  }
  const checkState = (st, where, full) => {
    if (!st || typeof st !== 'object') { if (full) E(`${where} bắt buộc`); return; }
    if (full || st.tinh_trang !== undefined) {
      if (!ENUM.tinh_trang.includes(st.tinh_trang)) E(`${where}.tinh_trang phải thuộc ${ENUM.tinh_trang.join('|')}`);
    }
    if (st.chi_so !== undefined && (typeof st.chi_so !== 'object' || Array.isArray(st.chi_so))) E(`${where}.chi_so phải là object`);
    for (const k of Object.keys(st)) if (!['tinh_trang', 'ghi_chu', 'chi_so'].includes(k)) E(`${where}: khóa lạ "${k}"`);
  };
  checkState(c.trang_thai_ban_dau, 'trang_thai_ban_dau', true);

  // Cận lâm sàng
  if (c.can_lam_sang) {
    const t = c.can_lam_sang;
    if (!Array.isArray(t.cot) || !Array.isArray(t.dong)) E('can_lam_sang cần cot[] và dong[]');
    else t.dong.forEach((r, i) => { if (!Array.isArray(r) || r.length !== t.cot.length) E(`can_lam_sang.dong[${i}] số cột khác cot`); });
  }

  // Hình ảnh
  const imgIds = new Set();
  (c.hinh_anh || []).forEach((im, i) => {
    const w = `hinh_anh[${i}]`;
    if (!isStr(im.id)) E(`${w}.id bắt buộc`); else imgIds.add(im.id);
    req(im, 'mo_ta', w);
    if (!ENUM.ban_quyen.includes(im.ban_quyen)) E(`${w}.ban_quyen phải thuộc ${ENUM.ban_quyen.join('|')}`);
    if (im.ban_quyen === 'sach-goc-chua-xin-phep') W(`${w}: ảnh từ sách chưa xin phép bản quyền`);
    if (im.ban_quyen === 'tu-chup-co-dong-y' && !isStr(im.ghi_chu_dong_y)) E(`${w}: ảnh tự chụp phải có ghi_chu_dong_y (bệnh nhân đồng ý, đã che định danh)`);
    if (im.nguon_ref) checkRefs([im.nguon_ref], w);
    if (!isStr(im.file) || !/^images\/[a-z0-9-]+\.(jpg|jpeg|png|webp)$/.test(im.file)) E(`${w}.file phải dạng images/ten-file.jpg (chữ thường, không dấu)`);
    else {
      const p = path.join(APP_DIR, im.file);
      if (!fs.existsSync(p)) E(`${w}: không thấy file ${im.file}`);
      else if (fs.statSync(p).size > MAX_IMG_BYTES) E(`${w}: ảnh ${im.file} lớn hơn 400 KB, hãy nén lại`);
    }
  });
  if (imgIds.size === 0) W('ca không có hình ảnh');

  // Bước & kết thúc
  const steps = Array.isArray(c.buoc) ? c.buoc : [];
  const ends = Array.isArray(c.ket_thuc) ? c.ket_thuc : [];
  if (steps.length < 2) E('buoc: cần ít nhất 2 bước quyết định');
  if (steps.length > 12) W('buoc: hơn 12 bước, ca quá dài');
  const stepIds = new Set();
  const endIds = new Set();
  steps.forEach(s => { if (stepIds.has(s.id)) E(`buoc id trùng "${s.id}"`); stepIds.add(s.id); });
  ends.forEach(e => { if (endIds.has(e.id) || stepIds.has(e.id)) E(`ket_thuc id trùng "${e.id}"`); endIds.add(e.id); });
  if (!stepIds.has(c.buoc_dau)) E(`buoc_dau "${c.buoc_dau}" không phải id bước`);

  if (!ends.some(e => e.loai === 'tot')) E('ket_thuc: cần ít nhất 1 kết thúc loai "tot"');
  if (!ends.some(e => e.loai === 'xau')) W('ket_thuc: nên có kết thúc loai "xau" cho lựa chọn nguy hiểm');
  const scoreEnds = ends.filter(e => typeof e.diem_toi_thieu === 'number');
  ends.forEach((e, i) => {
    const w = `ket_thuc[${i}]`;
    if (!ENUM.loai_ket_thuc.includes(e.loai)) E(`${w}.loai phải thuộc ${ENUM.loai_ket_thuc.join('|')}`);
    req(e, 'mo_ta', w);
    if (e.diem_toi_thieu !== null && e.diem_toi_thieu !== undefined && typeof e.diem_toi_thieu !== 'number') E(`${w}.diem_toi_thieu phải là số hoặc null`);
    if (e.trang_thai) checkState(e.trang_thai, `${w}.trang_thai`, false);
  });

  const edges = {};
  let usesScoreEnd = false;
  steps.forEach(s => {
    const w = `buoc ${s.id}`;
    if (!ENUM.loai_buoc.includes(s.loai)) E(`${w}.loai phải thuộc ${ENUM.loai_buoc.join('|')}`);
    req(s, 'tinh_huong', w);
    req(s, 'cau_hoi', w);
    req(s, 'giai_thich', w);
    if (!Array.isArray(s.nguon_ref) || s.nguon_ref.length === 0) E(`${w}.nguon_ref: mỗi bước phải trích ít nhất 1 nguồn`);
    checkRefs(s.nguon_ref, w);
    (s.hinh_anh || []).forEach(id => { if (!imgIds.has(id)) E(`${w}: hình "${id}" không có trong hinh_anh`); });
    const opts = Array.isArray(s.lua_chon) ? s.lua_chon : [];
    if (opts.length < 3 || opts.length > 5) E(`${w}: cần 3–5 lựa chọn (đang có ${opts.length})`);
    if (!opts.some(o => o.muc === 'toi-uu')) E(`${w}: cần ít nhất 1 lựa chọn "toi-uu"`);
    if (opts.filter(o => o.muc === 'toi-uu').length > 1) W(`${w}: có hơn 1 lựa chọn tối ưu`);
    const oids = new Set();
    edges[s.id] = [];
    opts.forEach(o => {
      const ow = `${w}.lua_chon ${o.id}`;
      if (!isStr(o.id) || oids.has(o.id)) E(`${ow}: id thiếu hoặc trùng`); oids.add(o.id);
      req(o, 'noi_dung', ow);
      req(o, 'phan_hoi', ow);
      if (!ENUM.muc.includes(o.muc)) E(`${ow}.muc phải thuộc ${ENUM.muc.join('|')}`);
      else if (typeof o.diem !== 'number' || o.diem < DIEM[o.muc][0] || o.diem > DIEM[o.muc][1]) E(`${ow}.diem với muc "${o.muc}" phải trong [${DIEM[o.muc].join(', ')}]`);
      if (o.tac_dong) checkState(o.tac_dong, `${ow}.tac_dong`, false);
      if (o.tiep === '@theo-diem') { usesScoreEnd = true; edges[s.id].push('@'); }
      else if (stepIds.has(o.tiep) || endIds.has(o.tiep)) edges[s.id].push(o.tiep);
      else E(`${ow}.tiep "${o.tiep}" không trỏ tới bước/kết thúc nào`);
      if (o.muc === 'nguy-hiem' && o.tac_dong && !o.tac_dong.tinh_trang) W(`${ow}: lựa chọn nguy hiểm nên làm thay đổi tinh_trang bệnh nhân`);
    });
    // Mẹo lộ đáp án: lựa chọn tối ưu dài hơn hẳn các lựa chọn khác
    const best = opts.filter(o => o.muc === 'toi-uu').map(o => (o.noi_dung || '').length);
    const others = opts.filter(o => o.muc !== 'toi-uu').map(o => (o.noi_dung || '').length);
    if (best.length && others.length && Math.min(...best) > 1.8 * Math.max(...others)) W(`${w}: lựa chọn tối ưu dài gấp ~2 lần các lựa chọn khác (dễ đoán)`);
  });
  if (usesScoreEnd && scoreEnds.length === 0) E('có "@theo-diem" nhưng không kết thúc nào có diem_toi_thieu');

  // Đồ thị: mọi bước đều tới được, không vòng lặp, mọi đường đều kết thúc
  if (stepIds.has(c.buoc_dau)) {
    const seen = new Set();
    const color = {};
    const dfs = id => {
      if (id === '@' || endIds.has(id)) return;
      if (color[id] === 1) { E(`vòng lặp tại bước "${id}"`); return; }
      if (color[id] === 2) return;
      color[id] = 1; seen.add(id);
      (edges[id] || []).forEach(dfs);
      color[id] = 2;
    };
    dfs(c.buoc_dau);
    stepIds.forEach(id => { if (!seen.has(id)) E(`bước "${id}" không thể tới được từ buoc_dau`); });
    const reachedEnds = new Set(Object.values(edges).flat());
    ends.forEach(e => {
      const viaScore = reachedEnds.has('@') && typeof e.diem_toi_thieu === 'number';
      if (!reachedEnds.has(e.id) && !viaScore) W(`kết thúc "${e.id}" không bao giờ tới được`);
    });
    // Đường đi tối ưu phải tới kết thúc "tot"
    let cur = c.buoc_dau; let score = 0; let guard = 0;
    while (stepIds.has(cur) && guard++ < 50) {
      const st = steps.find(s => s.id === cur);
      const o = (st.lua_chon || []).find(x => x.muc === 'toi-uu');
      if (!o) break;
      score += o.diem || 0; cur = o.tiep;
    }
    let endId = cur;
    if (cur === '@theo-diem') {
      const pick = scoreEnds.slice().sort((a, b) => b.diem_toi_thieu - a.diem_toi_thieu).find(e => score >= e.diem_toi_thieu);
      endId = pick && pick.id;
    }
    const endObj = ends.find(e => e.id === endId);
    if (!endObj || endObj.loai !== 'tot') E(`đi theo toàn bộ lựa chọn tối ưu (điểm ${score}) không tới kết thúc "tot"`);
  }

  // Dữ kiện cận lâm sàng
  const NGUON_KQ = ['sach', 'suy-luan', 'gia-lap'];
  let nKq = 0; let hasGiaLap = false;
  const stepIdx = {}; steps.forEach((s, i) => { stepIdx[s.id] = i; });
  const revealIdx = c.can_lam_sang && c.can_lam_sang.hien_tu_buoc ? stepIdx[c.can_lam_sang.hien_tu_buoc] : -1;
  if (c.can_lam_sang && c.can_lam_sang.hien_tu_buoc) {
    if (revealIdx === undefined) E(`can_lam_sang.hien_tu_buoc "${c.can_lam_sang.hien_tu_buoc}" không phải id bước`);
    else W('can_lam_sang bị ẩn tới bước sau: chỉ ẩn khi người học phải tự chỉ định; khi đó nên đưa vào ket_qua_cls của lựa chọn');
  }
  steps.forEach((s, i) => {
    const texts = [s.tinh_huong, s.cau_hoi].concat((s.lua_chon || []).map(o => o.phan_hoi));
    if (texts.some(t => /xem bảng/i.test(t || ''))) {
      if (!c.can_lam_sang) E(`buoc ${s.id}: nhắc "xem bảng" nhưng ca không có can_lam_sang`);
      else if (revealIdx > i) E(`buoc ${s.id}: nhắc "xem bảng" nhưng bảng chỉ hiện từ bước ${c.can_lam_sang.hien_tu_buoc}`);
    }
    (s.lua_chon || []).forEach(o => {
      const ow = `buoc ${s.id}.lua_chon ${o.id}`;
      if (o.ket_qua_cls !== undefined) {
        if (!Array.isArray(o.ket_qua_cls) || !o.ket_qua_cls.length) E(`${ow}.ket_qua_cls phải là mảng không rỗng`);
        else o.ket_qua_cls.forEach((r, k) => {
          if (!Array.isArray(r) || r.length !== 3 || !isStr(r[0]) || !isStr(r[1]) || !NGUON_KQ.includes(r[2])) E(`${ow}.ket_qua_cls[${k}] phải là [tên, kết quả, ${NGUON_KQ.join('|')}]`);
          else { nKq++; if (r[2] === 'gia-lap') hasGiaLap = true; }
        });
      } else if (/dương tính|âm tính|PCR|cấy|kết quả/i.test(((o.tac_dong || {}).ghi_chu || '') + ' ' + (o.phan_hoi || ''))) {
        W(`${ow}: phản hồi nhắc tới kết quả xét nghiệm nhưng không có ket_qua_cls`);
      }
    });
    if (s.loai === 'can-lam-sang') {
      const best = (s.lua_chon || []).filter(o => o.muc === 'toi-uu');
      if (best.some(o => !Array.isArray(o.ket_qua_cls) || !o.ket_qua_cls.length)) E(`buoc ${s.id}: bước cận lâm sàng phải cho kết quả (ket_qua_cls) ở lựa chọn tối ưu`);
    }
  });
  if (!c.can_lam_sang && nKq === 0 && !isStr(c.ly_do_khong_cls)) E('thiếu dữ kiện cận lâm sàng: cần can_lam_sang, ket_qua_cls hoặc ly_do_khong_cls (vì sao không có)');
  if (hasGiaLap) {
    const ck = ((c.tham_dinh || {}).can_kiem_tra || []).join(' ');
    if (!/giả lập/i.test(ck)) E('có kết quả "gia-lap" nhưng tham_dinh.can_kiem_tra chưa ghi mục nào về phần giả lập');
  }

  if (!Array.isArray(c.diem_hoc_tap) || c.diem_hoc_tap.length < 2) E('diem_hoc_tap: cần ít nhất 2 điểm');

  // Thẩm định
  const td = c.tham_dinh;
  if (!td) E('tham_dinh bắt buộc');
  else {
    if (!ENUM.trang_thai_tham_dinh.includes(td.trang_thai)) E(`tham_dinh.trang_thai phải thuộc ${ENUM.trang_thai_tham_dinh.join('|')}`);
    if (!td.nguoi_bien_soan || !isStr(td.nguoi_bien_soan.ten) || !DATE_RE.test(td.nguoi_bien_soan.ngay || '')) E('tham_dinh.nguoi_bien_soan cần ten và ngay (YYYY-MM-DD)');
    const reviewers = Array.isArray(td.nguoi_tham_dinh) ? td.nguoi_tham_dinh : [];
    reviewers.forEach((r, i) => {
      const w = `tham_dinh.nguoi_tham_dinh[${i}]`;
      req(r, 'ten', w); req(r, 'chuc_danh', w);
      if (!DATE_RE.test(r.ngay || '')) E(`${w}.ngay phải dạng YYYY-MM-DD`);
      if (!['dat', 'can-sua', 'khong-dat'].includes(r.ket_luan)) E(`${w}.ket_luan phải thuộc dat|can-sua|khong-dat`);
      if (/claude|ai\b|gpt|gemini|antigravity/i.test(r.ten || '')) E(`${w}: người thẩm định phải là người thật, không phải AI`);
    });
    if (td.trang_thai === 'da-tham-dinh') {
      if (!reviewers.some(r => r.ket_luan === 'dat')) E('trạng thái "da-tham-dinh" cần ít nhất 1 người thẩm định kết luận "dat"');
      if (Array.isArray(td.can_kiem_tra) && td.can_kiem_tra.length) E('trạng thái "da-tham-dinh" nhưng can_kiem_tra còn mục chưa xử lý');
    }
    if (!Array.isArray(td.lich_su) || td.lich_su.length === 0) E('tham_dinh.lich_su cần ít nhất 1 dòng');
    if (ctx.entry && ctx.entry.cong_khai && ['nhap', 'ngung'].includes(td.trang_thai)) E(`ca đang cong_khai nhưng trạng thái là "${td.trang_thai}"`);
  }

  return { errors, warns };
}

function main() {
  const args = process.argv.slice(2);
  const strict = args.includes('--strict');
  const only = args.filter(a => !a.startsWith('--'));
  const indexPath = path.join(CASES_DIR, 'index.json');
  let index;
  try { index = JSON.parse(fs.readFileSync(indexPath, 'utf8')); }
  catch (e) { console.error(`LỖI: không đọc được ${indexPath}: ${e.message}`); process.exit(1); }
  const groups = new Set((index.chuyen_de || []).map(g => g.id));
  const entries = index.ca || [];
  let nErr = 0; let nWarn = 0;
  const seenIds = new Set();
  const listed = new Set(entries.map(e => e.file));
  fs.readdirSync(CASES_DIR).filter(f => /^ca-\d{3}\.json$/.test(f) && !listed.has(f))
    .forEach(f => { console.log(`CẢNH BÁO  ${f}: có file nhưng chưa khai báo trong index.json`); nWarn++; });

  for (const entry of entries) {
    if (only.length && !only.includes(entry.id)) continue;
    if (seenIds.has(entry.id)) { console.log(`LỖI      index.json: id trùng ${entry.id}`); nErr++; continue; }
    seenIds.add(entry.id);
    const file = path.join(CASES_DIR, entry.file || '');
    let c;
    try { c = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { console.log(`LỖI      ${entry.id}: không đọc/parse được ${entry.file}: ${e.message}`); nErr++; continue; }
    if (c.id !== entry.id) { console.log(`LỖI      ${entry.id}: id trong file là "${c.id}"`); nErr++; }
    const { errors, warns } = validateCase(c, file, { groups, entry });
    errors.forEach(m => console.log(`LỖI      ${entry.id}: ${m}`));
    warns.forEach(m => console.log(`CẢNH BÁO  ${entry.id}: ${m}`));
    const status = c.tham_dinh && c.tham_dinh.trang_thai;
    console.log(`${errors.length ? '✗' : '✓'} ${entry.id}  [${status}]  ${errors.length} lỗi, ${warns.length} cảnh báo`);
    nErr += errors.length; nWarn += warns.length;
  }
  console.log(`\nTổng: ${seenIds.size} ca, ${nErr} lỗi, ${nWarn} cảnh báo`);
  if (nErr || (strict && nWarn)) process.exit(1);
  console.log('GIA_LAP_VALID');
}

if (require.main === module) main();
module.exports = { validateCase };
