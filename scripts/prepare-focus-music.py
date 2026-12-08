#!/usr/bin/env python3
"""Cut source MP3 losslessly along MPEG-1 Layer III frame boundaries into 4 study sessions."""

import json
import re
import shutil
from pathlib import Path

SRC_DIR = Path(r"C:\Users\phucl\Desktop\đã xong")
SOURCES = [
    ("2-HOUR STUDY WITH ME - calm piano - A Rainy Day in Shibuya, Tokyo - with countdown+alarm.mp3", "Calm-Piano-Rainy-Shibuya", 1),
    ("2 HOURS Cozy Midnight Lofi  Quiet Session for Work & Study.mp3", "Cozy-Midnight-Lofi-Quiet-Study", 4),
    ("Work With Me - 2 Hour Focus - Pomodoro 50-10-50 Timer - Work & Study Session - ADHD Focus Music.mp3", "ADHD-Focus-Pomodoro-50-10-50", 7),
]
PARTS = 3
DUP_MP3 = Path(r"D:\web app\2-HOUR STUDY WITH ME - calm piano - A Rainy Day in Shibuya, Tokyo - with countdown+alarm.mp3")

WEB_MUSIC_DIR = Path(r"D:\web app\public\music")
OFFLINE_MUSIC_DIR = Path(r"D:\web app - Copy (2)\music")

BITRATES_V1_L3 = [0, 32000, 40000, 48000, 56000, 64000, 80000, 96000, 112000, 128000, 160000, 192000, 224000, 256000, 320000, 0]
SAMPLERATES_V1 = [44100, 48000, 32000, 0]


def get_id3v2_size(data: bytes) -> int:
    if len(data) >= 10 and data[:3] == b"ID3":
        size = (
            ((data[6] & 0x7F) << 21)
            | ((data[7] & 0x7F) << 14)
            | ((data[8] & 0x7F) << 7)
            | (data[9] & 0x7F)
        )
        return size + 10
    return 0


def parse_mpeg_frames(data: bytes) -> list[tuple[int, int]]:
    pos = get_id3v2_size(data)
    n = len(data)
    frames: list[tuple[int, int]] = []

    while pos + 4 <= n:
        b0, b1, b2 = data[pos], data[pos + 1], data[pos + 2]
        if b0 != 0xFF or (b1 & 0xE0) != 0xE0:
            # Skip trailing ID3v1 tag if reached near end
            if data[pos:pos + 3] == b"TAG":
                break
            pos += 1
            continue

        version_bits = (b1 >> 3) & 0x03
        layer_bits = (b1 >> 1) & 0x03
        br_idx = (b2 >> 4) & 0x0F
        sr_idx = (b2 >> 2) & 0x03
        padding = (b2 >> 1) & 0x01

        if version_bits != 0x03 or layer_bits != 0x01 or br_idx in (0, 15) or sr_idx == 3:
            pos += 1
            continue

        bitrate = BITRATES_V1_L3[br_idx]
        samplerate = SAMPLERATES_V1[sr_idx]
        frame_len = (144 * bitrate) // samplerate + padding
        if pos + frame_len > n:
            break

        frames.append((pos, pos + frame_len))
        pos += frame_len

    return frames


def pretty_title(filename: str) -> str:
    stem = Path(filename).stem
    m = re.match(r"^\d+-Calm-Piano-Rainy-Shibuya-P(\d)$", stem)
    if m:
        return f"🎹 Calm Piano – Rainy Shibuya (P.{m.group(1)}/3)"
    m = re.match(r"^\d+-Cozy-Midnight-Lofi-Quiet-Study-P(\d)$", stem)
    if m:
        return f"☕ Cozy Midnight Lofi (P.{m.group(1)}/3)"
    m = re.match(r"^\d+-ADHD-Focus-Pomodoro-50-10-50-P(\d)$", stem)
    if m:
        return f"🧠 ADHD Focus – Pomodoro 50-10 (P.{m.group(1)}/3)"
    cleaned = re.sub(r"^\d+[-_.\s]+", "", stem)
    cleaned = cleaned.replace("_", " ").replace("-", " ")
    return re.sub(r"\s+", " ", cleaned).strip() or stem


def write_offline_playlist(music_dir: Path) -> None:
    audio_exts = {".mp3", ".m4a", ".ogg", ".wav"}
    files = sorted(
        [p.name for p in music_dir.iterdir() if p.is_file() and p.suffix.lower() in audio_exts],
        key=lambda s: [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)],
    )
    tracks = [{"title": pretty_title(name), "file": name} for name in files]
    js_content = "window.FOCUS_MUSIC_TRACKS = " + json.dumps(tracks, ensure_ascii=False, indent=2) + ";\n"
    (music_dir / "playlist.js").write_text(js_content, encoding="utf-8")


CMD_TEXT = (
    "@echo off\r\n"
    "chcp 65001 >nul\r\n"
    'cd /d "%~dp0"\r\n'
    'powershell -NoProfile -Command "'
    "$exts = @('.mp3','.m4a','.ogg','.wav'); "
    "$files = Get-ChildItem -File | Where-Object { $exts -contains $_.Extension.ToLower() } | Sort-Object Name; "
    "$list = @(); "
    "foreach ($f in $files) { "
    "$base = [System.IO.Path]::GetFileNameWithoutExtension($f.Name); "
    "$title = ($base -replace '^\\d+[-_.\\s]+','' -replace '[_-]+',' ').Trim(); "
    "if (-not $title) { $title = $base } "
    "$list += [PSCustomObject]@{ title = $title; file = $f.Name } } "
    "$json = if ($list.Count -eq 0) { '[]' } elseif ($list.Count -eq 1) { '[' + ($list | ConvertTo-Json -Compress) + ']' } else { $list | ConvertTo-Json -Depth 3 }; "
    "[System.IO.File]::WriteAllText((Join-Path $PWD 'playlist.js'), 'window.FOCUS_MUSIC_TRACKS = ' + $json + ';' + [Environment]::NewLine, (New-Object System.Text.UTF8Encoding($false))); "
    "Write-Host ('Da cap nhat ' + $list.Count + ' file nhac vao playlist.js!') -ForegroundColor Green"
    '"\r\n'
    "pause\r\n"
)


def main() -> None:
    WEB_MUSIC_DIR.mkdir(parents=True, exist_ok=True)
    OFFLINE_MUSIC_DIR.mkdir(parents=True, exist_ok=True)

    # Remove previously generated session files (old naming) to avoid duplicates
    for d in (WEB_MUSIC_DIR, OFFLINE_MUSIC_DIR):
        for old in d.glob("*.mp3"):
            old.unlink()

    for src_name, slug, first_no in SOURCES:
        src = SRC_DIR / src_name
        if not src.exists():
            raise FileNotFoundError(f"Missing source MP3: {src}")
        raw = src.read_bytes()
        frames = parse_mpeg_frames(raw)
        if len(frames) < 100:
            raise RuntimeError(f"Unexpected frame count in {src_name}: {len(frames)}")
        s, e = frames[0]
        if b"Info" in raw[s:e] or b"Xing" in raw[s:e]:
            frames = frames[1:]
        total = len(frames)
        for k in range(PARTS):
            a = (k * total) // PARTS
            b = ((k + 1) * total) // PARTS
            seg = raw[frames[a][0]:frames[b - 1][1]]
            name = f"{first_no + k:02d}-{slug}-P{k + 1}.mp3"
            assert len(seg) < 38 * 1024 * 1024, f"{name} too big: {len(seg)}"
            assert seg[:2] in (b"\xff\xfb", b"\xff\xfa"), f"{name} bad sync"
            (WEB_MUSIC_DIR / name).write_bytes(seg)
            (OFFLINE_MUSIC_DIR / name).write_bytes(seg)
            print(f"Wrote {name}: {len(seg) / 1048576:.2f} MB")

    write_offline_playlist(OFFLINE_MUSIC_DIR)
    (OFFLINE_MUSIC_DIR / "Cap_Nhat_Nhac_MP3.cmd").write_text(CMD_TEXT, encoding="utf-8")


if __name__ == "__main__":
    main()
