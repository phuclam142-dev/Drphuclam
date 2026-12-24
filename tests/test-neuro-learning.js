// Kiểm thử lõi Neuro-Learning (public/js/neuro-learning.js) và tích hợp ACLS Trainer
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function run() {
  const nlPath = path.join(__dirname, '..', 'public', 'js', 'neuro-learning.js');
  const nlCode = fs.readFileSync(nlPath, 'utf8');

  // 1. Biên dịch neuro-learning.js bằng vm.Script (0 lỗi cú pháp)
  new vm.Script(nlCode, { filename: 'neuro-learning.js' });

  // 2. Unit test trong sandbox vm với mock localStorage
  const store = {};
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    parseInt,
    globalThis: null,
    localStorage: {
      getItem: k => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(nlCode, sandbox);

  const NL = sandbox.NeuroLearn;
  assert(NL && typeof NL.srsRate === 'function', 'Thiếu API NeuroLearn.srsRate');

  const APP = 'test-acls';
  // 2a. srsRate 4 mức (1=Quên, 2=Khó, 3=Tốt, 4=Dễ)
  const c1 = NL.srsRate(APP, 'card-again', 1, { title: 'Card Again', group: 'G1' });
  assert.strictEqual(c1.reps, 0);
  assert.strictEqual(c1.lapses, 1);
  assert(c1.intervalDays < 0.02, 'Rating Again phải có interval ~10 phút');
  assert(c1.ease < 2.5, 'Rating Again phải giảm ease');

  const c2 = NL.srsRate(APP, 'card-hard', 2, { title: 'Card Hard', group: 'G1' });
  assert.strictEqual(c2.reps, 1);
  assert.strictEqual(c2.intervalDays, 1);
  assert(c2.ease < 2.5, 'Rating Hard phải giảm ease');

  const c3a = NL.srsRate(APP, 'card-good', 3, { title: 'Card Good', group: 'G2' });
  assert.strictEqual(c3a.reps, 1);
  assert.strictEqual(c3a.intervalDays, 1);
  const c3b = NL.srsRate(APP, 'card-good', 3);
  assert.strictEqual(c3b.reps, 2);
  assert.strictEqual(c3b.intervalDays, 3);
  const c3c = NL.srsRate(APP, 'card-good', 3);
  assert.strictEqual(c3c.reps, 3);
  assert(c3c.intervalDays >= 7, 'Lần Good thứ 3 phải nhân ease');

  const c4 = NL.srsRate(APP, 'card-easy', 4, { title: 'Card Easy', group: 'G2' });
  assert.strictEqual(c4.intervalDays, 4);
  assert(c4.ease > 2.5, 'Rating Easy phải tăng ease');

  // 2b. recordAttempt & hypercorrection
  const rHyper = NL.recordAttempt(APP, {
    id: 'hyper-item',
    title: 'Hyper Item',
    group: 'G3',
    correct: false,
    confidence: 'high',
    errorNote: 'Nhầm liều Adrenaline'
  });
  assert.strictEqual(rHyper.hypercorrection, true, 'Sai khi tự tin cao phải bật cờ hypercorrection');
  assert.strictEqual(rHyper.card.hyperErrors, 1);
  assert.strictEqual(rHyper.card.wrongCount, 1);
  assert.strictEqual(NL.isLeech(rHyper.card), true, 'hyperErrors >= 1 phải được đánh dấu Leech');

  const rLow = NL.recordAttempt(APP, {
    id: 'low-item',
    title: 'Low Item',
    group: 'G3',
    correct: false,
    confidence: 'low'
  });
  assert.strictEqual(rLow.hypercorrection, false, 'Sai khi đoán không bật hypercorrection');
  assert.strictEqual(rLow.card.hyperErrors, 0);

  // 2c. prioritizeItems & interleaveByGroup
  const now = Date.now();
  const futureCard = NL.srsRate(APP, 'future-1', 4, { title: 'Future 1', group: 'A' });
  assert(futureCard.dueAt > now + 86400000, 'Thẻ Easy phải ở tương lai');
  const dueNormal = NL.srsRate(APP, 'due-1', 1, { title: 'Due 1', group: 'A' });
  const st = NL.loadState(APP);
  st.cards['due-1'].lapses = 0; // Chỉ due thường, không phải leech
  st.cards['due-1'].dueAt = now - 60000;
  st.cards['due-2'] = { id: 'due-2', title: 'Due 2', group: 'A', reps: 1, intervalDays: 1, ease: 2.5, lapses: 0, dueAt: now - 5000, reviews: 1, correctReviews: 1, wrongCount: 0, hyperErrors: 0 };
  st.cards['due-3'] = { id: 'due-3', title: 'Due 3', group: 'B', reps: 1, intervalDays: 1, ease: 2.5, lapses: 0, dueAt: now - 5000, reviews: 1, correctReviews: 1, wrongCount: 0, hyperErrors: 0 };
  st.cards['leech-due'] = { id: 'leech-due', title: 'Leech Due', group: 'C', reps: 0, intervalDays: 0, ease: 2.0, lapses: 2, dueAt: now - 1000, reviews: 2, correctReviews: 0, wrongCount: 2, hyperErrors: 1 };
  NL.saveState(APP, st);
  assert(dueNormal);

  const items = [
    { id: 'future-1', group: 'A' },
    { id: 'new-1', group: 'A' },
    { id: 'new-2', group: 'B' },
    { id: 'due-1', group: 'A' },
    { id: 'due-2', group: 'A' },
    { id: 'due-3', group: 'B' },
    { id: 'leech-due', group: 'C' }
  ];
  const ordered = NL.prioritizeItems(APP, items, { getId: x => x.id, getGroup: x => x.group, interleave: true, now });
  const ids = ordered.map(x => x.id);
  assert.strictEqual(ids[0], 'leech-due', 'Due+Leech phải đứng đầu tiên');
  assert(ids.slice(1, 4).every(id => id.startsWith('due-')), 'Tiếp theo phải là các mục Due');
  assert.strictEqual(ordered[1].group, 'A');
  assert.strictEqual(ordered[2].group, 'B', 'Interleaving phải xen kẽ nhóm khác nhau trong Due');
  assert(ids.slice(4, 6).every(id => id.startsWith('new-')), 'Tiếp theo phải là mục New');
  assert.strictEqual(ids[6], 'future-1', 'Mục Future phải đứng cuối cùng');

  // 2d. exportJSON / importJSON
  const backupJson = NL.exportJSON(APP);
  const metricsBefore = NL.getMetrics(APP);
  const imported = NL.importJSON('test-acls-copy', backupJson);
  assert.strictEqual(imported.ok, true);
  const metricsAfter = NL.getMetrics('test-acls-copy');
  assert.strictEqual(metricsAfter.totalTracked, metricsBefore.totalTracked);
  assert.strictEqual(metricsAfter.hyperErrorCount, metricsBefore.hyperErrorCount);
  assert.strictEqual(NL.importJSON('test-acls-copy', '{bad json').ok, false);
  assert.strictEqual(NL.importJSON('test-acls-copy', '{}').ok, false);

  // 3. Kiểm tra 4 app học native (ACLS, Giả lập lâm sàng, Cấp cứu 115, Baltazar & Hampton ECG)
  const nativeApps = [
    { rel: 'public/apps/acls-trainer.html', fns: ['initNeuro', 'startSmartSession', 'toggleHtRecallMode', 'jumpToRetryItem'] },
    { rel: 'public/apps/tu-hoc/gia-lap-lam-sang/index.html', fns: ['initNeuro', 'startSmart', 'retryBoxHtml'] },
    { rel: 'public/apps/tu-hoc/cap-cuu-115/index.html', fns: ['initCcNeuro', 'startSmartCase', 'openCcRetry'] },
    { rel: 'public/apps/tu-hoc/baltazar-hampton-ecg/index.html', fns: ['initEcgNeuro', 'startSmartHampton', 'startSmartQuiz'] }
  ];

  for (const appInfo of nativeApps) {
    const absPath = path.join(__dirname, '..', appInfo.rel);
    const html = fs.readFileSync(absPath, 'utf8');
    assert(html.includes('/js/neuro-learning.js'), `${appInfo.rel} phải nạp /js/neuro-learning.js`);
    for (const fn of appInfo.fns) {
      assert(html.includes(`function ${fn}(`), `${appInfo.rel} thiếu hàm ${fn}()`);
    }
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    let compiled = 0;
    for (const m of scripts) {
      if (/\bsrc\s*=/.test(m[1])) continue;
      const code = m[2].trim();
      if (!code) continue;
      new vm.Script(code, { filename: `${appInfo.rel}-inline-${compiled}.js` });
      compiled++;
    }
    assert(compiled >= 1, `Phải biên dịch được ít nhất 1 khối <script> inline trong ${appInfo.rel}`);
  }

  // 4. Kiểm tra 3 app companion (STI, DermaSpec, ClinicSpeak) & footer.ejs (21 sách remote)
  const companionFiles = [
    'public/apps/tu-hoc/sti-clinic-pro/index.html',
    'public/apps/dermaspec/index.html',
    'public/apps/clinicspeak/index.html',
    'views/partials/footer.ejs'
  ];
  for (const rel of companionFiles) {
    const content = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    assert(content.includes('/js/neuro-learning.js'), `${rel} phải nạp /js/neuro-learning.js`);
  }

  console.log('✓ neuro-learning: SM-2, Hypercorrection, Interleaving, Export/Import JSON & toàn bộ 7 app + viewer cú pháp đều đạt');
}

run();
