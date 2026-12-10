/*
 * Nút "✨ Mời Gemini học cùng" — website BS. Ngô Văn Phúc Lâm.
 * Chép ngữ cảnh bài học đang mở (+ đoạn đang bôi đen) vào clipboard rồi mở Gemini để học viên dán vào.
 * Được nạp ở cuối mọi trang (partials/footer.ejs) và trong các app Tự học (public/apps/**).
 */
(function () {
  if (window.__bslamGeminiLoaded) return;
  window.__bslamGeminiLoaded = true;

  // Trang xem sách (/tu-hoc/..., /tu-hoc-noi-khoa/..., ...) nhúng app sách qua iframe:
  // nút đặt ở đầu trang, cạnh tên sách, và đọc nội dung đang mở trong app sách.
  var bookFrame = document.querySelector('iframe[src^="/apps/"]');
  // App sách đang nằm trong trang xem sách: trang ngoài đã có nút, không hiện thêm nút thứ hai
  try {
    if (window.top !== window.self && window.parent.document.querySelector('iframe[src^="/apps/"]')) return;
  } catch (e) { /* khác nguồn: vẫn hiện nút */ }

  var style = document.createElement('style');
  style.textContent = [
    '.bslam-gemini-wrap{position:relative;display:inline-flex;align-items:center;vertical-align:middle;margin-left:12px;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;z-index:50;line-height:1.4;}',
    '.bslam-gemini-wrap.bslam-fixed{position:fixed;left:16px;bottom:16px;margin:0;z-index:9990;}',
    '.bslam-gemini-btn{display:inline-flex;align-items:center;gap:6px;background:#136870;color:#fff!important;border:1px solid #0e5258;padding:6px 13px;border-radius:6px;font-size:13px;font-weight:600;line-height:1.4;cursor:pointer;box-shadow:0 2px 6px rgba(19,104,112,.22);transition:background .15s ease,transform .1s ease;text-decoration:none!important;white-space:nowrap;font-family:inherit;letter-spacing:normal;text-transform:none;}',
    '.bslam-gemini-btn span{color:#fff!important;font:inherit;background:none!important;-webkit-text-fill-color:#fff;}',
    '.bslam-gemini-item strong,.bslam-gemini-item span{-webkit-text-fill-color:currentColor;}',
    '.bslam-gemini-btn:hover{background:#0e5258;transform:translateY(-1px);}',
    '.bslam-gemini-menu{position:absolute;top:calc(100% + 6px);right:0;width:310px;max-width:calc(100vw - 24px);background:#fff;border:1px solid #d5e3e5;border-radius:8px;box-shadow:0 12px 28px rgba(15,29,31,.16);padding:6px;display:none;flex-direction:column;gap:3px;text-align:left;z-index:9999;}',
    '.bslam-gemini-fixed-menu .bslam-gemini-menu,.bslam-gemini-wrap.bslam-fixed .bslam-gemini-menu{top:auto;bottom:calc(100% + 6px);left:0;right:auto;}',
    '.bslam-gemini-wrap.bslam-inactions{margin-left:0;margin-right:8px;}',
    '.bslam-gemini-wrap.bslam-inbar{margin-left:auto;margin-right:8px;}',
    '.bslam-gemini-guide{position:fixed;right:16px;top:16px;width:min(380px,calc(100vw - 32px));background:#fff;color:#0f292c;border:1px solid #9fd3d7;border-left:5px solid #136870;border-radius:10px;box-shadow:0 14px 34px rgba(15,29,31,.22);padding:14px 16px 12px;z-index:99998;font:13.5px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;transition:opacity .3s;}',
    '.bslam-gemini-guide-dim{opacity:.55;}.bslam-gemini-guide-dim:hover{opacity:1;}',
    '.bslam-gemini-guide-h{font-weight:700;color:#136870;margin:0 22px 6px 0;}',
    '.bslam-gemini-guide ol{margin:0 0 8px;padding-left:20px;}.bslam-gemini-guide li{margin:3px 0;}',
    '.bslam-gemini-guide kbd{display:inline-block;padding:0 6px;border:1px solid #c5d6d8;border-bottom-width:2px;border-radius:4px;background:#f4f9f9;font:600 12px/1.6 ui-monospace,Consolas,monospace;color:#0f292c;}',
    '.bslam-gemini-guide-note{font-size:12px;color:#527074;margin-bottom:8px;}.bslam-gemini-guide code{font-size:11.5px;background:#f0f4f4;padding:0 4px;border-radius:3px;}',
    '.bslam-gemini-guide-alt{width:100%;border:1px solid #136870;background:#fff;color:#136870;border-radius:6px;padding:7px 10px;font:600 12.5px system-ui,sans-serif;cursor:pointer;}.bslam-gemini-guide-alt:hover{background:#f0f7f8;}',
    '.bslam-gemini-guide-x{position:absolute;top:6px;right:8px;border:none;background:none;font-size:20px;line-height:1;color:#7d8c8c;cursor:pointer;}',
    '.bslam-gemini-menu.open{display:flex;}',
    '.bslam-gemini-item{display:flex;flex-direction:column;padding:8px 10px;border-radius:6px;border:none;background:transparent;cursor:pointer;text-align:left;transition:background .12s;font-family:inherit;}',
    '.bslam-gemini-item:hover{background:#f0f7f8;}',
    '.bslam-gemini-item strong{font-size:13px;color:#0f292c;font-weight:600;}',
    '.bslam-gemini-item span{font-size:11.5px;color:#527074;margin-top:2px;font-weight:400;}',
    '.bslam-gemini-toast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#0f292c;color:#fff;padding:12px 16px;border-radius:8px;font-size:13px;font-family:system-ui,-apple-system,sans-serif;box-shadow:0 10px 25px rgba(0,0,0,.25);z-index:99999;max-width:min(360px,calc(100vw - 32px));line-height:1.45;}',
    '@media (max-width:640px){.bslam-gemini-wrap{display:flex;margin-left:0;margin-top:8px;}.bslam-gemini-wrap.bslam-fixed,.bslam-gemini-wrap.bslam-inbar,.bslam-gemini-wrap.bslam-inactions{display:inline-flex;margin-top:0;}.bslam-gemini-wrap.bslam-inbar{margin-left:auto;}.bslam-gemini-menu{width:280px;}.bslam-gemini-wrap:not(.bslam-inactions):not(.bslam-inbar) .bslam-gemini-menu{left:0;right:auto;}.bslam-gemini-btn{padding:6px 10px;font-size:12.5px;}}'
  ].join('\n');
  document.head.appendChild(style);

  var MODES = [
    {
      title: '📖 Học cùng & Tóm tắt bài học này',
      desc: 'Tóm tắt trọng tâm lâm sàng & giải thích đoạn đang đọc',
      task: 'Hãy đóng vai Trợ lý Học thuật Y khoa đồng hành cùng học viên trên nền tảng Tự học của BS. Ngô Văn Phúc Lâm. Hãy tóm tắt cấu trúc giải phẫu/cơ chế bệnh sinh trọng tâm của bài học này và giải thích dễ hiểu các điểm mấu chốt cần nhớ trên lâm sàng.'
    },
    {
      title: '📝 Giải thích câu hỏi Trắc nghiệm MCQ',
      desc: 'Phân tích vì sao đáp án đúng và vì sao các câu kia sai',
      task: 'Dựa trên nội dung câu hỏi trắc nghiệm và bài học đang mở, hãy phân tích chi tiết cơ chế vì sao đáp án đúng là chính xác và giải thích lý do loại trừ từng phương án gây nhiễu.'
    },
    {
      title: '💉 Phân tích Ca giả lập & Vùng nguy hiểm',
      desc: 'Đánh giá vị trí giải phẫu, độ sâu, liều lượng & mạch máu cần tránh',
      task: 'Hãy phân tích ca lâm sàng / quy trình thủ thuật trong bài học này: chỉ rõ lớp mô đích, độ sâu kim/cannula, liều lượng khuyến cáo, các cấu trúc mạch máu - thần kinh nguy hiểm cần tránh và cách xử trí biến chứng.'
    },
    {
      title: '✍️ Chấm Tự luận theo Rubric 10 điểm',
      desc: 'Chấm điểm câu trả lời tự luận & chỉ ra ý còn thiếu so với sách',
      task: 'Hãy đóng vai Giám khảo Y khoa chấm câu trả lời tự luận của tôi theo thang điểm Rubric 10 điểm dựa trên nội dung bài học chuẩn bên dưới. Chỉ rõ những ý tôi đã nắm vững, những ý còn thiếu và gợi ý câu trả lời chuẩn xác.'
    },
    {
      title: '🧠 Đặt 3 câu hỏi tự kiểm tra bài này',
      desc: 'Gemini hỏi vấn đáp từng câu để ôn luyện phản xạ lâm sàng',
      task: 'Dựa trên nội dung bài học này, hãy đặt 3 câu hỏi tình huống lâm sàng (từ cơ bản đến nâng cao) để kiểm tra mức độ hiểu bài của tôi. Hãy hỏi từng câu một và chờ tôi trả lời rồi mới nhận xét.'
    }
  ];

  function textWithoutButton(el) {
    var clone = el.cloneNode(true);
    var w = clone.querySelectorAll('.bslam-gemini-wrap');
    for (var i = 0; i < w.length; i++) w[i].remove();
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function frameDoc() {
    try { return bookFrame && bookFrame.contentDocument; } catch (e) { return null; }
  }

  function buildLessonPrompt(modeTask) {
    var doc = frameDoc() || document;
    var bookTitleEl = bookFrame && document.querySelector('.wrapper-page h1');
    var titleEl = doc.querySelector('main h1, main h2, h1, .lesson-title, .chapter-title, h2');
    var lessonTitle = titleEl ? textWithoutButton(titleEl) : document.title;
    if (bookTitleEl) {
      var bt = textWithoutButton(bookTitleEl);
      lessonTitle = lessonTitle && lessonTitle !== bt ? bt + ' — ' + lessonTitle : bt;
    }
    var win = doc.defaultView || window;
    var selectedText =
      ((win.getSelection && win.getSelection().toString().trim()) ||
        (window.getSelection && window.getSelection().toString().trim()) || '');

    var container =
      doc.querySelector('article, main, .lesson-content, .chapter-content, .content, #app') || doc.body;
    var rawText = textWithoutButton(container).slice(0, 3800);
    // innerText bỏ qua phần ẩn (display:none) nên sát với nội dung đang hiển thị hơn
    if (container.innerText) {
      rawText = container.innerText.replace(/✨ Mời Gemini học cùng ▾/g, '').replace(/\s+/g, ' ').trim().slice(0, 3800);
    }

    return [
      '=== NGỮ CẢNH BÀI HỌC (WEBSITE BS. NGÔ VĂN PHÚC LÂM) ===',
      '• Bài học / Chương sách: ' + lessonTitle,
      '• Đường dẫn: ' + window.location.href,
      selectedText ? '• Đoạn văn / Câu hỏi học viên đang bôi đen: "' + selectedText + '"' : '',
      '',
      '=== YÊU CẦU HỖ TRỢ HỌC TẬP ===',
      modeTask,
      '',
      '=== NỘI DUNG BÀI HỌC ĐANG MỞ TRÊN MÀN HÌNH ===',
      rawText
    ].filter(Boolean).join('\n');
  }

  function showToast(msg) {
    var old = document.querySelector('.bslam-gemini-toast');
    if (old) old.remove();
    var toast = document.createElement('div');
    toast.className = 'bslam-gemini-toast';
    toast.innerHTML = msg;
    document.body.appendChild(toast);
    setTimeout(function () { toast.remove(); }, 5500);
  }

  function copyFallback(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    ta.remove();
  }

  var IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  var IS_MOBILE = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  // Chrome máy tính chính hãng (không tính Edge, Cốc Cốc, Opera, Brave...) mới có "Gemini trong Chrome"
  function isDesktopChrome() {
    if (IS_MOBILE) return false;
    var brands = (navigator.userAgentData && navigator.userAgentData.brands) || [];
    if (brands.length) return brands.some(function (b) { return b.brand === 'Google Chrome'; });
    return /Chrome\//.test(navigator.userAgent) && !/Edg\/|OPR\/|CocCoc|YaBrowser|Brave/.test(navigator.userAgent);
  }

  // Mở trang Gemini thành cửa sổ hẹp đặt cạnh phải màn hình (máy tính) hoặc tab mới (điện thoại)
  function openGeminiBeside() {
    var url = 'https://gemini.google.com/app';
    if (IS_MOBILE) { window.open(url, '_blank', 'noopener'); return; }
    var sw = window.screen.availWidth || 1440, sh = window.screen.availHeight || 900;
    var w = Math.max(420, Math.min(560, Math.round(sw * 0.36)));
    var left = (window.screen.availLeft || 0) + sw - w;
    var win = window.open(url, 'bslamGemini', 'popup=yes,width=' + w + ',height=' + sh + ',left=' + left + ',top=0');
    if (!win) window.open(url, '_blank', 'noopener');
  }

  function closeGuide() {
    var g = document.querySelector('.bslam-gemini-guide');
    if (g) g.remove();
  }

  function showChromeGuide() {
    closeGuide();
    var key = IS_MAC ? 'Ctrl + G' : 'Alt + G';
    var paste = IS_MAC ? '⌘ + V' : 'Ctrl + V';
    var g = document.createElement('div');
    g.className = 'bslam-gemini-guide';
    g.innerHTML =
      '<button type="button" class="bslam-gemini-guide-x" aria-label="Đóng">×</button>' +
      '<div class="bslam-gemini-guide-h">✅ Đã chép câu hỏi + nội dung bài học</div>' +
      '<ol>' +
      '<li>Mở <b>Gemini trong Chrome</b>: bấm <kbd>' + key + '</kbd> hoặc biểu tượng <b>Gemini ✦</b> ở góc trên bên phải Chrome. Bảng Gemini mở <b>song song bên phải</b> trang này.</li>' +
      '<li>Bấm vào ô chat, nhấn <kbd>' + paste + '</kbd> rồi <kbd>Enter</kbd>.</li>' +
      '<li>Vừa đọc sách vừa hỏi tiếp. Gemini trong Chrome còn tự xem được trang đang mở.</li>' +
      '</ol>' +
      '<div class="bslam-gemini-guide-note">Chưa thấy biểu tượng Gemini? Chrome cần cập nhật bản mới và đăng nhập tài khoản Google; bật ở <code>chrome://settings/ai</code>. Tính năng này có thể chưa có ở một số tài khoản hoặc khu vực.</div>' +
      '<button type="button" class="bslam-gemini-guide-alt">Không có Gemini trong Chrome? Mở Gemini ở cửa sổ bên cạnh ↗</button>';
    document.body.appendChild(g);
    g.querySelector('.bslam-gemini-guide-x').addEventListener('click', closeGuide);
    g.querySelector('.bslam-gemini-guide-alt').addEventListener('click', function () {
      openGeminiBeside();
      closeGuide();
    });
    setTimeout(function () { if (g.isConnected) g.classList.add('bslam-gemini-guide-dim'); }, 30000);
  }

  function copyText(text, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { copyFallback(text); done(); });
    } else {
      copyFallback(text);
      done();
    }
  }

  function launchGeminiWithLesson(mode) {
    var promptText = buildLessonPrompt(mode.task);
    if (isDesktopChrome()) {
      // Trang web không tự mở được bảng Gemini của Chrome: chép sẵn rồi hướng dẫn bấm Alt+G
      copyText(promptText, showChromeGuide);
      return;
    }
    copyText(promptText, function () {
      showToast('✅ <b>Đã chép nội dung bài học!</b><br/>Trong cửa sổ Gemini, bấm <b>' + (IS_MOBILE ? 'giữ ô chat → Dán' : 'Ctrl + V') + '</b> rồi gửi.');
    });
    openGeminiBeside();
  }

  var wrap = null;

  function buildWidget() {
    var w = document.createElement('span');
    w.className = 'bslam-gemini-wrap';

    var btn = document.createElement('button');
    btn.id = 'bslam-gemini-btn';
    btn.type = 'button';
    btn.className = 'bslam-gemini-btn';
    btn.innerHTML = '<span>✨ Mời Gemini học cùng ▾</span>';

    var menu = document.createElement('div');
    menu.className = 'bslam-gemini-menu';

    MODES.forEach(function (m) {
      var item = document.createElement('button');
      item.type = 'button';
      item.className = 'bslam-gemini-item';
      item.innerHTML = '<strong>' + m.title + '</strong><span>' + m.desc + '</span>';
      item.addEventListener('click', function (e) {
        e.stopPropagation();
        e.preventDefault();
        menu.classList.remove('open');
        launchGeminiWithLesson(m);
      });
      menu.appendChild(item);
    });

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      e.preventDefault();
      menu.classList.toggle('open');
      if (menu.classList.contains('open')) {
        // Mở menu về phía còn chỗ trống để không tràn ra ngoài màn hình
        var r = btn.getBoundingClientRect();
        var mw = menu.offsetWidth || 300;
        if (r.left + mw <= window.innerWidth - 8) { menu.style.left = '0'; menu.style.right = 'auto'; }
        else { menu.style.left = 'auto'; menu.style.right = '0'; }
      }
    });
    document.addEventListener('click', function () { menu.classList.remove('open'); });

    w.appendChild(btn);
    w.appendChild(menu);
    return w;
  }

  // App Tự học (/apps/...): gắn cạnh tiêu đề bài học. Trang blog: chỉ gắn ở trang bài viết / trang xem bài học.
  var isStudyApp = location.pathname.indexOf('/apps/') === 0;

  function visible(el) {
    return !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
  }

  // Trả về [phần tử, cách gắn]. App Tự học: luôn đặt ở thanh trên cùng của sách (không đổi khi chuyển chương/tab).
  function findTarget() {
    if (!isStudyApp) {
      // Trang bài viết, hoặc trang xem sách (đầu trang, cạnh tên sách). Trang danh sách mục Tự học: không hiện.
      var h = bookFrame
        ? document.querySelector('.wrapper-page h1')
        : document.querySelector('#content-wrapper-box h1#default-header');
      return h ? [h, 'append'] : null;
    }
    var act = document.querySelector('header .top-actions, .topbar .top-actions');
    if (visible(act)) return [act, 'prepend'];
    var hh = document.querySelector('header h1');
    if (visible(hh)) return [hh, 'append'];
    var hdr = document.querySelector('header#topbar, header.topbar, body > header, header');
    if (visible(hdr)) return [hdr, 'bar'];
    var hs = document.querySelectorAll('main h1, article h1, main h2, h1, h2');
    for (var i = 0; i < hs.length; i++) if (visible(hs[i])) return [hs[i], 'append'];
    return null;
  }

  function mountButton(allowFallback) {
    if (wrap && wrap.isConnected) return true;
    if (!wrap) wrap = buildWidget();
    var t = findTarget();
    wrap.classList.remove('bslam-fixed', 'bslam-inbar', 'bslam-inactions');
    if (t) {
      if (t[1] === 'prepend') {
        wrap.classList.add('bslam-inactions');
        t[0].insertBefore(wrap, t[0].firstChild);
      } else {
        if (t[1] === 'bar') wrap.classList.add('bslam-inbar');
        t[0].appendChild(wrap);
      }
      wrap.dataset.mounted = '1';
      return true;
    }
    if (allowFallback) {
      // Không có chỗ phù hợp: nút nổi góc dưới bên trái (bên phải đã có hộp ủng hộ & nút lên đầu trang)
      wrap.classList.add('bslam-fixed');
      document.body.appendChild(wrap);
      wrap.dataset.mounted = '1';
      return true;
    }
    return false;
  }

  function start() {
    var tries = 0;
    // App Tự học vẽ nội dung bằng JavaScript: chờ tiêu đề xuất hiện tối đa ~3 giây
    var timer = setInterval(function () {
      tries++;
      if (mountButton(isStudyApp && tries >= 10) || tries >= 10) clearInterval(timer);
    }, 300);
    if (mountButton(false)) clearInterval(timer);
    // Nếu app vẽ lại tiêu đề làm mất nút, gắn lại
    setInterval(function () { if (wrap && wrap.dataset.mounted && !wrap.isConnected) mountButton(isStudyApp); }, 2000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
