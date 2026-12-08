#!/usr/bin/env python3
"""Inject the focus music player into all web and offline study HTML apps idempotently."""

import re
from pathlib import Path

WEB_APPS_ROOT = Path(r"D:\web app\public\apps")
OFFLINE_ROOT = Path(r"D:\web app - Copy (2)")
PLAYER_JS = Path(r"D:\web app\public\js\focus-music-player.js")
APP_TEMPLATE = Path(r"C:\Users\phucl\.gemini\config\skills\dung-app-hoc-sach\resources\app_template.html")


def inject_before_body_end(path: Path, marker: str, snippet: str) -> str:
    txt = path.read_text(encoding="utf-8")
    # Remove any previous injection block if present
    cleaned = re.sub(
        r"\n?<!-- FOCUS_MUSIC_PLAYER_START -->[\s\S]*?<!-- FOCUS_MUSIC_PLAYER_END -->\n?",
        "\n",
        txt,
    )
    idx = cleaned.rfind("</body>")
    if idx == -1:
        raise RuntimeError(f"Missing </body> in {path}")
    block = (
        "\n<!-- FOCUS_MUSIC_PLAYER_START -->\n"
        + snippet.strip()
        + "\n<!-- FOCUS_MUSIC_PLAYER_END -->\n"
    )
    updated = cleaned[:idx] + block + cleaned[idx:]
    path.write_text(updated, encoding="utf-8")
    return f"Updated {path}"


def main() -> None:
    player_code = PLAYER_JS.read_text(encoding="utf-8").replace("</", "<\\/")

    # 1. All 19 HTML apps in D:\web app\public\apps
    web_snippet = '<script src="/js/focus-music-player.js" defer></script>'
    web_files = sorted(WEB_APPS_ROOT.rglob("*.html"))
    for f in web_files:
        print(inject_before_body_end(f, "FOCUS_MUSIC_PLAYER_START", web_snippet))
    print(f"Total web app HTMLs updated: {len(web_files)}")

    # 2. Offline ACLS trainer in D:\web app - Copy (2)
    acls_file = OFFLINE_ROOT / "acls-trainer.html"
    if acls_file.exists():
        acls_snippet = (
            '<script>window.FOCUS_MUSIC_BASE = "./music/";</script>\n'
            '<script src="./music/playlist.js"></script>\n'
            '<script data-focus-player="1">\n' + player_code + "\n</script>"
        )
        print(inject_before_body_end(acls_file, "FOCUS_MUSIC_PLAYER_START", acls_snippet))

    # 3. All 8 Tu_Hoc_* HTML apps in D:\web app - Copy (2)
    offline_snippet = (
        '<script src="../music/playlist.js"></script>\n'
        '<script data-focus-player="1">\n' + player_code + "\n</script>"
    )
    offline_files = sorted(OFFLINE_ROOT.glob("Tu_Hoc_*/*.html"))
    for f in offline_files:
        print(inject_before_body_end(f, "FOCUS_MUSIC_PLAYER_START", offline_snippet))
    print(f"Total offline Tu_Hoc HTMLs updated: {len(offline_files)}")

    # 4. Skill app_template.html for future books
    if APP_TEMPLATE.exists():
        print(inject_before_body_end(APP_TEMPLATE, "FOCUS_MUSIC_PLAYER_START", offline_snippet))


if __name__ == "__main__":
    main()
