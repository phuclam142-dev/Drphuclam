import pathlib

v = pathlib.Path(r"D:\web app\views\blog")
s = '<script src="/js/focus-music-player.js" defer></script>'
d = '<div class="wrapper-page" style="margin-bottom:24px;"><div id="focusMusicDock"></div></div>\n'
for n in ["tu-hoc", "tu-hoc-viewer", "tu-hoc-noi-khoa", "tu-hoc-noi-khoa-viewer",
          "tu-hoc-tham-my-noi-khoa", "tu-hoc-tham-my-noi-khoa-viewer"]:
    p = v / (n + ".ejs")
    t = p.read_text(encoding="utf-8")
    if "focusMusicDock" not in t:
        t = t.replace(s, d + s)
        p.write_text(t, encoding="utf-8")
    print(n, "focusMusicDock" in t)

cnt = 0
for f in pathlib.Path(r"D:\web app\public\apps").rglob("*.html"):
    t = f.read_text(encoding="utf-8")
    if "snow-effect.js" not in t and s in t:
        t = t.replace(s, s + '\n<script src="/js/snow-effect.js" defer></script>')
        f.write_text(t, encoding="utf-8")
        cnt += 1
print("apps", cnt)
