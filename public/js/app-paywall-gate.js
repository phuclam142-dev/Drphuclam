(function () {
  'use strict';
  const cfg = window.__BSL_PAYWALL__;
  if (!cfg || !cfg.paywallEnabled) return;

  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function injectStyles() {
    if (document.getElementById('bsl-pw-style')) return;
    const style = document.createElement('style');
    style.id = 'bsl-pw-style';
    style.textContent = [
      '#bsl-pw-bar{position:fixed;bottom:14px;right:14px;z-index:2147483000;display:flex;align-items:center;gap:8px;flex-wrap:wrap;max-width:calc(100vw - 28px);background:#0f2942;color:#fff;padding:9px 12px;border-radius:12px;box-shadow:0 8px 24px rgba(15,41,66,.28);font:600 12.5px/1.35 system-ui,-apple-system,"Segoe UI",sans-serif;}',
      '#bsl-pw-bar button{border:0;border-radius:8px;padding:6px 10px;font:700 12px/1 system-ui,sans-serif;cursor:pointer;white-space:nowrap;}',
      '#bsl-pw-bar .bsl-pw-buy{background:#f59e0b;color:#111827;}',
      '#bsl-pw-bar .bsl-pw-key{background:rgba(255,255,255,.16);color:#fff;}',
      '#bsl-pw-bar .bsl-pw-close{background:transparent;color:#cbd5e1;padding:2px 6px;font-size:15px;}',
      '#bsl-pw-modal{position:fixed;inset:0;z-index:2147483010;background:rgba(15,23,42,.68);display:none;align-items:center;justify-content:center;padding:16px;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;}',
      '#bsl-pw-modal.open{display:flex;}',
      '#bsl-pw-dialog{width:100%;max-width:440px;max-height:92vh;overflow:auto;background:#fff;color:#0f172a;border-radius:14px;padding:20px;box-shadow:0 20px 50px rgba(0,0,0,.35);}',
      '#bsl-pw-dialog h3{margin:0 0 6px;font-size:18px;color:#0f2942;}',
      '#bsl-pw-tabs{display:flex;gap:6px;margin:12px 0;}',
      '#bsl-pw-tabs button{flex:1;padding:8px 10px;border:1px solid #cbd5e1;background:#f8fafc;border-radius:8px;font-weight:700;cursor:pointer;color:#334155;}',
      '#bsl-pw-tabs button.active{background:#0d7377;border-color:#0d7377;color:#fff;}',
      '.bsl-pw-input{width:100%;padding:9px 11px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;box-sizing:border-box;margin-top:6px;}',
      '.bsl-pw-primary{width:100%;margin-top:10px;padding:11px 14px;border:0;border-radius:9px;background:#0d7377;color:#fff;font-weight:700;font-size:14px;cursor:pointer;}',
      '.bsl-pw-primary:disabled{opacity:.6;cursor:not-allowed;}',
      '.bsl-pw-qr{text-align:center;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px;margin-top:10px;}',
      '.bsl-pw-qr img{max-width:210px;width:100%;border-radius:6px;}',
      '.bsl-pw-msg{margin-top:8px;padding:8px 10px;border-radius:8px;font-size:13px;}',
      '.bsl-pw-err{background:#fef2f2;color:#991b1b;border:1px solid #fecaca;}',
      '.bsl-pw-ok{background:#ecfdf5;color:#065f46;border:1px solid #6ee7b7;}',
      '#bsl-pw-badge{position:fixed;bottom:10px;right:10px;z-index:2147482990;background:rgba(6,95,70,.92);color:#fff;padding:5px 10px;border-radius:999px;font:600 11.5px/1.2 system-ui,sans-serif;cursor:pointer;}'
    ].join('\n');
    document.head.appendChild(style);
  }

  function showMiniBadge(text) {
    injectStyles();
    const b = document.createElement('div');
    b.id = 'bsl-pw-badge';
    b.textContent = text;
    b.title = 'Bấm để ẩn';
    b.addEventListener('click', function () { b.remove(); });
    document.body.appendChild(b);
    if (!cfg.isAdmin) {
      setTimeout(function () { if (b.parentNode) b.style.opacity = '0.45'; }, 5000);
    }
  }

  if (cfg.unlocked) {
    const startBadge = function () {
      showMiniBadge(cfg.isAdmin ? 'Admin · Đã mở toàn bộ' : 'Đã mở khóa trọn bộ');
    };
    if (document.body) startBadge();
    else document.addEventListener('DOMContentLoaded', startBadge);
    return;
  }

  let pollTimer = null;
  let modalEl = null;

  function closeModal() {
    if (modalEl) modalEl.classList.remove('open');
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  function ensureModal() {
    if (modalEl) return modalEl;
    injectStyles();
    modalEl = document.createElement('div');
    modalEl.id = 'bsl-pw-modal';
    modalEl.innerHTML = [
      '<div id="bsl-pw-dialog" role="dialog" aria-modal="true" aria-label="Mở khóa ứng dụng học tập">',
      '  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">',
      '    <div>',
      '      <h3>Mở khóa trọn bộ ứng dụng</h3>',
      '      <div style="font-size:13px;color:#475569;">' + esc(cfg.title) + ' · <strong>' + esc(cfg.priceFormatted) + '</strong></div>',
      '    </div>',
      '    <button type="button" id="bsl-pw-x" style="border:0;background:#f1f5f9;width:30px;height:30px;border-radius:50%;cursor:pointer;font-size:16px;">×</button>',
      '  </div>',
      '  <div style="margin-top:8px;font-size:12.5px;color:#0f4c81;background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;padding:7px 10px;">',
      '    🎁 Bạn đang dùng thử miễn phí <strong>50% nội dung đầu</strong>' + (cfg.freeUnits && cfg.totalUnits ? ' (' + esc(cfg.freeUnits) + '/' + esc(cfg.totalUnits) + ' bài)' : '') + '. Thanh toán 1 lần để mở khóa toàn bộ & nhận mã dùng lại trên nhiều thiết bị.',
      '  </div>',
      '  <div id="bsl-pw-tabs">',
      '    <button type="button" id="bsl-pw-tab-buy" class="active">Quét VietQR (' + esc(cfg.priceFormatted) + ')</button>',
      '    <button type="button" id="bsl-pw-tab-key">Nhập mã / Pass Admin</button>',
      '  </div>',
      '  <div id="bsl-pw-pane-buy">',
      '    <label style="font-size:12.5px;color:#334155;font-weight:600;">Email hoặc Zalo (tùy chọn — để hỗ trợ khi quên mã):</label>',
      '    <input type="text" class="bsl-pw-input" id="bsl-pw-contact" placeholder="example@gmail.com / 09xx...">',
      '    <button type="button" class="bsl-pw-primary" id="bsl-pw-create">Tạo mã VietQR thanh toán ' + esc(cfg.priceFormatted) + '</button>',
      '    <div id="bsl-pw-buy-result"></div>',
      '  </div>',
      '  <div id="bsl-pw-pane-key" style="display:none;">',
      '    <label style="font-size:12.5px;color:#334155;font-weight:600;">Nhập mã mở khóa (APxxxxxx) hoặc Pass Admin:</label>',
      '    <input type="text" class="bsl-pw-input" id="bsl-pw-code" placeholder="VD: AP8K3P2M hoặc Pass Admin" autocomplete="off">',
      '    <button type="button" class="bsl-pw-primary" id="bsl-pw-redeem">Kích hoạt mở khóa</button>',
      '    <div id="bsl-pw-key-result"></div>',
      '  </div>',
      '</div>'
    ].join('');
    document.body.appendChild(modalEl);

    modalEl.addEventListener('click', function (e) { if (e.target === modalEl) closeModal(); });
    modalEl.querySelector('#bsl-pw-x').addEventListener('click', closeModal);

    const tabBuy = modalEl.querySelector('#bsl-pw-tab-buy');
    const tabKey = modalEl.querySelector('#bsl-pw-tab-key');
    const paneBuy = modalEl.querySelector('#bsl-pw-pane-buy');
    const paneKey = modalEl.querySelector('#bsl-pw-pane-key');

    tabBuy.addEventListener('click', function () {
      tabBuy.classList.add('active'); tabKey.classList.remove('active');
      paneBuy.style.display = ''; paneKey.style.display = 'none';
    });
    tabKey.addEventListener('click', function () {
      tabKey.classList.add('active'); tabBuy.classList.remove('active');
      paneKey.style.display = ''; paneBuy.style.display = 'none';
    });

    const createBtn = modalEl.querySelector('#bsl-pw-create');
    const buyResult = modalEl.querySelector('#bsl-pw-buy-result');
    createBtn.addEventListener('click', async function () {
      createBtn.disabled = true;
      createBtn.textContent = 'Đang tạo mã QR...';
      buyResult.innerHTML = '';
      try {
        const contact = modalEl.querySelector('#bsl-pw-contact').value.trim();
        const r = await fetch('/api/paywall/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ app_slug: cfg.slug, customer_contact: contact })
        });
        const data = await r.json();
        if (!r.ok) {
          buyResult.innerHTML = '<div class="bsl-pw-msg bsl-pw-err">' + esc(data.error || 'Không tạo được đơn.') + '</div>';
          createBtn.disabled = false;
          createBtn.textContent = 'Thử tạo lại mã VietQR';
          return;
        }
        let html = '<div class="bsl-pw-qr">';
        if (data.qrUrl) {
          html += '<img src="' + esc(data.qrUrl) + '" alt="VietQR thanh toán">';
        } else {
          html += '<div class="bsl-pw-msg bsl-pw-err">Chưa cấu hình ngân hàng VietQR. Vui lòng gửi mã <strong>' + esc(data.orderCode) + '</strong> cho bác sĩ để mở khóa.</div>';
        }
        html += '<div style="font-size:12.5px;color:#334155;margin-top:6px;">Số tiền: <strong>' + esc(data.amountFormatted) + '</strong><br>Nội dung CK: <strong style="color:#b91c1c;">' + esc(data.orderCode) + '</strong>';
        if (data.bankInfo && data.bankInfo.accountNo) {
          html += '<br>' + esc(data.bankInfo.bankCode) + ' · STK: <strong>' + esc(data.bankInfo.accountNo) + '</strong>';
        }
        html += '</div><div style="font-size:12px;color:#64748b;margin-top:6px;">Đang chờ xác nhận thanh toán (tự kiểm tra mỗi 4 giây)...</div></div>';
        buyResult.innerHTML = html;
        createBtn.style.display = 'none';

        if (pollTimer) clearInterval(pollTimer);
        pollTimer = setInterval(async function () {
          try {
            const pr = await fetch('/api/paywall/orders/' + encodeURIComponent(data.orderCode), { cache: 'no-store' });
            const pd = await pr.json();
            if (pd && pd.paid) {
              clearInterval(pollTimer);
              pollTimer = null;
              buyResult.innerHTML = '<div class="bsl-pw-msg bsl-pw-ok"><strong>✅ Mở khóa thành công!</strong><br>Mã dùng lại của bạn: <strong>' + esc(pd.unlockKey) + '</strong> (hãy lưu lại để dùng trên thiết bị khác). Đang tải lại...</div>';
              setTimeout(function () { window.location.reload(); }, 1200);
            }
          } catch {}
        }, 4000);
      } catch {
        buyResult.innerHTML = '<div class="bsl-pw-msg bsl-pw-err">Lỗi kết nối mạng.</div>';
        createBtn.disabled = false;
        createBtn.textContent = 'Tạo mã VietQR thanh toán ' + cfg.priceFormatted;
      }
    });

    const redeemBtn = modalEl.querySelector('#bsl-pw-redeem');
    const keyResult = modalEl.querySelector('#bsl-pw-key-result');
    redeemBtn.addEventListener('click', async function () {
      const code = modalEl.querySelector('#bsl-pw-code').value.trim();
      if (!code) {
        keyResult.innerHTML = '<div class="bsl-pw-msg bsl-pw-err">Vui lòng nhập mã mở khóa hoặc Pass Admin.</div>';
        return;
      }
      redeemBtn.disabled = true;
      try {
        const r = await fetch('/api/paywall/redeem', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: code })
        });
        const data = await r.json();
        if (!r.ok) {
          keyResult.innerHTML = '<div class="bsl-pw-msg bsl-pw-err">' + esc(data.error || 'Mã không hợp lệ.') + '</div>';
          redeemBtn.disabled = false;
          return;
        }
        keyResult.innerHTML = '<div class="bsl-pw-msg bsl-pw-ok">✅ Kích hoạt thành công! Đang mở toàn bộ nội dung...</div>';
        setTimeout(function () { window.location.reload(); }, 900);
      } catch {
        keyResult.innerHTML = '<div class="bsl-pw-msg bsl-pw-err">Lỗi kết nối mạng.</div>';
        redeemBtn.disabled = false;
      }
    });

    return modalEl;
  }

  function openModal(tab) {
    const m = ensureModal();
    m.classList.add('open');
    if (tab === 'key') m.querySelector('#bsl-pw-tab-key').click();
    else m.querySelector('#bsl-pw-tab-buy').click();
  }

  window.__BSL_OPEN_PAYWALL__ = openModal;

  function renderFloatingBar() {
    injectStyles();
    if (document.getElementById('bsl-pw-bar')) return;
    const bar = document.createElement('div');
    bar.id = 'bsl-pw-bar';
    bar.innerHTML = [
      '<span>🎁 Free 50% nội dung · Trọn bộ ' + esc(cfg.priceFormatted) + '</span>',
      '<button type="button" class="bsl-pw-buy">🔓 Mở khóa</button>',
      '<button type="button" class="bsl-pw-key">🔑 Nhập mã / Pass</button>',
      '<button type="button" class="bsl-pw-close" title="Thu gọn">×</button>'
    ].join('');
    bar.querySelector('.bsl-pw-buy').addEventListener('click', function () { openModal('buy'); });
    bar.querySelector('.bsl-pw-key').addEventListener('click', function () { openModal('key'); });
    bar.querySelector('.bsl-pw-close').addEventListener('click', function () { bar.remove(); });
    document.body.appendChild(bar);
  }

  // Bọc fetch để tự bật modal khi server trả HTTP 402
  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function () {
      return origFetch.apply(this, arguments).then(function (res) {
        if (res && res.status === 402) {
          openModal('buy');
        }
        return res;
      });
    };
  }

  // Chặn click trên nội dung bị khóa ở client (cả app book-js, ecg-json và single-file HTML)
  function isLockedLabel(text) {
    const t = String(text || '').trim();
    if (!t) return false;
    if (t.includes('🔒') && (t.includes('Mở khóa') || t.includes('khóa'))) return true;
    return false;
  }

  function isDomItemBeyondFreeLimit(target) {
    if (cfg.gateType !== 'client-dom') return false;
    const card = target.closest('.ch-item, .case-item, .card, .lesson-item, .week-item, nav button, aside button, aside a');
    if (!card || card.closest('#bsl-pw-bar') || card.closest('#bsl-pw-modal')) return false;
    const text = (card.textContent || '').trim();
    const numMatch = text.match(/^(?:Chương|Bài|Tuần|Ca|Phần|Case|Chapter|Week)\s*(\d+)\b/i);
    if (numMatch && cfg.freeUnits && Number(numMatch[1]) > Number(cfg.freeUnits)) return true;
    const parent = card.parentElement;
    if (parent && (parent.classList.contains('grid') || /list|nav|side|menu/i.test(parent.className || ''))) {
      const siblings = Array.prototype.filter.call(parent.children, function (el) {
        return el.tagName === card.tagName && el.matches('.ch-item, .case-item, .card, .lesson-item, .week-item, button, a');
      });
      const dynFreeN = Math.max(1, Math.ceil(siblings.length * 0.5));
      if (siblings.length > dynFreeN) {
        const idx = siblings.indexOf(card);
        if (idx >= dynFreeN) return true;
      }
    }
    return false;
  }

  document.addEventListener('click', function (e) {
    const t = e.target;
    if (!t || typeof t.closest !== 'function') return;
    if (t.closest('#bsl-pw-bar') || t.closest('#bsl-pw-modal')) return;
    if (isLockedLabel(t.textContent) && t.closest('.ch-item, .card, .opt, .callout, section, main')) {
      e.preventDefault();
      e.stopPropagation();
      openModal('buy');
      return;
    }
    if (isDomItemBeyondFreeLimit(t)) {
      e.preventDefault();
      e.stopPropagation();
      openModal('buy');
    }
  }, true);

  if (document.body) renderFloatingBar();
  else document.addEventListener('DOMContentLoaded', renderFloatingBar);
})();
