import { PDFName, PDFRawStream, rgb, type PDFDocument, type PDFFont, type PDFPage } from 'pdf-lib';

export interface TextBlock {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  serif: boolean;
}

export interface FontBundle {
  serifReg: PDFFont;
  serifBold: PDFFont;
  serifItalic: PDFFont;
  serifBoldItalic: PDFFont;
  sansReg: PDFFont;
  sansBold: PDFFont;
  sansItalic: PDFFont;
  sansBoldItalic: PDFFont;
}

/** Thay thế toàn bộ XObject /Image trong PDFDocument bằng pixel trắng 1x1 để file cắt không chứa ảnh và siêu nhẹ. */
export function stripImagesInPdfDoc(doc: PDFDocument): number {
  let stripped = 0;
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
      const tiny = doc.context.flateStream(new Uint8Array([255]), {
        Type: 'XObject',
        Subtype: 'Image',
        Width: 1,
        Height: 1,
        ColorSpace: 'DeviceGray',
        BitsPerComponent: 8,
      });
      doc.context.assign(ref, tiny);
      stripped += 1;
    }
  }
  return stripped;
}

export function shouldTranslateBlockText(txt: string): boolean {
  const t = txt.trim();
  if (t.length < 2) return false;
  const latinCount = (t.match(/[A-Za-z]/g) || []).length;
  if (latinCount < 2) return false;
  if (/^(https?:\/\/|www\.|doi:|10\.\d{4,})/i.test(t)) return false;
  return true;
}

export function extractPageTextBlocksFromItems(
  items: Array<{ str?: string; transform?: number[]; width?: number; height?: number; fontName?: string }>,
  styles: Record<string, { fontFamily?: string }>,
  pageWidth: number
): TextBlock[] {
  interface Span {
    str: string;
    x: number;
    y: number;
    w: number;
    h: number;
    fontSize: number;
    bold: boolean;
    italic: boolean;
    serif: boolean;
  }

  const spans: Span[] = [];
  for (const it of items) {
    const str = it.str ?? '';
    if (!str.trim() || !Array.isArray(it.transform) || it.transform.length < 6) continue;
    const tr = it.transform;
    const fs = Math.max(5, Math.hypot(tr[0], tr[1]) || Math.hypot(tr[2], tr[3]) || 10);
    const x = tr[4];
    const y = tr[5];
    const w = Math.max(2, it.width || str.length * fs * 0.45);
    const h = Math.max(fs, it.height || fs);
    const fFamily = (it.fontName && styles[it.fontName]?.fontFamily) || '';
    const fontMeta = `${it.fontName || ''} ${fFamily}`;
    const bold = /bold|black|heavy|demi/i.test(fontMeta);
    const italic = /italic|oblique/i.test(fontMeta);
    const sans = /sans|arial|helvetica|calibri|verdana|segoe|tahoma|roboto/i.test(fontMeta);
    spans.push({ str, x, y, w, h, fontSize: fs, bold, italic, serif: !sans });
  }

  spans.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Array<{
    text: string;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    fontSize: number;
    bold: boolean;
    italic: boolean;
    serif: boolean;
  }> = [];

  for (const sp of spans) {
    const prev = lines[lines.length - 1];
    if (
      prev &&
      Math.abs(prev.y0 - sp.y) <= Math.max(3, prev.fontSize * 0.45) &&
      sp.x - prev.x1 < prev.fontSize * 2.2
    ) {
      const gap = sp.x - prev.x1;
      prev.text += (gap > prev.fontSize * 0.15 && !prev.text.endsWith(' ') ? ' ' : '') + sp.str;
      prev.x0 = Math.min(prev.x0, sp.x);
      prev.x1 = Math.max(prev.x1, sp.x + sp.w);
      prev.y1 = Math.max(prev.y1, sp.y + sp.h);
      prev.bold = prev.bold && sp.bold;
      prev.italic = prev.italic && sp.italic;
    } else {
      lines.push({
        text: sp.str,
        x0: sp.x,
        y0: sp.y,
        x1: sp.x + sp.w,
        y1: sp.y + sp.h,
        fontSize: sp.fontSize,
        bold: sp.bold,
        italic: sp.italic,
        serif: sp.serif,
      });
    }
  }

  const mid = pageWidth * 0.5;
  const crossing = lines.filter((l) => l.x0 < mid - 12 && l.x1 > mid + 12).length;
  const twoCol = lines.length >= 6 && crossing < lines.length * 0.25;

  const colOf = (l: { x0: number; x1: number }) => {
    if (!twoCol) return 0;
    if (l.x1 <= mid + 10) return 1;
    if (l.x0 >= mid - 10) return 2;
    return 0;
  };

  lines.sort((a, b) => {
    const ca = colOf(a);
    const cb = colOf(b);
    if (ca !== cb) return ca - cb;
    return b.y0 - a.y0;
  });

  const blocks: TextBlock[] = [];
  for (const ln of lines) {
    const txt = ln.text.trim();
    if (!txt) continue;
    const prev = blocks[blocks.length - 1];
    if (
      prev &&
      colOf(prev) === colOf(ln) &&
      Math.abs(prev.fontSize - ln.fontSize) <= 1.6 &&
      prev.bold === ln.bold &&
      prev.italic === ln.italic &&
      prev.y0 - ln.y0 > 0 &&
      prev.y0 - ln.y0 <= prev.fontSize * 1.65 &&
      Math.abs(prev.x0 - ln.x0) <= 32
    ) {
      if (prev.text.endsWith('-')) {
        prev.text = prev.text.slice(0, -1) + txt;
      } else {
        prev.text += ' ' + txt;
      }
      prev.x0 = Math.min(prev.x0, ln.x0);
      prev.x1 = Math.max(prev.x1, ln.x1);
      prev.y0 = Math.min(prev.y0, ln.y0);
      prev.y1 = Math.max(prev.y1, ln.y1);
    } else {
      blocks.push({
        text: txt,
        x0: ln.x0,
        y0: ln.y0,
        x1: ln.x1,
        y1: ln.y1,
        fontSize: ln.fontSize,
        bold: ln.bold,
        italic: ln.italic,
        serif: ln.serif,
      });
    }
  }

  return blocks.filter((b) => shouldTranslateBlockText(b.text));
}

export function pickFontFromBundle(bundle: FontBundle, b: Pick<TextBlock, 'bold' | 'italic' | 'serif'>): PDFFont {
  if (b.serif) {
    if (b.bold && b.italic) return bundle.serifBoldItalic;
    if (b.bold) return bundle.serifBold;
    if (b.italic) return bundle.serifItalic;
    return bundle.serifReg;
  }
  if (b.bold && b.italic) return bundle.sansBoldItalic;
  if (b.bold) return bundle.sansBold;
  if (b.italic) return bundle.sansItalic;
  return bundle.sansReg;
}

function wrapTextToLines(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const cand = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(cand, fontSize) <= maxWidth || !line) {
      line = cand;
    } else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export function drawTranslatedBlockOnPage(
  page: PDFPage,
  b: TextBlock,
  translatedText: string,
  bundle: FontBundle
): void {
  const boxW = Math.max(24, b.x1 - b.x0 + 6);
  const boxH = Math.max(b.fontSize * 1.25, b.y1 - b.y0 + 4);
  const padX = b.x0 - 1.5;
  const padY = b.y0 - 2.5;

  page.drawRectangle({
    x: Math.max(0, padX),
    y: Math.max(0, padY),
    width: boxW,
    height: boxH,
    color: rgb(1, 1, 1),
  });

  const font = pickFontFromBundle(bundle, b);
  let fs = Math.min(15, Math.max(5.5, b.fontSize * 0.94));
  let lines = wrapTextToLines(translatedText, font, fs, boxW);
  while (lines.length * (fs * 1.22) > boxH + 4 && fs > 5.5) {
    fs = Math.max(5.5, fs - 0.5);
    lines = wrapTextToLines(translatedText, font, fs, boxW);
  }

  const lineStep = fs * 1.22;
  const maxLines = Math.max(1, Math.floor((boxH + 4) / lineStep));
  const drawLines = lines.slice(0, maxLines);

  let curY = b.y1 - fs * 0.85;
  for (const ln of drawLines) {
    if (curY < 4) break;
    try {
      page.drawText(ln, {
        x: Math.max(2, b.x0),
        y: curY,
        size: fs,
        font,
        color: rgb(0.09, 0.12, 0.14),
      });
    } catch {
      // Bỏ qua ký tự hiếm không có trong font
    }
    curY -= lineStep;
  }
}
