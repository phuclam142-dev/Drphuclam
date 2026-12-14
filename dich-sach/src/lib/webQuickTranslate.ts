import fontkit from '@pdf-lib/fontkit';
import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { buildDocxBlob } from './browserFallback';
import {
  drawTranslatedBlockOnPage,
  extractPageTextBlocksFromItems,
  type FontBundle,
  type TextBlock,
} from './pdfLayoutHelper';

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
      const blocks = extractPageTextBlocksFromItems(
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
  opts.onProgress?.(78, 'Đang tải bộ 8 font sách NotoSerif/NotoSans & dựng lại PDF...');
  opts.onLog?.('Đang dựng PDF tiếng Việt với bộ font NotoSerif & NotoSans...');

  const [
    serifRegBytes,
    serifBoldBytes,
    serifItalicBytes,
    serifBoldItalicBytes,
    sansRegBytes,
    sansBoldBytes,
    sansItalicBytes,
    sansBoldItalicBytes,
  ] = await Promise.all([
    fetchFontBytes('NotoSerif-Regular.ttf'),
    fetchFontBytes('NotoSerif-Bold.ttf'),
    fetchFontBytes('NotoSerif-Italic.ttf'),
    fetchFontBytes('NotoSerif-BoldItalic.ttf'),
    fetchFontBytes('NotoSans-Regular.ttf'),
    fetchFontBytes('NotoSans-Bold.ttf'),
    fetchFontBytes('NotoSans-Italic.ttf'),
    fetchFontBytes('NotoSans-BoldItalic.ttf'),
  ]);

  const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const outDoc = await PDFDocument.create();
  outDoc.registerFontkit(fontkit);
  outDoc.setTitle(`${cleanTitle} (VN)`);

  const fontBundle: FontBundle = {
    serifReg: await outDoc.embedFont(serifRegBytes, { subset: false }),
    serifBold: await outDoc.embedFont(serifBoldBytes, { subset: false }),
    serifItalic: await outDoc.embedFont(serifItalicBytes, { subset: false }),
    serifBoldItalic: await outDoc.embedFont(serifBoldItalicBytes, { subset: false }),
    sansReg: await outDoc.embedFont(sansRegBytes, { subset: false }),
    sansBold: await outDoc.embedFont(sansBoldBytes, { subset: false }),
    sansItalic: await outDoc.embedFont(sansItalicBytes, { subset: false }),
    sansBoldItalic: await outDoc.embedFont(sansBoldItalicBytes, { subset: false }),
  };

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
      drawTranslatedBlockOnPage(page, b, vi, fontBundle);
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
