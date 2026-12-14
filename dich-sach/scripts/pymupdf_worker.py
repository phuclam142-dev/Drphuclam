#!/usr/bin/env python3
"""Independent PyMuPDF worker for fast, non-blocking PDF layout extraction & rendering."""

from __future__ import annotations

import argparse
import csv
import html
import io
import json
import re
import sys
import time
import warnings
from collections import Counter
from pathlib import Path
from typing import Any

warnings.filterwarnings("ignore")

try:
    import pymupdf as fitz
except ImportError:
    import fitz  # type: ignore


_LIG = {"ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st"}
_LIG_SPACE_RE = re.compile("([ﬀ-ﬆ])\\s+(?=[a-z])")
_SERIF_HINTS = ("times", "serif", "georgia", "garamond", "minion", "cambria", "palatino", "book", "charter")
_URL_EMAIL_DOI_RE = re.compile(
    r"^(?:https?://\S+|www\.\S+|doi:\s*\S+|\S+@\S+\.\S+|©\s*\d{4}.*|[\d\s.,:;/%±–—\-()\[\]+*=<>]+)$",
    re.IGNORECASE,
)
_TOC_LINE_RE = re.compile(
    r"^(?P<title>.*?\S)\s*(?:(?:[.·…\ufffd]\s*){3,})\s*(?P<page>\d{1,4}|[ivxlcdm]{1,7})\s*$",
    re.IGNORECASE,
)
_CTRL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_XML_UNSAFE_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufffe\uffff]")
_TOC_DOTS_RUN_RE = re.compile(r"(?:\.\s*){5,}|[·…]{3,}")


def sanitize_pdf_text(text: str) -> str:
    """Strips invisible PDF control chars, \ufffd dot-leader runs, and collapses excess spaces."""
    if not text:
        return ""
    cleaned = _CTRL_CHAR_RE.sub("", text)
    cleaned = re.sub(r"\ufffd{2,}", " ... ", cleaned)
    cleaned = cleaned.replace("\ufffd", "")
    cleaned = _TOC_DOTS_RUN_RE.sub(" ... ", cleaned)
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    cleaned = re.sub(r" ?\n ?", "\n", cleaned)
    return cleaned.strip()


def sanitize_xml_text(text: str) -> str:
    return _XML_UNSAFE_RE.sub("", text)


_WORD_RE = re.compile(r"[A-Za-z]+")
_PAIR_RE = re.compile(r"\b([A-Za-z]{2,})\s([a-z]{1,})\b")
_COMMON_SHORT_WORDS = {
    "in", "on", "at", "to", "of", "by", "or", "an", "as", "is", "it", "be", "we", "no",
    "so", "do", "up", "if", "for", "and", "the", "are", "was", "not", "but", "can", "may",
    "all", "one", "two", "has", "had", "per", "via", "use", "its", "our", "out", "new",
    "set", "see", "who", "how", "any", "low", "top", "end", "day", "age", "old",
}
_BOOK_WORDS = {
    "contents", "preface", "foreword", "acknowledgments", "acknowledgements", "glossary",
    "index", "references", "bibliography", "abbreviations", "contributors", "appendix",
    "introduction", "chapter", "dermatology", "dermatologic", "geriatric", "clinical",
    "diagnosis", "treatment", "summary", "conclusion", "overview", "classification",
    "micropigmentation", "coloration", "epidermal", "transplantation", "melanocyte",
}


def load_glossary_vocab_words() -> list[str]:
    script_dir = Path(__file__).resolve().parent
    app_dir = script_dir.parent
    candidates = [
        app_dir / "public" / "assets" / "aistudio" / "glossary_en_vi_full_f77c5e6e.csv",
        app_dir.parent / "data" / "glossary_en_vi_full.csv",
    ]
    words: list[str] = []
    for p in candidates:
        if not p.exists():
            continue
        try:
            with p.open(encoding="utf-8-sig", newline="") as fh:
                for row in csv.DictReader(fh):
                    en = row.get("en") or ""
                    for w in re.findall(r"[A-Za-z]{4,}", en):
                        words.append(w)
            break
        except Exception:
            pass
    return words


def build_vocab(texts: list[str], extra: list[str]) -> Counter[str]:
    vocab: Counter[str] = Counter(w.lower() for t in texts for w in _WORD_RE.findall(t))
    for w in extra:
        vocab[w.lower()] += 3
    for w in _BOOK_WORDS:
        vocab[w] += 3
    return vocab


def repair_spaced_words(text: str, vocab: Counter[str]) -> str:
    prev = None
    while prev != text:
        prev = text
        matches = list(_WORD_RE.finditer(text))
        out_parts: list[str] = []
        last_pos = 0
        i = 0
        while i < len(matches):
            m1 = matches[i]
            if i + 1 < len(matches):
                m2 = matches[i + 1]
                between = text[m1.end() : m2.start()]
                a, b = m1.group(0), m2.group(0)
                al, bl = a.lower(), b.lower()
                if (
                    between == " "
                    and len(a) >= 2
                    and b[0].islower()
                    and not (al in _COMMON_SHORT_WORDS and bl in _COMMON_SHORT_WORDS)
                ):
                    joined = al + bl
                    if vocab.get(joined, 0) >= 1 and (vocab.get(al, 0) < 3 or vocab.get(bl, 0) < 3):
                        out_parts.append(text[last_pos : m1.start()])
                        out_parts.append(a + b)
                        last_pos = m2.end()
                        i += 2
                        continue
            i += 1
        out_parts.append(text[last_pos:])
        text = "".join(out_parts)
    return text


def configure_utf8_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8")
            except Exception:
                pass


def fix_ligatures(text: str) -> str:
    if not any(ch in text for ch in _LIG):
        return text
    text = _LIG_SPACE_RE.sub(r"\1", text)
    for k, v in _LIG.items():
        text = text.replace(k, v)
    return text


def is_toc_lines(lines: list[str]) -> bool:
    if not lines:
        return False
    hits = sum(1 for ln in lines if _TOC_LINE_RE.match(ln.strip()))
    return hits >= 1 and hits >= 0.4 * len(lines)


def group_toc_entries(lines: list[str]) -> list[str]:
    out: list[str] = []
    buf = ""
    for ln in lines:
        ln = ln.strip()
        if not ln:
            continue
        buf = f"{buf} {ln}".strip() if buf else ln
        if _TOC_LINE_RE.match(buf):
            out.append(buf)
            buf = ""
        elif re.match(r"^(?:Part|Chapter|Section|Phần|Chương)\b", buf, re.IGNORECASE):
            out.append(buf)
            buf = ""
    if buf:
        out.append(buf)
    return out


def int_color_to_hex(color_int: int) -> str:
    r = (color_int >> 16) & 0xFF
    g = (color_int >> 8) & 0xFF
    b = color_int & 0xFF
    return f"#{r:02x}{g:02x}{b:02x}"


def hex_to_rgb01(hex_str: str) -> tuple[float, float, float]:
    h = hex_str.lstrip("#")
    if len(h) != 6:
        return (1.0, 1.0, 1.0)
    return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0)


def luminance(rgb: tuple[int, int, int]) -> float:
    return 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]


def rect_overlap_ratio(a: list[float], b: list[float]) -> float:
    ix0 = max(a[0], b[0])
    iy0 = max(a[1], b[1])
    ix1 = min(a[2], b[2])
    iy1 = min(a[3], b[3])
    if ix1 <= ix0 or iy1 <= iy0:
        return 0.0
    inter = (ix1 - ix0) * (iy1 - iy0)
    area_a = max(1e-6, (a[2] - a[0]) * (a[3] - a[1]))
    return inter / area_a


def sample_bg_color(pix: fitz.Pixmap, bbox: list[float], text_hex: str) -> str:
    pw, ph = pix.width, pix.height
    x0 = max(0, min(pw - 1, int(bbox[0])))
    y0 = max(0, min(ph - 1, int(bbox[1])))
    x1 = max(x0 + 1, min(pw, int(bbox[2] + 0.5)))
    y1 = max(y0 + 1, min(ph, int(bbox[3] + 0.5)))

    th = text_hex.lstrip("#")
    tr, tg, tb = int(th[0:2], 16), int(th[2:4], 16), int(th[4:6], 16)
    text_lum = luminance((tr, tg, tb))

    coords: list[tuple[int, int]] = []
    step_x = max(1, (x1 - x0) // 24)
    step_y = max(1, (y1 - y0) // 18)
    for x in range(x0, x1, step_x):
        coords.append((x, max(0, y0 - 1)))
        coords.append((x, min(ph - 1, y0 + 1)))
        coords.append((x, min(ph - 1, y1 - 1)))
        coords.append((x, min(ph - 1, y1 + 1)))
    for y in range(y0, y1, step_y):
        coords.append((max(0, x0 - 1), y))
        coords.append((min(pw - 1, x0 + 1), y))
        coords.append((min(pw - 1, x1 - 1), y))
        coords.append((min(pw - 1, x1 + 1), y))

    samples: list[tuple[int, int, int]] = []
    for cx, cy in coords:
        pix_rgb = pix.pixel(cx, cy)[:3]
        dist_text = abs(pix_rgb[0] - tr) + abs(pix_rgb[1] - tg) + abs(pix_rgb[2] - tb)
        if dist_text > 45:
            q = (
                min(255, round(pix_rgb[0] / 4) * 4),
                min(255, round(pix_rgb[1] / 4) * 4),
                min(255, round(pix_rgb[2] / 4) * 4),
            )
            samples.append(q)

    if not samples:
        return "#ffffff" if text_lum < 128 else "#1a2b4c"

    counts = Counter(samples)
    top_color, _ = max(
        counts.items(),
        key=lambda kv: (kv[1], luminance(kv[0]) if text_lum < 128 else -luminance(kv[0])),
    )
    # Only snap true near-white (>= 252) so tinted callouts (e.g. #f5fafa) keep their tint
    if top_color[0] >= 252 and top_color[1] >= 252 and top_color[2] >= 252:
        return "#ffffff"
    return f"#{top_color[0]:02x}{top_color[1]:02x}{top_color[2]:02x}"


def extract_clean_lines_and_style(raw_block: dict[str, Any]) -> tuple[str, list[str], dict[str, Any]]:
    lines_data = raw_block.get("lines", [])
    tight_x0, tight_y0 = 1e9, 1e9
    tight_x1, tight_y1 = -1e9, -1e9

    font_size_weights: Counter[float] = Counter()
    color_weights: Counter[str] = Counter()
    family_weights: Counter[str] = Counter()
    bold_chars = 0
    italic_chars = 0
    total_chars = 0

    line_texts: list[tuple[str, float, float]] = []
    rows: list[list[float | str]] = []

    for ln in lines_data:
        spans = ln.get("spans", [])
        parts: list[str] = []
        lx0, lx1 = 1e9, -1e9
        for sp in spans:
            t = sp.get("text", "")
            if not t:
                continue
            parts.append(t)
            if t.strip():
                sx0, sy0, sx1, sy1 = sp["bbox"]
                tight_x0 = min(tight_x0, sx0)
                tight_y0 = min(tight_y0, sy0)
                tight_x1 = max(tight_x1, sx1)
                tight_y1 = max(tight_y1, sy1)
                lx0 = min(lx0, sx0)
                lx1 = max(lx1, sx1)

                n = len(t.strip())
                total_chars += n
                fsize = round(float(sp.get("size", 10.0)), 1)
                font_size_weights[fsize] += n
                color_weights[int_color_to_hex(int(sp.get("color", 0)))] += n
                fname = (sp.get("font") or "").lower()
                flags = int(sp.get("flags", 0))
                is_ser = any(h in fname for h in _SERIF_HINTS)
                family_weights["serif" if is_ser else "sans"] += n
                if (flags & 16) or ("bold" in fname) or ("black" in fname) or ("heavy" in fname) or ("demi" in fname):
                    bold_chars += n
                if (flags & 2) or ("italic" in fname) or ("oblique" in fname):
                    italic_chars += n

        joined_ln = fix_ligatures(
            "".join(parts).replace("\xad", "").replace("\u2003", " ").replace("\xa0", " ").rstrip()
        )
        joined_ln = sanitize_pdf_text(joined_ln)
        if joined_ln:
            line_texts.append((joined_ln, lx0, lx1))
            lb = ln.get("bbox") or (0, 0, 0, 0)
            yc = (lb[1] + lb[3]) / 2
            if rows and abs(yc - float(rows[-1][0])) < 2.5:
                rows[-1][1] = f"{rows[-1][1]} {joined_ln}"
            else:
                rows.append([yc, joined_ln])

    if not line_texts or tight_x1 <= tight_x0:
        return "", [], {}

    block_w = max(1.0, tight_x1 - tight_x0)
    row_texts = [str(r[1]) for r in rows]
    is_toc = is_toc_lines(row_texts)

    merged_paragraphs: list[str] = []
    cur = line_texts[0][0]
    prev_x1 = line_texts[0][2]

    for idx in range(1, len(line_texts)):
        nxt, _nx0, nx1 = line_texts[idx]
        prev_fill = (prev_x1 - tight_x0) / block_w
        if len(cur) >= 2 and cur[-1] in ("-", "\u2010", "\u2011") and cur[-2].isalpha() and not cur.endswith("--") and nxt and nxt[0].islower():
            cur = cur[:-1] + nxt
        elif prev_fill < 0.72 and (
            re.match(r"^(?:\d+[A-Za-z]|[•\-\*]|\(?[a-z0-9]+\)|Email:|DOI:|Correspondence|Abstract|KEYWORDS)", nxt)
            or cur.endswith((":", ".", "|"))
        ):
            merged_paragraphs.append(cur)
            cur = nxt
        else:
            cur = cur + " " + nxt
        prev_x1 = nx1
    merged_paragraphs.append(cur)
    if is_toc:
        merged_paragraphs = group_toc_entries(row_texts)

    full_text = "\n".join(re.sub(r"\s{2,}", " ", p).strip() for p in merged_paragraphs if p.strip())

    align = "left"
    if len(line_texts) >= 2:
        centered = sum(
            1
            for _, lx0, lx1 in line_texts
            if abs(((lx0 + lx1) / 2) - ((tight_x0 + tight_x1) / 2)) < 5.0 and (lx1 - lx0) < block_w * 0.90
        )
        right_aligned = sum(
            1
            for _, lx0, lx1 in line_texts
            if abs(lx1 - tight_x1) < 3.0 and (lx0 - tight_x0) > 8.0
        )
        if centered >= len(line_texts) * 0.6:
            align = "center"
        elif right_aligned >= len(line_texts) * 0.6:
            align = "right"
        elif sum(1 for _, lx0, lx1 in line_texts[:-1] if (lx1 - lx0) > block_w * 0.88) >= max(
            1, len(line_texts) - 2
        ):
            align = "justify"

    dom_size = font_size_weights.most_common(1)[0][0] if font_size_weights else 10.0
    dom_color = color_weights.most_common(1)[0][0] if color_weights else "#000000"
    dom_family = family_weights.most_common(1)[0][0] if family_weights else "sans"
    is_bold = bold_chars >= total_chars * 0.55 if total_chars else False
    is_italic = italic_chars >= total_chars * 0.55 if total_chars else False

    style: dict[str, Any] = {
        "bbox": [round(tight_x0, 2), round(tight_y0, 2), round(tight_x1, 2), round(tight_y1, 2)],
        "font_size": dom_size,
        "font_family": dom_family,
        "is_bold": is_bold,
        "is_italic": is_italic,
        "color": dom_color,
        "align": "left" if is_toc else align,
        "toc": is_toc,
    }
    return full_text, merged_paragraphs, style


def find_column_gutter(blocks: list[dict[str, Any]], page_width: float) -> float | None:
    narrow = [
        b
        for b in blocks
        if (b["bbox"][2] - b["bbox"][0]) < page_width * 0.62
        and not (b["bbox"][0] < page_width * 0.15 and b["bbox"][2] > page_width * 0.70)
    ]
    if len(narrow) < 2:
        return None
    best_x: float | None = None
    best_score = (-1, 0.0)
    x = page_width * 0.28
    while x <= page_width * 0.65:
        crossings = sum(1 for b in narrow if b["bbox"][0] + 3 < x < b["bbox"][2] - 3)
        left_n = sum(1 for b in narrow if b["bbox"][2] <= x + 3)
        right_n = sum(1 for b in narrow if b["bbox"][0] >= x - 3)
        if left_n >= 1 and right_n >= 1:
            balance = min(left_n, right_n) - abs(x - page_width * 0.50) * 0.01
            score = (-crossings, balance)
            if score > best_score:
                best_score = score
                best_x = x
        x += 2.0
    if best_x is not None and -best_score[0] <= 1:
        return best_x
    return None


def sort_blocks_reading_order(blocks: list[dict[str, Any]], page_width: float) -> list[dict[str, Any]]:
    if not blocks:
        return blocks
    gutter_x = find_column_gutter(blocks, page_width)

    def is_full_width(b: dict[str, Any]) -> bool:
        x0, _, x1, _ = b["bbox"]
        w = x1 - x0
        if w > page_width * 0.65:
            return True
        if gutter_x is not None and x0 < gutter_x - 12 and x1 > gutter_x + 12:
            return True
        return False

    split_x = gutter_x if gutter_x is not None else page_width * 0.50

    def assign_col(b: dict[str, Any]) -> str:
        if is_full_width(b):
            return "full"
        return "left" if (b["bbox"][0] + b["bbox"][2]) / 2 <= split_x else "right"

    rough = sorted(blocks, key=lambda b: (b["bbox"][1], b["bbox"][0]))
    full_bands = [b for b in rough if is_full_width(b)]

    if not full_bands:
        left = [b for b in blocks if assign_col(b) == "left"]
        right = [b for b in blocks if assign_col(b) == "right"]
        left.sort(key=lambda b: (b["bbox"][1], b["bbox"][0]))
        right.sort(key=lambda b: (b["bbox"][1], b["bbox"][0]))
        for b in left:
            b["_col"] = "left"
        for b in right:
            b["_col"] = "right"
        return left + right

    ordered: list[dict[str, Any]] = []
    prev_y = -1e9
    remaining = list(rough)

    for fb in full_bands:
        fy0 = fb["bbox"][1]
        above = [b for b in remaining if b is not fb and b["bbox"][1] < fy0 and b["bbox"][1] >= prev_y]
        left = [b for b in above if assign_col(b) == "left"]
        right = [b for b in above if assign_col(b) == "right"]
        left.sort(key=lambda b: (b["bbox"][1], b["bbox"][0]))
        right.sort(key=lambda b: (b["bbox"][1], b["bbox"][0]))
        for b in left:
            b["_col"] = "left"
        for b in right:
            b["_col"] = "right"
        fb["_col"] = "full"
        ordered.extend(left)
        ordered.extend(right)
        ordered.append(fb)
        for item in above:
            remaining.remove(item)
        if fb in remaining:
            remaining.remove(fb)
        prev_y = fb["bbox"][3] - 4.0

    if remaining:
        left = [b for b in remaining if assign_col(b) == "left"]
        right = [b for b in remaining if assign_col(b) == "right"]
        left.sort(key=lambda b: (b["bbox"][1], b["bbox"][0]))
        right.sort(key=lambda b: (b["bbox"][1], b["bbox"][0]))
        for b in left:
            b["_col"] = "left"
        for b in right:
            b["_col"] = "right"
        ordered.extend(left)
        ordered.extend(right)

    return ordered


def join_wrapped_text(prev_text: str, curr_text: str) -> str:
    p = prev_text.rstrip()
    c = curr_text.lstrip()
    if len(p) >= 2 and p[-1] in ("-", "\u2010", "\u2011") and p[-2].isalpha() and not p.endswith("--") and c and c[0].islower():
        return p[:-1] + c
    return p + " " + c


def merge_column_lines_into_paragraphs(blocks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not blocks:
        return blocks

    col_left_x0: dict[str, float] = {}
    col_max_w: dict[str, float] = {}
    for col in ("left", "right", "full"):
        cblocks = [b for b in blocks if b.get("_col") == col and not b.get("_non_mergeable")]
        if cblocks:
            col_left_x0[col] = min(b["bbox"][0] for b in cblocks)
            col_max_w[col] = max(b["bbox"][2] - b["bbox"][0] for b in cblocks)

    merged: list[dict[str, Any]] = []
    for curr in blocks:
        if not merged:
            curr["_last_line_w"] = curr["bbox"][2] - curr["bbox"][0]
            merged.append(curr)
            continue

        prev = merged[-1]
        col = curr.get("_col", "full")
        can_merge = True

        if prev.get("_non_mergeable") or curr.get("_non_mergeable"):
            can_merge = False
        elif prev.get("_col") != col:
            can_merge = False
        elif prev.get("bg_color") != curr.get("bg_color"):
            can_merge = False
        elif abs(prev["font_size"] - curr["font_size"]) > 0.6 or prev["font_family"] != curr["font_family"]:
            can_merge = False
        elif prev["is_bold"] != curr["is_bold"] and prev["wordCount"] <= 14:
            can_merge = False
        else:
            dy = curr["bbox"][1] - prev["bbox"][3]
            max_dy = max(4.8, 0.60 * prev["font_size"])
            if dy < -3.0 or dy > max_dy:
                can_merge = False
            elif abs(curr["bbox"][0] - prev["bbox"][0]) > 24.0:
                can_merge = False

        if can_merge:
            ct = curr["original"].strip()
            pt = prev["original"].strip()
            base_x0 = col_left_x0.get(col, prev["bbox"][0])
            max_w = max(1.0, col_max_w.get(col, prev["bbox"][2] - prev["bbox"][0]))
            prev_last_w = prev.get("_last_line_w", prev["bbox"][2] - prev["bbox"][0])

            prev_ends_sentence = bool(re.search(r"[.!?…](?:\d+(?:[\-–,]\d+)*)?$", pt))
            prev_is_bullet = bool(re.match(r"^[•\-\*–»▪■●◦]\s+", pt))
            curr_is_cont_token = bool(re.match(r"^(?:[a-z]|[><≤≥±,;)\]])", ct))
            indent_delta = curr["bbox"][0] - prev["bbox"][0]
            is_hanging_cont = (
                (not prev_ends_sentence)
                and (0.0 < indent_delta <= 18.0)
                and (prev_is_bullet or curr_is_cont_token)
            )

            if curr["bbox"][0] - base_x0 > 6.5 and not is_hanging_cont:
                can_merge = False
            elif re.match(
                r"^(?:Background:|Objective:|Methods:|Results:|Conclusion:|KEYWORDS|Correspondence|"
                r"Email:|DOI:|\d+[A-Za-z]{2,}|\d+(?:\.\d+)*\s*\|\s*[A-Z]|[•\-\*])",
                ct,
            ):
                can_merge = False
            elif prev_last_w < max_w * 0.78 and re.search(r"[.!?](?:\d+(?:[\-–,]\d+)*)?$", pt):
                can_merge = False
            elif re.match(r"^(?:FIGURE|FIG\.|TABLE)\s*\d+", ct, re.IGNORECASE):
                can_merge = False

        if can_merge:
            cand_bb = [
                min(prev["bbox"][0], curr["bbox"][0]),
                min(prev["bbox"][1], curr["bbox"][1]),
                max(prev["bbox"][2], curr["bbox"][2]),
                max(prev["bbox"][3], curr["bbox"][3]),
            ]
            for other in blocks:
                if other is prev or other is curr:
                    continue
                if (
                    rect_overlap_ratio(cand_bb, other["bbox"]) > 0.15
                    and rect_overlap_ratio(prev["bbox"], other["bbox"]) <= 0.15
                    and rect_overlap_ratio(curr["bbox"], other["bbox"]) <= 0.15
                ):
                    can_merge = False
                    break

        if can_merge:
            prev["original"] = join_wrapped_text(prev["original"], curr["original"])
            prev["wordCount"] = len(prev["original"].split())
            prev["ocr"] = bool(prev.get("ocr") or curr.get("ocr"))
            prev["bbox"] = [
                round(min(prev["bbox"][0], curr["bbox"][0]), 2),
                round(min(prev["bbox"][1], curr["bbox"][1]), 2),
                round(max(prev["bbox"][2], curr["bbox"][2]), 2),
                round(max(prev["bbox"][3], curr["bbox"][3]), 2),
            ]
            prev["_last_line_w"] = curr["bbox"][2] - curr["bbox"][0]
            if prev["align"] == "left" and (prev["bbox"][2] - prev["bbox"][0]) > col_max_w.get(col, 200) * 0.85:
                prev["align"] = "justify"
        else:
            curr["_last_line_w"] = curr["bbox"][2] - curr["bbox"][0]
            merged.append(curr)

    for b in merged:
        b.pop("_last_line_w", None)
        b.pop("_col", None)
        b.pop("_non_mergeable", None)
    return merged


_OCR_ENGINE_CACHE: Any = None


def _get_ocr_engine():
    global _OCR_ENGINE_CACHE
    if _OCR_ENGINE_CACHE is False:
        return None
    if _OCR_ENGINE_CACHE is not None:
        return _OCR_ENGINE_CACHE
    try:
        from rapidocr_onnxruntime import RapidOCR

        _OCR_ENGINE_CACHE = RapidOCR()
        return _OCR_ENGINE_CACHE
    except Exception:
        _OCR_ENGINE_CACHE = False
        return None


def _detect_page_is_scanned(page: fitz.Page, raw_blocks: list[dict[str, Any]]) -> bool:
    prect = page.rect
    page_area = max(1.0, prect.width * prect.height)
    latin_total = 0
    for b in raw_blocks:
        t = str(b.get("original") or "")
        latin_total += sum(1 for ch in t if ("A" <= ch <= "Z") or ("a" <= ch <= "z"))
    if latin_total >= 25:
        return False

    has_large_img = False
    img_infos = page.get_image_info(xrefs=False)
    for im in img_infos:
        ib = im.get("bbox")
        if not ib or len(ib) != 4:
            continue
        ir = fitz.Rect(ib) & prect
        if (ir.width * ir.height) / page_area >= 0.35:
            has_large_img = True
            break
    if has_large_img:
        return True
    return latin_total < 10 and len(page.get_images()) >= 1


def _ocr_page_to_raw_blocks(
    page: fitz.Page,
    p_idx: int,
    pix72: fitz.Pixmap,
) -> list[dict[str, Any]]:
    engine = _get_ocr_engine()
    if engine is None:
        return []

    import numpy as np

    dpi = 180
    pix_ocr = page.get_pixmap(dpi=dpi, colorspace=fitz.csRGB, alpha=False)
    img_np = np.frombuffer(pix_ocr.samples, dtype=np.uint8).reshape(pix_ocr.height, pix_ocr.width, pix_ocr.n)
    result, _elapse = engine(img_np)
    if not result:
        return []

    scale = 72.0 / float(dpi)
    out: list[dict[str, Any]] = []
    for item in result:
        if not item or len(item) < 3:
            continue
        poly, text, score = item[0], item[1], item[2]
        try:
            if float(score) < 0.45:
                continue
        except Exception:
            continue
        txt = sanitize_pdf_text(str(text or ""))
        if not txt:
            continue
        xs = [float(pt[0]) * scale for pt in poly]
        ys = [float(pt[1]) * scale for pt in poly]
        x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
        if x1 - x0 < 3.0 or y1 - y0 < 3.0:
            continue
        bbox = [round(x0, 2), round(y0, 2), round(x1, 2), round(y1, 2)]
        fsize = max(7.0, min(26.0, round((y1 - y0) * 0.78, 1)))
        bg_color = sample_bg_color(pix72, bbox, "#1a1a1a")
        tr, tg, tb = 26, 26, 26
        br, bg_g, bb = int(bg_color[1:3], 16), int(bg_color[3:5], 16), int(bg_color[5:7], 16)
        if abs(luminance((tr, tg, tb)) - luminance((br, bg_g, bb))) < 55:
            bg_color = "#ffffff"
        wc = len(txt.split())
        out.append({
            "page": p_idx + 1,
            "bbox": bbox,
            "original": txt,
            "wordCount": wc,
            "bg_color": bg_color,
            "font_size": fsize,
            "font_family": "serif",
            "is_bold": bool(fsize >= 13.0 and wc <= 14),
            "is_italic": False,
            "color": "#1a1a1a",
            "align": "left",
            "toc": False,
            "ocr": True,
        })
    return out


def _extract_layout_dict(pdf_path: Path, emit_progress: bool = True) -> dict[str, Any]:
    doc = fitz.open(str(pdf_path))
    page_count = len(doc)

    all_blocks: list[dict[str, Any]] = []
    pages_meta: list[dict[str, Any]] = []
    ocr_pages = 0

    for p_idx in range(page_count):
        page = doc[p_idx]
        prect = page.rect
        pix = page.get_pixmap(dpi=72, alpha=False)

        large_img_rects: list[list[float]] = []
        for im in page.get_image_info(xrefs=False):
            ib = list(im["bbox"])
            if (ib[2] - ib[0]) > 100 and (ib[3] - ib[1]) > 100:
                large_img_rects.append(ib)

        text_dict = page.get_text("dict")
        raw_page_blocks: list[dict[str, Any]] = []

        for rb in text_dict.get("blocks", []):
            if rb.get("type") != 0:
                continue
            txt, _paras, style = extract_clean_lines_and_style(rb)
            if not txt or not style:
                continue
            bbox = style.pop("bbox")
            bg_color = sample_bg_color(pix, bbox, style["color"])

            tr, tg, tb = int(style["color"][1:3], 16), int(style["color"][3:5], 16), int(style["color"][5:7], 16)
            br, bg_g, bb = int(bg_color[1:3], 16), int(bg_color[3:5], 16), int(bg_color[5:7], 16)
            if abs(luminance((tr, tg, tb)) - luminance((br, bg_g, bb))) < 55:
                bg_color = "#ffffff" if luminance((tr, tg, tb)) < 128 else "#1a2b4c"

            raw_page_blocks.append({
                "page": p_idx + 1,
                "bbox": bbox,
                "original": txt,
                "wordCount": len(txt.split()),
                "bg_color": bg_color,
                **style,
            })

        if _detect_page_is_scanned(page, raw_page_blocks):
            ocr_blocks = _ocr_page_to_raw_blocks(page, p_idx, pix)
            if ocr_blocks:
                raw_page_blocks = ocr_blocks
                ocr_pages += 1

        ordered = sort_blocks_reading_order(raw_page_blocks, prect.width)

        for b in ordered:
            txt = b["original"].strip()
            latin_count = sum(1 for ch in txt if ("A" <= ch <= "Z") or ("a" <= ch <= "z"))
            bx0, by0, bx1, by1 = b["bbox"]
            is_hf = (
                (by1 < prect.height * 0.068 or by0 > prect.height * 0.932)
                and b["font_size"] <= 9.5
                and b["wordCount"] <= 20
            )
            on_img = False if b.get("ocr") else any(rect_overlap_ratio(b["bbox"], ir) > 0.75 for ir in large_img_rects)
            b["_non_mergeable"] = bool(b.get("toc")) or is_hf or (latin_count < 2) or bool(_URL_EMAIL_DOI_RE.match(txt)) or on_img

        ordered = merge_column_lines_into_paragraphs(ordered)

        for idx_on_page, b in enumerate(ordered, 1):
            txt = b["original"].strip()
            latin_count = sum(1 for ch in txt if ("A" <= ch <= "Z") or ("a" <= ch <= "z"))
            bx0, by0, bx1, by1 = b["bbox"]
            is_hf = (
                (by1 < prect.height * 0.068 or by0 > prect.height * 0.932)
                and b["font_size"] <= 9.5
                and b["wordCount"] <= 20
            )
            on_large_image = False if b.get("ocr") else any(rect_overlap_ratio(b["bbox"], ir) > 0.75 for ir in large_img_rects)
            is_narrow_vertical_tab = (bx1 - bx0) < 22.0 and (by1 - by0) > (bx1 - bx0) * 2.5

            if latin_count < 2 or _URL_EMAIL_DOI_RE.match(txt) or on_large_image or is_narrow_vertical_tab:
                role = "skip_non_text"
                should_translate = False
            elif is_hf:
                role = "header_footer"
                should_translate = True
            elif re.match(r"^(?:FIGURE|FIG\.|TABLE)\s*\d+", txt, re.IGNORECASE):
                role = "caption"
                should_translate = True
            elif b["is_bold"] and b["wordCount"] <= 22:
                role = "heading"
                should_translate = True
            else:
                role = "body"
                should_translate = True

            b["id"] = f"p{p_idx + 1}_b{idx_on_page}"
            b["role"] = role
            b["translate"] = should_translate

        all_blocks.extend(ordered)
        pages_meta.append({
            "page": p_idx + 1,
            "width_pt": round(prect.width, 2),
            "height_pt": round(prect.height, 2),
            "blocks": len(ordered),
        })
        if emit_progress and ((p_idx + 1) % 10 == 0 or (p_idx + 1) == page_count):
            print(f"PROGRESS {p_idx + 1}/{page_count}", flush=True)

    doc.close()

    # Layer 0: repair spaced-out broken words from PDF extraction before Google Translate
    gloss_words = load_glossary_vocab_words()
    vocab = build_vocab([str(b["original"]) for b in all_blocks], gloss_words)
    for b in all_blocks:
        if b.get("translate"):
            b["original"] = repair_spaced_words(str(b["original"]), vocab)
            b["wordCount"] = len(b["original"].split())

    for global_idx, b in enumerate(all_blocks, 1):
        b["location"] = f"Trang {b['page']} · Khối {global_idx}"

    return {
        "pageCount": page_count,
        "ocrPages": ocr_pages,
        "pages": pages_meta,
        "blocks": all_blocks,
    }


def cmd_extract(pdf_path: Path, layout_path: Path) -> None:
    t0 = time.time()
    layout_obj = _extract_layout_dict(pdf_path, emit_progress=True)
    all_blocks = layout_obj["blocks"]
    translatable_count = sum(1 for b in all_blocks if b["translate"])
    layout_path.parent.mkdir(parents=True, exist_ok=True)
    layout_path.write_text(json.dumps(layout_obj, ensure_ascii=False), encoding="utf-8")

    elapsed_ms = int((time.time() - t0) * 1000)
    print(
        json.dumps(
            {
                "ok": True,
                "pageCount": layout_obj["pageCount"],
                "ocrPages": int(layout_obj.get("ocrPages", 0)),
                "totalBlocks": len(all_blocks),
                "translatableBlocks": translatable_count,
                "ms": elapsed_ms,
            },
            ensure_ascii=False,
        ),
        flush=True,
    )


def resolve_font_objects() -> dict[tuple[str, bool, bool], fitz.Font]:
    """Loads shared fitz.Font objects once per run for all (family, is_bold, is_italic) combinations."""
    script_dir = Path(__file__).resolve().parent
    app_dir = script_dir.parent
    parent_dir = app_dir.parent
    win_fonts = Path(r"C:\Windows\Fonts")

    candidates_dirs = [
        win_fonts,
        parent_dir / "fonts",
        app_dir / "fonts",
        app_dir / "public" / "fonts",
    ]

    font_cache_by_path: dict[Path, fitz.Font] = {}

    def load_font(fpath: Path) -> fitz.Font | None:
        if not (fpath.exists() and fpath.is_file()):
            return None
        cached = font_cache_by_path.get(fpath)
        if cached is not None:
            return cached
        try:
            font_obj = fitz.Font(fontfile=str(fpath))
            font_cache_by_path[fpath] = font_obj
            return font_obj
        except Exception:
            return None

    def pick_from_dir(
        base_dir: Path,
        names: dict[tuple[str, bool, bool], str],
    ) -> dict[tuple[str, bool, bool], fitz.Font]:
        out: dict[tuple[str, bool, bool], fitz.Font] = {}
        for key, fname in names.items():
            fo = load_font(base_dir / fname)
            if fo is not None:
                out[key] = fo
        return out

    font_map: dict[tuple[str, bool, bool], fitz.Font] = {}

    # 1. Bundled NotoSans / NotoSerif (primary book typography for Vietnamese diacritics)
    for d in candidates_dirs[1:]:
        if (d / "NotoSans-Regular.ttf").exists():
            font_map = pick_from_dir(
                d,
                {
                    ("sans", False, False): "NotoSans-Regular.ttf",
                    ("sans", True, False): "NotoSans-Bold.ttf",
                    ("sans", False, True): "NotoSans-Italic.ttf",
                    ("sans", True, True): "NotoSans-BoldItalic.ttf",
                    ("serif", False, False): "NotoSerif-Regular.ttf",
                    ("serif", True, False): "NotoSerif-Bold.ttf",
                    ("serif", False, True): "NotoSerif-Italic.ttf",
                    ("serif", True, True): "NotoSerif-BoldItalic.ttf",
                },
            )
            if font_map:
                break

    # 2. Windows Segoe UI + Times New Roman (fallback if bundled fonts missing)
    if ("sans", False, False) not in font_map and (win_fonts / "segoeui.ttf").exists() and (win_fonts / "times.ttf").exists():
        font_map = pick_from_dir(
            win_fonts,
            {
                ("sans", False, False): "segoeui.ttf",
                ("sans", True, False): "segoeuib.ttf",
                ("sans", False, True): "segoeuii.ttf",
                ("sans", True, True): "segoeuiz.ttf",
                ("serif", False, False): "times.ttf",
                ("serif", True, False): "timesbd.ttf",
                ("serif", False, True): "timesi.ttf",
                ("serif", True, True): "timesbi.ttf",
            },
        )

    # 3. Fallback DejaVuSans in public/fonts
    if ("sans", False, False) not in font_map:
        for d in candidates_dirs[1:]:
            if (d / "DejaVuSans.ttf").exists():
                font_map = pick_from_dir(
                    d,
                    {
                        ("sans", False, False): "DejaVuSans.ttf",
                        ("sans", True, False): "DejaVuSans-Bold.ttf",
                        ("serif", False, False): "DejaVuSans.ttf",
                        ("serif", True, False): "DejaVuSans-Bold.ttf",
                    },
                )
                if font_map:
                    break

    # Ensure every (family, bold, italic) key resolves cleanly with graceful fallback
    base_sans = font_map.get(("sans", False, False)) or fitz.Font("helv")
    base_serif = font_map.get(("serif", False, False)) or base_sans
    for fam, base_f in (("sans", base_sans), ("serif", base_serif)):
        reg = font_map.setdefault((fam, False, False), base_f)
        bold = font_map.setdefault((fam, True, False), reg)
        ital = font_map.setdefault((fam, False, True), reg)
        font_map.setdefault((fam, True, True), bold if bold is not reg else ital)

    return font_map


def _resolve_non_overlapping_rects(
    trans_entries: list[tuple[dict[str, Any], str]],
    non_trans_rects: list[fitz.Rect],
    page_rect: fitz.Rect,
    min_gap: float = 1.0,
) -> tuple[dict[str, fitz.Rect], int]:
    """Resolves pre-existing overlaps between blocks on a page before text fitting."""
    inset_page = fitz.Rect(
        page_rect.x0 + 1.0,
        page_rect.y0 + 1.0,
        max(page_rect.x0 + 2.0, page_rect.x1 - 1.0),
        max(page_rect.y0 + 2.0, page_rect.y1 - 1.0),
    )

    work_rects: dict[str, fitz.Rect] = {}
    for b, _ in trans_entries:
        r = fitz.Rect(b["bbox"]) & inset_page
        if r.is_empty or r.width < 1.0 or r.height < 1.0:
            rb = fitz.Rect(b["bbox"])
            x0 = max(inset_page.x0, min(inset_page.x1 - 2.0, rb.x0))
            y0 = max(inset_page.y0, min(inset_page.y1 - 2.0, rb.y0))
            x1 = min(inset_page.x1, max(x0 + 2.0, rb.x1))
            y1 = min(inset_page.y1, max(y0 + 2.0, rb.y1))
            r = fitz.Rect(x0, y0, x1, y1)
        work_rects[b["id"]] = r

    resolved_count = 0
    ids = [b["id"] for b, _ in trans_entries]

    for _pass in range(2):
        ids.sort(key=lambda bid: (work_rects[bid].y0, work_rects[bid].x0))
        for i in range(len(ids)):
            id_a = ids[i]
            for j in range(i + 1, len(ids)):
                id_b = ids[j]
                ra = work_rects[id_a]
                rb = work_rects[id_b]
                inter = ra & rb
                if inter.is_empty or inter.width < 0.8 or inter.height < 0.8:
                    continue

                resolved_count += 1
                min_h = max(1.0, min(ra.height, rb.height))
                min_w = max(1.0, min(ra.width, rb.width))
                cx_a = (ra.x0 + ra.x1) / 2.0
                cx_b = (rb.x0 + rb.x1) / 2.0

                # Case A: Vertical nested swallow (e.g., table header cells inside a wide table body block)
                if ra.height >= rb.height:
                    outer_id, inner_id = id_a, id_b
                    outer, inner = ra, rb
                else:
                    outer_id, inner_id = id_b, id_a
                    outer, inner = rb, ra

                if outer.height > inner.height * 1.45 and inter.height >= inner.height * 0.65:
                    if inner.y1 < outer.y1 - 6.0 and (outer.y1 - (inner.y1 + min_gap)) >= max(6.0, outer.height * 0.30):
                        work_rects[outer_id] = fitz.Rect(outer.x0, inner.y1 + min_gap, outer.x1, outer.y1)
                        continue
                    elif inner.y0 > outer.y0 + 6.0 and ((inner.y0 - min_gap) - outer.y0) >= max(6.0, outer.height * 0.30):
                        work_rects[outer_id] = fitz.Rect(outer.x0, outer.y0, outer.x1, inner.y0 - min_gap)
                        continue

                # Case B: Same-row horizontal collision
                if (inter.height / min_h) >= 0.55 and abs(cx_a - cx_b) >= 4.0 and inter.width < min_w * 0.92:
                    if (ra.x0, ra.x1) <= (rb.x0, rb.x1):
                        left_id, right_id = id_a, id_b
                        left, right = ra, rb
                    else:
                        left_id, right_id = id_b, id_a
                        left, right = rb, ra
                    cx_left = (left.x0 + left.x1) / 2.0
                    cx_right = (right.x0 + right.x1) / 2.0
                    if left.x1 > right.x0 and (left.x1 - right.x0) <= min_w * 0.50:
                        split_x = (left.x1 + right.x0) / 2.0
                    else:
                        split_x = (cx_left + cx_right) / 2.0
                    new_lx1 = max(left.x0 + 10.0, min(left.x1, split_x - min_gap / 2.0))
                    new_rx0 = min(right.x1 - 10.0, max(right.x0, new_lx1 + min_gap))
                    if new_lx1 > new_rx0 - min_gap:
                        # Tight horizontal squeeze: rebalance evenly around split if space allows
                        avail = right.x1 - left.x0 - min_gap
                        if avail >= 20.0:
                            half = avail / 2.0
                            new_lx1 = min(left.x1, max(left.x0 + 10.0, left.x0 + half))
                            new_rx0 = max(right.x0, min(right.x1 - 10.0, new_lx1 + min_gap))
                    work_rects[left_id] = fitz.Rect(left.x0, left.y0, max(left.x0 + 2.0, new_lx1), left.y1)
                    work_rects[right_id] = fitz.Rect(min(right.x1 - 2.0, new_rx0), right.y0, right.x1, right.y1)
                    continue

                # Case C: Stacked vertical overlap
                if (ra.y0, ra.y1) <= (rb.y0, rb.y1):
                    top_id, bot_id = id_a, id_b
                    top, bot = ra, rb
                else:
                    top_id, bot_id = id_b, id_a
                    top, bot = rb, ra

                mid_y = (top.y1 + bot.y0) / 2.0
                new_ty1 = max(top.y0 + 4.2, min(top.y1, mid_y - min_gap / 2.0))
                new_by0 = min(bot.y1 - 4.2, max(bot.y0, new_ty1 + min_gap))
                if new_ty1 > new_by0 - min_gap:
                    if top.height >= bot.height:
                        new_ty1 = max(top.y0 + 4.2, new_by0 - min_gap)
                    else:
                        new_by0 = min(bot.y1 - 4.2, new_ty1 + min_gap)
                work_rects[top_id] = fitz.Rect(top.x0, top.y0, top.x1, max(top.y0 + 2.0, new_ty1))
                work_rects[bot_id] = fitz.Rect(bot.x0, min(bot.y1 - 2.0, new_by0), bot.x1, bot.y1)

    # Trim translatable rects away from unredacted non-translated rects
    for bid in ids:
        r = work_rects[bid]
        for nr in non_trans_rects:
            inter = r & nr
            if inter.is_empty or inter.width < 0.8 or inter.height < 0.8:
                continue
            resolved_count += 1
            candidates: list[tuple[float, fitz.Rect]] = []
            # Cut from bottom
            if nr.y0 - min_gap - r.y0 >= 4.2 and nr.y0 > r.y0:
                cand_r = fitz.Rect(r.x0, r.y0, r.x1, nr.y0 - min_gap)
                candidates.append((r.y1 - cand_r.y1, cand_r))
            # Cut from top
            if r.y1 - (nr.y1 + min_gap) >= 4.2 and nr.y1 < r.y1:
                cand_r = fitz.Rect(r.x0, nr.y1 + min_gap, r.x1, r.y1)
                candidates.append((cand_r.y0 - r.y0, cand_r))
            # Cut from right
            if nr.x0 - min_gap - r.x0 >= 10.0 and nr.x0 > r.x0:
                cand_r = fitz.Rect(r.x0, r.y0, nr.x0 - min_gap, r.y1)
                candidates.append((r.x1 - cand_r.x1, cand_r))
            # Cut from left
            if r.x1 - (nr.x1 + min_gap) >= 10.0 and nr.x1 < r.x1:
                cand_r = fitz.Rect(nr.x1 + min_gap, r.y0, r.x1, r.y1)
                candidates.append((cand_r.x0 - r.x0, cand_r))

            valid = [(cut, cr) for cut, cr in candidates if cut >= 0 and cr.width >= 10.0 and cr.height >= 4.2]
            if valid:
                valid.sort(key=lambda item: item[0])
                r = valid[0][1]
        work_rects[bid] = r

    return work_rects, resolved_count


def compute_safe_rect(
    bbox: list[float] | fitz.Rect,
    other_rects: list[fitz.Rect],
    page_rect: fitz.Rect,
    max_expand_y: float = 6.0,
    max_expand_x: float = 2.0,
    min_gap: float = 1.2,
) -> fitz.Rect:
    inset = fitz.Rect(
        page_rect.x0 + 1.0,
        page_rect.y0 + 1.0,
        max(page_rect.x0 + 2.0, page_rect.x1 - 1.0),
        max(page_rect.y0 + 2.0, page_rect.y1 - 1.0),
    )
    r = fitz.Rect(bbox) & inset
    if r.is_empty or r.width < 1.0 or r.height < 1.0:
        rb = fitz.Rect(bbox)
        x0 = max(inset.x0, min(inset.x1 - 2.0, rb.x0))
        y0 = max(inset.y0, min(inset.y1 - 2.0, rb.y0))
        r = fitz.Rect(x0, y0, min(inset.x1, max(x0 + 2.0, rb.x1)), min(inset.y1, max(y0 + 2.0, rb.y1)))

    cand_x1 = min(page_rect.x1 - 2.0, r.x1 + max_expand_x)
    for o in other_rects:
        if o.y0 < r.y1 + 0.5 and o.y1 > r.y0 - 0.5 and o.x0 >= r.x1 - 1.5:
            cand_x1 = min(cand_x1, o.x0 - min_gap)
    cand_x1 = max(r.x1, cand_x1)

    cand_y1 = min(page_rect.y1 - 2.0, r.y1 + max_expand_y)
    for o in other_rects:
        if o.x0 < cand_x1 + 0.5 and o.x1 > r.x0 - 0.5 and o.y0 >= r.y1 - 1.5:
            cand_y1 = min(cand_y1, o.y0 - min_gap)
    cand_y1 = max(r.y1, cand_y1)

    cand = fitz.Rect(r.x0, r.y0, cand_x1, cand_y1)
    for o in other_rects:
        if cand.intersects(o) and not r.intersects(o):
            return r
    return cand


def _estimate_fit_fontsize_fast(
    safe_r: fitz.Rect,
    tr_text: str,
    font_obj: fitz.Font,
    word_cache: dict[str, float],
    max_fs: float,
    min_fs: float,
    lh_mult: float,
    align_code: int,
) -> tuple[float, bool, float]:
    """Fast pure-Python word-wrap binary search using cached font.text_length measurements."""
    width_factor = 0.95 if align_code == fitz.TEXT_ALIGN_JUSTIFY else 0.97
    w_avail = max(4.0, (float(safe_r.width) - 2.0) * width_factor)
    rect_h = float(safe_r.height)
    h_avail = max(2.5, rect_h - 0.5)

    asc = float(font_obj.ascender)
    desc = abs(float(font_obj.descender))
    font_span = max(1.05, asc + desc)

    sp_w = word_cache.get(" ")
    if sp_w is None:
        sp_w = float(font_obj.text_length(" ", fontsize=1.0))
        word_cache[" "] = sp_w

    para_words: list[list[float]] = []
    max_word_w = 0.0
    for p in tr_text.split("\n"):
        ws: list[float] = []
        for tok in p.split():
            tw = word_cache.get(tok)
            if tw is None:
                tw = float(font_obj.text_length(tok, fontsize=1.0))
                word_cache[tok] = tw
            if tw > max_word_w:
                max_word_w = tw
            ws.append(tw)
        para_words.append(ws)

    def eval_fit(fs: float) -> tuple[bool, float]:
        if fs * font_span > rect_h - 0.15:
            return False, float(safe_r.y0) + fs * font_span
        if max_word_w * fs > w_avail * 1.005:
            return False, float(safe_r.y1) + 1.0
        lines = 0
        sp = sp_w * fs
        for ws in para_words:
            if not ws:
                lines += 1
                continue
            cur = ws[0] * fs
            lines += 1
            for ww in ws[1:]:
                nw = ww * fs
                if cur + sp + nw <= w_avail:
                    cur += sp + nw
                else:
                    lines += 1
                    cur = nw
        total_h = max(0, lines - 1) * fs * lh_mult + fs * font_span
        return (total_h <= h_avail + 0.1), float(safe_r.y0) + total_h

    ok_hi, y1_hi = eval_fit(max_fs)
    if ok_hi:
        return max_fs, True, y1_hi

    ok_lo, y1_lo = eval_fit(min_fs)
    if not ok_lo:
        return min_fs, False, y1_lo

    lo = min_fs
    hi = max_fs
    best_fs = min_fs
    best_y1 = y1_lo
    for _ in range(9):
        mid = round((lo + hi) / 2.0, 2)
        if mid <= best_fs + 0.01:
            lo = mid
            continue
        ok_mid, y1_mid = eval_fit(mid)
        if ok_mid:
            best_fs = mid
            best_y1 = y1_mid
            lo = mid
        else:
            hi = mid
    return best_fs, True, best_y1


def _fit_text_in_rect(
    page_rect: fitz.Rect,
    safe_r: fitz.Rect,
    tr_text: str,
    font_obj: fitz.Font,
    orig_fsize: float,
    orig_len: int,
    align_code: int,
    default_lh: float | None,
    min_fs: float = 3.0,
    word_cache: dict[str, float] | None = None,
) -> tuple[float, float | None, bool, float]:
    """Finds the largest font size within [min_fs, orig_fsize] that fits strictly inside safe_r."""
    del page_rect, orig_len
    wc = word_cache if word_cache is not None else {}
    font_span = max(1.05, float(font_obj.ascender) - float(font_obj.descender))
    lh_mult = float(default_lh) if default_lh is not None else font_span

    est_fs, fits_ok, pred_y1 = _estimate_fit_fontsize_fast(
        safe_r,
        tr_text,
        font_obj,
        wc,
        max(min_fs, orig_fsize),
        min_fs,
        lh_mult,
        align_code,
    )
    if fits_ok:
        return est_fs, default_lh, True, pred_y1

    tight_lh = 1.14 if default_lh is not None else 1.10
    est_fs2, fits_ok2, pred_y12 = _estimate_fit_fontsize_fast(
        safe_r,
        tr_text,
        font_obj,
        wc,
        max(min_fs, orig_fsize),
        min_fs,
        tight_lh,
        align_code,
    )
    if fits_ok2:
        return est_fs2, tight_lh, True, pred_y12

    return min_fs, tight_lh, False, pred_y12


def _ensure_min_textbox_rect(
    r: fitz.Rect,
    page_rect: fitz.Rect,
    min_h: float,
    min_w: float = 8.0,
) -> fitz.Rect:
    x0 = max(page_rect.x0 + 1.0, float(r.x0))
    y0 = max(page_rect.y0 + 1.0, float(r.y0))
    x1 = min(page_rect.x1 - 1.0, max(float(r.x1), x0 + min_w))
    if x1 - x0 < min_w:
        x0 = max(page_rect.x0 + 1.0, x1 - min_w)
    y1 = min(page_rect.y1 - 1.0, max(float(r.y1), y0 + min_h))
    if y1 - y0 < min_h:
        y0 = max(page_rect.y0 + 1.0, y1 - min_h)
    return fitz.Rect(x0, y0, max(x0 + 1.0, x1), max(y0 + 1.0, y1))


def _render_pdf_from_layout(
    pdf_path: Path,
    layout: dict[str, Any],
    trans_raw: Any,
    out_path: Path,
    fallback_tr_doc: fitz.Document | None = None,
    fallback_pages: set[int] | None = None,
    emit_progress: bool = True,
) -> dict[str, Any]:
    blocks: list[dict[str, Any]] = layout.get("blocks", [])
    is_list = isinstance(trans_raw, list)

    blocks_by_page: dict[int, list[tuple[int, dict[str, Any]]]] = {}
    for idx, b in enumerate(blocks):
        pno = int(b["page"])
        blocks_by_page.setdefault(pno, []).append((idx, b))

    out_doc = fitz.open(str(pdf_path))
    total_pages = len(out_doc)
    font_map = resolve_font_objects()
    word_caches: dict[tuple[str, bool, bool], dict[str, float]] = {}

    redact_graphics = getattr(fitz, "PDF_REDACT_LINE_ART_NONE", 0)
    redact_images = getattr(fitz, "PDF_REDACT_IMAGE_NONE", 0)
    align_map = {
        "center": fitz.TEXT_ALIGN_CENTER,
        "right": fitz.TEXT_ALIGN_RIGHT,
        "justify": fitz.TEXT_ALIGN_JUSTIFY,
        "left": fitz.TEXT_ALIGN_LEFT,
    }

    rendered_blocks = 0
    tight_blocks = 0
    shrunk_blocks = 0
    resolved_collisions = 0
    fallback_wm_removed = 0

    for pno in range(1, total_pages + 1):
        if fallback_pages and pno in fallback_pages and fallback_tr_doc is not None and pno <= len(fallback_tr_doc):
            fb_page = fallback_tr_doc[pno - 1]
            wm_rects: list[fitz.Rect] = []
            for phrase in ("Machine Translated by Google", "Translated by Google"):
                for r in fb_page.search_for(phrase):
                    wm_rects.append(
                        fitz.Rect(
                            max(0, r.x0 - 2),
                            max(0, r.y0 - 2),
                            min(fb_page.rect.x1, r.x1 + 2),
                            min(fb_page.rect.y1, r.y1 + 2),
                        )
                    )
            if wm_rects:
                for r in wm_rects:
                    fb_page.add_redact_annot(r, fill=(1.0, 1.0, 1.0))
                fb_page.apply_redactions(images=redact_images, graphics=redact_graphics)
                fallback_wm_removed += len(wm_rects)
            out_doc.delete_page(pno - 1)
            out_doc.insert_pdf(fallback_tr_doc, from_page=pno - 1, to_page=pno - 1, start_at=pno - 1)
            if emit_progress and (pno % 5 == 0 or pno == total_pages):
                print(f"PROGRESS {pno}/{total_pages}", flush=True)
            continue

        page = out_doc[pno - 1]
        page_entries = blocks_by_page.get(pno, [])
        trans_entries: list[tuple[dict[str, Any], str]] = []
        redact_only_entries: list[dict[str, Any]] = []

        for idx, b in page_entries:
            if b.get("_redact_only"):
                redact_only_entries.append(b)
                continue
            if not b.get("translate"):
                continue
            if is_list:
                tr_text = str(trans_raw[idx]) if idx < len(trans_raw) else ""
            else:
                tr_text = str(trans_raw.get(b["id"], ""))
            tr_text = sanitize_pdf_text(tr_text)
            if tr_text:
                trans_entries.append((b, tr_text))

        if trans_entries or redact_only_entries:
            digital_redact_blocks = [b for b, _ in trans_entries if not b.get("ocr")] + [
                b for b in redact_only_entries if not b.get("ocr")
            ]
            ocr_cover_blocks = [b for b, _ in trans_entries if b.get("ocr")] + [
                b for b in redact_only_entries if b.get("ocr")
            ]

            # 1a. Redact digital English text using sampled bg_color, preserving images & vector lines
            if digital_redact_blocks:
                for b in digital_redact_blocks:
                    bg_rgb = hex_to_rgb01(b.get("bg_color", "#ffffff"))
                    r = fitz.Rect(b["bbox"])
                    redact_r = fitz.Rect(
                        r.x0 + 0.3,
                        r.y0 + 0.3,
                        max(r.x0 + 1.0, r.x1 - 0.3),
                        max(r.y0 + 1.0, r.y1 - 0.3),
                    )
                    page.add_redact_annot(redact_r, fill=bg_rgb)

                page.apply_redactions(images=redact_images, graphics=redact_graphics)

            # 1b. Cover OCR scan pixels cleanly with paper-matched rectangles before drawing Vietnamese text
            for b in ocr_cover_blocks:
                bg_rgb = hex_to_rgb01(b.get("bg_color", "#ffffff"))
                r = fitz.Rect(b["bbox"])
                cover_r = fitz.Rect(
                    max(page.rect.x0, r.x0 - 0.8),
                    max(page.rect.y0, r.y0 - 0.8),
                    min(page.rect.x1, r.x1 + 0.8),
                    min(page.rect.y1, r.y1 + 0.8),
                )
                page.draw_rect(cover_r, color=None, fill=bg_rgb, overlay=True)

            if not trans_entries:
                if emit_progress and (pno % 5 == 0 or pno == total_pages):
                    print(f"PROGRESS {pno}/{total_pages}", flush=True)
                continue

            page_area = max(1.0, page.rect.get_area())
            obstacle_img_rects = [
                fitz.Rect(im["bbox"])
                for im in page.get_image_info(xrefs=False)
                if (fitz.Rect(im["bbox"]) & page.rect).get_area() < page_area * 0.55
            ]
            non_trans_rects = [
                fitz.Rect(ob["bbox"])
                for _, ob in page_entries
                if not ob.get("translate") and not ob.get("_redact_only")
            ]
            work_rects, page_resolved = _resolve_non_overlapping_rects(
                trans_entries, non_trans_rects, page.rect, min_gap=1.0
            )
            resolved_collisions += page_resolved
            placed_rects: list[fitz.Rect] = []
            page_writers: dict[tuple[float, float, float], fitz.TextWriter] = {}

            # 2. Insert Vietnamese text using shared fitz.Font + batched TextWriter per (page, color)
            for b, tr_text in trans_entries:
                bid = b["id"]
                base_r = work_rects[bid]
                orig_fsize = max(6.0, min(28.0, float(b.get("font_size", 10.0))))
                is_single_line_heading = (
                    b.get("role") == "heading" and (base_r.y1 - base_r.y0) < orig_fsize * 2.2
                )
                exp_x = 90.0 if is_single_line_heading else 2.0
                other_work = [work_rects[ob["id"]] for ob, _ in trans_entries if ob["id"] != bid]
                local_imgs = [
                    ir
                    for ir in obstacle_img_rects
                    if rect_overlap_ratio(b["bbox"], [ir.x0, ir.y0, ir.x1, ir.y1]) <= 0.75
                ]
                obstacles = other_work + non_trans_rects + local_imgs + placed_rects
                safe_r = compute_safe_rect(
                    base_r,
                    obstacles,
                    page.rect,
                    max_expand_y=4.0,
                    max_expand_x=exp_x,
                    min_gap=1.2,
                )

                fam = "serif" if b.get("font_family") == "serif" else "sans"
                fkey = (fam, bool(b.get("is_bold")), bool(b.get("is_italic")))
                font_obj = font_map[fkey]
                wc = word_caches.setdefault(fkey, {})
                text_rgb = hex_to_rgb01(b.get("color", "#000000"))
                raw_align = str(b.get("align", "left")).lower()
                if b.get("role") == "heading" and raw_align == "justify":
                    raw_align = "left"
                align_code = align_map.get(raw_align, fitz.TEXT_ALIGN_LEFT)

                orig_len = len(str(b.get("original") or ""))
                default_lh = (
                    1.18
                    if (fam == "sans" and (float(font_obj.ascender) - float(font_obj.descender)) > 1.22)
                    else None
                )
                min_fs = 2.4 if safe_r.height < 5.2 else 3.0

                best_fsize, best_lh, fits_ok, best_ay1 = _fit_text_in_rect(
                    page.rect,
                    safe_r,
                    tr_text,
                    font_obj,
                    orig_fsize,
                    orig_len,
                    align_code,
                    default_lh,
                    min_fs=min_fs,
                    word_cache=wc,
                )
                best_r = safe_r

                if not fits_ok:
                    free_r = compute_safe_rect(
                        base_r,
                        obstacles,
                        page.rect,
                        max_expand_y=28.0,
                        max_expand_x=(110.0 if is_single_line_heading else 8.0),
                        min_gap=1.2,
                    )
                    if free_r.height > safe_r.height + 0.8 or free_r.width > safe_r.width + 0.8:
                        free_fs, free_lh, free_ok, free_ay1 = _fit_text_in_rect(
                            page.rect,
                            free_r,
                            tr_text,
                            font_obj,
                            orig_fsize,
                            orig_len,
                            align_code,
                            default_lh,
                            min_fs=2.4,
                            word_cache=wc,
                        )
                        if free_ok or free_fs >= best_fsize:
                            best_r = free_r
                            best_fsize = free_fs
                            best_lh = free_lh
                            fits_ok = free_ok
                            best_ay1 = free_ay1

                    if not fits_ok:
                        ultra_fs, ultra_lh, ultra_ok, ultra_ay1 = _fit_text_in_rect(
                            page.rect,
                            best_r,
                            tr_text,
                            font_obj,
                            min(orig_fsize, best_fsize),
                            orig_len,
                            align_code,
                            1.08,
                            min_fs=2.2,
                            word_cache=wc,
                        )
                        if ultra_ok or ultra_fs >= 2.2:
                            best_fsize = ultra_fs
                            best_lh = ultra_lh
                            fits_ok = ultra_ok
                            best_ay1 = ultra_ay1
                        if not fits_ok:
                            tight_blocks += 1

                writer = page_writers.get(text_rgb)
                if writer is None:
                    writer = fitz.TextWriter(page.rect, color=text_rgb)
                    page_writers[text_rgb] = writer
                placed_ok = False
                actual_y1 = best_ay1
                try:
                    writer.fill_textbox(
                        best_r,
                        tr_text,
                        font=font_obj,
                        fontsize=best_fsize,
                        lineheight=best_lh,
                        align=align_code,
                    )
                    if writer.last_point is not None:
                        actual_y1 = float(writer.last_point.y) + abs(float(font_obj.descender)) * best_fsize
                    placed_ok = True
                except ValueError:
                    fspan = max(1.05, float(font_obj.ascender) - float(font_obj.descender))
                    retry_fs = max(2.0, min(best_fsize * 0.78, (float(best_r.height) - 0.3) / fspan))
                    try:
                        writer.fill_textbox(
                            best_r,
                            tr_text,
                            font=font_obj,
                            fontsize=retry_fs,
                            lineheight=1.02,
                            align=align_code,
                        )
                        best_fsize = retry_fs
                        if writer.last_point is not None:
                            actual_y1 = float(writer.last_point.y) + abs(float(font_obj.descender)) * best_fsize
                        placed_ok = True
                    except ValueError:
                        placed_ok = False
                if placed_ok:
                    rendered_blocks += 1
                    if best_fsize < orig_fsize - 0.15:
                        shrunk_blocks += 1
                    placed_rects.append(
                        fitz.Rect(
                            best_r.x0,
                            best_r.y0,
                            best_r.x1,
                            max(best_r.y0 + 2.0, min(best_r.y1, actual_y1)),
                        )
                    )

            for writer in page_writers.values():
                writer.write_text(page)

        if emit_progress and (pno % 5 == 0 or pno == total_pages):
            print(f"PROGRESS {pno}/{total_pages}", flush=True)

    if emit_progress:
        print("PROGRESS SAVING", flush=True)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        out_doc.subset_fonts()
    except Exception:
        pass
    out_doc.save(str(out_path), garbage=2, deflate=True, use_objstms=True)
    out_doc.close()

    output_bytes = out_path.stat().st_size if out_path.exists() else 0
    return {
        "outputPages": total_pages,
        "renderedBlocks": rendered_blocks,
        "tightBlocks": tight_blocks,
        "shrunkBlocks": shrunk_blocks,
        "resolvedCollisions": resolved_collisions,
        "fallbackWmRemoved": fallback_wm_removed,
        "outputBytes": output_bytes,
    }


def cmd_render(pdf_path: Path, layout_path: Path, translations_path: Path, out_path: Path) -> None:
    t0 = time.time()
    layout = json.loads(layout_path.read_text(encoding="utf-8"))
    trans_raw = json.loads(translations_path.read_text(encoding="utf-8"))
    res = _render_pdf_from_layout(pdf_path, layout, trans_raw, out_path, emit_progress=True)
    elapsed_ms = int((time.time() - t0) * 1000)
    print(
        json.dumps(
            {
                "ok": True,
                "outputPages": res["outputPages"],
                "renderedBlocks": res["renderedBlocks"],
                "tightBlocks": res["tightBlocks"],
                "shrunkBlocks": res["shrunkBlocks"],
                "resolvedCollisions": res["resolvedCollisions"],
                "outputBytes": res["outputBytes"],
                "ms": elapsed_ms,
            },
            ensure_ascii=False,
        ),
        flush=True,
    )


def _set_run_font_all(run: Any, font_name: str) -> None:
    from docx.oxml.ns import qn

    run.font.name = font_name
    rpr = run._r.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        from docx.oxml import OxmlElement

        rfonts = OxmlElement("w:rFonts")
        rpr.insert(0, rfonts)
    for attr in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
        rfonts.set(qn(attr), font_name)


def _add_bottom_border(paragraph: Any, hex_color: str = "0f4c5c", size_eighth_pt: int = 8) -> None:
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    ppr = paragraph._p.get_or_add_pPr()
    pbdr = OxmlElement("w:pBdr")
    bottom = OxmlElement("w:bottom")
    bottom.set(qn("w:val"), "single")
    bottom.set(qn("w:sz"), str(size_eighth_pt))
    bottom.set(qn("w:space"), "4")
    bottom.set(qn("w:color"), hex_color)
    pbdr.append(bottom)
    ppr.append(pbdr)


def _extract_merged_page_images(
    page: fitz.Page,
    has_meaningful_text: bool,
) -> list[fitz.Rect]:
    prect = page.rect
    raw_rects: list[fitz.Rect] = []
    for im in page.get_image_info(xrefs=True):
        ib = im.get("bbox")
        if not ib or len(ib) != 4:
            continue
        r = fitz.Rect(ib) & prect
        w, h = r.width, r.height
        if w < 45 or h < 45:
            continue
        if w / max(h, 1.0) > 12.0 or h / max(w, 1.0) > 12.0:
            continue
        if has_meaningful_text and w > prect.width * 0.92 and h > prect.height * 0.92:
            continue
        raw_rects.append(r)

    if not raw_rects:
        return []

    def rects_close_or_overlap(a: fitz.Rect, b: fitz.Rect, gap: float = 10.0) -> bool:
        return not (
            a.x1 + gap < b.x0
            or b.x1 + gap < a.x0
            or a.y1 + gap < b.y0
            or b.y1 + gap < a.y0
        )

    merged = list(raw_rects)
    changed = True
    while changed:
        changed = False
        next_list: list[fitz.Rect] = []
        used = [False] * len(merged)
        for i in range(len(merged)):
            if used[i]:
                continue
            cur = fitz.Rect(merged[i])
            used[i] = True
            growing = True
            while growing:
                growing = False
                for j in range(len(merged)):
                    if not used[j] and rects_close_or_overlap(cur, merged[j], 10.0):
                        cur |= merged[j]
                        used[j] = True
                        growing = True
                        changed = True
            next_list.append(cur)
        merged = next_list

    # Filter again after merging in case tiny tiles formed a valid figure or full-page backdrop
    final_rects: list[fitz.Rect] = []
    for r in merged:
        r = fitz.Rect(
            max(prect.x0, r.x0 - 1.5),
            max(prect.y0, r.y0 - 1.5),
            min(prect.x1, r.x1 + 1.5),
            min(prect.y1, r.y1 + 1.5),
        )
        if r.width < 45 or r.height < 45:
            continue
        if has_meaningful_text and r.width > prect.width * 0.92 and r.height > prect.height * 0.92:
            continue
        final_rects.append(r)

    final_rects.sort(key=lambda rr: (rr.y0, rr.x0))
    return final_rects


def _find_image_insert_pos(
    img_rect: fitz.Rect,
    text_items: list[dict[str, Any]],
    page_width: float,
) -> int:
    if not text_items:
        return 0

    def x_overlap(a: list[float], b: fitz.Rect) -> float:
        ix0 = max(a[0], b.x0)
        ix1 = min(a[2], b.x1)
        return max(0.0, ix1 - ix0)

    # 1. Prefer caption directly below or directly above the figure
    best_cap_pos: int | None = None
    best_cap_dist = 1e9
    for idx, it in enumerate(text_items):
        txt = it["text"]
        is_cap = it.get("role") == "caption" or bool(
            re.match(r"^(?:Hình|HÌNH|Fig\.?|Figure|Bảng|BẢNG|Table)\s*\d*", txt, re.IGNORECASE)
        )
        if not is_cap:
            continue
        tb = it["bbox"]
        ov = x_overlap(tb, img_rect)
        full_span = img_rect.width > page_width * 0.55 or (tb[2] - tb[0]) > page_width * 0.55
        if ov <= 10 and not full_span:
            continue
        # Caption below image -> insert image right BEFORE caption
        if tb[1] >= img_rect.y1 - 12:
            dist = abs(tb[1] - img_rect.y1)
            if dist < 120 and dist < best_cap_dist:
                best_cap_dist = dist
                best_cap_pos = idx
        # Caption above image -> insert image right AFTER caption
        elif tb[3] <= img_rect.y0 + 12:
            dist = abs(img_rect.y0 - tb[3])
            if dist < 60 and dist < best_cap_dist:
                best_cap_dist = dist
                best_cap_pos = idx + 1

    if best_cap_pos is not None:
        return best_cap_pos

    # 2. Insert before first text block below image in matching column/horizontal band
    img_cx = (img_rect.x0 + img_rect.x1) / 2.0
    is_full_img = img_rect.width > page_width * 0.62
    for idx, it in enumerate(text_items):
        tb = it["bbox"]
        tb_cx = (tb[0] + tb[2]) / 2.0
        same_col = is_full_img or (tb[2] - tb[0]) > page_width * 0.62 or abs(tb_cx - img_cx) < page_width * 0.35
        if same_col and tb[1] >= img_rect.y1 - 10:
            return idx

    return len(text_items)


def _export_docx_from_layout(
    pdf_path: Path,
    layout: dict[str, Any],
    trans_raw: Any,
    out_path: Path,
    title: str = "",
    emit_progress: bool = True,
    fallback_tr_doc: fitz.Document | None = None,
    fallback_pages: set[int] | None = None,
) -> dict[str, Any]:
    try:
        from docx import Document
        from docx.enum.text import WD_ALIGN_PARAGRAPH
        from docx.shared import Cm, Inches, Mm, Pt, RGBColor
    except ImportError as exc:
        sys.stderr.write(
            f"Thiếu thư viện python-docx trong Python venv ({exc}). Hãy cài python-docx trước khi xuất Word.\n"
        )
        sys.exit(1)

    blocks: list[dict[str, Any]] = layout.get("blocks", [])
    is_list = isinstance(trans_raw, list)

    blocks_by_page: dict[int, list[tuple[int, dict[str, Any]]]] = {}
    for idx, b in enumerate(blocks):
        pno = int(b["page"])
        blocks_by_page.setdefault(pno, []).append((idx, b))

    src_doc = fitz.open(str(pdf_path))
    total_pages = len(src_doc)

    doc = Document()
    section = doc.sections[0]
    section.page_width = Mm(210)
    section.page_height = Mm(297)
    section.top_margin = Cm(2.0)
    section.bottom_margin = Cm(2.0)
    section.left_margin = Cm(2.2)
    section.right_margin = Cm(2.2)

    normal_style = doc.styles["Normal"]
    normal_style.font.name = "Times New Roman"
    normal_style.font.size = Pt(11.5)
    normal_style.font.color.rgb = RGBColor(0x1A, 0x1A, 0x1A)
    normal_style.paragraph_format.line_spacing = 1.22
    normal_style.paragraph_format.space_after = Pt(5)

    clean_title = sanitize_xml_text(sanitize_pdf_text(title.strip())) or sanitize_xml_text(pdf_path.stem)
    p_title = doc.add_paragraph()
    p_title.paragraph_format.space_before = Pt(0)
    p_title.paragraph_format.space_after = Pt(2)
    r_title = p_title.add_run(clean_title)
    _set_run_font_all(r_title, "Times New Roman")
    r_title.bold = True
    r_title.font.size = Pt(16)
    r_title.font.color.rgb = RGBColor(0x0F, 0x4C, 0x5C)

    p_sub = doc.add_paragraph()
    p_sub.paragraph_format.space_after = Pt(10)
    r_sub = p_sub.add_run("Bản dịch tiếng Việt (xuất kèm hình minh họa từ PDF gốc)")
    _set_run_font_all(r_sub, "Times New Roman")
    r_sub.italic = True
    r_sub.font.size = Pt(9.5)
    r_sub.font.color.rgb = RGBColor(0x64, 0x74, 0x8B)
    _add_bottom_border(p_sub, "0f4c5c", 6)

    rendered_blocks = 0
    image_count = 0

    for pno in range(1, total_pages + 1):
        page = src_doc[pno - 1]
        prect = page.rect
        page_entries = blocks_by_page.get(pno, [])

        text_items: list[dict[str, Any]] = []
        meaningful_chars = 0
        if fallback_pages and pno in fallback_pages and fallback_tr_doc is not None and pno <= len(fallback_tr_doc):
            fb_page = fallback_tr_doc[pno - 1]
            fb_blocks = [tb for tb in fb_page.get_text("blocks") if len(tb) >= 5 and (len(tb) < 7 or tb[6] == 0)]
            fb_blocks.sort(key=lambda tb: (0 if (tb[0] + tb[2]) / 2 < fb_page.rect.width * 0.48 else 1, tb[1]) if (tb[2] - tb[0]) < fb_page.rect.width * 0.6 else (-1, tb[1]))
            for tb in fb_blocks:
                txt = sanitize_xml_text(sanitize_pdf_text(str(tb[4])))
                if not txt:
                    continue
                low = txt.lower()
                if "machine translated by google" in low or "translated by google" in low:
                    continue
                bx0, by0, bx1, by1 = float(tb[0]), float(tb[1]), float(tb[2]), float(tb[3])
                if (by1 < prect.height * 0.08 or by0 > prect.height * 0.92) and re.fullmatch(
                    r"\d{1,4}|[ivxlcdm]{1,6}", txt, re.IGNORECASE
                ):
                    continue
                meaningful_chars += len(txt)
                text_items.append(
                    {
                        "kind": "text",
                        "text": txt,
                        "bbox": [bx0, by0, bx1, by1],
                        "role": "body",
                        "font_size": 11.5,
                        "is_bold": False,
                        "is_italic": False,
                        "toc": False,
                    }
                )
        else:
            for idx, b in page_entries:
                role = str(b.get("role") or "body")
                if role in ("header", "footer", "header_footer"):
                    continue
                bx0, by0, bx1, by1 = b.get("bbox", [0, 0, 0, 0])
                raw_orig = str(b.get("original") or "")
                if is_list and b.get("translate"):
                    cand = str(trans_raw[idx]) if idx < len(trans_raw) else raw_orig
                elif not is_list and b.get("translate"):
                    cand = str(trans_raw.get(b["id"], raw_orig))
                else:
                    cand = raw_orig
                txt = sanitize_xml_text(sanitize_pdf_text(cand or raw_orig))
                if not txt:
                    continue
                meaningful_chars += len(txt)
                # Skip stray standalone page numbers near top/bottom edge
                if (by1 < prect.height * 0.08 or by0 > prect.height * 0.92) and re.fullmatch(
                    r"\d{1,4}|[ivxlcdm]{1,6}", txt, re.IGNORECASE
                ):
                    continue
                text_items.append(
                    {
                        "kind": "text",
                        "text": txt,
                        "bbox": b.get("bbox", [0, 0, 0, 0]),
                        "role": role,
                        "font_size": float(b.get("font_size", 10.5)),
                        "is_bold": bool(b.get("is_bold", False)),
                        "is_italic": bool(b.get("is_italic", False)),
                        "toc": bool(b.get("toc", False)),
                    }
                )

        img_rects = _extract_merged_page_images(page, has_meaningful_text=(meaningful_chars >= 60))
        if not text_items and not img_rects:
            if pno % 5 == 0 or pno == total_pages:
                print(f"PROGRESS {pno}/{total_pages}", flush=True)
            continue

        # Page marker header (skip empty pages automatically)
        p_marker = doc.add_paragraph()
        p_marker.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        p_marker.paragraph_format.space_before = Pt(6)
        p_marker.paragraph_format.space_after = Pt(3)
        r_mk = p_marker.add_run(f"— Trang {pno} —")
        _set_run_font_all(r_mk, "Times New Roman")
        r_mk.font.size = Pt(8.5)
        r_mk.font.color.rgb = RGBColor(0x94, 0xA3, 0xB8)

        # Interleave images at computed positions relative to text items
        inserts_before: dict[int, list[fitz.Rect]] = {}
        for ir in img_rects:
            pos = _find_image_insert_pos(ir, text_items, prect.width)
            inserts_before.setdefault(pos, []).append(ir)

        combined: list[dict[str, Any]] = []
        for idx in range(len(text_items) + 1):
            for ir in inserts_before.get(idx, []):
                combined.append({"kind": "image", "rect": ir})
            if idx < len(text_items):
                combined.append(text_items[idx])

        prev_was_image = False
        for item in combined:
            if item["kind"] == "image":
                ir: fitz.Rect = item["rect"]
                try:
                    pix = page.get_pixmap(clip=ir, dpi=150, alpha=False)
                    if pix.width < 12 or pix.height < 12:
                        continue
                    img_bytes = pix.tobytes("jpeg", jpg_quality=88)
                    width_in = max(2.2, min(6.0, ir.width / 72.0))
                    aspect = ir.height / max(1.0, ir.width)
                    if width_in * aspect > 8.2:
                        width_in = max(1.5, 8.2 / max(0.1, aspect))
                    p_img = doc.add_paragraph()
                    p_img.alignment = WD_ALIGN_PARAGRAPH.CENTER
                    p_img.paragraph_format.space_before = Pt(6)
                    p_img.paragraph_format.space_after = Pt(4)
                    run_img = p_img.add_run()
                    run_img.add_picture(io.BytesIO(img_bytes), width=Inches(width_in))
                    image_count += 1
                    prev_was_image = True
                except Exception:
                    prev_was_image = False
                continue

            txt = item["text"]
            role = item["role"]
            fsize = item["font_size"]
            is_bold = item["is_bold"]
            is_italic = item["is_italic"]
            is_toc = item["toc"]

            is_heading = (role == "heading") or (is_bold and fsize >= 13.5 and len(txt) < 180)
            is_caption = (role == "caption") or bool(
                re.match(r"^(?:Hình|HÌNH|Fig\.?|Figure|Bảng|BẢNG|Table)\s*\d*", txt, re.IGNORECASE)
            )
            is_bullet = bool(re.match(r"^[•\-\*–]\s+", txt))

            p = doc.add_paragraph()
            if is_heading:
                p.paragraph_format.keep_with_next = True
                p.paragraph_format.space_before = Pt(10)
                p.paragraph_format.space_after = Pt(4)
                p.alignment = WD_ALIGN_PARAGRAPH.LEFT
            elif is_caption:
                p.paragraph_format.space_before = Pt(2)
                p.paragraph_format.space_after = Pt(6)
                p.alignment = WD_ALIGN_PARAGRAPH.CENTER if prev_was_image else WD_ALIGN_PARAGRAPH.LEFT
            elif is_toc:
                p.paragraph_format.space_after = Pt(2)
                p.alignment = WD_ALIGN_PARAGRAPH.LEFT
            else:
                if is_bullet:
                    p.paragraph_format.left_indent = Cm(0.5)
                p.alignment = (
                    WD_ALIGN_PARAGRAPH.JUSTIFY
                    if (len(txt) >= 120 and not is_bullet)
                    else WD_ALIGN_PARAGRAPH.LEFT
                )

            run = p.add_run(txt)
            _set_run_font_all(run, "Times New Roman")

            if is_heading:
                run.bold = True
                run.font.color.rgb = RGBColor(0x0F, 0x4C, 0x5C)
                run.font.size = Pt(15 if fsize >= 17 else 13 if fsize >= 13 else 11.5)
            elif is_caption:
                run.italic = True
                run.font.size = Pt(10)
                run.font.color.rgb = RGBColor(0x33, 0x41, 0x55)
            elif is_toc:
                run.font.size = Pt(10.5)
                run.font.color.rgb = RGBColor(0x1E, 0x29, 0x3B)
            else:
                run.bold = is_bold
                run.italic = is_italic
                run.font.size = Pt(11.5)
                run.font.color.rgb = RGBColor(0x1A, 0x1A, 0x1A)

            rendered_blocks += 1
            prev_was_image = False

        if emit_progress and (pno % 5 == 0 or pno == total_pages):
            print(f"PROGRESS {pno}/{total_pages}", flush=True)

    src_doc.close()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(out_path))
    output_bytes = out_path.stat().st_size if out_path.exists() else 0
    return {
        "outputPages": total_pages,
        "renderedBlocks": rendered_blocks,
        "imageCount": image_count,
        "outputBytes": output_bytes,
    }


def cmd_export_docx(
    pdf_path: Path,
    layout_path: Path,
    translations_path: Path,
    out_path: Path,
    title: str = "",
) -> None:
    t0 = time.time()
    layout = json.loads(layout_path.read_text(encoding="utf-8"))
    trans_raw = json.loads(translations_path.read_text(encoding="utf-8"))
    res = _export_docx_from_layout(pdf_path, layout, trans_raw, out_path, title, emit_progress=True)
    elapsed_ms = int((time.time() - t0) * 1000)
    print(
        json.dumps(
            {
                "ok": True,
                "outputPages": res["outputPages"],
                "renderedBlocks": res["renderedBlocks"],
                "imageCount": res["imageCount"],
                "outputBytes": res["outputBytes"],
                "ms": elapsed_ms,
            },
            ensure_ascii=False,
        ),
        flush=True,
    )


def _strip_all_images_in_doc(doc: fitz.Document) -> int:
    """Replaces all embedded /Image XObjects with a 1x1 white DeviceGray pixel to strip images while preserving text & coordinates."""
    stripped = 0
    for xref in range(1, doc.xref_length()):
        try:
            st = doc.xref_get_key(xref, "Subtype")
            if st and st[1] == "/Image":
                doc.xref_set_key(xref, "Width", "1")
                doc.xref_set_key(xref, "Height", "1")
                doc.xref_set_key(xref, "ColorSpace", "/DeviceGray")
                doc.xref_set_key(xref, "BitsPerComponent", "8")
                doc.xref_set_key(xref, "Filter", "null")
                doc.xref_set_key(xref, "DecodeParms", "null")
                doc.xref_set_key(xref, "SMask", "null")
                doc.xref_set_key(xref, "Mask", "null")
                doc.update_stream(xref, b"\xff")
                stripped += 1
        except Exception:
            pass
    return stripped


def cmd_split_for_web(pdf_path: Path, out_dir: Path, max_mb: float = 4.5, max_pages: int = 150) -> None:
    t0 = time.time()
    doc = fitz.open(str(pdf_path))
    total_pages = len(doc)
    out_dir.mkdir(parents=True, exist_ok=True)
    max_bytes = max(512 * 1024, int(max_mb * 1024 * 1024))
    max_pg = max(1, int(max_pages))

    _strip_all_images_in_doc(doc)

    parts: list[dict[str, Any]] = []
    start = 0
    part_idx = 1

    while start < total_pages:
        end = min(total_pages - 1, start + max_pg - 1)
        raw_bytes = b""
        while True:
            sub = fitz.open()
            sub.insert_pdf(doc, from_page=start, to_page=end)
            raw_bytes = sub.tobytes(garbage=4, deflate=True)
            sub.close()
            if len(raw_bytes) <= max_bytes or end <= start:
                break
            span = end - start + 1
            next_span = max(1, span // 2)
            end = start + next_span - 1

        latin_chars = 0
        for pno in range(start, end + 1):
            txt = doc[pno].get_text("text")
            latin_chars += sum(1 for ch in txt if ("A" <= ch <= "Z") or ("a" <= ch <= "z"))

        fname = f"part_{part_idx:02d}_p{start + 1:03d}-{end + 1:03d}.pdf"
        part_path = out_dir / fname
        part_path.write_bytes(raw_bytes)
        parts.append(
            {
                "index": part_idx,
                "fileName": fname,
                "startPage": start + 1,
                "endPage": end + 1,
                "pageCount": end - start + 1,
                "sizeBytes": len(raw_bytes),
                "hasText": latin_chars >= 10,
            }
        )
        start = end + 1
        part_idx += 1
        print(f"PROGRESS {start}/{total_pages}", flush=True)

    doc.close()
    elapsed_ms = int((time.time() - t0) * 1000)
    print(
        json.dumps(
            {
                "ok": True,
                "totalPages": total_pages,
                "parts": parts,
                "ms": elapsed_ms,
            },
            ensure_ascii=False,
        ),
        flush=True,
    )


def _map_google_page_to_source_blocks(
    tr_page: fitz.Page,
    src_rect: fitz.Rect,
    page_blocks: list[dict[str, Any]],
) -> tuple[dict[str, str], float]:
    sx = src_rect.width / max(1.0, tr_page.rect.width)
    sy = src_rect.height / max(1.0, tr_page.rect.height)

    t_lines: list[tuple[fitz.Rect, str]] = []
    for rb in tr_page.get_text("dict").get("blocks", []):
        if rb.get("type") != 0:
            continue
        for ln in rb.get("lines", []):
            txt = "".join(str(sp.get("text", "")) for sp in ln.get("spans", []))
            txt = re.sub(r"[ \t]{2,}", " ", txt).strip()
            if not txt:
                continue
            low = txt.lower()
            if "machine translated by google" in low or "translated by google" in low:
                continue
            lb = ln.get("bbox")
            if not lb or len(lb) != 4:
                continue
            lr = fitz.Rect(lb[0] * sx, lb[1] * sy, lb[2] * sx, lb[3] * sy)
            t_lines.append((lr, txt))

    if not page_blocks:
        return {}, 0.0

    src_rects = [fitz.Rect(b["bbox"]) for b in page_blocks]
    assigned: dict[int, list[tuple[float, float, str]]] = {i: [] for i in range(len(page_blocks))}

    for lr, ltxt in t_lines:
        l_area = max(1.0, lr.get_area())
        l_cx = (lr.x0 + lr.x1) / 2.0
        l_cy = (lr.y0 + lr.y1) / 2.0

        best_idx = -1
        best_ov = 0.0
        best_dist = 1e9

        for i, sr in enumerate(src_rects):
            exp = fitz.Rect(sr.x0 - 3.0, sr.y0 - 3.0, sr.x1 + 3.0, sr.y1 + 3.0)
            inter = lr & exp
            if not inter.is_empty:
                ov = inter.get_area() / l_area
                if ov >= 0.15:
                    s_cx = (sr.x0 + sr.x1) / 2.0
                    s_cy = (sr.y0 + sr.y1) / 2.0
                    dist = ((l_cx - s_cx) ** 2 + (l_cy - s_cy) ** 2) ** 0.5
                    if ov > best_ov + 1e-6 or (abs(ov - best_ov) <= 1e-6 and dist < best_dist):
                        best_ov = ov
                        best_dist = dist
                        best_idx = i

        if best_idx < 0:
            best_gap = 1e9
            lw = max(1.0, lr.width)
            for i, sr in enumerate(src_rects):
                horiz_ov = min(lr.x1, sr.x1) - max(lr.x0, sr.x0)
                if horiz_ov < 0.35 * min(lw, max(1.0, sr.width)):
                    continue
                vgap = 0.0 if lr.y0 <= sr.y1 and lr.y1 >= sr.y0 else min(abs(lr.y0 - sr.y1), abs(sr.y0 - lr.y1))
                if vgap <= 14.0 and vgap < best_gap:
                    best_gap = vgap
                    best_idx = i

        if best_idx >= 0:
            assigned[best_idx].append((lr.y0, lr.x0, ltxt))

    block_texts: list[str] = []
    for i in range(len(page_blocks)):
        items = assigned[i]
        items.sort(key=lambda t: (round(t[0] / 3.0), t[1]))
        joined = re.sub(r"\s{2,}", " ", " ".join(it[2] for it in items)).strip()
        block_texts.append(joined)

    # Spillover re-attachment within same column
    trans_indices = [
        i for i, b in enumerate(page_blocks)
        if b.get("translate") and b.get("role") != "heading" and not b.get("toc")
    ]
    for pos in range(len(trans_indices) - 1):
        i_prev = trans_indices[pos]
        i_next = trans_indices[pos + 1]
        prev_txt = block_texts[i_prev]
        next_txt = block_texts[i_next]
        if not prev_txt or not next_txt:
            continue
        r_prev = src_rects[i_prev]
        r_next = src_rects[i_next]
        horiz_ov = min(r_prev.x1, r_next.x1) - max(r_prev.x0, r_next.x0)
        if horiz_ov < 0.35 * min(max(1.0, r_prev.width), max(1.0, r_next.width)):
            continue
        if r_next.y0 < r_prev.y0:
            continue
        if re.search(r"[.?!:…»”\"']\s*$", prev_txt):
            continue
        if not re.match(r"^[a-zàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ,;)\]]", next_txt):
            continue

        m_end = re.search(r"([.?!])\s+(?=[A-ZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ“\"(\[])", next_txt)
        absorbed = False
        if m_end:
            frag = next_txt[: m_end.end(1)].strip()
            rest = next_txt[m_end.end() :].strip()
            block_texts[i_prev] = f"{prev_txt} {frag}".strip()
            block_texts[i_next] = rest
            absorbed = (rest == "")
        elif len(next_txt.split()) <= 8:
            block_texts[i_prev] = f"{prev_txt} {next_txt}".strip()
            block_texts[i_next] = ""
            absorbed = True

        if absorbed:
            page_blocks[i_next]["_redact_only"] = True
            u_bb = [
                min(r_prev.x0, r_next.x0),
                min(r_prev.y0, r_next.y0),
                max(r_prev.x1, r_next.x1),
                max(r_prev.y1, r_next.y1),
            ]
            swallows_other = any(
                k not in (i_prev, i_next)
                and rect_overlap_ratio(u_bb, page_blocks[k]["bbox"]) > 0.15
                and rect_overlap_ratio(page_blocks[i_prev]["bbox"], page_blocks[k]["bbox"]) <= 0.15
                and rect_overlap_ratio(page_blocks[i_next]["bbox"], page_blocks[k]["bbox"]) <= 0.15
                for k in range(len(page_blocks))
            )
            if not swallows_other:
                page_blocks[i_prev]["bbox"] = [round(x, 2) for x in u_bb]
                src_rects[i_prev] = fitz.Rect(u_bb)

    mapped_by_id: dict[str, str] = {}
    trans_total = 0
    trans_matched = 0
    for i, b in enumerate(page_blocks):
        if b.get("translate"):
            trans_total += 1
            val = block_texts[i]
            if val:
                mapped_by_id[b["id"]] = val
                trans_matched += 1

    match_ratio = (trans_matched / trans_total) if trans_total > 0 else 1.0
    return mapped_by_id, match_ratio


def cmd_merge_web_translated(
    parts_json_path: Path,
    out_pdf_path: Path,
    out_docx_path_str: str = "",
    title: str = "",
    source_pdf_path_str: str = "",
) -> None:
    t0 = time.time()
    part_paths = [Path(p) for p in json.loads(parts_json_path.read_text(encoding="utf-8"))]
    merged = fitz.open()
    for p in part_paths:
        if p.exists():
            sub = fitz.open(str(p))
            merged.insert_pdf(sub)
            sub.close()

    total_pages = len(merged)
    source_path = Path(source_pdf_path_str) if source_pdf_path_str.strip() else None

    if source_path is not None and source_path.exists():
        src_probe = fitz.open(str(source_path))
        src_count = len(src_probe)
        src_rects = [src_probe[i].rect for i in range(src_count)]
        src_probe.close()

        if src_count == total_pages and total_pages > 0:
            print("PROGRESS_STAGE extract", flush=True)
            layout = _extract_layout_dict(source_path, emit_progress=True)
            blocks_by_page: dict[int, list[dict[str, Any]]] = {}
            for b in layout.get("blocks", []):
                blocks_by_page.setdefault(int(b["page"]), []).append(b)

            translations_map: dict[str, str] = {}
            restyled_pages = 0
            fallback_pages: set[int] = set()

            print("PROGRESS_STAGE map", flush=True)
            for pno in range(1, total_pages + 1):
                pblocks = blocks_by_page.get(pno, [])
                trans_blocks = [b for b in pblocks if b.get("translate")]
                tr_page = merged[pno - 1]
                if trans_blocks:
                    mapped_p, _ratio = _map_google_page_to_source_blocks(tr_page, src_rects[pno - 1], pblocks)
                    if mapped_p:
                        translations_map.update(mapped_p)
                        restyled_pages += 1
                if pno % 25 == 0 or pno == total_pages:
                    print(f"PROGRESS {pno}/{total_pages}", flush=True)

            print("PROGRESS_STAGE render", flush=True)
            ren_res = _render_pdf_from_layout(
                source_path,
                layout,
                translations_map,
                out_pdf_path,
                fallback_tr_doc=None,
                fallback_pages=set(),
                emit_progress=True,
            )

            docx_bytes = 0
            image_count = 0
            if out_docx_path_str.strip():
                print("PROGRESS_STAGE docx", flush=True)
                docx_res = _export_docx_from_layout(
                    source_path,
                    layout,
                    translations_map,
                    Path(out_docx_path_str),
                    title,
                    emit_progress=True,
                    fallback_tr_doc=merged,
                    fallback_pages=fallback_pages,
                )
                docx_bytes = int(docx_res["outputBytes"])
                image_count = int(docx_res["imageCount"])
            merged.close()

            elapsed_ms = int((time.time() - t0) * 1000)
            watermarks_removed = restyled_pages + int(ren_res.get("fallbackWmRemoved", 0))
            print(
                json.dumps(
                    {
                        "ok": True,
                        "totalPages": total_pages,
                        "watermarksRemoved": watermarks_removed,
                        "restyledPages": restyled_pages,
                        "fallbackPages": len(fallback_pages),
                        "restyleMode": "book_fonts",
                        "pdfBytes": ren_res["outputBytes"],
                        "docxBytes": docx_bytes,
                        "imageCount": image_count,
                        "ms": elapsed_ms,
                    },
                    ensure_ascii=False,
                ),
                flush=True,
            )
            return

    watermarks_removed = 0
    redact_graphics = getattr(fitz, "PDF_REDACT_LINE_ART_NONE", 0)
    redact_images = getattr(fitz, "PDF_REDACT_IMAGE_NONE", 0)

    docx_doc = None
    image_count = 0
    if out_docx_path_str.strip():
        from docx import Document
        from docx.enum.text import WD_ALIGN_PARAGRAPH
        from docx.shared import Cm, Inches, Mm, Pt, RGBColor

        docx_doc = Document()
        sec = docx_doc.sections[0]
        sec.page_width = Mm(210)
        sec.page_height = Mm(297)
        sec.top_margin = Cm(2.0)
        sec.bottom_margin = Cm(2.0)
        sec.left_margin = Cm(2.2)
        sec.right_margin = Cm(2.2)
        ns = docx_doc.styles["Normal"]
        ns.font.name = "Times New Roman"
        ns.font.size = Pt(11.5)
        ns.font.color.rgb = RGBColor(0x1A, 0x1A, 0x1A)
        ns.paragraph_format.line_spacing = 1.22
        ns.paragraph_format.space_after = Pt(5)

        clean_title = sanitize_xml_text(sanitize_pdf_text(title.strip())) or "Bản dịch từ Web Google Dịch"
        pt = docx_doc.add_paragraph()
        rt = pt.add_run(clean_title)
        _set_run_font_all(rt, "Times New Roman")
        rt.bold = True
        rt.font.size = Pt(16)
        rt.font.color.rgb = RGBColor(0x0F, 0x4C, 0x5C)
        _add_bottom_border(pt, "0f4c5c", 6)

    for pno in range(1, total_pages + 1):
        page = merged[pno - 1]
        wm_rects: list[fitz.Rect] = []
        for phrase in ("Machine Translated by Google", "Translated by Google"):
            for r in page.search_for(phrase):
                wm_rects.append(
                    fitz.Rect(max(0, r.x0 - 2), max(0, r.y0 - 2), min(page.rect.x1, r.x1 + 2), min(page.rect.y1, r.y1 + 2))
                )
        if wm_rects:
            for r in wm_rects:
                page.add_redact_annot(r, fill=(1.0, 1.0, 1.0))
            page.apply_redactions(images=redact_images, graphics=redact_graphics)
            watermarks_removed += len(wm_rects)

        if docx_doc is not None:
            raw_blocks = page.get_text("blocks")
            text_blocks = [
                tb for tb in raw_blocks
                if len(tb) >= 5 and (len(tb) < 7 or tb[6] == 0)
            ]
            # Column-aware simple top-to-bottom sort
            text_blocks.sort(key=lambda tb: (0 if (tb[0] + tb[2]) / 2 < page.rect.width * 0.48 else 1, tb[1]) if (tb[2] - tb[0]) < page.rect.width * 0.6 else (-1, tb[1]))

            cleaned_items: list[tuple[float, str]] = []
            meaningful_chars = 0
            for tb in text_blocks:
                txt = sanitize_xml_text(sanitize_pdf_text(str(tb[4])))
                if not txt:
                    continue
                if re.fullmatch(r"\d{1,4}", txt) and (tb[3] < page.rect.height * 0.08 or tb[1] > page.rect.height * 0.92):
                    continue
                meaningful_chars += len(txt)
                cleaned_items.append((float(tb[1]), txt))

            img_rects = _extract_merged_page_images(page, has_meaningful_text=(meaningful_chars >= 60))
            if cleaned_items or img_rects:
                pm = docx_doc.add_paragraph()
                pm.alignment = WD_ALIGN_PARAGRAPH.RIGHT
                rm = pm.add_run(f"— Trang {pno} —")
                _set_run_font_all(rm, "Times New Roman")
                rm.font.size = Pt(8.5)
                rm.font.color.rgb = RGBColor(0x94, 0xA3, 0xB8)

                events: list[tuple[float, int, Any]] = []
                for y0, txt in cleaned_items:
                    events.append((y0, 0, txt))
                for ir in img_rects:
                    events.append((ir.y0, 1, ir))
                events.sort(key=lambda e: (e[0], e[1]))

                for _y, kind, payload in events:
                    if kind == 1:
                        ir = payload
                        try:
                            pix = page.get_pixmap(clip=ir, dpi=150, alpha=False)
                            if pix.width >= 12 and pix.height >= 12:
                                width_in = max(2.2, min(6.0, ir.width / 72.0))
                                aspect = ir.height / max(1.0, ir.width)
                                if width_in * aspect > 8.2:
                                    width_in = max(1.5, 8.2 / max(0.1, aspect))
                                p_img = docx_doc.add_paragraph()
                                p_img.alignment = WD_ALIGN_PARAGRAPH.CENTER
                                p_img.add_run().add_picture(
                                    io.BytesIO(pix.tobytes("jpeg", jpg_quality=88)),
                                    width=Inches(width_in),
                                )
                                image_count += 1
                        except Exception:
                            pass
                    else:
                        p_txt = docx_doc.add_paragraph()
                        if len(payload) >= 120:
                            p_txt.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
                        r_txt = p_txt.add_run(payload)
                        _set_run_font_all(r_txt, "Times New Roman")
                        r_txt.font.size = Pt(11.5)

        if pno % 5 == 0 or pno == total_pages:
            print(f"PROGRESS {pno}/{total_pages}", flush=True)

    print("PROGRESS SAVING", flush=True)
    out_pdf_path.parent.mkdir(parents=True, exist_ok=True)
    merged.save(str(out_pdf_path), garbage=2, deflate=True, use_objstms=True)
    merged.close()
    pdf_bytes = out_pdf_path.stat().st_size if out_pdf_path.exists() else 0

    docx_bytes = 0
    if docx_doc is not None:
        out_docx_p = Path(out_docx_path_str)
        out_docx_p.parent.mkdir(parents=True, exist_ok=True)
        docx_doc.save(str(out_docx_p))
        docx_bytes = out_docx_p.stat().st_size if out_docx_p.exists() else 0

    elapsed_ms = int((time.time() - t0) * 1000)
    print(
        json.dumps(
            {
                "ok": True,
                "totalPages": total_pages,
                "watermarksRemoved": watermarks_removed,
                "restyledPages": 0,
                "fallbackPages": total_pages,
                "restyleMode": "watermark_only",
                "pdfBytes": pdf_bytes,
                "docxBytes": docx_bytes,
                "imageCount": image_count,
                "ms": elapsed_ms,
            },
            ensure_ascii=False,
        ),
        flush=True,
    )


def main() -> None:
    configure_utf8_stdio()
    ap = argparse.ArgumentParser(description="PyMuPDF layout extract, render & DOCX export worker")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_ext = sub.add_parser("extract")
    p_ext.add_argument("--pdf", required=True)
    p_ext.add_argument("--layout", required=True)

    p_ren = sub.add_parser("render")
    p_ren.add_argument("--pdf", required=True)
    p_ren.add_argument("--layout", required=True)
    p_ren.add_argument("--translations", required=True)
    p_ren.add_argument("--out", required=True)

    p_docx = sub.add_parser("export_docx")
    p_docx.add_argument("--pdf", required=True)
    p_docx.add_argument("--layout", required=True)
    p_docx.add_argument("--translations", required=True)
    p_docx.add_argument("--out", required=True)
    p_docx.add_argument("--title", default="")

    p_split = sub.add_parser("split_for_web")
    p_split.add_argument("--pdf", required=True)
    p_split.add_argument("--out-dir", required=True)
    p_split.add_argument("--max-mb", type=float, default=4.5)
    p_split.add_argument("--max-pages", type=int, default=150)

    p_merge = sub.add_parser("merge_web_translated")
    p_merge.add_argument("--parts-json", required=True)
    p_merge.add_argument("--out-pdf", required=True)
    p_merge.add_argument("--out-docx", default="")
    p_merge.add_argument("--title", default="")
    p_merge.add_argument("--source-pdf", default="")

    args = ap.parse_args()
    if args.cmd == "extract":
        cmd_extract(Path(args.pdf), Path(args.layout))
    elif args.cmd == "render":
        cmd_render(Path(args.pdf), Path(args.layout), Path(args.translations), Path(args.out))
    elif args.cmd == "export_docx":
        cmd_export_docx(
            Path(args.pdf),
            Path(args.layout),
            Path(args.translations),
            Path(args.out),
            str(args.title or ""),
        )
    elif args.cmd == "split_for_web":
        cmd_split_for_web(
            Path(args.pdf),
            Path(args.out_dir),
            float(args.max_mb),
            int(args.max_pages),
        )
    elif args.cmd == "merge_web_translated":
        cmd_merge_web_translated(
            Path(args.parts_json),
            Path(args.out_pdf),
            str(args.out_docx or ""),
            str(args.title or ""),
            str(args.source_pdf or ""),
        )


if __name__ == "__main__":
    main()
