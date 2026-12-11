#!/usr/bin/env node
// Tách ảnh của app "100 Ca Da liễu" cũ (ảnh nhúng base64) ra file cho Giả lập lâm sàng,
// và in tư liệu tiếng Việt của ca đó (bệnh sử, khám, cận lâm sàng, giải thích) để biên soạn lại.
// Cách dùng:  node scripts/gia-lap-tach-anh.js 7            (ca số 7)
//             node scripts/gia-lap-tach-anh.js 7 --json     (in toàn bộ dữ liệu câu hỏi cũ của ca 7)
// Nguồn mặc định: bản trên GitHub Pages; đặt SRC_100CA=đường/dẫn/index.html để dùng file trên máy.
'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULT_URL = 'https://phuclam142-dev.github.io/drphuclam-assets/apps/tu-hoc/100-ca-lam-sang-da-lieu/index.html';
const OUT = path.join(__dirname, '..', 'public', 'apps', 'tu-hoc', 'gia-lap-lam-sang', 'images');

async function readSource() {
  const src = process.env.SRC_100CA;
  if (src) return fs.readFileSync(src, 'utf8');
  const r = await fetch(DEFAULT_URL);
  if (!r.ok) throw new Error(`Không tải được ${DEFAULT_URL}: HTTP ${r.status}`);
  return r.text();
}

function grabJson(html, name) {
  const m = html.match(new RegExp(`window\\.${name} = (.*?);\\s*\\n`, 's'));
  if (!m) throw new Error(`Không thấy window.${name}`);
  return JSON.parse(m[1]);
}

(async () => {
  const n = parseInt(process.argv[2], 10);
  if (!n || n < 1 || n > 100) { console.error('Cần số ca 1–100'); process.exit(1); }
  const html = await readSource();
  const data = grabJson(html, 'CASE_QUIZ_DATA').filter(q => q.caseNumber === n);
  const imgs = grabJson(html, 'EMBEDDED_IMAGES');
  if (!data.length) { console.error(`Không có ca ${n}`); process.exit(1); }
  const nnn = String(n).padStart(3, '0');
  fs.mkdirSync(OUT, { recursive: true });
  const first = data[0];
  (first.images || []).forEach((name, i) => {
    const uri = imgs[name];
    if (!uri) { console.warn(`Thiếu ảnh ${name}`); return; }
    const out = path.join(OUT, `ca-${nnn}-${i + 1}.jpg`);
    fs.writeFileSync(out, Buffer.from(uri.split(',')[1], 'base64'));
    console.log(`Đã ghi images/ca-${nnn}-${i + 1}.jpg  (${(fs.statSync(out).size / 1024).toFixed(0)} KB)  mô tả cũ: ${(first.imageCaptions || [])[i] || ''}`);
  });
  if (process.argv.includes('--json')) { console.log(JSON.stringify(data, null, 2)); return; }
  console.log(`\nNhóm: ${first.groupId} · Chẩn đoán: ${first.diagnosis}\n\nBỆNH SỬ: ${first.history}\n\nKHÁM: ${first.examination}`);
  if (first.investigations) console.log(`\nCẬN LÂM SÀNG: ${JSON.stringify(first.investigations)}`);
  data.forEach(q => console.log(`\n[${q.questionType}] ${q.question}\nĐáp án: ${q.options[q.correctIndex]}\nGiải thích: ${q.explanation}\nĐiểm chính: ${(q.keyPoints || []).join(' | ')}`));
})().catch(e => { console.error(e.message); process.exit(1); });
