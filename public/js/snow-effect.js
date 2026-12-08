(function () {
  "use strict";

  // Trong iframe thì bỏ qua: trang cha đã có tuyết phủ lên toàn khung
  try { if (window.self !== window.top) return; } catch (e) { return; }
  if (document.getElementById("snowEffectCanvas")) return;

  var KEY = "snow_effect_on_v1";
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var enabled;
  try {
    var saved = localStorage.getItem(KEY);
    enabled = saved === null ? !reduce : saved === "1";
  } catch (e) { enabled = !reduce; }

  function init() {
    if (!document.body) return;

    var canvas = document.createElement("canvas");
    canvas.id = "snowEffectCanvas";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:80;";
    document.body.appendChild(canvas);
    var ctx = canvas.getContext("2d");

    var btn = document.createElement("button");
    btn.type = "button";
    btn.id = "snowToggleBtn";
    btn.style.cssText = "position:fixed;right:18px;bottom:64px;width:38px;height:38px;border-radius:50%;border:none;background:#1d4ed8;color:#fff;font-size:18px;cursor:pointer;z-index:89;box-shadow:0 2px 6px rgba(0,0,0,.25);display:flex;align-items:center;justify-content:center;padding:0;";
    document.body.appendChild(btn);

    var w = 0, h = 0, dpr = 1, flakes = [], raf = 0, wind = 0, t = 0;

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var target = Math.max(40, Math.min(140, Math.round(w / 12)));
      while (flakes.length < target) flakes.push(make(true));
      if (flakes.length > target) flakes.length = target;
    }

    function make(randomY) {
      var depth = Math.random();
      return {
        x: Math.random() * w,
        y: randomY ? Math.random() * h : -10,
        r: 1 + depth * 3.2,
        vy: 0.5 + depth * 1.4,
        ph: Math.random() * Math.PI * 2,
        sw: 0.3 + Math.random() * 0.8,
        a: 0.55 + depth * 0.45
      };
    }

    function frame() {
      t += 0.01;
      wind = Math.sin(t * 0.7) * 0.5;
      ctx.clearRect(0, 0, w, h);
      for (var i = 0; i < flakes.length; i++) {
        var f = flakes[i];
        f.y += f.vy;
        f.x += Math.sin(f.ph + t * 2) * f.sw + wind * f.r * 0.25;
        if (f.y > h + 10 || f.x < -20 || f.x > w + 20) {
          flakes[i] = make(false);
          flakes[i].x = Math.random() * w;
          continue;
        }
        ctx.beginPath();
        ctx.fillStyle = "rgba(255,255,255," + f.a + ")";
        ctx.shadowColor = "rgba(100,140,200,0.55)";
        ctx.shadowBlur = 3;
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(frame);
    }

    function apply() {
      btn.textContent = "❄";
      btn.title = enabled ? "Tắt tuyết rơi" : "Bật tuyết rơi";
      btn.style.opacity = enabled ? "1" : "0.55";
      canvas.style.display = enabled ? "block" : "none";
      cancelAnimationFrame(raf);
      if (enabled) { resize(); raf = requestAnimationFrame(frame); }
    }

    btn.onclick = function () {
      enabled = !enabled;
      try { localStorage.setItem(KEY, enabled ? "1" : "0"); } catch (e) {}
      apply();
    };
    window.addEventListener("resize", function () { if (enabled) resize(); });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) cancelAnimationFrame(raf);
      else if (enabled) raf = requestAnimationFrame(frame);
    });

    apply();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
