(function () {
  "use strict";

  // Trong iframe thì bỏ qua: trang cha đã có tuyết phủ lên toàn khung
  try { if (window.self !== window.top) return; } catch (e) { return; }
  if (document.getElementById("snowEffectCanvas")) return;

  // Tắt tự động vào 12:00 trưa 25/12/2026 (giờ Việt Nam UTC+7)
  var SNOW_END_UTC = Date.UTC(2026, 11, 25, 5, 0, 0);
  var previewTheme = "";
  try {
    previewTheme = new URLSearchParams(window.location.search).get("previewTheme") || "";
  } catch (e) {}

  if (previewTheme === "tet") return;
  if (previewTheme !== "xmas" && Date.now() >= SNOW_END_UTC) return;

  var KEY = "snow_effect_on_v1";
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var enabled;
  try {
    var saved = localStorage.getItem(KEY);
    enabled = saved === null ? !reduce : saved === "1";
  } catch (e) { enabled = !reduce; }

  // Tạo sẵn 1 sprite bông tuyết 24x24 để tránh shadowBlur nặng GPU mỗi khung hình
  function createFlakeSprite() {
    var s = document.createElement("canvas");
    s.width = 24;
    s.height = 24;
    var sctx = s.getContext("2d");
    var grad = sctx.createRadialGradient(12, 12, 1, 12, 12, 11);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.45, "rgba(245,250,255,0.92)");
    grad.addColorStop(0.75, "rgba(200,220,245,0.38)");
    grad.addColorStop(1, "rgba(200,220,245,0)");
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 24, 24);
    return s;
  }

  function init() {
    if (!document.body) return;
    if (previewTheme !== "xmas" && Date.now() >= SNOW_END_UTC) return;

    var canvas = document.createElement("canvas");
    canvas.id = "snowEffectCanvas";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:80;";
    document.body.appendChild(canvas);
    var ctx = canvas.getContext("2d");
    var sprite = createFlakeSprite();

    var btn = document.createElement("button");
    btn.type = "button";
    btn.id = "snowToggleBtn";
    btn.style.cssText = "position:fixed;right:18px;bottom:64px;width:38px;height:38px;border-radius:50%;border:none;background:#b91c1c;color:#fff;font-size:18px;cursor:pointer;z-index:89;box-shadow:0 2px 6px rgba(0,0,0,.25);display:flex;align-items:center;justify-content:center;padding:0;";
    document.body.appendChild(btn);

    var w = 0, h = 0, dpr = 1, flakes = [], raf = 0, wind = 0, t = 0, stopped = false, endTimer = 0, frameCount = 0;

    function destroySnow() {
      if (stopped) return;
      stopped = true;
      cancelAnimationFrame(raf);
      if (endTimer) clearTimeout(endTimer);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVis);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      if (btn.parentNode) btn.parentNode.removeChild(btn);
    }

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var target = w < 640 ? 28 : Math.max(36, Math.min(80, Math.round(w / 18)));
      while (flakes.length < target) flakes.push(make(true));
      if (flakes.length > target) flakes.length = target;
    }

    function make(randomY) {
      var depth = Math.random();
      return {
        x: Math.random() * w,
        y: randomY ? Math.random() * h : -12,
        r: 2.2 + depth * 4.4,
        vy: 0.45 + depth * 1.25,
        ph: Math.random() * Math.PI * 2,
        sw: 0.25 + Math.random() * 0.65,
        a: 0.55 + depth * 0.42
      };
    }

    function frame() {
      if (stopped) return;
      frameCount += 1;
      if (previewTheme !== "xmas" && (frameCount % 120 === 0) && Date.now() >= SNOW_END_UTC) {
        destroySnow();
        return;
      }
      t += 0.01;
      wind = Math.sin(t * 0.7) * 0.45;
      ctx.clearRect(0, 0, w, h);
      for (var i = 0; i < flakes.length; i++) {
        var f = flakes[i];
        f.y += f.vy;
        f.x += Math.sin(f.ph + t * 2) * f.sw + wind * f.r * 0.14;
        if (f.y > h + 14 || f.x < -20 || f.x > w + 20) {
          flakes[i] = make(false);
          flakes[i].x = Math.random() * w;
          continue;
        }
        var size = f.r * 2.4;
        ctx.globalAlpha = f.a;
        ctx.drawImage(sprite, f.x - size * 0.5, f.y - size * 0.5, size, size);
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    }

    function apply() {
      if (stopped) return;
      btn.textContent = "❄";
      btn.title = enabled ? "Tắt tuyết rơi" : "Bật tuyết rơi";
      btn.style.opacity = enabled ? "1" : "0.55";
      canvas.style.display = enabled ? "block" : "none";
      cancelAnimationFrame(raf);
      if (enabled) {
        resize();
        raf = requestAnimationFrame(frame);
      }
    }

    function onResize() {
      if (enabled && !stopped) resize();
    }

    function onVis() {
      if (stopped) return;
      if (document.hidden) cancelAnimationFrame(raf);
      else if (enabled) raf = requestAnimationFrame(frame);
    }

    btn.onclick = function () {
      enabled = !enabled;
      try { localStorage.setItem(KEY, enabled ? "1" : "0"); } catch (e) {}
      apply();
    };
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVis);

    if (previewTheme !== "xmas") {
      var msLeft = SNOW_END_UTC - Date.now();
      if (msLeft > 0 && msLeft <= 172800000) {
        endTimer = setTimeout(destroySnow, msLeft);
      }
    }

    apply();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
