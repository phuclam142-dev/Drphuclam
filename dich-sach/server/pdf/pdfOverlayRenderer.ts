import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PDFFont, PDFPage, rgb } from 'pdf-lib';
import { getFontBytes, type FontFamilyKind, type FontStyleKind } from './fontRegistry.ts';
import type { ExtractedBlock, ExtractedPage, LineRect, RgbColor } from './pdfExtractor.ts';

export interface TranslatedBlockEntry {
  block: ExtractedBlock;
  translatedText: string;
}

export interface PageTranslationPayload {
  pageNumber: number; // 1-indexed
  extracted: ExtractedPage;
  entries: TranslatedBlockEntry[];
}

const BATCH_SIZE = 25;

/** Hệ số đo chữ tiếng Việt cho Noto: chữ hoa có dấu (Ấ, Ể, Ỗ…) cao ~1.07 cỡ chữ, chân chữ g/y/p ~0.25 */
const ASCENT = 0.98;
const DESCENT = 0.26;
/** Khoảng cách dòng tối thiểu để dấu tiếng Việt dòng dưới không chạm chân chữ dòng trên */
const MIN_LINE_GAP = 1.2;
const ABS_MIN_FONT = 4.6;

/**
 * Nhúng font NGUYÊN BỘ (subset: false), chỉ những kiểu chữ thực sự dùng trên lô trang.
 * Lý do: chế độ subset của pdf-lib + fontkit làm rơi glyph của Noto (chữ bị mất/cách quãng,
 * chỉ còn vài ký tự như "b", "y", "k") — đây là nguyên nhân chính của lỗi font xấu/mất chữ.
 */
class FontSet {
  private cache = new Map<string, PDFFont>();
  constructor(private doc: PDFDocument) {
    doc.registerFontkit(fontkit);
  }
  async prepare(family: FontFamilyKind, style: FontStyleKind) {
    const key = `${family}:${style}`;
    if (!this.cache.has(key)) {
      this.cache.set(key, await this.doc.embedFont(await getFontBytes(family, style), { subset: false }));
    }
  }
  get(family: FontFamilyKind, style: FontStyleKind): PDFFont {
    const f = this.cache.get(`${family}:${style}`);
    if (!f) throw new Error(`Font ${family}:${style} chưa được chuẩn bị`);
    return f;
  }
}

function fontKindFor(block: ExtractedBlock): [FontFamilyKind, FontStyleKind] {
  const family: FontFamilyKind = block.serif === false ? 'sans' : 'serif';
  const style: FontStyleKind =
    block.bold && block.italic ? 'boldItalic' : block.bold ? 'bold' : block.italic ? 'italic' : 'regular';
  return [family, style];
}

function pickFont(fonts: FontSet, block: ExtractedBlock): PDFFont {
  const [family, style] = fontKindFor(block);
  return fonts.get(family, style);
}

export type RenderProgress = (done: number, total: number) => void;

/** Nhường event loop để SSE/ping/polling vẫn trả lời được trong lúc dựng sách dài */
const yieldToLoop = () =>
  new Promise<void>((resolve) => (typeof setImmediate === 'function' ? setImmediate(resolve) : setTimeout(resolve, 0)));

/**
 * Vẽ đè bản dịch tiếng Việt lên PDF gốc.
 * Dựng thẳng vào MỘT tài liệu đích: font nhúng đúng 1 lần cho cả sách, chép trang gốc theo lô 25 trang,
 * không còn bước "ghép" các PDF con (trước đây giữ ~12 PDF con + bản ghép cùng lúc → tràn RAM/treo với sách 300+ trang).
 */
export async function renderTranslatedPdf(
  originalPdfBytes: Uint8Array,
  pagePayloads: PageTranslationPayload[],
  includeUntranslatedPages = false,
  onProgress?: RenderProgress
): Promise<Uint8Array> {
  const payloadMap = new Map<number, PageTranslationPayload>();
  for (const p of pagePayloads) {
    payloadMap.set(p.pageNumber, p);
  }

  const srcDoc = await PDFDocument.load(originalPdfBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();

  const targetPageNumbers = includeUntranslatedPages
    ? Array.from({ length: totalPages }, (_, i) => i + 1)
    : pagePayloads.map((p) => p.pageNumber).sort((a, b) => a - b);

  const doc = await PDFDocument.create();
  const fonts = new FontSet(doc);
  const needed = new Set<string>();
  for (const n of targetPageNumbers) {
    for (const e of payloadMap.get(n)?.entries ?? []) needed.add(fontKindFor(e.block).join(':'));
  }
  for (const k of needed) {
    const [family, style] = k.split(':') as [FontFamilyKind, FontStyleKind];
    await fonts.prepare(family, style);
  }

  for (let start = 0; start < targetPageNumbers.length; start += BATCH_SIZE) {
    const pageNums = targetPageNumbers.slice(start, start + BATCH_SIZE);
    const copied = await doc.copyPages(srcDoc, pageNums.map((n) => n - 1));
    for (let i = 0; i < copied.length; i++) {
      const page = copied[i];
      doc.addPage(page);
      const payload = payloadMap.get(pageNums[i]);
      if (payload) {
        drawTranslatedPage(page, payload, fonts);
        payloadMap.delete(pageNums[i]); // giải phóng dữ liệu trang đã vẽ
      }
      if (i % 5 === 4) await yieldToLoop();
    }
    onProgress?.(Math.min(start + BATCH_SIZE, targetPageNumbers.length), targetPageNumbers.length);
    await yieldToLoop();
  }

  await yieldToLoop();
  return doc.save({ objectsPerTick: 50 });
}

/**
 * Tạo bản Song ngữ (EN bên trái – VI bên phải trên khổ ngang, có đường kẻ dọc mảnh ở giữa).
 */
export async function createBilingualPdf(
  originalPdfBytes: Uint8Array,
  translatedPdfBytes: Uint8Array,
  translatedPageNumbers: number[],
  onProgress?: RenderProgress
): Promise<Uint8Array> {
  const origDoc = await PDFDocument.load(originalPdfBytes, { ignoreEncryption: true });
  const outDoc = await PDFDocument.load(translatedPdfBytes, { ignoreEncryption: true });
  // Dùng chính trang tiếng Việt làm nền: dời nội dung sang phải, nới khổ trang, rồi vẽ trang gốc bên trái.
  // Không embed lại trang tiếng Việt → font chỉ nằm 1 lần trong file (trước đây mỗi trang chép lại cả bộ font).
  const viCount = outDoc.getPageCount();
  const gap = 22;
  const origCount = origDoc.getPageCount();

  for (let start = 0; start < viCount; start += BATCH_SIZE) {
    const idx: number[] = [];
    for (let i = start; i < Math.min(start + BATCH_SIZE, viCount); i++) idx.push(i);
    const origPages = idx.map((i) => {
      const o = (translatedPageNumbers[i] ?? i + 1) - 1;
      return o >= 0 && o < origCount ? origDoc.getPage(o) : null;
    });
    const embedded = await outDoc.embedPages(origPages.filter((p): p is PDFPage => p !== null));
    let k = 0;
    for (let j = 0; j < idx.length; j++) {
      const origPage = origPages[j];
      if (!origPage) continue;
      const emb = embedded[k++];
      const page = outDoc.getPage(idx[j]);
      const { width: w, height: h } = origPage.getSize();
      // Mở rộng khổ trang sang TRÁI (gốc toạ độ âm) thay vì dời nội dung: nội dung tiếng Việt giữ nguyên chỗ (bên phải)
      const box = page.getMediaBox();
      const left = box.x - (w + gap);
      page.setMediaBox(left, box.y, w * 2 + gap, h);
      page.setCropBox(left, box.y, w * 2 + gap, h);
      page.drawRectangle({ x: left, y: box.y, width: w + gap, height: h, color: rgb(0.99, 0.99, 0.985) });
      page.drawPage(emb, { x: left, y: box.y, width: w, height: h });
      const midX = left + w + gap / 2;
      page.drawLine({
        start: { x: midX, y: box.y + 18 },
        end: { x: midX, y: box.y + h - 18 },
        thickness: 0.75,
        color: rgb(0.8, 0.84, 0.86),
      });
    }
    onProgress?.(Math.min(start + BATCH_SIZE, viCount), viCount);
    await yieldToLoop();
  }

  await yieldToLoop();
  return outDoc.save({ objectsPerTick: 50 });
}

// ===========================================================================
// Bố trí chữ trên một trang
// ===========================================================================

interface Box {
  left: number;
  right: number;
  bottom: number;
  top: number;
}

function blockBox(b: ExtractedBlock): Box {
  return { left: b.x, right: b.x + b.width, bottom: b.y, top: b.y + b.height };
}

function overlapsVert(a: Box, b: Box, tol = 0): boolean {
  return a.bottom < b.top - tol && b.bottom < a.top - tol;
}

function overlapsHoriz(a: Box, b: Box, tol = 0): boolean {
  return a.left < b.right - tol && b.left < a.right - tol;
}

/**
 * Tính vùng được phép vẽ chữ dịch cho từng khối: giữ nguyên lề trái và đỉnh khối,
 * được nới sang phải và xuống dưới vào khoảng trắng trống (không chạm khối chữ khác hay hình ảnh),
 * để câu tiếng Việt (thường dài hơn tiếng Anh 20–35%) không phải co chữ quá nhỏ hoặc tràn đè.
 */
function computeLayoutBox(
  block: ExtractedBlock,
  page: ExtractedPage,
  pageWidth: number
): Box {
  const own = blockBox(block);
  const box: Box = { ...own };
  const canGrow = block.role !== 'diagram_label' && block.role !== 'toc' && block.role !== 'table_cell';
  if (!canGrow) return box;

  const others: Box[] = page.blocks.filter((b) => b.id !== block.id).map(blockBox);
  const images: Box[] = (page.imageRects ?? [])
    .filter((r: LineRect) => r.width < pageWidth * 0.98) // bỏ ảnh nền toàn trang
    .map((r: LineRect) => ({ left: r.x, right: r.x + r.width, bottom: r.y, top: r.y + r.height }));
  const obstacles = [...others, ...images];

  // Giới hạn phải theo cột / lề nội dung của trang
  // Lề phải của cột = mép phải xa nhất của các khối thân bài cùng cột (không tính tab lề, số trang…)
  const peers = page.blocks.filter(
    (b) =>
      b.column === block.column &&
      (b.role === 'paragraph' || b.role === 'heading' || b.role === 'caption' || b.role === 'reference')
  );
  const contentRight = Math.max(own.right, ...peers.map((b) => b.x + b.width));
  let rightLimit = contentRight;
  if (page.isTwoColumn && page.gutterX !== null && block.column === 'left') {
    rightLimit = Math.min(rightLimit, page.gutterX - 6);
  }
  rightLimit = Math.min(rightLimit, pageWidth - 18);
  for (const o of obstacles) {
    if (o.left >= own.right - 2 && overlapsVert(own, o, 0.5)) {
      rightLimit = Math.min(rightLimit, o.left - 4);
    }
  }
  if (rightLimit > box.right) box.right = rightLimit;

  // Giới hạn dưới: tới sát khối/ảnh kế tiếp bên dưới, tối đa thêm ~1.6 dòng
  const maxExtra = Math.max(block.lineHeight, block.fontSize * 1.2) * 1.6;
  let bottomLimit = own.bottom - maxExtra;
  bottomLimit = Math.max(bottomLimit, 24);
  const ownMid = (own.top + own.bottom) / 2;
  for (const o of obstacles) {
    const oMid = (o.top + o.bottom) / 2;
    // Khối nằm bên dưới (kể cả khi khung dòng sát/chạm nhau) thì không được lấn xuống
    if (oMid < ownMid - 1 && overlapsHoriz(box, o, 0.5)) {
      bottomLimit = Math.max(bottomLimit, o.top + 2.5);
    }
  }
  if (bottomLimit < box.bottom) box.bottom = bottomLimit;

  return box;
}

function drawTranslatedPage(page: PDFPage, payload: PageTranslationPayload, fonts: FontSet) {
  const { width: pageWidth } = page.getSize();
  const entries = payload.entries.filter((e) => e.translatedText && e.translatedText.trim());

  // Bước 1: phủ trắng TẤT CẢ chữ gốc trước, rồi mới vẽ chữ dịch.
  // (Trước đây phủ–vẽ xen kẽ nên khung phủ của khối sau có thể xoá mất chữ dịch của khối trước.)
  for (const { block } of entries) {
    coverOriginalText(page, block, pageWidth);
  }

  // Bước 2: tính bố cục cho từng khối
  const planned: Array<{ block: ExtractedBlock; box: Box; text: string; font: PDFFont; color: ReturnType<typeof rgb>; fit: FitResult }> = [];
  for (const { block, translatedText } of entries) {
    const bg = block.bgColor;
    const isDarkBg = getLuminance(bg) < 0.48;
    const textColor = isDarkBg ? rgb(1, 1, 1) : rgb(0.08, 0.1, 0.11);
    const font = pickFont(fonts, block);
    const text = sanitizeForFont(normalizeVietnamese(translatedText).replace(/\s+/g, ' ').trim(), font);
    if (!text) continue;

    if (block.role === 'toc' && block.tocPageNum) {
      drawTocSingleLine(page, block, text, block.tocPageNum, font, textColor);
      continue;
    }

    const box = computeLayoutBox(block, payload.extracted, pageWidth);
    const fit = fitText(text, font, block, boxWidth(box), boxHeight(box, block));
    planned.push({ block, box, text, font, color: textColor, fit });
  }

  // Bước 3: đồng đều cỡ chữ thân bài trên trang — khối nào co ít hơn mức chung thì hạ về mức chung,
  // tránh cảnh đoạn này chữ to, đoạn kế bên chữ nhỏ (không bao giờ phóng to hơn mức vừa khung).
  const bodyRatios = planned
    .filter((p) => p.block.role === 'paragraph')
    .map((p) => p.fit.size / Math.max(1, p.block.fontSize))
    .sort((a, b) => a - b);
  const medianRatio = bodyRatios.length >= 3 ? bodyRatios[Math.floor(bodyRatios.length / 2)] : 1;
  for (const p of planned) {
    if (p.block.role !== 'paragraph') continue;
    const target = p.block.fontSize * medianRatio;
    if (p.fit.size > target + 0.15) {
      p.fit = layoutAtSize(p.text, p.font, p.block, boxWidth(p.box), target);
    }
  }

  // Bước 4: vẽ
  for (const p of planned) {
    drawPlannedText(page, p.block, p.box, p.fit, p.font, p.color);
  }
}

function boxWidth(box: Box): number {
  return Math.max(16, box.right - box.left);
}

function boxHeight(box: Box, block: ExtractedBlock): number {
  return Math.max(block.fontSize * (ASCENT + DESCENT), box.top - box.bottom);
}

function coverOriginalText(page: PDFPage, block: ExtractedBlock, pageWidth: number) {
  const bg = block.bgColor;
  const fillColor = rgb(bg.r, bg.g, bg.b);

  if (block.role === 'diagram_label') {
    // Nhãn trong hộp sơ đồ: phủ sát từng dòng để không đè viền/mũi tên
    for (const lr of block.lineRects) {
      page.drawRectangle({
        x: Math.max(0, lr.x - 1),
        y: Math.max(0, lr.y - 0.8),
        width: lr.width + 2,
        height: lr.height + 1.6,
        color: fillColor,
      });
    }
    return;
  }

  // Phủ từng dòng gốc (kể cả phần chân/dấu) + khung khối để không lộ chữ Anh phía sau
  for (const lr of block.lineRects) {
    page.drawRectangle({
      x: Math.max(0, lr.x - 1.5),
      y: Math.max(0, lr.y - 0.6),
      width: Math.min(pageWidth - lr.x + 1.5, lr.width + 3),
      height: lr.height + 1.2,
      color: fillColor,
    });
  }
  const padX = 1.5;
  const padY = 1;
  page.drawRectangle({
    x: Math.max(0, block.x - padX),
    y: Math.max(0, block.y - padY),
    width: Math.min(pageWidth - block.x + padX, block.width + padX * 2),
    height: block.height + padY * 2,
    color: fillColor,
  });
}

function drawTocSingleLine(
  page: PDFPage,
  block: ExtractedBlock,
  translatedTitle: string,
  pageNum: string,
  font: PDFFont,
  color: ReturnType<typeof rgb>
) {
  const cleanTitle = sanitizeForFont(translatedTitle.replace(/\s+/g, ' ').trim(), font);
  const maxTotalWidth = block.width;
  let size = block.fontSize;
  const minSize = Math.max(6, block.fontSize * 0.66);

  const numW = (sz: number) => safeMeasureWidth(font, pageNum, sz);
  while (size > minSize) {
    const titleW = safeMeasureWidth(font, cleanTitle, size);
    const minDotsW = safeMeasureWidth(font, ' . . . ', size);
    if (titleW + minDotsW + numW(size) <= maxTotalWidth) break;
    size -= 0.25;
  }

  const nW = numW(size);
  const minGap = safeMeasureWidth(font, ' . . ', size);
  let finalTitle = cleanTitle;
  const maxTitleW = Math.max(20, maxTotalWidth - nW - minGap);
  while (safeMeasureWidth(font, finalTitle, size) > maxTitleW && finalTitle.length > 8) {
    finalTitle = finalTitle.slice(0, -2).trimEnd() + '…';
  }

  // Đường chân chữ giữ đúng vị trí dòng gốc
  const baselineY = block.y + block.fontSize * 0.28;
  const titleW = safeMeasureWidth(font, finalTitle, size);

  page.drawText(finalTitle, { x: block.x, y: baselineY, size, font, color });

  const numX = block.x + maxTotalWidth - nW;
  page.drawText(sanitizeForFont(pageNum, font), { x: numX, y: baselineY, size, font, color });

  const dotUnit = ' .';
  const dotsStartX = block.x + titleW + 4;
  const availableDotsW = numX - 5 - dotsStartX;
  const unitW = safeMeasureWidth(font, dotUnit, size);
  if (availableDotsW > unitW && unitW > 0) {
    const count = Math.floor(availableDotsW / unitW);
    if (count >= 1) {
      const dotsStr = dotUnit.repeat(count);
      const dotsW = safeMeasureWidth(font, dotsStr, size);
      page.drawText(dotsStr, { x: numX - 5 - dotsW, y: baselineY, size, font, color, opacity: 0.65 });
    }
  }
}

interface FitResult {
  size: number;
  spacing: number;
  lines: string[];
}

/**
 * Chọn cỡ chữ lớn nhất sao cho toàn bộ bản dịch nằm GỌN trong khung:
 * không bỏ chữ, không tràn xuống khối dưới, dòng không chồng lên nhau.
 */
function fitText(
  text: string,
  font: PDFFont,
  block: ExtractedBlock,
  width: number,
  height: number
): FitResult {
  const startSize = block.fontSize;
  const softMin = block.role === 'title' ? Math.max(7, startSize * 0.6) : Math.max(6, startSize * 0.62);
  const origRatio = block.lineHeight > 0 ? block.lineHeight / Math.max(1, block.fontSize) : 1.25;
  // Giữ nhịp dòng gần bản gốc nhưng không nhỏ hơn mức an toàn cho dấu tiếng Việt
  const preferredRatio = Math.min(1.45, Math.max(MIN_LINE_GAP + 0.05, origRatio));

  const tryFit = (size: number, ratio: number): FitResult | null => {
    const lines = wrapTextToWidth(text, font, size, width, false);
    if (!lines) return null; // có từ dài hơn khung: thử cỡ nhỏ hơn thay vì bẻ đôi từ
    const spacing = size * ratio;
    const needed = (lines.length - 1) * spacing + size * (ASCENT + DESCENT);
    return needed <= height + 0.5 ? { size, spacing, lines } : null;
  };

  // 1) Nhịp dòng như bản gốc, co dần tới mức tối thiểu dễ đọc
  for (let size = startSize; size >= softMin; size -= 0.25) {
    const r = tryFit(size, preferredRatio);
    if (r) return r;
  }
  // 2) Nhịp dòng sát hơn (vẫn an toàn cho dấu)
  for (let size = softMin; size >= ABS_MIN_FONT; size -= 0.2) {
    const r = tryFit(size, MIN_LINE_GAP);
    if (r) return r;
  }
  // 3) Trường hợp cực hiếm: dùng cỡ nhỏ nhất, vẫn vẽ đủ chữ
  const size = ABS_MIN_FONT;
  return { size, spacing: size * MIN_LINE_GAP, lines: wrapTextToWidth(text, font, size, width, true) ?? [text] };
}

function layoutAtSize(text: string, font: PDFFont, block: ExtractedBlock, width: number, size: number): FitResult {
  const origRatio = block.lineHeight > 0 ? block.lineHeight / Math.max(1, block.fontSize) : 1.25;
  const ratio = Math.min(1.45, Math.max(MIN_LINE_GAP + 0.05, origRatio));
  return {
    size,
    spacing: size * ratio,
    lines: wrapTextToWidth(text, font, size, width, true) ?? [text],
  };
}

function drawPlannedText(
  page: PDFPage,
  block: ExtractedBlock,
  box: Box,
  fit: FitResult,
  font: PDFFont,
  color: ReturnType<typeof rgb>
) {
  const { size, spacing, lines } = fit;
  const width = boxWidth(box);

  // Nhãn sơ đồ: căn giữa khi bản gốc căn giữa (các dòng lệch nhau), còn lại giữ lề trái như ô bảng
  const xs = block.lineRects.map((r) => r.x);
  const centerLabel = xs.length >= 2 && Math.max(...xs) - Math.min(...xs) > 2;

  const totalDrawnHeight = (lines.length - 1) * spacing + size * (ASCENT + DESCENT);
  let firstBaseline: number;
  if ((block.role === 'diagram_label' && centerLabel) || (block.role === 'title' && lines.length === 1)) {
    // Căn giữa dọc trong hộp sơ đồ / banner
    const mid = block.y + block.height / 2;
    firstBaseline = mid + totalDrawnHeight / 2 - size * ASCENT;
  } else {
    firstBaseline = box.top - size * ASCENT;
  }

  const justify =
    (block.role === 'paragraph' || block.role === 'reference' || block.role === 'caption') && lines.length >= 2;

  for (let i = 0; i < lines.length; i++) {
    const lineStr = lines[i];
    const y = firstBaseline - i * spacing;

    if (block.role === 'diagram_label' && centerLabel) {
      const lw = safeMeasureWidth(font, lineStr, size);
      const drawX = box.left + Math.max(0, (box.right - box.left - lw) / 2);
      page.drawText(lineStr, { x: drawX, y, size, font, color });
      continue;
    }

    const isLast = i === lines.length - 1;
    if (justify && !isLast) {
      drawJustifiedLine(page, lineStr, box.left, y, width, size, font, color);
    } else {
      page.drawText(lineStr, { x: box.left, y, size, font, color });
    }
  }
}

/** Căn đều hai bên như sách in (chỉ khi khoảng giãn hợp lý, tránh dòng thưa lỗ chỗ) */
function drawJustifiedLine(
  page: PDFPage,
  line: string,
  x: number,
  y: number,
  width: number,
  size: number,
  font: PDFFont,
  color: ReturnType<typeof rgb>
) {
  const words = line.split(' ').filter(Boolean);
  const natural = safeMeasureWidth(font, line, size);
  const gaps = words.length - 1;
  const extra = width - natural;
  if (gaps <= 0 || extra <= 0 || extra / gaps > size * 0.9 || natural < width * 0.7) {
    page.drawText(line, { x, y, size, font, color });
    return;
  }
  const spaceW = safeMeasureWidth(font, ' ', size) + extra / gaps;
  let cx = x;
  for (let i = 0; i < words.length; i++) {
    page.drawText(words[i], { x: cx, y, size, font, color });
    cx += safeMeasureWidth(font, words[i], size) + spaceW;
  }
}

function wrapTextToWidth(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
  allowBreakWords: boolean
): string[] | null {
  const rawWords = text.split(/\s+/).filter(Boolean);
  if (rawWords.length === 0) return [];

  // Cắt từ quá dài (URL, chuỗi hoá chất…) để không tràn sang cột bên cạnh
  const words: string[] = [];
  for (const w of rawWords) {
    if (safeMeasureWidth(font, w, fontSize) <= maxWidth) {
      words.push(w);
      continue;
    }
    if (!allowBreakWords) return null;
    let chunk = '';
    for (const ch of w) {
      if (chunk && safeMeasureWidth(font, chunk + ch, fontSize) > maxWidth) {
        words.push(chunk);
        chunk = ch;
      } else {
        chunk += ch;
      }
    }
    if (chunk) words.push(chunk);
  }

  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (safeMeasureWidth(font, candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

/**
 * Chuẩn hoá Unicode dựng sẵn (NFC): Google/Edge đôi khi trả về dấu tổ hợp rời (NFD),
 * pdf-lib không tự đặt vị trí dấu rời nên dấu bị lệch/chồng lên chữ bên cạnh.
 */
function normalizeVietnamese(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[​-‍﻿]/g, '')
    .replace(/[‘’]/g, "'")
    .replace(/\s+([,.;:!?%)])/g, '$1')
    .replace(/([(])\s+/g, '$1');
}

function safeMeasureWidth(font: PDFFont, text: string, size: number): number {
  try {
    return font.widthOfTextAtSize(text, size);
  } catch {
    return text.length * size * 0.52;
  }
}

function sanitizeForFont(text: string, font: PDFFont): string {
  const cleaned = text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[‐‑]/g, '-')
    .replace(/ /g, ' ');

  try {
    font.encodeText(cleaned);
    return cleaned;
  } catch {
    let safe = '';
    for (const ch of cleaned) {
      try {
        font.encodeText(ch);
        safe += ch;
      } catch {
        safe += ' ';
      }
    }
    return safe;
  }
}

function getLuminance(c: RgbColor): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}
