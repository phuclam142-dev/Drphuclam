(function () {
  "use strict";

  try {
    if (window.self !== window.top && window.top.document && window.top.document.getElementById("focusMusicHost")) {
      return;
    }
  } catch (e) {}

  if (document.getElementById("focusMusicHost")) return;

  var PREFS_KEY = "focus_music_prefs_v1";
  var TIMER_OPTIONS = [0, 25, 50, 90];
  var SYNTH_TRACKS = [
    { title: "🌧 Tiếng mưa nhẹ tập trung (Offline)", type: "synth", mode: "rain", file: "__synth_rain__" },
    { title: "🌊 Sóng Brown Noise chống xao nhãng", type: "synth", mode: "brown", file: "__synth_brown__" }
  ];

  function loadPrefs() {
    try {
      var raw = localStorage.getItem(PREFS_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function savePrefs(p) {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(p));
    } catch (e) {}
  }

  var prefs = Object.assign({
    volume: 0.45,
    muted: false,
    loopMode: "all", // "all" | "one"
    collapsed: false,
    lastFile: ""
  }, loadPrefs());

  var tracks = [];
  var currentIdx = 0;
  var isPlaying = false;
  var timerMinutesIdx = 0;
  var timerRemainingSec = 0;
  var timerInterval = null;
  var seeking = false;

  var audio = new Audio();
  audio.preload = "metadata";
  audio.volume = prefs.muted ? 0 : Math.min(1, Math.max(0, Number(prefs.volume) || 0.45));

  // Web Audio API offline ambient synthesizer (rain / brown noise)
  var actx = null;
  var synthGain = null;
  var synthNodes = [];

  function stopSynth() {
    synthNodes.forEach(function (n) {
      try { if (n.stop) n.stop(); } catch (e) {}
      try { if (n.disconnect) n.disconnect(); } catch (e) {}
    });
    synthNodes = [];
    if (synthGain) {
      try { synthGain.disconnect(); } catch (e) {}
      synthGain = null;
    }
  }

  function startSynth(mode) {
    stopSynth();
    var AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    if (!actx) actx = new AudioCtx();
    if (actx.state === "suspended") {
      actx.resume().catch(function () {});
    }

    var sr = actx.sampleRate || 44100;
    var bufLen = sr * 4;
    var buffer = actx.createBuffer(1, bufLen, sr);
    var data = buffer.getChannelData(0);

    if (mode === "brown") {
      var lastOut = 0.0;
      for (var i = 0; i < bufLen; i++) {
        var white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.02 * white) / 1.02;
        lastOut = data[i];
        data[i] *= 2.8;
      }
    } else {
      // Soft rain: pink-ish noise with subtle droplet modulation
      var b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (var j = 0; j < bufLen; j++) {
        var w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        var pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.055;
        b6 = w * 0.115926;
        data[j] = pink;
      }
    }

    var src = actx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    var filter = actx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = mode === "brown" ? 360 : 1450;

    synthGain = actx.createGain();
    var targetVol = prefs.muted ? 0 : (Number(prefs.volume) || 0.45) * 0.55;
    synthGain.gain.value = targetVol;

    src.connect(filter);
    filter.connect(synthGain);
    synthGain.connect(actx.destination);
    src.start(0);
    synthNodes = [src, filter];
    return true;
  }

  function updateSynthVolume() {
    if (!synthGain || !tracks[currentIdx] || tracks[currentIdx].type !== "synth") return;
    synthGain.gain.value = prefs.muted ? 0 : (Number(prefs.volume) || 0.45) * 0.55;
  }

  function fmtTime(sec) {
    if (!isFinite(sec) || sec < 0) return "00:00";
    var s = Math.floor(sec);
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var r = s % 60;
    var mm = m < 10 ? "0" + m : "" + m;
    var rr = r < 10 ? "0" + r : "" + r;
    return h > 0 ? (h + ":" + mm + ":" + rr) : (mm + ":" + rr);
  }

  function inferBasePath() {
    if (window.FOCUS_MUSIC_BASE) return window.FOCUS_MUSIC_BASE;
    return "../music/";
  }

  function initPlayer() {
    if (!document.body || document.getElementById("focusMusicHost")) return;

    var host = document.createElement("div");
    host.id = "focusMusicHost";
    var shadow = host.attachShadow({ mode: "open" });

    var css = [
      ":host { all: initial; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }",
      "@media print { :host { display: none !important; } }",
      ".fm-wrap { position: fixed; bottom: 8px; left: 14px; right: 64px; max-width: 960px; margin: 0 auto; z-index: 88; pointer-events: none; }",
      ".fm-bar { pointer-events: auto; display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 12px; background: rgba(255,255,255,0.96); color: #0f172a; border: 1px solid #cbd5e1; box-shadow: 0 6px 22px rgba(15, 41, 66, 0.14); backdrop-filter: blur(8px); font-size: 13px; min-height: 44px; flex-wrap: nowrap; }",
      ":host(.dark) .fm-bar { background: rgba(19, 28, 49, 0.96); color: #e2e8f0; border-color: #334155; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.45); }",
      ".fm-pill { pointer-events: auto; display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; background: #0f2942; color: #fff; border: 1px solid rgba(255,255,255,0.2); box-shadow: 0 4px 14px rgba(15,41,66,0.25); cursor: pointer; font-size: 12.5px; font-weight: 600; }",
      ":host(.dark) .fm-pill { background: #0d7377; }",
      ".fm-hidden { display: none !important; }",
      ":host(.dock) .fm-wrap { position: static; left: auto; right: auto; max-width: none; margin: 0; pointer-events: auto; }",
      ".fm-btn { appearance: none; border: 1px solid #cbd5e1; background: #f8fafc; color: #0f172a; border-radius: 8px; height: 30px; min-width: 30px; padding: 0 7px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; font-size: 12.5px; font-weight: 600; flex: 0 0 auto; transition: border-color .15s, background .15s; }",
      ".fm-btn:hover { border-color: #0d7377; color: #0d7377; }",
      ".fm-btn.pri { background: #0d7377; color: #fff; border-color: #0d7377; width: 32px; padding: 0; }",
      ".fm-btn.pri:hover { background: #09585b; color: #fff; }",
      ".fm-btn.on { background: #e6f4f4; color: #0d7377; border-color: #0d7377; }",
      ":host(.dark) .fm-btn { background: #1e293b; color: #e2e8f0; border-color: #334155; }",
      ":host(.dark) .fm-btn:hover { border-color: #14b8a6; color: #14b8a6; }",
      ":host(.dark) .fm-btn.pri { background: #14b8a6; color: #0b1120; border-color: #14b8a6; }",
      ":host(.dark) .fm-btn.on { background: rgba(20,184,166,0.18); color: #5eead4; border-color: #14b8a6; }",
      ".fm-eq { display: inline-flex; align-items: flex-end; gap: 2px; height: 14px; width: 14px; flex: 0 0 auto; }",
      ".fm-eq span { display: block; width: 3px; background: #0d7377; border-radius: 2px; height: 4px; }",
      ":host(.dark) .fm-eq span { background: #14b8a6; }",
      ".fm-eq.playing span:nth-child(1) { animation: fmEq .7s infinite alternate; }",
      ".fm-eq.playing span:nth-child(2) { animation: fmEq .5s .2s infinite alternate; }",
      ".fm-eq.playing span:nth-child(3) { animation: fmEq .65s .1s infinite alternate; }",
      "@keyframes fmEq { from { height: 4px; } to { height: 14px; } }",
      ".fm-select { flex: 1 1 170px; min-width: 110px; max-width: 260px; height: 30px; padding: 0 8px; border-radius: 8px; border: 1px solid #cbd5e1; background: #f8fafc; color: #0f172a; font-size: 12.5px; font-weight: 600; outline: none; text-overflow: ellipsis; }",
      ":host(.dark) .fm-select { background: #1e293b; color: #e2e8f0; border-color: #334155; }",
      ".fm-seek-wrap { flex: 1 1 130px; display: flex; align-items: center; gap: 6px; min-width: 100px; }",
      ".fm-range { -webkit-appearance: none; appearance: none; width: 100%; height: 5px; border-radius: 999px; background: #cbd5e1; outline: none; cursor: pointer; }",
      ":host(.dark) .fm-range { background: #334155; }",
      ".fm-range::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 13px; height: 13px; border-radius: 50%; background: #0d7377; cursor: pointer; }",
      ":host(.dark) .fm-range::-webkit-slider-thumb { background: #14b8a6; }",
      ".fm-time { font-variant-numeric: tabular-nums; font-size: 11.5px; color: #475569; white-space: nowrap; flex: 0 0 auto; }",
      ":host(.dark) .fm-time { color: #94a3b8; }",
      ".fm-vol { width: 58px; flex: 0 0 auto; }",
      ".fm-file { display: none; }",
      "@media (max-width: 860px) { .fm-grp { display: none !important; } }",
      "@media (max-width: 780px) { .fm-wrap { right: 58px; left: 8px; bottom: 6px; } .fm-bar { flex-wrap: wrap; gap: 6px; padding: 6px 8px; } .fm-select { max-width: none; flex: 1 1 140px; } .fm-vol-wrap { display: none; } }"
    ].join("\n");

    shadow.innerHTML =
      "<style>" + css + "</style>" +
      '<div class="fm-wrap">' +
      '  <button type="button" class="fm-pill fm-hidden" id="fmPill" title="Mở trình phát nhạc tập trung">🎵 Nhạc tập trung</button>' +
      '  <div class="fm-bar" id="fmBar">' +
      '    <div class="fm-eq" id="fmEq" title="Nhạc tập trung"><span></span><span></span><span></span></div>' +
      '    <button type="button" class="fm-btn" id="fmPrev" title="Bài trước">⏮</button>' +
      '    <button type="button" class="fm-btn pri" id="fmPlay" title="Phát / Tạm dừng">▶</button>' +
      '    <button type="button" class="fm-btn" id="fmNext" title="Bài tiếp theo">⏭</button>' +
      '    <button type="button" class="fm-btn fm-grp" id="fmGPiano" data-g="Calm Piano" title="Nhạc Piano">🎹</button>' +
      '    <button type="button" class="fm-btn fm-grp" id="fmGLofi" data-g="Lofi" title="Nhạc Lofi">☕</button>' +
      '    <button type="button" class="fm-btn fm-grp" id="fmGAdhd" data-g="ADHD" title="Nhạc ADHD Focus (Pomodoro)">🧠</button>' +
      '    <select class="fm-select" id="fmSelect" title="Chọn bài nhạc tập trung"></select>' +
      '    <div class="fm-seek-wrap">' +
      '      <input type="range" class="fm-range" id="fmSeek" min="0" max="100" value="0" title="Tua nhanh" />' +
      '      <span class="fm-time" id="fmTime">00:00 / 00:00</span>' +
      '    </div>' +
      '    <button type="button" class="fm-btn" id="fmLoop" title="Chế độ lặp">🔁</button>' +
      '    <button type="button" class="fm-btn" id="fmTimer" title="Hẹn giờ tắt nhạc (25p / 50p / 90p)">⏱</button>' +
      '    <span class="fm-vol-wrap" style="display:inline-flex;align-items:center;gap:4px;">' +
      '      <button type="button" class="fm-btn" id="fmMute" title="Bật / Tắt tiếng">🔊</button>' +
      '      <input type="range" class="fm-range fm-vol" id="fmVol" min="0" max="1" step="0.02" title="Âm lượng" />' +
      '    </span>' +
      '    <label class="fm-btn" title="Chọn thêm file MP3 từ máy tính" style="margin:0;">📂+MP3<input type="file" class="fm-file" id="fmFile" accept=".mp3,audio/*" multiple /></label>' +
      '    <button type="button" class="fm-btn" id="fmMin" title="Thu gọn thanh nhạc">–</button>' +
      '  </div>' +
      '</div>';

    var dock = document.getElementById("focusMusicDock");
    if (dock) {
      host.classList.add("dock");
      dock.appendChild(host);
    } else {
      document.body.appendChild(host);
    }

    var elPill = shadow.getElementById("fmPill");
    var elBar = shadow.getElementById("fmBar");
    var elEq = shadow.getElementById("fmEq");
    var elPrev = shadow.getElementById("fmPrev");
    var elPlay = shadow.getElementById("fmPlay");
    var elNext = shadow.getElementById("fmNext");
    var elSelect = shadow.getElementById("fmSelect");
    var elSeek = shadow.getElementById("fmSeek");
    var elTime = shadow.getElementById("fmTime");
    var elLoop = shadow.getElementById("fmLoop");
    var elTimer = shadow.getElementById("fmTimer");
    var elMute = shadow.getElementById("fmMute");
    var elVol = shadow.getElementById("fmVol");
    var elFile = shadow.getElementById("fmFile");
    var elMin = shadow.getElementById("fmMin");

    var baseBodyPad = document.body.style.paddingBottom || "";

    function syncDarkMode() {
      var isDark = document.documentElement.classList.contains("dark") ||
        (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches && !document.documentElement.classList.contains("light"));
      host.classList.toggle("dark", !!isDark);
    }
    syncDarkMode();
    if (window.MutationObserver) {
      new MutationObserver(syncDarkMode).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    }
    if (window.matchMedia) {
      var mq = window.matchMedia("(prefers-color-scheme: dark)");
      if (mq.addEventListener) mq.addEventListener("change", syncDarkMode);
    }

    function applyCollapsed() {
      elBar.classList.toggle("fm-hidden", !!prefs.collapsed);
      elPill.classList.toggle("fm-hidden", !prefs.collapsed);
      if (dock) {
        // gắn cố định dưới khung học, không phủ lên nội dung
      } else if (prefs.collapsed) {
        document.body.style.paddingBottom = baseBodyPad;
      } else {
        var curPad = parseInt(window.getComputedStyle(document.body).paddingBottom || "0", 10);
        if (curPad < 72) document.body.style.paddingBottom = "72px";
      }
    }

    function updateLoopBtn() {
      elLoop.textContent = prefs.loopMode === "one" ? "🔂" : "🔁";
      elLoop.title = prefs.loopMode === "one" ? "Đang lặp 1 bài (bấm để chuyển sang phát liên tục)" : "Đang phát liên tục cả thư mục (bấm để lặp 1 bài)";
      elLoop.classList.toggle("on", prefs.loopMode === "one");
    }

    function updateVolUI() {
      elVol.value = prefs.muted ? 0 : prefs.volume;
      elMute.textContent = (prefs.muted || prefs.volume <= 0.01) ? "🔇" : "🔊";
    }

    function updatePlayUI() {
      elPlay.textContent = isPlaying ? "⏸" : "▶";
      elEq.classList.toggle("playing", isPlaying);
      elPill.textContent = isPlaying ? "🎵 Đang phát nhạc..." : "🎵 Nhạc tập trung";
    }

    function updateTimerUI() {
      if (timerRemainingSec > 0) {
        elTimer.textContent = "⏱" + Math.ceil(timerRemainingSec / 60) + "p";
        elTimer.classList.add("on");
      } else {
        elTimer.textContent = "⏱";
        elTimer.classList.remove("on");
      }
    }

    function renderTrackSelect() {
      elSelect.innerHTML = "";
      tracks.forEach(function (t, i) {
        var opt = document.createElement("option");
        opt.value = String(i);
        opt.textContent = (t.type === "synth" ? "" : "🎵 ") + t.title;
        elSelect.appendChild(opt);
      });
      if (tracks.length) {
        elSelect.value = String(currentIdx);
      }
    }

    function loadTrack(idx, autoPlay) {
      if (!tracks.length) return;
      currentIdx = (idx + tracks.length) % tracks.length;
      elSelect.value = String(currentIdx);
      var t = tracks[currentIdx];
      prefs.lastFile = t.file || "";
      savePrefs(prefs);

      stopSynth();
      audio.pause();

      if (t.type === "synth") {
        elSeek.value = 0;
        elSeek.disabled = true;
        elTime.textContent = "∞ Liên tục";
        if (autoPlay) {
          startSynth(t.mode);
          isPlaying = true;
        } else {
          isPlaying = false;
        }
        updatePlayUI();
      } else {
        elSeek.disabled = false;
        audio.src = t.url;
        audio.load();
        elSeek.value = 0;
        elTime.textContent = "00:00 / 00:00";
        if (autoPlay) {
          var p = audio.play();
          if (p && p.catch) {
            p.catch(function () {
              isPlaying = false;
              updatePlayUI();
            });
          }
        } else {
          isPlaying = false;
          updatePlayUI();
        }
      }
    }

    function togglePlay() {
      if (!tracks.length) return;
      var t = tracks[currentIdx];
      if (t.type === "synth") {
        if (isPlaying) {
          stopSynth();
          isPlaying = false;
        } else {
          startSynth(t.mode);
          isPlaying = true;
        }
        updatePlayUI();
        return;
      }
      if (!audio.src) {
        loadTrack(currentIdx, true);
        return;
      }
      if (audio.paused) {
        var p = audio.play();
        if (p && p.catch) p.catch(function () {});
      } else {
        audio.pause();
      }
    }

    audio.addEventListener("play", function () { isPlaying = true; updatePlayUI(); });
    audio.addEventListener("pause", function () { isPlaying = false; updatePlayUI(); });
    audio.addEventListener("loadedmetadata", function () {
      if (tracks[currentIdx] && tracks[currentIdx].type !== "synth") {
        elTime.textContent = fmtTime(audio.currentTime) + " / " + fmtTime(audio.duration);
      }
    });
    audio.addEventListener("timeupdate", function () {
      if (seeking || !audio.duration) return;
      elSeek.value = String((audio.currentTime / audio.duration) * 100);
      elTime.textContent = fmtTime(audio.currentTime) + " / " + fmtTime(audio.duration);
    });
    audio.addEventListener("ended", function () {
      if (prefs.loopMode === "one") {
        audio.currentTime = 0;
        audio.play().catch(function () {});
      } else {
        var nextIdx = currentIdx + 1;
        // Skip synth tracks when auto-advancing MP3 playlist unless playlist only has synth
        var hasFileTrack = tracks.some(function (x) { return x.type !== "synth"; });
        if (hasFileTrack) {
          while (tracks[nextIdx % tracks.length].type === "synth") {
            nextIdx++;
          }
        }
        loadTrack(nextIdx % tracks.length, true);
      }
    });

    elPlay.onclick = togglePlay;
    elPrev.onclick = function () { loadTrack(currentIdx - 1, isPlaying); };
    elNext.onclick = function () { loadTrack(currentIdx + 1, isPlaying); };
    elSelect.onchange = function () { loadTrack(parseInt(elSelect.value, 10) || 0, true); };

    elSeek.addEventListener("input", function () {
      seeking = true;
      if (audio.duration) {
        var t = (parseFloat(elSeek.value) / 100) * audio.duration;
        elTime.textContent = fmtTime(t) + " / " + fmtTime(audio.duration);
      }
    });
    elSeek.addEventListener("change", function () {
      if (audio.duration) {
        audio.currentTime = (parseFloat(elSeek.value) / 100) * audio.duration;
      }
      seeking = false;
    });

    elLoop.onclick = function () {
      prefs.loopMode = prefs.loopMode === "one" ? "all" : "one";
      savePrefs(prefs);
      updateLoopBtn();
    };

    elTimer.onclick = function () {
      timerMinutesIdx = (timerMinutesIdx + 1) % TIMER_OPTIONS.length;
      var mins = TIMER_OPTIONS[timerMinutesIdx];
      clearInterval(timerInterval);
      timerInterval = null;
      timerRemainingSec = mins * 60;
      if (timerRemainingSec > 0) {
        timerInterval = setInterval(function () {
          timerRemainingSec -= 1;
          if (timerRemainingSec <= 0) {
            clearInterval(timerInterval);
            timerInterval = null;
            timerMinutesIdx = 0;
            timerRemainingSec = 0;
            audio.pause();
            stopSynth();
            isPlaying = false;
            updatePlayUI();
          }
          updateTimerUI();
        }, 1000);
      }
      updateTimerUI();
    };

    elVol.addEventListener("input", function () {
      prefs.volume = parseFloat(elVol.value);
      prefs.muted = prefs.volume <= 0.01;
      audio.volume = prefs.muted ? 0 : prefs.volume;
      updateSynthVolume();
      updateVolUI();
      savePrefs(prefs);
    });

    elMute.onclick = function () {
      prefs.muted = !prefs.muted;
      audio.volume = prefs.muted ? 0 : (Number(prefs.volume) || 0.45);
      updateSynthVolume();
      updateVolUI();
      savePrefs(prefs);
    };

    elFile.addEventListener("change", function (ev) {
      var files = Array.prototype.slice.call(ev.target.files || []);
      if (!files.length) return;
      var firstAddedIdx = tracks.length;
      files.forEach(function (f) {
        var url = URL.createObjectURL(f);
        tracks.push({
          title: f.name.replace(/\.[^.]+$/, ""),
          file: f.name,
          url: url,
          type: "local"
        });
      });
      renderTrackSelect();
      loadTrack(firstAddedIdx, true);
      ev.target.value = "";
    });

    elMin.onclick = function () {
      prefs.collapsed = true;
      savePrefs(prefs);
      applyCollapsed();
    };
    elPill.onclick = function () {
      prefs.collapsed = false;
      savePrefs(prefs);
      applyCollapsed();
    };

    applyCollapsed();
    updateLoopBtn();
    updateVolUI();
    updatePlayUI();
    updateTimerUI();

    var grpBtns = shadow.querySelectorAll(".fm-grp");
    Array.prototype.forEach.call(grpBtns, function (b) {
      b.onclick = function () {
        var key = b.getAttribute("data-g");
        for (var i = 0; i < tracks.length; i++) {
          if (tracks[i].type !== "synth" && tracks[i].title.indexOf(key) >= 0) { loadTrack(i, true); return; }
        }
      };
    });
    function updateGroupBtns() {
      Array.prototype.forEach.call(grpBtns, function (b) {
        var key = b.getAttribute("data-g");
        var has = tracks.some(function (t) { return t.type !== "synth" && t.title.indexOf(key) >= 0; });
        b.style.display = has ? "" : "none";
      });
    }

    function applyTrackList(folderTracks) {
      tracks = (folderTracks || []).concat(SYNTH_TRACKS);
      updateGroupBtns();
      var startIdx = 0;
      if (prefs.lastFile) {
        var found = tracks.findIndex(function (x) { return x.file === prefs.lastFile; });
        if (found >= 0) startIdx = found;
      }
      renderTrackSelect();
      loadTrack(startIdx, false);
    }

    var isWeb = /^https?:$/i.test(window.location.protocol);
    if (isWeb) {
      var xhr = new XMLHttpRequest();
      xhr.open("GET", "/api/focus-music", true);
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            var res = JSON.parse(xhr.responseText);
            if (res && Array.isArray(res.tracks) && res.tracks.length) {
              applyTrackList(res.tracks);
              return;
            }
          } catch (e) {}
        }
        var fallback = (window.FOCUS_MUSIC_TRACKS || []).map(function (t) {
          return { title: t.title, file: t.file, url: "/music/" + encodeURIComponent(t.file) };
        });
        applyTrackList(fallback);
      };
      xhr.send();
    } else {
      var base = inferBasePath();
      var offlineTracks = (window.FOCUS_MUSIC_TRACKS || []).map(function (t) {
        return { title: t.title, file: t.file, url: base + encodeURIComponent(t.file) };
      });
      applyTrackList(offlineTracks);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initPlayer);
  } else {
    initPlayer();
  }
})();
