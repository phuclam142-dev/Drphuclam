/*
 * NeuroLearn v1.0 — Lõi học nhanh theo sinh lý thần kinh (6 lớp) dùng chung cho các app học
 * Website BS. Ngô Văn Phúc Lâm — Offline-first, 0 dependency
 *
 * 6 lớp:
 *  1. Focus Mode & Phiên giới hạn (15/20/25 phút) + Schema Priming
 *  2. Active Recall & Độ tự tin (Chắc / Mơ hồ / Đoán) → Hypercorrection
 *  3. Phản hồi sai tức thì & Hàng đợi hỏi lại trong phiên (In-session Retry Queue)
 *  4. Trộn chủ đề (Interleaving) & Micro-Break 10s (Hippocampal Replay)
 *  5. Lặp lại ngắt quãng SM-2 offline (localStorage) + Xuất/Nhập JSON
 *  6. Chốt phiên & NSDR 10–15 phút + Dashboard 3 chỉ số thật
 */
(function (root) {
  'use strict';

  var STORAGE_PREFIX = 'bslam_neuro_v1_';
  var DAY_MS = 86400000;
  var VERSION = 1;

  function safeNow() { return Date.now(); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function hasStorage() {
    try {
      return typeof localStorage !== 'undefined' && localStorage !== null;
    } catch (e) {
      return false;
    }
  }

  function defaultState(appId) {
    return {
      version: VERSION,
      appId: String(appId || 'default'),
      cards: {},
      stats: {
        focusSeconds: 0,
        totalAnswers: 0,
        totalCorrect: 0,
        sessionsCompleted: 0,
        dailyNewDate: '',
        dailyNewCount: 0
      },
      settings: {
        microBreakEnabled: true,
        microBreakEvery: 5,
        sessionMinutes: 20,
        dailyNewLimit: 10
      }
    };
  }

  function storageKey(appId) {
    return STORAGE_PREFIX + String(appId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
  }

  function loadState(appId) {
    var base = defaultState(appId);
    if (!hasStorage()) return base;
    try {
      var raw = localStorage.getItem(storageKey(appId));
      if (!raw) return base;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return base;
      return {
        version: VERSION,
        appId: base.appId,
        cards: (parsed.cards && typeof parsed.cards === 'object' && !Array.isArray(parsed.cards)) ? parsed.cards : {},
        stats: Object.assign(base.stats, parsed.stats || {}),
        settings: Object.assign(base.settings, parsed.settings || {})
      };
    } catch (e) {
      return base;
    }
  }

  function saveState(appId, st) {
    if (!hasStorage()) return false;
    try {
      localStorage.setItem(storageKey(appId), JSON.stringify(st));
      return true;
    } catch (e) {
      return false;
    }
  }

  function ensureCard(st, itemId, meta) {
    var id = String(itemId);
    var c = st.cards[id];
    if (!c) {
      c = {
        id: id,
        title: (meta && meta.title) ? String(meta.title) : id,
        group: (meta && meta.group) ? String(meta.group) : '',
        front: (meta && meta.front) ? String(meta.front) : '',
        back: (meta && meta.back) ? String(meta.back) : '',
        reps: 0,
        intervalDays: 0,
        ease: 2.5,
        lapses: 0,
        dueAt: safeNow(),
        lastRatedAt: 0,
        reviews: 0,
        correctReviews: 0,
        wrongCount: 0,
        hyperErrors: 0,
        lastErrorNote: '',
        isCustom: !!(meta && meta.isCustom)
      };
      st.cards[id] = c;
    } else if (meta) {
      if (meta.title) c.title = String(meta.title);
      if (meta.group) c.group = String(meta.group);
      if (meta.front !== undefined && meta.front !== '') c.front = String(meta.front);
      if (meta.back !== undefined && meta.back !== '') c.back = String(meta.back);
      if (meta.isCustom) c.isCustom = true;
    }
    return c;
  }

  function computeNextInterval(card, rating) {
    var reps = card && typeof card.reps === 'number' ? card.reps : 0;
    var interval = card && typeof card.intervalDays === 'number' ? card.intervalDays : 0;
    var ease = card && typeof card.ease === 'number' ? card.ease : 2.5;
    var r = clamp(Math.round(Number(rating) || 3), 1, 4);

    if (r === 1) {
      return {
        reps: 0,
        intervalDays: 0.007, // ~10 phút
        ease: Math.max(1.3, +(ease - 0.2).toFixed(2)),
        lapseDelta: 1
      };
    }
    if (r === 2) {
      return {
        reps: reps === 0 ? 1 : reps + 1,
        intervalDays: reps === 0 ? 1 : Math.max(1, Math.round(interval * 1.2)),
        ease: Math.max(1.3, +(ease - 0.15).toFixed(2)),
        lapseDelta: 0
      };
    }
    if (r === 3) {
      return {
        reps: reps + 1,
        intervalDays: reps === 0 ? 1 : (reps === 1 ? 3 : Math.max(1, Math.round(interval * ease))),
        ease: +ease.toFixed(2),
        lapseDelta: 0
      };
    }
    return {
      reps: reps + 1,
      intervalDays: reps === 0 ? 4 : Math.max(2, Math.round(interval * ease * 1.3)),
      ease: +(ease + 0.15).toFixed(2),
      lapseDelta: 0
    };
  }

  function srsRate(appId, itemId, rating, meta) {
    var st = loadState(appId);
    var c = ensureCard(st, itemId, meta);
    var now = safeNow();
    var r = clamp(Math.round(Number(rating) || 3), 1, 4);
    var next = computeNextInterval(c, r);
    c.reps = next.reps;
    c.intervalDays = next.intervalDays;
    c.ease = next.ease;
    c.lapses += next.lapseDelta;
    c.dueAt = now + Math.round(next.intervalDays * DAY_MS);
    c.lastRatedAt = now;
    c.reviews += 1;
    if (r >= 3) c.correctReviews += 1;
    saveState(appId, st);
    return c;
  }

  function recordAttempt(appId, opts) {
    if (!opts || !opts.id) return null;
    var st = loadState(appId);
    var now = safeNow();
    var c = ensureCard(st, opts.id, { title: opts.title, group: opts.group });
    var correct = !!opts.correct;
    var conf = opts.confidence || 'medium';
    var hyper = (!correct && conf === 'high');

    st.stats.totalAnswers = (st.stats.totalAnswers || 0) + 1;
    if (correct) st.stats.totalCorrect = (st.stats.totalCorrect || 0) + 1;

    // Đếm mục mới trong ngày
    var today = new Date(now).toISOString().slice(0, 10);
    if (st.stats.dailyNewDate !== today) {
      st.stats.dailyNewDate = today;
      st.stats.dailyNewCount = 0;
    }
    if (c.reviews === 0 && c.wrongCount === 0 && !c.lastRatedAt) {
      st.stats.dailyNewCount += 1;
    }

    if (!correct) {
      c.wrongCount = (c.wrongCount || 0) + 1;
      if (hyper) c.hyperErrors = (c.hyperErrors || 0) + 1;
      if (opts.errorNote) c.lastErrorNote = String(opts.errorNote).slice(0, 260);
      c.reps = 0;
      c.intervalDays = 0.007;
      c.ease = Math.max(1.3, +((c.ease || 2.5) - 0.15).toFixed(2));
      c.dueAt = now;
      c.reviews += 1;
      c.lastRatedAt = now;
    } else if (opts.autoSrs) {
      var autoRating = conf === 'high' ? 4 : (conf === 'low' ? 2 : 3);
      var next = computeNextInterval(c, autoRating);
      c.reps = next.reps;
      c.intervalDays = next.intervalDays;
      c.ease = next.ease;
      c.dueAt = now + Math.round(next.intervalDays * DAY_MS);
      c.reviews += 1;
      c.correctReviews += 1;
      c.lastRatedAt = now;
    }

    saveState(appId, st);
    return { card: c, hypercorrection: hyper };
  }

  function getCard(appId, itemId) {
    var st = loadState(appId);
    return st.cards[String(itemId)] || null;
  }

  function isDue(card, now) {
    if (!card) return false;
    var t = typeof now === 'number' ? now : safeNow();
    return typeof card.dueAt === 'number' && card.dueAt <= t;
  }

  function isLeech(card) {
    if (!card) return false;
    return (card.lapses || 0) >= 2 || (card.wrongCount || 0) >= 2 || (card.hyperErrors || 0) >= 1;
  }

  function formatInterval(days) {
    var d = Number(days) || 0;
    if (d <= 0.02) return '10 phút';
    if (d < 1) return Math.max(1, Math.round(d * 24)) + ' giờ';
    if (d < 30) return Math.round(d) + ' ngày';
    if (d < 365) return Math.round(d / 30) + ' tháng';
    return (d / 365).toFixed(1) + ' năm';
  }

  function formatBadge(card, now) {
    if (!card) return { label: 'Mới', cls: 'new' };
    var t = typeof now === 'number' ? now : safeNow();
    if (isLeech(card) && isDue(card, t)) return { label: 'Hay sai · Ôn ngay', cls: 'leech' };
    if (isDue(card, t)) return { label: 'Đến hạn ôn', cls: 'due' };
    if (isLeech(card)) return { label: 'Điểm mù · ' + formatInterval((card.dueAt - t) / DAY_MS), cls: 'leech' };
    var rem = (card.dueAt - t) / DAY_MS;
    if (rem > 0) return { label: 'Ôn sau ' + formatInterval(rem), cls: 'ok' };
    return { label: 'Đến hạn ôn', cls: 'due' };
  }

  function interleaveByGroup(items, getGroup) {
    if (!Array.isArray(items) || items.length <= 2) return Array.isArray(items) ? items.slice() : [];
    var groupFn = typeof getGroup === 'function' ? getGroup : function () { return 'default'; };
    var buckets = {};
    var order = [];
    for (var i = 0; i < items.length; i++) {
      var g = String(groupFn(items[i]) || 'Khác');
      if (!buckets[g]) { buckets[g] = []; order.push(g); }
      buckets[g].push(items[i]);
    }
    if (order.length <= 1) return items.slice();

    var out = [];
    var lastGroup = null;
    while (out.length < items.length) {
      // Chọn nhóm còn nhiều phần tử nhất và khác nhóm vừa lấy
      var bestG = null;
      var bestLen = -1;
      for (var k = 0; k < order.length; k++) {
        var gk = order[k];
        var len = buckets[gk].length;
        if (len === 0) continue;
        if (gk !== lastGroup && len > bestLen) {
          bestLen = len;
          bestG = gk;
        }
      }
      if (!bestG) {
        for (var m = 0; m < order.length; m++) {
          if (buckets[order[m]].length > 0) { bestG = order[m]; break; }
        }
      }
      if (!bestG) break;
      out.push(buckets[bestG].shift());
      lastGroup = bestG;
    }
    return out;
  }

  function prioritizeItems(appId, items, opts) {
    if (!Array.isArray(items)) return [];
    var o = opts || {};
    var getId = typeof o.getId === 'function' ? o.getId : function (x) { return x && x.id; };
    var getGroup = typeof o.getGroup === 'function' ? o.getGroup : function (x) { return x && x.group; };
    var interleave = o.interleave !== false;
    var now = typeof o.now === 'number' ? o.now : safeNow();
    var st = loadState(appId);

    var dueLeech = [];
    var due = [];
    var fresh = [];
    var future = [];

    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var id = String(getId(it));
      var card = st.cards[id];
      if (!card) {
        fresh.push(it);
      } else if (isDue(card, now) && isLeech(card)) {
        dueLeech.push(it);
      } else if (isDue(card, now)) {
        due.push(it);
      } else {
        future.push({ item: it, dueAt: card.dueAt || 0 });
      }
    }

    future.sort(function (a, b) { return a.dueAt - b.dueAt; });
    var futureItems = future.map(function (x) { return x.item; });

    if (typeof o.dailyNewLimit === 'number' && o.dailyNewLimit >= 0) {
      fresh = fresh.slice(0, o.dailyNewLimit);
    }

    if (interleave) {
      dueLeech = interleaveByGroup(dueLeech, getGroup);
      due = interleaveByGroup(due, getGroup);
      fresh = interleaveByGroup(fresh, getGroup);
      futureItems = interleaveByGroup(futureItems, getGroup);
    }

    return dueLeech.concat(due, fresh, futureItems);
  }

  function getMetrics(appId, allIds) {
    var st = loadState(appId);
    var now = safeNow();
    var keys = Object.keys(st.cards);
    var filterSet = null;
    if (Array.isArray(allIds) && allIds.length) {
      filterSet = {};
      for (var i = 0; i < allIds.length; i++) filterSet[String(allIds[i])] = true;
    }

    var totalReviews = 0;
    var correctReviews = 0;
    var dueCount = 0;
    var hyperErrorCount = 0;
    var leeches = [];
    var tracked = 0;

    for (var j = 0; j < keys.length; j++) {
      var k = keys[j];
      if (filterSet && !filterSet[k]) continue;
      var c = st.cards[k];
      tracked += 1;
      totalReviews += (c.reviews || 0);
      correctReviews += (c.correctReviews || 0);
      hyperErrorCount += (c.hyperErrors || 0);
      if (isDue(c, now)) dueCount += 1;
      if (isLeech(c)) {
        leeches.push({
          id: c.id,
          title: c.title || c.id,
          group: c.group || '',
          lapses: c.lapses || 0,
          wrongCount: c.wrongCount || 0,
          hyperErrors: c.hyperErrors || 0,
          lastErrorNote: c.lastErrorNote || '',
          dueAt: c.dueAt || 0
        });
      }
    }

    leeches.sort(function (a, b) {
      return (b.hyperErrors * 3 + b.wrongCount + b.lapses) - (a.hyperErrors * 3 + a.wrongCount + a.lapses);
    });

    var retentionPct = null;
    if (totalReviews > 0) {
      retentionPct = Math.round((correctReviews / totalReviews) * 100);
    } else if ((st.stats.totalAnswers || 0) > 0) {
      retentionPct = Math.round(((st.stats.totalCorrect || 0) / st.stats.totalAnswers) * 100);
    }

    return {
      retentionPct: retentionPct,
      leeches: leeches,
      dueCount: dueCount,
      focusMinutes: Math.round(((st.stats.focusSeconds || 0) / 60) * 10) / 10,
      focusSeconds: st.stats.focusSeconds || 0,
      hyperErrorCount: hyperErrorCount,
      totalTracked: tracked,
      totalAnswers: st.stats.totalAnswers || 0,
      sessionsCompleted: st.stats.sessionsCompleted || 0
    };
  }

  function exportJSON(appId) {
    var st = loadState(appId);
    return JSON.stringify({
      format: 'bslam-neuro-learning-backup',
      exportedAt: new Date().toISOString(),
      data: st
    }, null, 2);
  }

  function importJSON(appId, jsonText) {
    var parsed;
    try {
      parsed = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
    } catch (e) {
      return { ok: false, error: 'File JSON không hợp lệ.' };
    }
    var payload = (parsed && parsed.format === 'bslam-neuro-learning-backup' && parsed.data) ? parsed.data : parsed;
    if (!payload || typeof payload !== 'object' || !payload.cards || typeof payload.cards !== 'object' || Array.isArray(payload.cards)) {
      return { ok: false, error: 'Cấu trúc dữ liệu sao lưu NeuroLearn không đúng.' };
    }
    var base = defaultState(appId);
    var merged = {
      version: VERSION,
      appId: base.appId,
      cards: payload.cards,
      stats: Object.assign(base.stats, payload.stats || {}),
      settings: Object.assign(base.settings, payload.settings || {})
    };
    saveState(appId, merged);
    return { ok: true, count: Object.keys(merged.cards).length };
  }

  /* ==================== BROWSER UI LAYER ==================== */

  var isBrowser = typeof document !== 'undefined' && typeof window !== 'undefined';
  var activeController = null;
  var childNativeActive = false;

  var SCHEMA_TIPS = {
    'acls-2025': 'Liên kết nhanh: Sốc được (VF/pVT) ≠ Không sốc được (Asystole/PEA) · Tim đập nhanh/chậm có CASH → xử trí ngay.',
    'gia-lap-lam-sang': 'Liên kết nhanh: Hình thái sang thương → Phân bố → Cơ chế → Cận lâm sàng khẳng định → Điều trị theo giai đoạn.',
    'cap-cuu-115': 'Liên kết nhanh: ABCDE ổn định sinh hiệu trước → Loại trừ nguyên nhân đe dọa tính mạng ngay → Phác đồ chuẩn.',
    'sti-clinic-pro': 'Liên kết nhanh: Hội chứng lâm sàng (loét/tiết dịch/sùi/bìu) → Tác nhân đồng nhiễm → Xét nghiệm & phác đồ cặp bạn tình.',
    'dermaspec': 'Liên kết nhanh: Nguyên phát → Thứ phát → Bờ & màu sắc → Phân bố → Cận lâm sàng (KOH / Wood / Dermoscopy / Sinh thiết).',
    'clinicspeak': 'Liên kết nhanh: Mở đầu đồng cảm → Bệnh sử ngắn gọn → Dị ứng/thuốc → Giải thích đời thường (Layman) → Dặn dấu hiệu đỏ.',
    'baltazar-hampton-ecg': 'Liên kết nhanh: Tần số → Nhịp → Trục → PR/QRS/QT → ST-T & Phì đại → Đối chiếu lâm sàng.'
  };

  function injectStyles() {
    if (!isBrowser || document.getElementById('nl-styles')) return;
    var css = [
      '.nl-dock{position:fixed;right:16px;bottom:16px;z-index:9980;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:13px;line-height:1.4;color:#0f172a;}',
      '.nl-dock.nl-has-backtop{right:64px;bottom:18px;}',
      '.nl-dock.nl-hidden-by-intro{display:none!important;}',
      '.nl-pill{display:inline-flex;align-items:center;gap:7px;background:#0f2942;color:#fff;border:1px solid rgba(255,255,255,.18);border-radius:999px;padding:8px 14px;font-weight:700;font-size:12.5px;cursor:pointer;box-shadow:0 6px 20px rgba(15,41,66,.28);transition:transform .12s,background .15s;white-space:nowrap;}',
      '.nl-pill:hover{background:#0d7377;transform:translateY(-1px);}',
      '.nl-pill .nl-dot{width:8px;height:8px;border-radius:50%;background:#38bdf8;flex-shrink:0;}',
      '.nl-pill .nl-dot.running{background:#4ade80;box-shadow:0 0 0 3px rgba(74,222,128,.3);}',
      '.nl-badge{background:#ef4444;color:#fff;border-radius:999px;padding:1px 6px;font-size:11px;font-weight:800;min-width:18px;text-align:center;}',
      '.nl-panel{position:absolute;right:0;bottom:calc(100% + 10px);width:min(330px,calc(100vw - 24px));background:#fff;border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 16px 40px rgba(15,23,42,.22);padding:12px;display:none;flex-direction:column;gap:9px;color:#0f172a;}',
      '.nl-panel.open{display:flex;}',
      '.nl-panel-head{display:flex;justify-content:space-between;align-items:center;gap:8px;border-bottom:1px solid #e2e8f0;padding-bottom:7px;}',
      '.nl-panel-title{font-weight:800;color:#0f2942;font-size:13.5px;}',
      '.nl-icon-x{border:0;background:none;font-size:18px;line-height:1;color:#64748b;cursor:pointer;padding:2px 6px;}',
      '.nl-schema{background:#f0fdfa;border:1px solid #99f6e4;border-radius:8px;padding:7px 9px;font-size:11.8px;color:#115e59;}',
      '.nl-timer-row{display:flex;align-items:center;justify-content:space-between;gap:8px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px;}',
      '.nl-timer-val{font-family:ui-monospace,Consolas,monospace;font-size:18px;font-weight:800;color:#0f2942;}',
      '.nl-mini-sel{border:1px solid #cbd5e1;border-radius:6px;padding:3px 6px;font-size:12px;background:#fff;color:#0f172a;}',
      '.nl-btn-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px;}',
      '.nl-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:1px solid #cbd5e1;background:#fff;color:#0f2942;border-radius:8px;padding:7px 9px;font-size:12px;font-weight:700;cursor:pointer;transition:background .12s,border-color .12s;font-family:inherit;}',
      '.nl-btn:hover{background:#f1f5f9;border-color:#94a3b8;}',
      '.nl-btn.pri{background:#0d7377;color:#fff;border-color:#0d7377;}',
      '.nl-btn.pri:hover{background:#0f5c5f;}',
      '.nl-btn.warn{background:#fef3c7;color:#92400e;border-color:#f59e0b;}',
      '.nl-btn.active{background:#0f2942;color:#fff;border-color:#0f2942;}',
      '.nl-btn.full{grid-column:1 / -1;}',
      '.nl-kpi-strip{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;text-align:center;}',
      '.nl-kpi-cell{background:#f8fafc;border:1px solid #e2e8f0;border-radius:7px;padding:6px 4px;}',
      '.nl-kpi-cell b{display:block;font-size:14px;color:#0f2942;}',
      '.nl-kpi-cell span{font-size:10.5px;color:#64748b;}',
      /* Focus Mode */
      'body.nl-focus-mode .nl-focus-hide,body.nl-focus-mode #header,body.nl-focus-mode #nav-top,body.nl-focus-mode #footer,body.nl-focus-mode #donate-box,body.nl-focus-mode #back-top,body.nl-focus-mode .tuhoc-viewer-bar{display:none!important;}',
      'body.nl-focus-mode iframe[src^="/apps/"]{position:fixed!important;inset:0!important;width:100vw!important;height:100dvh!important;height:100vh!important;z-index:9000!important;border:0!important;background:#fff!important;}',
      'body.nl-focus-mode main{max-width:980px!important;margin:0 auto!important;}',
      /* Overlay / Modals */
      '.nl-overlay{position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.72);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;}',
      '.nl-overlay.nl-replay{background:linear-gradient(160deg,#0f2942 0%,#134e4a 100%);color:#f0fdfa;text-align:center;}',
      '.nl-modal{background:#fff;color:#0f172a;border-radius:14px;width:min(580px,100%);max-height:88vh;overflow-y:auto;padding:18px 20px;box-shadow:0 24px 60px rgba(0,0,0,.35);}',
      '.nl-modal h3{margin:0 0 10px;font-size:1.1rem;color:#0f2942;display:flex;justify-content:space-between;align-items:center;gap:8px;}',
      '.nl-replay-ring{width:136px;height:136px;border-radius:50%;border:4px solid rgba(153,246,228,.45);display:flex;align-items:center;justify-content:center;margin:0 auto 18px;font-size:44px;font-weight:800;font-family:ui-monospace,Consolas,monospace;animation:nlBreathe 4s ease-in-out infinite;background:rgba(255,255,255,.07);}',
      '@keyframes nlBreathe{0%,100%{transform:scale(1);border-color:rgba(153,246,228,.45);}50%{transform:scale(1.1);border-color:rgba(153,246,228,.95);}}',
      '.nl-metric-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:14px;}',
      '.nl-metric-card{background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px 10px;text-align:center;}',
      '.nl-metric-card .v{font-size:1.45rem;font-weight:800;color:#0d7377;}',
      '.nl-metric-card .l{font-size:11.5px;color:#475569;margin-top:2px;}',
      '.nl-leech-list{list-style:none;padding:0;margin:8px 0 14px;display:flex;flex-direction:column;gap:7px;}',
      '.nl-leech-item{border:1px solid #fecaca;background:#fef2f2;border-radius:8px;padding:8px 10px;display:flex;justify-content:space-between;align-items:flex-start;gap:10px;font-size:12.5px;}',
      '.nl-tag-hyper{display:inline-block;background:#fef3c7;color:#92400e;border:1px solid #f59e0b;border-radius:999px;padding:1px 7px;font-size:10.5px;font-weight:700;margin-left:5px;}',
      /* Confidence & SRS inline bars for native apps */
      '.nl-conf-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:10px 0;padding:8px 10px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;font-size:12.5px;}',
      '.nl-conf-lbl{font-weight:700;color:#334155;margin-right:4px;}',
      '.nl-conf-btn{border:1px solid #cbd5e1;background:#fff;color:#334155;border-radius:999px;padding:4px 11px;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit;}',
      '.nl-conf-btn.sel{background:#0f2942;color:#fff;border-color:#0f2942;}',
      '.nl-conf-btn[data-nl-conf="high"].sel{background:#0369a1;border-color:#0369a1;}',
      '.nl-conf-btn[data-nl-conf="medium"].sel{background:#b45309;border-color:#b45309;}',
      '.nl-conf-btn[data-nl-conf="low"].sel{background:#64748b;border-color:#64748b;}',
      '.nl-hyper-banner{margin:8px 0;padding:8px 11px;background:#fffbeb;border:1px solid #f59e0b;border-left:4px solid #d97706;border-radius:7px;color:#78350f;font-size:12.8px;font-weight:600;}',
      '.nl-srs-bar{margin-top:10px;padding:9px 10px;background:#f0fdfa;border:1px solid #99f6e4;border-radius:8px;font-size:12.5px;}',
      '.nl-srs-head{font-weight:700;color:#115e59;margin-bottom:6px;}',
      '.nl-srs-btns{display:flex;flex-wrap:wrap;gap:6px;}',
      '.nl-srs-btn{flex:1;min-width:74px;border:1px solid #cbd5e1;border-radius:7px;padding:6px 8px;background:#fff;color:#0f172a;cursor:pointer;font-weight:700;font-size:12px;font-family:inherit;text-align:center;}',
      '.nl-srs-btn small{display:block;font-weight:500;font-size:10.5px;color:#64748b;}',
      '.nl-srs-btn[data-nl-rate="1"]{border-color:#fca5a5;color:#b91c1c;}',
      '.nl-srs-btn[data-nl-rate="2"]{border-color:#fcd34d;color:#b45309;}',
      '.nl-srs-btn[data-nl-rate="3"]{border-color:#86efac;color:#15803d;}',
      '.nl-srs-btn[data-nl-rate="4"]{border-color:#93c5fd;color:#1d4ed8;}',
      '.nl-srs-btn.sel{background:#0f2942;color:#fff;border-color:#0f2942;}',
      '.nl-srs-btn.sel small{color:#cbd5e1;}',
      '.nl-srs-pill{display:inline-block;padding:1px 7px;border-radius:999px;font-size:10.5px;font-weight:700;margin-left:5px;}',
      '.nl-srs-pill.new{background:#e2e8f0;color:#475569;}',
      '.nl-srs-pill.due{background:#dbeafe;color:#1d4ed8;}',
      '.nl-srs-pill.leech{background:#fee2e2;color:#b91c1c;}',
      '.nl-srs-pill.ok{background:#dcfce7;color:#15803d;}',
      '.nl-schema-inline{background:#f0fdfa;border-left:4px solid #0d7377;border-radius:6px;padding:7px 11px;margin:0 0 10px;font-size:12.5px;color:#115e59;}',
      '.nl-retry-banner{background:#eff6ff;border:1px solid #93c5fd;border-left:4px solid #2563eb;border-radius:7px;padding:8px 11px;margin:8px 0;font-size:12.5px;color:#1e3a8a;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;}',
      '.nl-field{display:flex;flex-direction:column;gap:4px;margin-bottom:10px;}',
      '.nl-field label{font-size:12px;font-weight:700;color:#334155;}',
      '.nl-field input,.nl-field textarea,.nl-field select{width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:7px;padding:7px 9px;font:inherit;font-size:13px;color:#0f172a;background:#fff;}',
      '.nl-card-box{border:1px solid #cbd5e1;border-radius:10px;padding:14px;background:#f8fafc;margin:10px 0;min-height:80px;}',
      '.nl-muted{color:#64748b;font-size:12px;}',
      '.nl-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;}',
      '@media (max-width:640px){.nl-dock{right:10px;bottom:10px;}.nl-dock.nl-has-backtop{right:60px;bottom:14px;}.nl-pill{padding:7px 11px;font-size:12px;}.nl-metric-grid{grid-template-columns:1fr;}.nl-btn-grid{grid-template-columns:1fr 1fr;}}'
    ].join('\n');
    var el = document.createElement('style');
    el.id = 'nl-styles';
    el.textContent = css;
    document.head.appendChild(el);
  }

  function formatClock(sec) {
    var s = Math.max(0, Math.floor(sec || 0));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function renderConfidenceHtml(selected) {
    var sel = selected || 'medium';
    return '<div class="nl-conf-bar" role="group" aria-label="Đánh giá độ tự tin trước khi xem đáp án">' +
      '<span class="nl-conf-lbl">🎯 Độ tự tin:</span>' +
      '<button type="button" class="nl-conf-btn' + (sel === 'high' ? ' sel' : '') + '" data-nl-conf="high">Chắc chắn</button>' +
      '<button type="button" class="nl-conf-btn' + (sel === 'medium' ? ' sel' : '') + '" data-nl-conf="medium">Mơ hồ</button>' +
      '<button type="button" class="nl-conf-btn' + (sel === 'low' ? ' sel' : '') + '" data-nl-conf="low">Đoán</button>' +
      '<span class="nl-muted" style="font-size:11px;">(Tự tin cao mà sai → sửa mạch nhớ mạnh nhất)</span>' +
      '</div>';
  }

  function showHypercorrectionHtml() {
    return '<div class="nl-hyper-banner">⚡ <b>Hiệu ứng Hypercorrection:</b> Bạn khá chắc chắn nhưng chưa đúng — não đang mở cửa sổ sửa lỗi mạnh nhất. Hãy dừng 3 giây đọc kỹ 1 điểm phân biệt cốt lõi!</div>';
  }

  function getNextIntervalsForCard(appId, itemId) {
    var c = getCard(appId, itemId);
    return {
      1: formatInterval(computeNextInterval(c, 1).intervalDays),
      2: formatInterval(computeNextInterval(c, 2).intervalDays),
      3: formatInterval(computeNextInterval(c, 3).intervalDays),
      4: formatInterval(computeNextInterval(c, 4).intervalDays)
    };
  }

  function renderSrsRatingHtml(appId, itemId, label) {
    var iv = getNextIntervalsForCard(appId, itemId);
    return '<div class="nl-srs-bar" data-nl-srs-item="' + esc(itemId) + '">' +
      '<div class="nl-srs-head">🔁 ' + esc(label || 'Đánh giá mức nhớ để lên lịch ôn ngắt quãng (SM-2):') + '</div>' +
      '<div class="nl-srs-btns">' +
      '<button type="button" class="nl-srs-btn" data-nl-rate="1">1. Quên<small>' + esc(iv[1]) + '</small></button>' +
      '<button type="button" class="nl-srs-btn" data-nl-rate="2">2. Khó<small>' + esc(iv[2]) + '</small></button>' +
      '<button type="button" class="nl-srs-btn" data-nl-rate="3">3. Tốt<small>' + esc(iv[3]) + '</small></button>' +
      '<button type="button" class="nl-srs-btn" data-nl-rate="4">4. Dễ<small>' + esc(iv[4]) + '</small></button>' +
      '</div></div>';
  }

  function create(config) {
    var cfg = config || {};
    var appId = String(cfg.appId || 'general');
    var appTitle = String(cfg.appTitle || appId);
    var isCompanion = !!cfg.companion;
    var suppressMicroBreakFn = typeof cfg.suppressMicroBreak === 'function' ? cfg.suppressMicroBreak : function () { return !!cfg.suppressMicroBreak; };

    if (!isBrowser) {
      throw new Error('NeuroLearn.create() chỉ chạy trong trình duyệt');
    }

    // Gỡ dock cũ nếu gọi lại create()
    var prevDock = document.getElementById('nl-dock-root');
    if (prevDock) prevDock.remove();

    injectStyles();

    var state = loadState(appId);
    var sessionErrors = []; // [{ id, title, note, hyper }]
    var sessionAnswers = 0;
    var sessionCorrect = 0;
    var answerCounterForBreak = 0;
    var retryQueue = []; // [{ dueAfter, payload }]
    var answeredTurns = 0;
    var focused = false;

    // Timer state
    var timerRunning = false;
    var timerRemaining = (state.settings.sessionMinutes || 20) * 60;
    var timerInterval = null;
    var pendingFocusSeconds = 0;
    var companionBreakElapsed = 0;
    var nsdrInterval = null;
    var replayInterval = null;

    function flushFocusSeconds() {
      if (pendingFocusSeconds <= 0) return;
      var st = loadState(appId);
      st.stats.focusSeconds = (st.stats.focusSeconds || 0) + pendingFocusSeconds;
      pendingFocusSeconds = 0;
      saveState(appId, st);
    }

    // Báo iframe cha biết app con đã có NeuroLearn native
    try {
      if (!isCompanion && window.top !== window.self && window.parent) {
        window.parent.postMessage({ type: 'nl-child-active', appId: appId }, window.location.origin);
      }
    } catch (e) { /* khác nguồn */ }

    // Nếu là trang viewer cha có iframe, lắng nghe lệnh từ con
    if (isCompanion) {
      window.addEventListener('message', function (ev) {
        if (ev.origin !== window.location.origin || !ev.data || typeof ev.data !== 'object') return;
        if (ev.data.type === 'nl-child-active') {
          childNativeActive = true;
          var d = document.getElementById('nl-dock-root');
          if (d) d.remove();
        } else if (ev.data.type === 'nl-toggle-focus') {
          if (typeof ev.data.force === 'boolean') {
            document.body.classList.toggle('nl-focus-mode', ev.data.force);
          } else {
            document.body.classList.toggle('nl-focus-mode');
          }
        }
      });
    }

    function applyFocusHide(on) {
      document.body.classList.toggle('nl-focus-mode', on);
      var sels = cfg.focusHideSelectors || [];
      for (var i = 0; i < sels.length; i++) {
        var els = document.querySelectorAll(sels[i]);
        for (var j = 0; j < els.length; j++) {
          if (on) els[j].classList.add('nl-focus-hide');
          else els[j].classList.remove('nl-focus-hide');
        }
      }
      // Nếu nằm trong iframe, đồng bộ thu gọn khung cha
      try {
        if (!isCompanion && window.top !== window.self && window.parent) {
          window.parent.postMessage({ type: 'nl-toggle-focus', force: on }, window.location.origin);
        }
      } catch (e) { /* bỏ qua */ }
    }

    function toggleFocus(force) {
      focused = typeof force === 'boolean' ? force : !focused;
      applyFocusHide(focused);
      var fb = document.getElementById('nl-btn-focus');
      if (fb) {
        fb.classList.toggle('active', focused);
        fb.textContent = focused ? '✕ Thoát Focus' : '🎯 Focus Mode';
      }
      return focused;
    }

    function persistSettings() {
      var st = loadState(appId);
      st.settings = Object.assign({}, st.settings, state.settings);
      saveState(appId, st);
    }

    function startTimer(minutes) {
      if (typeof minutes === 'number' && minutes > 0) {
        state.settings.sessionMinutes = minutes;
        timerRemaining = minutes * 60;
        persistSettings();
      }
      if (timerRunning) return;
      timerRunning = true;
      if (!timerInterval) {
        timerInterval = setInterval(function () {
          if (!timerRunning || document.hidden) return;
          timerRemaining = Math.max(0, timerRemaining - 1);
          companionBreakElapsed += 1;
          pendingFocusSeconds += 1;
          if (pendingFocusSeconds >= 5) flushFocusSeconds();

          updateDockDisplay();

          // Ở Companion Mode, nhắc Micro-break mỗi 3.5 phút tập trung thực
          if (isCompanion && state.settings.microBreakEnabled && !suppressMicroBreakFn() && companionBreakElapsed >= 210) {
            companionBreakElapsed = 0;
            openMicroBreak();
          }

          if (timerRemaining <= 0) {
            pauseTimer();
            var stEnd = loadState(appId);
            stEnd.stats.sessionsCompleted = (stEnd.stats.sessionsCompleted || 0) + 1;
            saveState(appId, stEnd);
            openEndSessionModal();
          }
        }, 1000);
      }
      updateDockDisplay();
    }

    function pauseTimer() {
      timerRunning = false;
      flushFocusSeconds();
      updateDockDisplay();
    }

    function resetTimer() {
      timerRunning = false;
      flushFocusSeconds();
      companionBreakElapsed = 0;
      timerRemaining = (state.settings.sessionMinutes || 20) * 60;
      updateDockDisplay();
    }

    function enqueueRetry(payload, delayTurns) {
      if (!payload) return;
      var gap = typeof delayTurns === 'number' ? delayTurns : 2;
      var key = payload.key || payload.id || JSON.stringify(payload);
      var exists = retryQueue.some(function (x) { return (x.payload.key || x.payload.id || JSON.stringify(x.payload)) === key; });
      if (!exists) {
        retryQueue.push({ dueAfter: answeredTurns + gap, payload: payload });
      }
    }

    function popDueRetry() {
      for (var i = 0; i < retryQueue.length; i++) {
        if (retryQueue[i].dueAfter <= answeredTurns) {
          return retryQueue.splice(i, 1)[0].payload;
        }
      }
      return null;
    }

    function recordAnswer(opts) {
      var o = opts || {};
      answeredTurns += 1;
      sessionAnswers += 1;
      if (o.correct) sessionCorrect += 1;

      var res = recordAttempt(appId, {
        id: o.id,
        title: o.title,
        group: o.group,
        correct: o.correct,
        confidence: o.confidence,
        errorNote: o.errorNote,
        autoSrs: !!o.autoSrs
      });

      if (!o.correct) {
        var errTitle = o.title || o.id;
        var exists = sessionErrors.some(function (e) { return e.id === String(o.id); });
        if (!exists) {
          sessionErrors.unshift({
            id: String(o.id),
            title: errTitle,
            note: o.errorNote || '',
            hyper: !!(res && res.hypercorrection)
          });
        }
        if (o.retryPayload) enqueueRetry(o.retryPayload, o.retryDelay || 2);
      }

      answerCounterForBreak += 1;
      updateDockDisplay();
      return res;
    }

    function maybeMicroBreak(force) {
      var st = loadState(appId);
      if (!force) {
        if (!st.settings.microBreakEnabled) return false;
        if (suppressMicroBreakFn()) return false;
        var every = clamp(parseInt(st.settings.microBreakEvery, 10) || 5, 3, 20);
        if (answerCounterForBreak < every) return false;
      }
      answerCounterForBreak = 0;
      openMicroBreak();
      return true;
    }

    function closeAnyOverlay() {
      if (replayInterval) { clearInterval(replayInterval); replayInterval = null; }
      if (nsdrInterval) { clearInterval(nsdrInterval); nsdrInterval = null; }
      var old = document.getElementById('nl-overlay-root');
      if (old) old.remove();
    }

    function openMicroBreak() {
      closeAnyOverlay();
      var secs = 10;
      var ov = document.createElement('div');
      ov.id = 'nl-overlay-root';
      ov.className = 'nl-overlay nl-replay';
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-modal', 'true');
      ov.innerHTML =
        '<div style="max-width:440px;">' +
        '<div style="font-size:12px;text-transform:uppercase;letter-spacing:.12em;opacity:.8;margin-bottom:10px;">Hippocampal Neural Replay</div>' +
        '<div class="nl-replay-ring" id="nl-replay-count">' + secs + '</div>' +
        '<h2 style="margin:0 0 8px;color:#fff;font-size:1.35rem;">Nghỉ phát lại ký ức 10 giây</h2>' +
        '<p style="margin:0 0 20px;opacity:.9;font-size:.95rem;line-height:1.55;">Nhắm mắt nhẹ, thả lỏng vai và không chạm màn hình. Hồi hải mã đang phát lại chuỗi kiến thức vừa học với tốc độ cao để củng cố synapse.</p>' +
        '<div class="nl-row" style="justify-content:center;">' +
        '<button type="button" class="nl-btn pri" id="nl-replay-skip" style="background:#fff;color:#0f2942;border-color:#fff;">Tiếp tục ngay</button>' +
        '<button type="button" class="nl-btn" id="nl-replay-off" style="background:transparent;color:#e2e8f0;border-color:rgba(255,255,255,.35);">Tắt tự nhắc</button>' +
        '</div></div>';
      document.body.appendChild(ov);

      document.getElementById('nl-replay-skip').onclick = closeAnyOverlay;
      document.getElementById('nl-replay-off').onclick = function () {
        var st = loadState(appId);
        st.settings.microBreakEnabled = false;
        state.settings.microBreakEnabled = false;
        saveState(appId, st);
        closeAnyOverlay();
      };

      replayInterval = setInterval(function () {
        secs -= 1;
        var el = document.getElementById('nl-replay-count');
        if (el) el.textContent = String(Math.max(0, secs));
        if (secs <= 0) closeAnyOverlay();
      }, 1000);
    }

    function openDashboard() {
      closeAnyOverlay();
      var st = loadState(appId);
      var m = getMetrics(appId);
      var ov = document.createElement('div');
      ov.id = 'nl-overlay-root';
      ov.className = 'nl-overlay';
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-modal', 'true');

      var leechHtml = '';
      if (m.leeches.length) {
        leechHtml = '<ul class="nl-leech-list">' + m.leeches.slice(0, 12).map(function (l) {
          return '<li class="nl-leech-item">' +
            '<div><b>' + esc(l.title) + '</b>' +
            (l.hyperErrors > 0 ? '<span class="nl-tag-hyper">⚡ Tự tin cao nhưng sai ×' + l.hyperErrors + '</span>' : '') +
            '<div class="nl-muted">Sai ' + l.wrongCount + ' lần · Quên ' + l.lapses + ' lần' + (l.group ? ' · ' + esc(l.group) : '') + '</div>' +
            (l.lastErrorNote ? '<div style="margin-top:3px;font-size:12px;color:#7f1d1d;">' + esc(l.lastErrorNote) + '</div>' : '') +
            '</div>' +
            (typeof cfg.onSelectDueItem === 'function' ? '<button type="button" class="nl-btn" data-nl-jump="' + esc(l.id) + '">Ôn ngay</button>' : '') +
            '</li>';
        }).join('') + '</ul>';
      } else {
        leechHtml = '<p class="nl-muted" style="margin:6px 0 12px;">Chưa có điểm mù (Leech) nào. Hãy tiếp tục làm bài có chọn độ tự tin!</p>';
      }

      ov.innerHTML =
        '<div class="nl-modal">' +
        '<h3><span>📊 Chỉ số học thật — ' + esc(appTitle) + '</span><button type="button" class="nl-icon-x" id="nl-m-close">×</button></h3>' +
        '<div class="nl-metric-grid">' +
          '<div class="nl-metric-card"><div class="v">' + (m.retentionPct === null ? '—' : (m.retentionPct + '%')) + '</div><div class="l">Tỷ lệ nhớ bền (Retention)</div></div>' +
          '<div class="nl-metric-card"><div class="v" style="color:#b91c1c;">' + m.leeches.length + '</div><div class="l">Điểm mù / Leech (' + m.dueCount + ' đến hạn)</div></div>' +
          '<div class="nl-metric-card"><div class="v" style="color:#0f2942;">' + m.focusMinutes + 'p</div><div class="l">Tập trung thực (tab mở)</div></div>' +
        '</div>' +
        '<div style="font-weight:700;color:#0f2942;font-size:13px;">Danh sách Điểm mù / Hay sai</div>' +
        leechHtml +
        '<div style="border-top:1px solid #e2e8f0;padding-top:10px;margin-top:8px;">' +
          '<div style="font-weight:700;color:#0f2942;font-size:13px;margin-bottom:8px;">Cài đặt Micro-Break (Hippocampal Replay)</div>' +
          '<div class="nl-row" style="margin-bottom:10px;">' +
            '<label style="display:flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer;">' +
              '<input type="checkbox" id="nl-set-mb"' + (st.settings.microBreakEnabled ? ' checked' : '') + '> Bật nghỉ rỗng 10 giây tự động' +
            '</label>' +
            '<span class="nl-muted">mỗi</span>' +
            '<input type="number" id="nl-set-mbe" min="3" max="20" value="' + esc(st.settings.microBreakEvery || 5) + '" style="width:58px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;">' +
            '<span class="nl-muted">câu trả lời</span>' +
          '</div>' +
          '<div class="nl-row">' +
            '<button type="button" class="nl-btn pri" id="nl-btn-export">⬇ Xuất JSON sao lưu</button>' +
            '<label class="nl-btn" style="cursor:pointer;">⬆ Nhập JSON<input type="file" id="nl-inp-import" accept="application/json,.json" style="display:none;"></label>' +
            '<button type="button" class="nl-btn" id="nl-btn-nsdr-open">🌙 Nghỉ NSDR 10p</button>' +
          '</div>' +
          '<div id="nl-dash-msg" class="nl-muted" style="margin-top:8px;"></div>' +
        '</div>' +
        '</div>';

      document.body.appendChild(ov);
      ov.onclick = function (e) { if (e.target === ov) closeAnyOverlay(); };
      document.getElementById('nl-m-close').onclick = closeAnyOverlay;
      document.getElementById('nl-btn-nsdr-open').onclick = openEndSessionModal;

      document.getElementById('nl-set-mb').onchange = function (e) {
        var cur = loadState(appId);
        cur.settings.microBreakEnabled = !!e.target.checked;
        state.settings.microBreakEnabled = cur.settings.microBreakEnabled;
        saveState(appId, cur);
      };
      document.getElementById('nl-set-mbe').onchange = function (e) {
        var v = clamp(parseInt(e.target.value, 10) || 5, 3, 20);
        e.target.value = String(v);
        var cur = loadState(appId);
        cur.settings.microBreakEvery = v;
        state.settings.microBreakEvery = v;
        saveState(appId, cur);
      };

      ov.querySelectorAll('[data-nl-jump]').forEach(function (btn) {
        btn.onclick = function () {
          var id = btn.getAttribute('data-nl-jump');
          closeAnyOverlay();
          if (typeof cfg.onSelectDueItem === 'function') cfg.onSelectDueItem(id);
        };
      });

      document.getElementById('nl-btn-export').onclick = function () {
        var blob = new Blob([exportJSON(appId)], { type: 'application/json;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'neuro-backup-' + appId + '-' + new Date().toISOString().slice(0, 10) + '.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        document.getElementById('nl-dash-msg').textContent = 'Đã xuất bản sao lưu JSON.';
      };

      document.getElementById('nl-inp-import').onchange = function (e) {
        var file = e.target.files && e.target.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () {
          var res = importJSON(appId, String(reader.result || ''));
          var msg = document.getElementById('nl-dash-msg');
          if (res.ok) {
            updateDockDisplay();
            if (msg) msg.textContent = 'Đã nhập thành công ' + res.count + ' mục SRS.';
            setTimeout(openDashboard, 600);
          } else if (msg) {
            msg.textContent = 'Lỗi: ' + res.error;
          }
        };
        reader.readAsText(file);
      };
    }

    function openEndSessionModal() {
      closeAnyOverlay();
      pauseTimer();
      var sessPct = sessionAnswers > 0 ? Math.round((sessionCorrect / sessionAnswers) * 100) : null;
      var top3 = sessionErrors.slice(0, 3);
      var ov = document.createElement('div');
      ov.id = 'nl-overlay-root';
      ov.className = 'nl-overlay';
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-modal', 'true');

      var errList = top3.length
        ? '<ul class="nl-leech-list">' + top3.map(function (e) {
            return '<li class="nl-leech-item"><div><b>' + esc(e.title) + '</b>' +
              (e.hyper ? '<span class="nl-tag-hyper">⚡ Hypercorrection</span>' : '') +
              (e.note ? '<div class="nl-muted" style="color:#7f1d1d;">' + esc(e.note) + '</div>' : '') +
              '</div></li>';
          }).join('') + '</ul>'
        : '<p class="nl-muted">Tuyệt vời! Bạn chưa mắc lỗi nào trong phiên này.</p>';

      var nsdrSecs = 600;
      ov.innerHTML =
        '<div class="nl-modal">' +
        '<h3><span>🌙 Chốt phiên &amp; Củng cố trí nhớ (NSDR)</span><button type="button" class="nl-icon-x" id="nl-nsdr-close">×</button></h3>' +
        '<div class="nl-metric-grid" style="grid-template-columns:1fr 1fr;">' +
          '<div class="nl-metric-card"><div class="v">' + (sessPct === null ? '—' : (sessPct + '%')) + '</div><div class="l">Độ chính xác phiên (' + sessionCorrect + '/' + sessionAnswers + ')</div></div>' +
          '<div class="nl-metric-card"><div class="v" style="color:#0f2942;" id="nl-nsdr-clock">10:00</div><div class="l">Nghỉ mắt / NSDR sau học</div></div>' +
        '</div>' +
        '<div style="font-weight:700;color:#0f2942;font-size:13px;">Top 3 điểm vừa sai cần nhớ nhất</div>' +
        errList +
        '<div style="background:#f0fdfa;border:1px solid #99f6e4;border-radius:9px;padding:10px 12px;font-size:12.5px;color:#115e59;margin-bottom:12px;">' +
          '<b>Gợi ý sinh lý thần kinh:</b> Đừng mở mạng xã hội ngay sau khi học. Nhắm mắt thả lỏng 10–15 phút (NSDR/chợp mắt) và ôn lại các thẻ đến hạn trước khi ngủ để hồi hải mã chuyển ký ức sang vỏ não dài hạn.' +
        '</div>' +
        '<div class="nl-row">' +
          '<button type="button" class="nl-btn pri" id="nl-nsdr-start10">▶ Bắt đầu NSDR 10p</button>' +
          '<button type="button" class="nl-btn" id="nl-nsdr-start15">▶ NSDR 15p</button>' +
          '<button type="button" class="nl-btn" id="nl-nsdr-stop">Dừng đồng hồ</button>' +
        '</div>' +
        '</div>';

      document.body.appendChild(ov);
      ov.onclick = function (e) { if (e.target === ov) closeAnyOverlay(); };
      document.getElementById('nl-nsdr-close').onclick = closeAnyOverlay;

      function startNsdr(min) {
        if (nsdrInterval) clearInterval(nsdrInterval);
        nsdrSecs = min * 60;
        var clk = document.getElementById('nl-nsdr-clock');
        if (clk) clk.textContent = formatClock(nsdrSecs);
        nsdrInterval = setInterval(function () {
          nsdrSecs = Math.max(0, nsdrSecs - 1);
          var c = document.getElementById('nl-nsdr-clock');
          if (c) c.textContent = formatClock(nsdrSecs);
          if (nsdrSecs <= 0) {
            clearInterval(nsdrInterval);
            nsdrInterval = null;
          }
        }, 1000);
      }
      document.getElementById('nl-nsdr-start10').onclick = function () { startNsdr(10); };
      document.getElementById('nl-nsdr-start15').onclick = function () { startNsdr(15); };
      document.getElementById('nl-nsdr-stop').onclick = function () {
        if (nsdrInterval) { clearInterval(nsdrInterval); nsdrInterval = null; }
      };
    }

    function openCardModal() {
      closeAnyOverlay();
      var selText = '';
      try { selText = String(window.getSelection() || '').trim(); } catch (e) {}
      var h1 = document.querySelector('h1');
      var defaultTitle = (h1 && h1.textContent ? h1.textContent.trim() : document.title || appTitle).slice(0, 90);

      var ov = document.createElement('div');
      ov.id = 'nl-overlay-root';
      ov.className = 'nl-overlay';
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-modal', 'true');

      function renderModalBody(mode) {
        var st = loadState(appId);
        var cards = Object.keys(st.cards).map(function (k) { return st.cards[k]; }).filter(function (c) { return c.isCustom || c.front; });
        var dueCards = cards.filter(function (c) { return isDue(c); });

        if (mode === 'review') {
          var target = dueCards[0] || cards[0];
          if (!target) {
            renderModalBody('create');
            return;
          }
          var conf = 'medium';
          var revealed = false;
          ov.innerHTML =
            '<div class="nl-modal">' +
            '<h3><span>🧠 Ôn thẻ Gợi nhớ (' + dueCards.length + ' đến hạn)</span><button type="button" class="nl-icon-x" id="nl-c-close">×</button></h3>' +
            '<div class="nl-card-box">' +
              '<div class="nl-muted" style="margin-bottom:4px;">Mặt trước — Tự trả lời trong đầu trước khi lật!</div>' +
              '<div style="font-weight:700;font-size:1rem;color:#0f2942;">' + esc(target.front || target.title) + '</div>' +
            '</div>' +
            '<div id="nl-c-conf-slot">' + renderConfidenceHtml(conf) + '</div>' +
            '<div id="nl-c-back-slot"></div>' +
            '<div class="nl-row" style="margin-top:10px;">' +
              '<button type="button" class="nl-btn pri" id="nl-c-reveal">👁 Lật xem đáp án</button>' +
              '<button type="button" class="nl-btn" id="nl-c-to-create">+ Tạo thẻ mới</button>' +
            '</div>' +
            '</div>';
          document.getElementById('nl-c-close').onclick = closeAnyOverlay;
          document.getElementById('nl-c-to-create').onclick = function () { renderModalBody('create'); };
          bindConfidenceBar(document.getElementById('nl-c-conf-slot'), function (v) { conf = v; });
          document.getElementById('nl-c-reveal').onclick = function () {
            if (revealed) return;
            revealed = true;
            var backSlot = document.getElementById('nl-c-back-slot');
            backSlot.innerHTML =
              '<div class="nl-card-box" style="background:#f0fdfa;border-color:#99f6e4;">' +
                '<div class="nl-muted" style="color:#115e59;">Đáp án cốt lõi</div>' +
                '<div style="white-space:pre-wrap;margin-top:4px;">' + esc(target.back || '(Chưa nhập đáp án)') + '</div>' +
              '</div>' +
              renderSrsRatingHtml(appId, target.id, 'Bạn nhớ thẻ này đến đâu?');
            bindSrsRatingBar(backSlot, target.id, { title: target.front || target.title, group: target.group }, function (rating) {
              if (rating === 1) {
                recordAnswer({ id: target.id, title: target.front || target.title, group: target.group, correct: false, confidence: conf, errorNote: target.back.slice(0, 120) });
              } else {
                recordAnswer({ id: target.id, title: target.front || target.title, group: target.group, correct: true, confidence: conf });
              }
              updateDockDisplay();
              var refreshed = loadState(appId);
              var rem = Object.keys(refreshed.cards).map(function (k) { return refreshed.cards[k]; }).filter(function (c) { return (c.isCustom || c.front) && isDue(c); });
              if (rem.length) renderModalBody('review');
              else {
                backSlot.innerHTML = '<div class="nl-schema-inline">✓ Đã ôn xong toàn bộ thẻ đến hạn! Bạn có thể đóng hoặc tạo thêm thẻ mới.</div>';
              }
            });
          };
          return;
        }

        ov.innerHTML =
          '<div class="nl-modal">' +
          '<h3><span>+ Lưu điểm cần nhớ (Active Recall + SM-2)</span><button type="button" class="nl-icon-x" id="nl-c-close">×</button></h3>' +
          '<div class="nl-field"><label>Câu hỏi gợi nhớ (mặt trước)</label><input id="nl-c-front" value="' + esc(defaultTitle ? ('Điểm cốt lõi cần nhớ: ' + defaultTitle + '?') : '') + '" placeholder="Ví dụ: Tiêu chuẩn phân biệt vảy nến và chàm đồng tiền?"></div>' +
          '<div class="nl-field"><label>Đáp án ngắn gọn (≤ 3 dòng — mặt sau)</label><textarea id="nl-c-back" rows="4" placeholder="Ghi 1–3 ý phân biệt cốt lõi...">' + esc(selText.slice(0, 400)) + '</textarea></div>' +
          '<div class="nl-field"><label>Chủ đề / nhóm (để trộn xen kẽ)</label><input id="nl-c-group" value="' + esc(appId) + '" placeholder="Ví dụ: Chẩn đoán, Điều trị, Giải phẫu..."></div>' +
          '<div class="nl-row">' +
            '<button type="button" class="nl-btn pri" id="nl-c-save">💾 Lưu thẻ ôn ngay</button>' +
            (cards.length ? '<button type="button" class="nl-btn" id="nl-c-to-review">🧠 Ôn thẻ (' + dueCards.length + ' đến hạn / ' + cards.length + ' thẻ)</button>' : '') +
          '</div>' +
          '<div id="nl-c-msg" class="nl-muted" style="margin-top:8px;"></div>' +
          '</div>';

        document.getElementById('nl-c-close').onclick = closeAnyOverlay;
        var toRev = document.getElementById('nl-c-to-review');
        if (toRev) toRev.onclick = function () { renderModalBody('review'); };
        document.getElementById('nl-c-save').onclick = function () {
          var f = document.getElementById('nl-c-front').value.trim();
          var b = document.getElementById('nl-c-back').value.trim();
          var g = document.getElementById('nl-c-group').value.trim() || appId;
          if (!f || !b) {
            document.getElementById('nl-c-msg').textContent = 'Vui lòng điền đủ mặt trước và mặt sau.';
            return;
          }
          var id = 'card_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
          var cur = loadState(appId);
          ensureCard(cur, id, { title: f, front: f, back: b, group: g, isCustom: true });
          saveState(appId, cur);
          updateDockDisplay();
          document.getElementById('nl-c-front').value = '';
          document.getElementById('nl-c-back').value = '';
          document.getElementById('nl-c-msg').textContent = '✓ Đã lưu thẻ vào hàng đợi SRS! Bấm "Ôn thẻ" để tự kiểm tra.';
          renderModalBody('create');
        };
      }

      ov.onclick = function (e) { if (e.target === ov) closeAnyOverlay(); };
      document.body.appendChild(ov);
      var initSt = loadState(appId);
      var hasDue = Object.keys(initSt.cards).some(function (k) { var c = initSt.cards[k]; return (c.isCustom || c.front) && isDue(c); });
      renderModalBody(hasDue ? 'review' : 'create');
    }

    function bindConfidenceBar(container, onChange) {
      if (!container) return;
      var btns = container.querySelectorAll('[data-nl-conf]');
      btns.forEach(function (b) {
        b.onclick = function () {
          btns.forEach(function (x) { x.classList.remove('sel'); });
          b.classList.add('sel');
          if (typeof onChange === 'function') onChange(b.getAttribute('data-nl-conf'));
        };
      });
    }

    function renderConfidenceBar(selected, onChange) {
      var wrap = document.createElement('div');
      wrap.innerHTML = renderConfidenceHtml(selected);
      var bar = wrap.firstChild;
      bindConfidenceBar(bar, onChange);
      return bar;
    }

    function bindSrsRatingBar(container, itemId, meta, onRated) {
      if (!container) return;
      var btns = container.querySelectorAll('[data-nl-rate]');
      btns.forEach(function (b) {
        b.onclick = function () {
          var r = parseInt(b.getAttribute('data-nl-rate'), 10);
          var card = srsRate(appId, itemId, r, meta);
          btns.forEach(function (x) { x.classList.remove('sel'); });
          b.classList.add('sel');
          updateDockDisplay();
          if (typeof onRated === 'function') onRated(r, card);
        };
      });
    }

    function renderSrsRatingBar(itemId, meta, onRated) {
      var wrap = document.createElement('div');
      wrap.innerHTML = renderSrsRatingHtml(appId, itemId, meta && meta.label);
      var bar = wrap.firstChild;
      bindSrsRatingBar(bar, itemId, meta, onRated);
      return bar;
    }

    // Build Floating Dock
    var dock = document.createElement('div');
    dock.id = 'nl-dock-root';
    dock.className = 'nl-dock' + (document.getElementById('back-top') ? ' nl-has-backtop' : '');

    var schemaTip = cfg.schemaTip || SCHEMA_TIPS[appId] || 'Học chủ động: tự đoán trước → xem giải thích ngắn → nghỉ 10s → ôn ngắt quãng SM-2.';
    dock.innerHTML =
      '<div class="nl-panel" id="nl-panel">' +
        '<div class="nl-panel-head">' +
          '<span class="nl-panel-title">🧠 Neuro-Learning</span>' +
          '<button type="button" class="nl-icon-x" id="nl-panel-close" title="Thu gọn">×</button>' +
        '</div>' +
        '<div class="nl-schema">' + esc(schemaTip) + '</div>' +
        '<div class="nl-timer-row">' +
          '<div>' +
            '<div class="nl-timer-val" id="nl-timer-val">' + formatClock(timerRemaining) + '</div>' +
            '<div class="nl-muted" style="font-size:10.5px;">Phiên tập trung</div>' +
          '</div>' +
          '<div class="nl-row" style="gap:4px;">' +
            '<select class="nl-mini-sel" id="nl-sel-min" aria-label="Độ dài phiên">' +
              '<option value="15"' + (state.settings.sessionMinutes === 15 ? ' selected' : '') + '>15p</option>' +
              '<option value="20"' + (state.settings.sessionMinutes === 20 ? ' selected' : '') + '>20p</option>' +
              '<option value="25"' + (state.settings.sessionMinutes === 25 ? ' selected' : '') + '>25p</option>' +
            '</select>' +
            '<button type="button" class="nl-btn pri" id="nl-btn-timer">▶</button>' +
            '<button type="button" class="nl-btn" id="nl-btn-reset" title="Đặt lại đồng hồ">↺</button>' +
          '</div>' +
        '</div>' +
        '<div class="nl-kpi-strip">' +
          '<div class="nl-kpi-cell"><b id="nl-k-ret">—</b><span>Nhớ bền</span></div>' +
          '<div class="nl-kpi-cell"><b id="nl-k-due">0</b><span>Đến hạn</span></div>' +
          '<div class="nl-kpi-cell"><b id="nl-k-min">0p</b><span>Tập trung</span></div>' +
        '</div>' +
        '<div class="nl-btn-grid">' +
          '<button type="button" class="nl-btn" id="nl-btn-focus">🎯 Focus Mode</button>' +
          '<button type="button" class="nl-btn" id="nl-btn-break">🌊 Nghỉ 10s</button>' +
          '<button type="button" class="nl-btn" id="nl-btn-dash">📊 Chỉ số &amp; JSON</button>' +
          '<button type="button" class="nl-btn" id="nl-btn-nsdr">🌙 Chốt &amp; NSDR</button>' +
          (isCompanion || cfg.enableCompanionCards ? '<button type="button" class="nl-btn pri full" id="nl-btn-card">+ Lưu / Ôn thẻ Gợi nhớ (SM-2)</button>' : '') +
          (typeof cfg.onStartSmartSession === 'function' ? '<button type="button" class="nl-btn warn full" id="nl-btn-smart">⚡ Phiên học thông minh (Trộn chủ đề)</button>' : '') +
        '</div>' +
      '</div>' +
      '<button type="button" class="nl-pill" id="nl-pill-toggle" aria-expanded="false">' +
        '<span class="nl-dot" id="nl-dot"></span>' +
        '<span id="nl-pill-text">🧠 Neuro · ' + formatClock(timerRemaining) + '</span>' +
        '<span class="nl-badge" id="nl-pill-due" style="display:none;">0</span>' +
      '</button>';

    document.body.appendChild(dock);

    function syncIntroVisibility() {
      var disc = document.getElementById('disc');
      if (disc && disc.offsetParent !== null) {
        dock.classList.add('nl-hidden-by-intro');
      } else {
        dock.classList.remove('nl-hidden-by-intro');
      }
    }
    syncIntroVisibility();
    var discEl = document.getElementById('disc');
    if (discEl && typeof MutationObserver !== 'undefined') {
      var mo = new MutationObserver(function () {
        if (!document.getElementById('disc')) {
          dock.classList.remove('nl-hidden-by-intro');
          mo.disconnect();
        }
      });
      mo.observe(document.body, { childList: true });
    }

    var panel = document.getElementById('nl-panel');
    var pill = document.getElementById('nl-pill-toggle');
    pill.onclick = function () {
      var open = panel.classList.toggle('open');
      pill.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) updateDockDisplay();
    };
    document.getElementById('nl-panel-close').onclick = function () {
      panel.classList.remove('open');
      pill.setAttribute('aria-expanded', 'false');
    };
    document.getElementById('nl-btn-focus').onclick = function () { toggleFocus(); };
    document.getElementById('nl-btn-break').onclick = function () { panel.classList.remove('open'); openMicroBreak(); };
    document.getElementById('nl-btn-dash').onclick = function () { panel.classList.remove('open'); openDashboard(); };
    document.getElementById('nl-btn-nsdr').onclick = function () { panel.classList.remove('open'); openEndSessionModal(); };
    var btnCard = document.getElementById('nl-btn-card');
    if (btnCard) btnCard.onclick = function () { panel.classList.remove('open'); openCardModal(); };
    var btnSmart = document.getElementById('nl-btn-smart');
    if (btnSmart) btnSmart.onclick = function () { panel.classList.remove('open'); cfg.onStartSmartSession(); };

    document.getElementById('nl-sel-min').onchange = function (e) {
      var m = parseInt(e.target.value, 10) || 20;
      state.settings.sessionMinutes = m;
      timerRemaining = m * 60;
      persistSettings();
      updateDockDisplay();
    };
    document.getElementById('nl-btn-timer').onclick = function () {
      if (timerRunning) pauseTimer();
      else startTimer();
    };
    document.getElementById('nl-btn-reset').onclick = function () { resetTimer(); };

    function updateDockDisplay() {
      var m = getMetrics(appId);
      var tv = document.getElementById('nl-timer-val');
      if (tv) tv.textContent = formatClock(timerRemaining);
      var tb = document.getElementById('nl-btn-timer');
      if (tb) tb.textContent = timerRunning ? '⏸' : '▶';
      var pt = document.getElementById('nl-pill-text');
      if (pt) pt.textContent = (timerRunning ? '⏱ ' : '🧠 Neuro · ') + formatClock(timerRemaining);
      var dot = document.getElementById('nl-dot');
      if (dot) dot.classList.toggle('running', timerRunning);
      var dueBadge = document.getElementById('nl-pill-due');
      if (dueBadge) {
        var cnt = m.dueCount + retryQueue.length;
        dueBadge.textContent = String(cnt);
        dueBadge.style.display = cnt > 0 ? '' : 'none';
      }
      var kr = document.getElementById('nl-k-ret');
      if (kr) kr.textContent = m.retentionPct === null ? '—' : (m.retentionPct + '%');
      var kd = document.getElementById('nl-k-due');
      if (kd) kd.textContent = String(m.dueCount);
      var km = document.getElementById('nl-k-min');
      if (km) km.textContent = m.focusMinutes + 'p';
    }

    updateDockDisplay();

    // Không đè lên Escape của app khác nếu không có overlay Neuro
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && document.getElementById('nl-overlay-root')) {
        closeAnyOverlay();
      }
    });

    var ctrl = {
      appId: appId,
      appTitle: appTitle,
      toggleFocus: toggleFocus,
      isFocused: function () { return focused; },
      startTimer: startTimer,
      pauseTimer: pauseTimer,
      resetTimer: resetTimer,
      enqueueRetry: enqueueRetry,
      popDueRetry: popDueRetry,
      getRetryCount: function () { return retryQueue.length; },
      peekRetries: function () { return retryQueue.map(function (x) { return x.payload; }); },
      recordAnswer: recordAnswer,
      maybeMicroBreak: maybeMicroBreak,
      openMicroBreak: openMicroBreak,
      openDashboard: openDashboard,
      openEndSessionModal: openEndSessionModal,
      openCardModal: openCardModal,
      renderConfidenceBar: renderConfidenceBar,
      renderConfidenceHtml: renderConfidenceHtml,
      bindConfidenceBar: bindConfidenceBar,
      renderSrsRatingBar: renderSrsRatingBar,
      renderSrsRatingHtml: function (itemId, label) { return renderSrsRatingHtml(appId, itemId, label); },
      bindSrsRatingBar: bindSrsRatingBar,
      showHypercorrectionHtml: showHypercorrectionHtml,
      getCard: function (id) { return getCard(appId, id); },
      getBadge: function (id) { return formatBadge(getCard(appId, id)); },
      badgeHtml: function (id) {
        var b = formatBadge(getCard(appId, id));
        return '<span class="nl-srs-pill ' + b.cls + '">' + esc(b.label) + '</span>';
      },
      refreshBadge: updateDockDisplay,
      getSessionErrors: function () { return sessionErrors.slice(); }
    };

    if (!isCompanion) activeController = ctrl;
    return ctrl;
  }

  function autoBootCompanion() {
    if (!isBrowser || activeController || childNativeActive) return;

    // 1. Kiểm tra script tag có data-neuro-app
    var tag = document.querySelector('script[data-neuro-app]');
    if (tag) {
      var explicitId = tag.getAttribute('data-neuro-app');
      var explicitTitle = tag.getAttribute('data-neuro-title') || document.title || explicitId;
      create({ appId: explicitId, appTitle: explicitTitle, companion: true, enableCompanionCards: true });
      return;
    }

    // 2. Trang viewer sách (/tu-hoc/:slug, /tu-hoc-noi-khoa/:slug, /tu-hoc-tham-my-noi-khoa/:slug)
    var m = String(window.location.pathname || '').match(/^\/(tu-hoc|tu-hoc-noi-khoa|tu-hoc-tham-my-noi-khoa)\/([^\/]+)\/?$/);
    if (m) {
      var section = m[1];
      var slug = m[2];
      // Không mount trực tiếp nếu là iframe nội bộ
      try {
        if (window.top !== window.self) return;
      } catch (e) { /* bỏ qua */ }
      var h1 = document.querySelector('h1');
      var title = h1 && h1.textContent ? h1.textContent.trim() : ('Tự học ' + slug);
      var tip = section === 'tu-hoc-tham-my-noi-khoa'
        ? 'Liên kết nhanh: Lớp giải phẫu → Mạch máu/thần kinh nguy hiểm → Chỉ định & liều → Xử trí biến chứng.'
        : (section === 'tu-hoc-noi-khoa'
          ? 'Liên kết nhanh: Sinh lý bệnh → Tiêu chuẩn chẩn đoán → Phân tầng nguy cơ → Phác đồ ưu tiên.'
          : 'Liên kết nhanh: Sang thương cơ bản → Vị trí phân bố → Phân biệt nhanh → Cận lâm sàng & điều trị.');
      create({
        appId: 'viewer-' + slug,
        appTitle: title,
        companion: true,
        enableCompanionCards: true,
        schemaTip: tip
      });
    }
  }

  var api = {
    VERSION: VERSION,
    STORAGE_PREFIX: STORAGE_PREFIX,
    defaultState: defaultState,
    loadState: loadState,
    saveState: saveState,
    srsRate: srsRate,
    recordAttempt: recordAttempt,
    getCard: getCard,
    isDue: isDue,
    isLeech: isLeech,
    formatInterval: formatInterval,
    formatBadge: formatBadge,
    interleaveByGroup: interleaveByGroup,
    prioritizeItems: prioritizeItems,
    getMetrics: getMetrics,
    exportJSON: exportJSON,
    importJSON: importJSON,
    renderConfidenceHtml: renderConfidenceHtml,
    renderSrsRatingHtml: renderSrsRatingHtml,
    showHypercorrectionHtml: showHypercorrectionHtml,
    create: create
  };

  root.NeuroLearn = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (isBrowser) {
    var boot = function () {
      setTimeout(autoBootCompanion, 280);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
