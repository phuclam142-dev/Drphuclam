import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { buildDocxBlob } from './browserFallback';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export interface WebQuickTranslateOptions {
  pageRangeText?: string;
  exportDocx: boolean;
  signal?: AbortSignal;
  onProgress?: (percent: number, stage: string) => void;
  onLog?: (msg: string) => void;
}

export interface WebQuickTranslateResult {
  totalPages: number;
  translatedPages: number;
  translatedBlocks: number;
  pdfBlobUrl: string;
  pdfDownloadName: string;
  docxBlobUrl?: string;
  docxDownloadName?: string;
  ms: number;
}

interface TextSpan {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
  bold: boolean;
}

interface TextBlock {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  fontSize: number;
  bold: boolean;
}

const fontBytesCache = new Map<string, Promise<Uint8Array>>();
function fetchFontBytes(fileName: string): Promise<Uint8Array> {
  if (!fontBytesCache.has(fileName)) {
    fontBytesCache.set(
      fileName,
      fetch(`fonts/${fileName}`).then(async (r) => {
        if (!r.ok) throw new Error(`Không tải được font ${fileName}`);
        return new Uint8Array(await r.arrayBuffer());
      })
    );
  }
  return fontBytesCache.get(fileName)!;
}

function sanitizeBaseName(name: string): string {
  return (
    name
      .replace(/\.pdf$/i, '')
      .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
      .trim() || 'MedBook_Translated'
  );
}

function parsePageRange(rangeText: string | undefined, totalPages: number): number[] {
  const raw = (rangeText || '').trim();
  if (!raw) return Array.from({ length: totalPages }, (_, i) => i + 1);
  const set = new Set<number>();
  for (const part of raw.split(/[,;]+/)) {
    const seg = part.trim();
    if (!seg) continue;
    const m = /^(\d+)\s*[-–]\s*(\d+)$/.exec(seg);
    if (m) {
      const a = Math.max(1, Math.min(totalPages, Number(m[1])));
      const b = Math.max(1, Math.min(totalPages, Number(m[2])));
      for (let p = Math.min(a, b); p <= Math.max(a, b); p++) set.add(p);
    } else if (/^\d+$/.test(seg)) {
      const p = Number(seg);
      if (p >= 1 && p <= totalPages) set.add(p);
    }
  }
  const out = Array.from(set).sort((a, b) => a - b);
  if (out.length === 0) {
    throw new Error(`Phạm vi trang "${raw}" không hợp lệ (sách có ${totalPages} trang).`);
  }
  return out;
}

function shouldTranslateText(txt: string): boolean {
  const t = txt.trim();
  if (t.length < 2) return false;
  const latinCount = (t.match(/[A-Za-z]/g) || []).length;
  if (latinCount < 2) return false;
  if (/^(https?:\/\/|www\.|doi:|10\.\d{4,})/i.test(t)) return false;
  return true;
}

function extractPageBlocks(
  items: Array<{ str?: string; transform?: number[]; width?: number; height?: number; fontName?: string }>,
  styles: Record<string, { fontFamily?: string }>,
  pageWidth: number
): TextBlock[] {
  const spans: TextSpan[] = [];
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
    const bold = /bold|black|heavy/i.test(`${it.fontName || ''} ${fFamily}`);
    spans.push({ str, x, y, w, h, fontSize: fs, bold });
  }

  // Gom thành dòng theo trục Y
  spans.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Array<{
    text: string;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    fontSize: number;
    bold: boolean;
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
    } else {
      lines.push({
        text: sp.str,
        x0: sp.x,
        y0: sp.y,
        x1: sp.x + sp.w,
        y1: sp.y + sp.h,
        fontSize: sp.fontSize,
        bold: sp.bold,
      });
    }
  }

  // Phát hiện 2 cột dựa trên khe giữa trang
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

  // Gom các dòng liên tiếp cùng cột thành khối đoạn văn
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
      });
    }
  }

  return blocks.filter((b) => shouldTranslateText(b.text));
}

async function googleTranslateSingle(text: string, signal?: AbortSignal): Promise<string> {
  const url = `https://translate.googleapis.com/translate_a/single?${new URLSearchParams({
    client: 'gtx',
    sl: 'en',
    tl: 'vi',
    dt: 't',
    q: text,
  })}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (signal?.aborted) throw new DOMException('Đã hủy', 'AbortError');
    const r = await fetch(url, { signal });
    if (r.ok) {
      const data = (await r.json()) as unknown[];
      if (!Array.isArray(data) || !Array.isArray(data[0])) {
        throw new Error('Phản hồi Google Dịch không hợp lệ.');
      }
      return (data[0] as unknown[])
        .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
        .join('');
    }
    if (r.status === 429 || r.status === 403 || r.status >= 500) {
      await new Promise((res) => setTimeout(res, 1100 * Math.pow(2, attempt)));
      continue;
    }
    throw new Error(`Google Dịch lỗi HTTP ${r.status}`);
  }
  return text;
}

const SEP_TOKEN = '\n[[#MB#]]\n';

async function translateBatchWithFallback(
  texts: string[],
  signal?: AbortSignal
): Promise<string[]> {
  if (texts.length === 0) return [];
  if (texts.length === 1) {
    return [await googleTranslateSingle(texts[0], signal)];
  }
  const joined = texts.join(SEP_TOKEN);
  const translated = await googleTranslateSingle(joined, signal);
  const split = translated.split(/\s*\[\[#\s*MB\s*#\]\]\s*/i);
  if (split.length === texts.length) {
    return split.map((s, idx) => s.trim() || texts[idx]);
  }
  // Fallback dịch lẻ nếu Google làm lệch dấu phân cách
  const out: string[] = [];
  for (const t of texts) {
    out.push(await googleTranslateSingle(t, signal));
  }
  return out;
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

export async function runWebQuickTranslate(
  file: File,
  opts: WebQuickTranslateOptions
): Promise<WebQuickTranslateResult> {
  const t0 = performance.now();
  const cleanTitle = sanitizeBaseName(file.name);
  opts.onProgress?.(2, 'Đang đọc sách PDF trên trình duyệt...');
  opts.onLog?.(`Bắt đầu dịch nhanh "${file.name}"...`);

  const srcBytes = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data: srcBytes.slice() });
  const pdfJsDoc = await loadingTask.promise;
  const totalPages = pdfJsDoc.numPages;

  const pageNumbers = parsePageRange(opts.pageRangeText, totalPages);
  const pageBlocksMap = new Map<number, TextBlock[]>();

  try {
    for (let i = 0; i < pageNumbers.length; i++) {
      if (opts.signal?.aborted) throw new DOMException('Đã hủy', 'AbortError');
      const pno = pageNumbers[i];
      const page = await pdfJsDoc.getPage(pno);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const blocks = extractPageBlocks(
        tc.items as Array<{ str?: string; transform?: number[]; width?: number; height?: number; fontName?: string }>,
        (tc.styles || {}) as Record<string, { fontFamily?: string }>,
        vp.width
      );
      pageBlocksMap.set(pno, blocks);
      if (i % 5 === 0 || i === pageNumbers.length - 1) {
        const pct = 5 + Math.round(((i + 1) / pageNumbers.length) * 15);
        opts.onProgress?.(pct, `Đang tách bố cục trang ${i + 1}/${pageNumbers.length}...`);
      }
    }
  } finally {
    await loadingTask.destroy();
  }

  // Gom toàn bộ đoạn chữ duy nhất & chia lô <= 1350 ký tự
  const allBlocks: TextBlock[] = [];
  for (const pno of pageNumbers) {
    allBlocks.push(...(pageBlocksMap.get(pno) || []));
  }
  const uniqueTexts = Array.from(new Set(allBlocks.map((b) => b.text)));
  const batches: string[][] = [];
  let curBatch: string[] = [];
  let curLen = 0;
  for (const t of uniqueTexts) {
    if (curBatch.length > 0 && (curLen + t.length + SEP_TOKEN.length > 1350 || curBatch.length >= 12)) {
      batches.push(curBatch);
      curBatch = [];
      curLen = 0;
    }
    curBatch.push(t);
    curLen += t.length + SEP_TOKEN.length;
  }
  if (curBatch.length > 0) batches.push(curBatch);

  opts.onLog?.(`Đã tách ${allBlocks.length} đoạn (${batches.length} lô). Đang gửi Google Dịch...`);

  const transCache = new Map<string, string>();
  let nextBatch = 0;
  let doneBatches = 0;

  await Promise.all(
    Array.from({ length: 5 }, async () => {
      while (nextBatch < batches.length) {
        if (opts.signal?.aborted) throw new DOMException('Đã hủy', 'AbortError');
        const bi = nextBatch++;
        const batch = batches[bi];
        try {
          const outs = await translateBatchWithFallback(batch, opts.signal);
          batch.forEach((src, k) => transCache.set(src, outs[k] || src));
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          batch.forEach((src) => transCache.set(src, src));
        }
        doneBatches += 1;
        if (doneBatches % 2 === 0 || doneBatches === batches.length) {
          const pct = 20 + Math.round((doneBatches / Math.max(1, batches.length)) * 56);
          opts.onProgress?.(pct, `Đang dịch qua Google Dịch (${doneBatches}/${batches.length} lô)...`);
        }
      }
    })
  );

  // Dựng PDF tiếng Việt giữ nguyên hình ảnh & bố cục gốc
  opts.onProgress?.(78, 'Đang tải font tiếng Việt & dựng lại PDF...');
  opts.onLog?.('Đang dựng PDF tiếng Việt với font NotoSerif...');

  const [serifRegBytes, serifBoldBytes] = await Promise.all([
    fetchFontBytes('NotoSerif-Regular.ttf'),
    fetchFontBytes('NotoSerif-Bold.ttf'),
  ]);

  const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const outDoc = await PDFDocument.create();
  outDoc.registerFontkit(fontkit);
  outDoc.setTitle(`${cleanTitle} (VN)`);

  const fontReg = await outDoc.embedFont(serifRegBytes, { subset: false });
  const fontBold = await outDoc.embedFont(serifBoldBytes, { subset: false });

  const copiedPages = await outDoc.copyPages(
    srcDoc,
    pageNumbers.map((p) => p - 1)
  );

  const docxPages: string[][] = [];

  for (let i = 0; i < copiedPages.length; i++) {
    if (opts.signal?.aborted) throw new DOMException('Đã hủy', 'AbortError');
    const pno = pageNumbers[i];
    const page = outDoc.addPage(copiedPages[i]);
    const blocks = pageBlocksMap.get(pno) || [];
    const pageTexts: string[] = [];

    for (const b of blocks) {
      const vi = transCache.get(b.text) || b.text;
      pageTexts.push(vi);

      const boxW = Math.max(24, b.x1 - b.x0 + 4);
      const boxH = Math.max(b.fontSize * 1.2, b.y1 - b.y0 + 3);
      const padX = b.x0 - 1;
      const padY = b.y0 - 2;

      // Xóa chữ tiếng Anh gốc bằng nền trắng
      page.drawRectangle({
        x: Math.max(0, padX),
        y: Math.max(0, padY),
        width: boxW,
        height: boxH,
        color: rgb(1, 1, 1),
      });

      const font = b.bold ? fontBold : fontReg;
      let fs = Math.min(14, Math.max(5.5, b.fontSize * 0.92));
      let lines = wrapTextToLines(vi, font, fs, boxW);
      while (lines.length * (fs * 1.18) > boxH + 4 && fs > 5.5) {
        fs = Math.max(5.5, fs - 0.6);
        lines = wrapTextToLines(vi, font, fs, boxW);
      }

      const lineStep = fs * 1.16;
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

    docxPages.push(pageTexts);
    if (i % 5 === 0 || i === copiedPages.length - 1) {
      const pct = 78 + Math.round(((i + 1) / copiedPages.length) * 16);
      opts.onProgress?.(pct, `Đang dựng trang PDF ${i + 1}/${copiedPages.length}...`);
    }
  }

  const outPdfBytes = new Uint8Array(await outDoc.save());
  const pdfBlobUrl = URL.createObjectURL(new Blob([outPdfBytes], { type: 'application/pdf' }));
  const pdfDownloadName = `${cleanTitle} VN.pdf`;

  let docxBlobUrl: string | undefined;
  let docxDownloadName: string | undefined;
  if (opts.exportDocx) {
    opts.onProgress?.(96, 'Đang xuất file Word (.docx)...');
    const docxBlob = await buildDocxBlob(cleanTitle, docxPages);
    docxBlobUrl = URL.createObjectURL(docxBlob);
    docxDownloadName = `${cleanTitle} VN.docx`;
  }

  const ms = Math.round(performance.now() - t0);
  opts.onProgress?.(100, 'Hoàn tất!');
  opts.onLog?.(`✅ Hoàn tất ${pageNumbers.length} trang (${allBlocks.length} đoạn) trong ${(ms / 1000).toFixed(1)}s.`);

  return {
    totalPages,
    translatedPages: pageNumbers.length,
    translatedBlocks: allBlocks.length,
    pdfBlobUrl,
    pdfDownloadName,
    docxBlobUrl,
    docxDownloadName,
    ms,
  };
}
