(function () {
  "use strict";

  // Mốc chuyển giao: 12:00 trưa ngày 25/12/2026 (giờ Việt Nam UTC+7)
  var SWITCH_UTC = Date.UTC(2026, 11, 25, 5, 0, 0);
  var COUPLET_DISMISS_KEY = "tet_couplets_hidden_v1";

  var previewTheme = "";
  try {
    previewTheme = (new URLSearchParams(window.location.search).get("previewTheme") || "").toLowerCase();
  } catch (e) {}

  var activeNodes = [];
  var switchTimer = 0;

  function resolveTheme() {
    if (previewTheme === "xmas" || previewTheme === "tet") return previewTheme;
    return Date.now() < SWITCH_UTC ? "xmas" : "tet";
  }

  function addNode(parent, el) {
    if (!parent || !el) return null;
    parent.appendChild(el);
    activeNodes.push(el);
    return el;
  }

  function prependNode(parent, el) {
    if (!parent || !el) return null;
    parent.insertBefore(el, parent.firstChild);
    activeNodes.push(el);
    return el;
  }

  function clearTheme() {
    document.body.classList.remove("theme-xmas", "theme-tet", "tet-couplets-hidden");
    for (var i = 0; i < activeNodes.length; i++) {
      var n = activeNodes[i];
      if (n && n.parentNode) n.parentNode.removeChild(n);
    }
    activeNodes = [];
  }

  function makeEl(tag, className, html) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (html) el.innerHTML = html;
    return el;
  }

  function snowmanSvg() {
    return (
      '<svg viewBox="0 0 140 155" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Người tuyết Giáng sinh">' +
      '  <ellipse cx="70" cy="146" rx="44" ry="7" fill="rgba(255,255,255,0.68)"/>' +
      '  <g stroke="#6b4226" stroke-width="4" stroke-linecap="round">' +
      '    <path d="M34 94 L12 74 M18 80 L10 86 M18 80 L21 67"/>' +
      '    <path d="M106 94 L128 74 M122 80 L130 86 M122 80 L119 67"/>' +
      '  </g>' +
      '  <circle cx="70" cy="112" r="34" fill="#f8fafc" stroke="#cbd5e1" stroke-width="2"/>' +
      '  <circle cx="70" cy="68" r="24" fill="#ffffff" stroke="#cbd5e1" stroke-width="2"/>' +
      '  <circle cx="70" cy="103" r="3.4" fill="#1e293b"/>' +
      '  <circle cx="70" cy="115" r="3.4" fill="#1e293b"/>' +
      '  <circle cx="70" cy="127" r="3.4" fill="#1e293b"/>' +
      '  <path d="M47 84 Q70 94 93 84 L96 92 Q70 103 44 92 Z" fill="#dc2626" stroke="#991b1b" stroke-width="1.5"/>' +
      '  <path d="M55 88 L52 96 M67 91 L66 99 M79 90 L80 98 M89 87 L91 94" stroke="#fef08a" stroke-width="2" stroke-linecap="round" opacity="0.85"/>' +
      '  <path d="M84 88 Q98 98 100 120 L86 123 Q84 103 77 93 Z" fill="#dc2626" stroke="#991b1b" stroke-width="1.5"/>' +
      '  <line x1="86" y1="115" x2="99" y2="112" stroke="#fef08a" stroke-width="2"/>' +
      '  <path d="M88 122 L87 130 M93 121 L93 129 M98 120 L99 128" stroke="#dc2626" stroke-width="2.2" stroke-linecap="round"/>' +
      '  <circle cx="62" cy="62" r="2.8" fill="#0f172a"/>' +
      '  <circle cx="78" cy="62" r="2.8" fill="#0f172a"/>' +
      '  <circle cx="56" cy="69" r="3.4" fill="#fca5a5" opacity="0.72"/>' +
      '  <circle cx="84" cy="69" r="3.4" fill="#fca5a5" opacity="0.72"/>' +
      '  <polygon points="70,66 91,71 70,74" fill="#f97316" stroke="#c2410c" stroke-width="1"/>' +
      '  <path d="M60 77 Q70 84 80 77" fill="none" stroke="#1e293b" stroke-width="2" stroke-linecap="round" stroke-dasharray="1 4"/>' +
      '  <path d="M48 49 C50 28 74 14 104 26 L90 49 Z" fill="#dc2626" stroke="#991b1b" stroke-width="1.5"/>' +
      '  <rect x="44" y="45" width="52" height="10" rx="5" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>' +
      '  <circle cx="106" cy="27" r="7" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>' +
      '</svg>'
    );
  }

  function banhChungTetSvg() {
    return (
      '<svg viewBox="0 0 190 96" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Bánh chưng và bánh tét ngày Tết">' +
      '  <ellipse cx="95" cy="86" rx="84" ry="8" fill="rgba(120,53,15,0.32)"/>' +
      '  <g transform="translate(8,14)">' +
      '    <rect x="4" y="6" width="66" height="60" rx="6" fill="#15803d" stroke="#14532d" stroke-width="2"/>' +
      '    <polygon points="4,12 16,2 78,2 70,6 4,6" fill="#22c55e" stroke="#14532d" stroke-width="1.5"/>' +
      '    <polygon points="70,6 78,2 78,56 70,66" fill="#166534" stroke="#14532d" stroke-width="1.5"/>' +
      '    <rect x="20" y="6" width="4" height="60" fill="#fde68a" opacity="0.92"/>' +
      '    <rect x="48" y="6" width="4" height="60" fill="#fde68a" opacity="0.92"/>' +
      '    <rect x="4" y="23" width="66" height="4" fill="#fde68a" opacity="0.92"/>' +
      '    <rect x="4" y="45" width="66" height="4" fill="#fde68a" opacity="0.92"/>' +
      '    <path d="M20,6 L28,2 M48,6 L56,2 M70,23 L78,19 M70,45 L78,41" stroke="#fde68a" stroke-width="2.5"/>' +
      '    <text x="37" y="40" text-anchor="middle" font-size="9" font-weight="700" fill="#fef08a" opacity="0.95">TẾT</text>' +
      '  </g>' +
      '  <g transform="translate(94,26)">' +
      '    <rect x="8" y="10" width="70" height="36" rx="10" fill="#15803d" stroke="#14532d" stroke-width="2"/>' +
      '    <rect x="22" y="10" width="3.5" height="36" fill="#fde68a"/>' +
      '    <rect x="41" y="10" width="3.5" height="36" fill="#fde68a"/>' +
      '    <rect x="60" y="10" width="3.5" height="36" fill="#fde68a"/>' +
      '    <ellipse cx="10" cy="28" rx="9" ry="18" fill="#166534" stroke="#14532d" stroke-width="1.8"/>' +
      '    <circle cx="72" cy="36" r="19" fill="#15803d" stroke="#14532d" stroke-width="1.8"/>' +
      '    <circle cx="72" cy="36" r="15.5" fill="#ecfccb"/>' +
      '    <circle cx="72" cy="36" r="8.5" fill="#facc15"/>' +
      '    <rect x="67" y="33" width="10" height="6" rx="2" fill="#9a3412"/>' +
      '  </g>' +
      '  <g transform="translate(158,10)">' +
      '    <circle cx="0" cy="-7" r="4.5" fill="#facc15"/>' +
      '    <circle cx="6.5" cy="-2" r="4.5" fill="#facc15"/>' +
      '    <circle cx="4" cy="5.5" r="4.5" fill="#facc15"/>' +
      '    <circle cx="-4" cy="5.5" r="4.5" fill="#facc15"/>' +
      '    <circle cx="-6.5" cy="-2" r="4.5" fill="#facc15"/>' +
      '    <circle cx="0" cy="0" r="2.8" fill="#dc2626"/>' +
      '  </g>' +
      '</svg>'
    );
  }

  function blossomCornerSvg() {
    return (
      '<svg viewBox="0 0 140 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '  <path d="M-4,12 Q34,18 68,40 T124,26" fill="none" stroke="#5c2d16" stroke-width="3.5" stroke-linecap="round"/>' +
      '  <path d="M38,23 Q52,8 72,6" fill="none" stroke="#5c2d16" stroke-width="2.2" stroke-linecap="round"/>' +
      '  <g transform="translate(26,18)"><circle cx="0" cy="-6" r="4.5" fill="#facc15"/><circle cx="6" cy="-2" r="4.5" fill="#facc15"/><circle cx="3.5" cy="5" r="4.5" fill="#facc15"/><circle cx="-3.5" cy="5" r="4.5" fill="#facc15"/><circle cx="-6" cy="-2" r="4.5" fill="#facc15"/><circle cx="0" cy="0" r="2.5" fill="#dc2626"/></g>' +
      '  <g transform="translate(70,10)"><circle cx="0" cy="-5" r="3.8" fill="#f9a8d4"/><circle cx="5" cy="-1.5" r="3.8" fill="#f9a8d4"/><circle cx="3" cy="4.2" r="3.8" fill="#f9a8d4"/><circle cx="-3" cy="4.2" r="3.8" fill="#f9a8d4"/><circle cx="-5" cy="-1.5" r="3.8" fill="#f9a8d4"/><circle cx="0" cy="0" r="2" fill="#be123c"/></g>' +
      '  <g transform="translate(64,38)"><circle cx="0" cy="-6" r="4.5" fill="#facc15"/><circle cx="6" cy="-2" r="4.5" fill="#facc15"/><circle cx="3.5" cy="5" r="4.5" fill="#facc15"/><circle cx="-3.5" cy="5" r="4.5" fill="#facc15"/><circle cx="-6" cy="-2" r="4.5" fill="#facc15"/><circle cx="0" cy="0" r="2.5" fill="#dc2626"/></g>' +
      '  <g transform="translate(106,30)"><circle cx="0" cy="-5" r="4" fill="#f9a8d4"/><circle cx="5" cy="-1.5" r="4" fill="#f9a8d4"/><circle cx="3" cy="4.2" r="4" fill="#f9a8d4"/><circle cx="-3" cy="4.2" r="4" fill="#f9a8d4"/><circle cx="-5" cy="-1.5" r="4" fill="#f9a8d4"/><circle cx="0" cy="0" r="2" fill="#be123c"/></g>' +
      '</svg>'
    );
  }

  function buildCouplet(sideClass, words, fullText) {
    var html =
      '<div class="tet-couplet-rod"></div>' +
      '<div class="tet-couplet-body" aria-label="' + fullText + '">' +
      '  <button type="button" class="tet-couplet-close" title="Ẩn câu đối" aria-label="Ẩn câu đối">&times;</button>' +
      '  <span class="tet-couplet-diamond"></span>' +
      words.map(function (w) { return '<span class="tet-couplet-word">' + w + '</span>'; }).join('') +
      '  <span class="tet-couplet-diamond"></span>' +
      '</div>' +
      '<div class="tet-couplet-rod"></div>' +
      '<div class="tet-couplet-tassel"></div>';

    var wrap = makeEl("aside", "tet-couplet " + sideClass, html);
    var closeBtn = wrap.querySelector(".tet-couplet-close");
    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        document.body.classList.add("tet-couplets-hidden");
        try { sessionStorage.setItem(COUPLET_DISMISS_KEY, "1"); } catch (e) {}
      });
    }
    return wrap;
  }

  function miniBanhSvg(type) {
    if (type === "chung") {
      return (
        '<svg viewBox="0 0 46 42" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
        '  <rect x="4" y="4" width="38" height="34" rx="4" fill="#15803d" stroke="#fde047" stroke-width="1.8"/>' +
        '  <rect x="14" y="4" width="2.5" height="34" fill="#fde68a"/>' +
        '  <rect x="30" y="4" width="2.5" height="34" fill="#fde68a"/>' +
        '  <rect x="4" y="14" width="38" height="2.5" fill="#fde68a"/>' +
        '  <rect x="4" y="26" width="38" height="2.5" fill="#fde68a"/>' +
        '</svg>'
      );
    }
    return (
      '<svg viewBox="0 0 48 42" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '  <rect x="3" y="10" width="34" height="22" rx="6" fill="#15803d" stroke="#fde047" stroke-width="1.6"/>' +
      '  <rect x="12" y="10" width="2.5" height="22" fill="#fde68a"/>' +
      '  <rect x="23" y="10" width="2.5" height="22" fill="#fde68a"/>' +
      '  <circle cx="34" cy="21" r="11" fill="#ecfccb" stroke="#15803d" stroke-width="2.5"/>' +
      '  <circle cx="34" cy="21" r="5.5" fill="#facc15"/>' +
      '  <rect x="31" y="19" width="6" height="4" rx="1" fill="#9a3412"/>' +
      '</svg>'
    );
  }

  function applyTheme(theme) {
    clearTheme();
    var banner = document.querySelector(".banner-top");
    var portalMain = document.querySelector(".portal-main");

    if (theme === "xmas") {
      document.body.classList.add("theme-xmas");
      if (banner) {
        addNode(banner, makeEl("div", "xmas-snowman-widget", snowmanSvg()));
        addNode(banner, makeEl("div", "xmas-ribbon-bow", "<span>Giáng sinh</span>"));
      }
      return;
    }

    // Tet Holiday in Vietnam
    document.body.classList.add("theme-tet");
    try {
      if (sessionStorage.getItem(COUPLET_DISMISS_KEY) === "1") {
        document.body.classList.add("tet-couplets-hidden");
      }
    } catch (e) {}

    if (banner) {
      addNode(banner, makeEl("div", "tet-blossom-corner", blossomCornerSvg()));
      addNode(banner, makeEl("div", "tet-banner-decor", banhChungTetSvg()));
      addNode(banner, makeEl("div", "tet-ribbon-badge", "Chúc Mừng Năm Mới · Tết Việt"));
    }

    addNode(
      document.body,
      buildCouplet(
        "tet-couplet-left",
        ["Tết", "đến,", "xuân", "về", "năm", "mới", "sang"],
        "Tết đến, xuân về năm mới sang"
      )
    );
    addNode(
      document.body,
      buildCouplet(
        "tet-couplet-right",
        ["Bình", "an,", "vạn", "sự", "chúc", "an", "khang"],
        "Bình an, vạn sự chúc an khang"
      )
    );

    if (portalMain) {
      var strip = makeEl(
        "div",
        "tet-mobile-strip",
        miniBanhSvg("chung") +
          '<div class="tet-mobile-strip-text">' +
          '  <span>Tết đến, xuân về năm mới sang</span>' +
          '  <span>Bình an, vạn sự chúc an khang</span>' +
          '</div>' +
          miniBanhSvg("tet")
      );
      prependNode(portalMain, strip);
    }
  }

  function init() {
    var theme = resolveTheme();
    applyTheme(theme);

    if (theme === "xmas" && previewTheme !== "xmas") {
      var msLeft = SWITCH_UTC - Date.now();
      if (msLeft > 0 && msLeft <= 172800000) {
        switchTimer = setTimeout(function () {
          applyTheme("tet");
        }, msLeft);
      }
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
