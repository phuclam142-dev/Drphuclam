import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { FONT_FILES, setFontProvider } from '../../server/pdf/fontRegistry.ts';
import {
  extractPagesFromDoc,
  isOverlayableBlock,
  openPdfForExtraction,
  type ExtractedPage,
} from '../../server/pdf/pdfExtractor.ts';
import {
  renderTranslatedPdf,
  type PageTranslationPayload,
  type TranslatedBlockEntry,
} from '../../server/pdf/pdfOverlayRenderer.ts';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const fontCache = new Map<string, Promise<Uint8Array>>();
function ensureBrowserFontProvider(): void {
  setFontProvider((family, style) => {
    const file = FONT_FILES[family][style];
    if (!fontCache.has(file)) {
      fontCache.set(
        file,
        fetch(`fonts/${file}`).then(async (r) => {
          if (!r.ok) throw new Error(`Không tải được font ${file}`);
          return new Uint8Array(await r.arrayBuffer());
        })
      );
    }
    return fontCache.get(file)!;
  });
}

export interface BrowserSplitPart {
  index: number;
  fileName: string;
  startPage: number;
  endPage: number;
  pageCount: number;
  sizeBytes: number;
  blobUrl: string;
  bytes: Uint8Array;
}

export interface BrowserSplitResult {
  totalPages: number;
  parts: BrowserSplitPart[];
  ms: number;
}

export interface BrowserMergeResult {
  totalPages: number;
  watermarksRemoved: number;
  pdfBlobUrl: string;
  pdfDownloadName: string;
  docxBlobUrl?: string;
  docxDownloadName?: string;
  ms: number;
}

function sanitizeBaseName(name: string): string {
  const base = name.replace(/\.pdf$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_').trim();
  return base || 'MedBook_Translated';
}

function sortPartFilesSmart(files: File[]): File[] {
  const extractPartOrder = (name: string): number => {
    const m1 = /part[_\-\s]*(\d+)/i.exec(name);
    if (m1) return Number(m1[1]);
    const m2 = /p(\d+)[_\-]/i.exec(name);
    if (m2) return Number(m2[1]);
    const m3 = /(\d+)/.exec(name);
    return m3 ? Number(m3[1]) : Number.MAX_SAFE_INTEGER;
  };
  return [...files].sort((a, b) => {
    const oa = extractPartOrder(a.name);
    const ob = extractPartOrder(b.name);
    if (oa !== ob) return oa - ob;
    return a.name.localeCompare(b.name);
  });
}

async function buildSubPdf(srcDoc: PDFDocument, startIdx: number, endIdx: number): Promise<Uint8Array> {
  const sub = await PDFDocument.create();
  const indices: number[] = [];
  for (let i = startIdx; i <= endIdx; i++) indices.push(i);
  const copied = await sub.copyPages(srcDoc, indices);
  for (const p of copied) sub.addPage(p);
  return sub.save();
}

export async function splitPdfInBrowser(
  file: File,
  maxMb = 6,
  maxPages = 180,
  onLog?: (msg: string) => void
): Promise<BrowserSplitResult> {
  const t0 = performance.now();
  const maxBytes = Math.floor(maxMb * 1024 * 1024);
  const srcBytes = new Uint8Array(await file.arrayBuffer());
  const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  if (totalPages <= 0) {
    throw new Error('Không đọc được trang nào từ tệp PDF.');
  }

  const baseName = sanitizeBaseName(file.name);
  const avgBytesPerPage = Math.max(1024, srcBytes.byteLength / totalPages);
  const parts: BrowserSplitPart[] = [];

  let cursor = 0;
  let partIdx = 1;

  while (cursor < totalPages) {
    const estBySize = Math.max(1, Math.floor((maxBytes * 0.88) / avgBytesPerPage));
    let count = Math.min(totalPages - cursor, maxPages, estBySize);
    let endIdx = cursor + count - 1;
    let outBytes = await buildSubPdf(srcDoc, cursor, endIdx);

    while (outBytes.byteLength > maxBytes && endIdx > cursor) {
      const ratio = maxBytes / outBytes.byteLength;
      const nextCount = Math.max(1, Math.floor((endIdx - cursor + 1) * ratio * 0.9));
      endIdx = Math.min(endIdx - 1, cursor + nextCount - 1);
      outBytes = await buildSubPdf(srcDoc, cursor, endIdx);
    }

    const startPage = cursor + 1;
    const endPage = endIdx + 1;
    const fileName = `${baseName}_Part${String(partIdx).padStart(2, '0')}_p${startPage}-${endPage}.pdf`;
    const copy = new Uint8Array(outBytes);
    const blobUrl = URL.createObjectURL(new Blob([copy], { type: 'application/pdf' }));

    parts.push({
      index: partIdx,
      fileName,
      startPage,
      endPage,
      pageCount: endPage - startPage + 1,
      sizeBytes: outBytes.byteLength,
      blobUrl,
      bytes: outBytes,
    });

    onLog?.(
      `Đã tạo phần ${partIdx}: trang ${startPage}–${endPage} (${(outBytes.byteLength / (1024 * 1024)).toFixed(2)} MB)`
    );

    cursor = endIdx + 1;
    partIdx += 1;
    await new Promise((r) => setTimeout(r, 0));
  }

  return {
    totalPages,
    parts,
    ms: Math.round(performance.now() - t0),
  };
}

export async function buildPartsZipInBrowser(parts: BrowserSplitPart[]): Promise<Blob> {
  const zip = new JSZip();
  for (const p of parts) {
    zip.file(p.fileName, p.bytes);
  }
  return zip.generateAsync({ type: 'blob', compression: 'STORE' });
}

function escapeXml(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function isGoogleWatermarkLine(line: string): boolean {
  const norm = line.trim().toLowerCase();
  if (!norm) return false;
  return (
    norm === 'machine translated by google' ||
    norm === 'được dịch máy bởi google' ||
    norm === 'translated by google' ||
    /^machine\s+translated\s+by\s+google$/i.test(norm)
  );
}

interface TextItemLike {
  str?: string;
  transform?: number[];
  hasEOL?: boolean;
}

async function extractCleanPageParagraphs(
  mergedBytes: Uint8Array,
  onProgress?: (page: number, total: number, stage: string) => void
): Promise<{ pagesText: string[][]; watermarksRemoved: number; totalPages: number }> {
  const loadingTask = pdfjsLib.getDocument({ data: mergedBytes.slice() });
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const pagesText: string[][] = [];
  let watermarksRemoved = 0;

  try {
    for (let p = 1; p <= totalPages; p++) {
      onProgress?.(p, totalPages, 'Đang trích xuất văn bản & dựng bản Word (.docx)...');
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();

      const lines: string[] = [];
      let currentLine = '';
      let lastY: number | null = null;

      for (const raw of tc.items as TextItemLike[]) {
        const s = raw.str ?? '';
        const y = Array.isArray(raw.transform) && raw.transform.length >= 6 ? raw.transform[5] : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 3.5) {
          const trimmed = currentLine.trim();
          if (trimmed) lines.push(trimmed);
          currentLine = s;
        } else {
          if (currentLine && s && !currentLine.endsWith(' ') && !s.startsWith(' ')) {
            currentLine += ' ';
          }
          currentLine += s;
        }
        if (y !== null) lastY = y;
        if (raw.hasEOL) {
          const trimmed = currentLine.trim();
          if (trimmed) lines.push(trimmed);
          currentLine = '';
          lastY = null;
        }
      }
      if (currentLine.trim()) lines.push(currentLine.trim());

      const cleaned: string[] = [];
      for (const ln of lines) {
        if (isGoogleWatermarkLine(ln)) {
          watermarksRemoved += 1;
          continue;
        }
        cleaned.push(ln);
      }

      // Gộp các dòng ngắn liên tiếp thành đoạn văn mạch lạc cho Word
      const paragraphs: string[] = [];
      let buf = '';
      for (const ln of cleaned) {
        if (!buf) {
          buf = ln;
          continue;
        }
        const endsSentence = /[.!?:;»”")\]\d]$/.test(buf);
        const looksHeading = buf.length < 70 && /^[A-ZÀ-Ỹ0-9]/.test(ln) && endsSentence;
        if (looksHeading || buf.length > 420) {
          paragraphs.push(buf);
          buf = ln;
        } else if (buf.endsWith('-')) {
          buf = buf.slice(0, -1) + ln;
        } else {
          buf += ' ' + ln;
        }
      }
      if (buf) paragraphs.push(buf);
      pagesText.push(paragraphs);
    }
  } finally {
    await loadingTask.destroy();
  }

  return { pagesText, watermarksRemoved, totalPages };
}

async function buildDocxBlob(title: string, pagesText: string[][]): Promise<Blob> {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );

  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );

  zip.file(
    'word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr>
      <w:rFonts w:ascii="Noto Serif" w:hAnsi="Noto Serif" w:cs="Noto Serif"/>
      <w:sz w:val="22"/>
      <w:szCs w:val="22"/>
    </w:rPr>
    <w:pPr>
      <w:spacing w:after="120" w:line="276" w:lineRule="auto"/>
    </w:pPr>
  </w:style>
</w:styles>`
  );

  const bodyParts: string[] = [];
  bodyParts.push(
    `<w:p><w:pPr><w:spacing w:after="200"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/><w:color w:val="0F5E6E"/></w:rPr><w:t xml:space="preserve">${escapeXml(title)}</w:t></w:r></w:p>`
  );
  bodyParts.push(
    `<w:p><w:pPr><w:spacing w:after="240"/></w:pPr><w:r><w:rPr><w:i/><w:sz w:val="19"/><w:color w:val="64748B"/></w:rPr><w:t xml:space="preserve">Bản dịch tiếng Việt · MedBook Translate (BS. Ngô Văn Phúc Lâm)</w:t></w:r></w:p>`
  );

  pagesText.forEach((paras, pageIdx) => {
    bodyParts.push(
      `<w:p><w:pPr><w:spacing w:before="120" w:after="80"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="18"/><w:color w:val="0F5E6E"/></w:rPr><w:t xml:space="preserve">— Trang ${pageIdx + 1} —</w:t></w:r></w:p>`
    );
    for (const p of paras) {
      bodyParts.push(
        `<w:p><w:r><w:t xml:space="preserve">${escapeXml(p)}</w:t></w:r></w:p>`
      );
    }
    if (pageIdx < pagesText.length - 1) {
      bodyParts.push(`<w:p><w:r><w:br w:type="page"/></w:r></w:p>`);
    }
  });

  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyParts.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/>
    </w:sectPr>
  </w:body>
</w:document>`
  );

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

export async function mergeAndBuildInBrowser(
  files: File[],
  opts: {
    baseName: string;
    exportDocx: boolean;
    onProgress?: (page: number, total: number, stage: string) => void;
    onLog?: (msg: string) => void;
  }
): Promise<BrowserMergeResult> {
  const t0 = performance.now();
  const sorted = sortPartFilesSmart(files);
  const mergedDoc = await PDFDocument.create();
  const cleanTitle = sanitizeBaseName(opts.baseName);
  mergedDoc.setTitle(`${cleanTitle} (VN)`);

  opts.onLog?.(`Bắt đầu ghép ${sorted.length} phần PDF trên trình duyệt...`);

  for (let i = 0; i < sorted.length; i++) {
    const f = sorted[i];
    opts.onProgress?.(i + 1, sorted.length, `Đang ghép phần ${i + 1}/${sorted.length}: ${f.name}`);
    const bytes = new Uint8Array(await f.arrayBuffer());
    const partDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const indices = partDoc.getPageIndices();
    const copied = await mergedDoc.copyPages(partDoc, indices);
    for (const page of copied) mergedDoc.addPage(page);
  }

  const totalPages = mergedDoc.getPageCount();
  const mergedBytes = await mergedDoc.save();
  const mergedCopy = new Uint8Array(mergedBytes);
  const pdfBlobUrl = URL.createObjectURL(new Blob([mergedCopy], { type: 'application/pdf' }));
  const pdfDownloadName = `${cleanTitle}_VN.pdf`;

  let watermarksRemoved = 0;
  let docxBlobUrl: string | undefined;
  let docxDownloadName: string | undefined;

  if (opts.exportDocx) {
    opts.onLog?.('Đang trích xuất nội dung tiếng Việt để tạo bản Word (.docx)...');
    const extracted = await extractCleanPageParagraphs(mergedCopy, opts.onProgress);
    watermarksRemoved = extracted.watermarksRemoved;
    const docxBlob = await buildDocxBlob(cleanTitle, extracted.pagesText);
    docxBlobUrl = URL.createObjectURL(docxBlob);
    docxDownloadName = `${cleanTitle}_VN.docx`;
    opts.onLog?.(`Đã tạo bản Word (.docx), lọc ${watermarksRemoved} dòng watermark Google.`);
  }

  const ms = Math.round(performance.now() - t0);
  opts.onLog?.(`Hoàn tất ghép ${totalPages} trang trong ${Math.max(1, Math.round(ms / 1000))} giây.`);

  return {
    totalPages,
    watermarksRemoved,
    pdfBlobUrl,
    pdfDownloadName,
    docxBlobUrl,
    docxDownloadName,
    ms,
  };
}

export interface OneClickTranslateOptions {
  pageRangeText?: string;
  exportDocx: boolean;
  signal?: AbortSignal;
  onProgress?: (percent: number, stage: string, done?: number, total?: number) => void;
  onLog?: (msg: string) => void;
}

export interface OneClickTranslateResult {
  totalPages: number;
  translatedPages: number;
  translatedBlocks: number;
  pdfBlobUrl: string;
  pdfDownloadName: string;
  docxBlobUrl?: string;
  docxDownloadName?: string;
  ms: number;
}

function parsePageRangeList(rangeText: string | undefined, totalPages: number): number[] {
  const raw = (rangeText || '').trim();
  if (!raw) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const set = new Set<number>();
  for (const part of raw.split(/[,;]+/)) {
    const seg = part.trim();
    if (!seg) continue;
    const m = /^(\d+)\s*[-–]\s*(\d+)$/.exec(seg);
    if (m) {
      const a = Math.max(1, Math.min(totalPages, Number(m[1])));
      const b = Math.max(1, Math.min(totalPages, Number(m[2])));
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      for (let p = lo; p <= hi; p++) set.add(p);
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

function splitLongTextForGoogle(text: string, maxLen = 1750): string[] {
  if (text.length <= maxLen) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > maxLen) {
    let cut = rest.lastIndexOf('. ', maxLen);
    if (cut < maxLen * 0.4) cut = rest.lastIndexOf(' ', maxLen);
    if (cut < maxLen * 0.3) cut = maxLen;
    else cut += 1;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

async function googleTranslateSingle(chunk: string, signal?: AbortSignal): Promise<string> {
  const url = `https://translate.googleapis.com/translate_a/single?${new URLSearchParams({
    client: 'gtx',
    sl: 'en',
    tl: 'vi',
    dt: 't',
    q: chunk,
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
      const waitMs = 1200 * Math.pow(2, attempt);
      await new Promise((res) => setTimeout(res, waitMs));
      continue;
    }
    throw new Error(`Google Dịch trả về lỗi HTTP ${r.status}`);
  }
  throw new Error('Google Dịch tạm giới hạn tốc độ, vui lòng thử lại sau ít phút.');
}

async function googleTranslateText(text: string, signal?: AbortSignal): Promise<string> {
  const clean = text.trim();
  if (!clean) return text;
  const parts = splitLongTextForGoogle(clean);
  const translated: string[] = [];
  for (const p of parts) {
    translated.push(await googleTranslateSingle(p, signal));
  }
  return translated.join(' ');
}

export async function translateOneClickInBrowser(
  file: File,
  opts: OneClickTranslateOptions
): Promise<OneClickTranslateResult> {
  const t0 = performance.now();
  ensureBrowserFontProvider();

  const cleanTitle = sanitizeBaseName(file.name);
  opts.onProgress?.(2, 'Đang đọc tệp PDF trên trình duyệt...');
  opts.onLog?.(`Bắt đầu dịch tự động 1 chạm cho "${file.name}"...`);

  const srcBytes = new Uint8Array(await file.arrayBuffer());
  const { doc, destroy } = await openPdfForExtraction(srcBytes);
  const totalPages = doc.numPages;

  let extractedPages: ExtractedPage[] = [];
  try {
    const pageNumbers = parsePageRangeList(opts.pageRangeText, totalPages);
    opts.onLog?.(`Sách có ${totalPages} trang — sẽ xử lý ${pageNumbers.length} trang.`);

    // Giai đoạn 1: Tách bố cục từng lô 10 trang
    for (let i = 0; i < pageNumbers.length; i += 10) {
      if (opts.signal?.aborted) throw new DOMException('Đã hủy', 'AbortError');
      const batch = pageNumbers.slice(i, i + 10);
      const pct = 5 + Math.round((i / pageNumbers.length) * 15);
      opts.onProgress?.(
        pct,
        `Đang phân tích bố cục trang ${batch[0]}–${batch[batch.length - 1]}/${pageNumbers.length}...`,
        i,
        pageNumbers.length
      );
      const res = await extractPagesFromDoc(doc, batch);
      extractedPages = extractedPages.concat(res);
    }
  } finally {
    await destroy();
  }

  // Giai đoạn 2: Gom khối chữ cần dịch và gọi Google Dịch song song (có cache chống dịch trùng)
  interface PendingEntry {
    pageIdx: number;
    blockIdx: number;
    text: string;
  }
  const pending: PendingEntry[] = [];
  const translatedMatrix: Map<number, string>[] = extractedPages.map(() => new Map());

  extractedPages.forEach((page, pIdx) => {
    page.blocks.forEach((b, bIdx) => {
      const txt = b.text.trim();
      if (txt && isOverlayableBlock(b, page)) {
        pending.push({ pageIdx: pIdx, blockIdx: bIdx, text: txt });
      }
    });
  });

  opts.onLog?.(`Đã tách ${pending.length} khối văn bản từ ${extractedPages.length} trang. Đang dịch qua Google Dịch...`);

  const uniqueTexts = Array.from(new Set(pending.map((item) => item.text)));
  const cache = new Map<string, string>();
  let nextIdx = 0;
  let doneUnique = 0;
  const totalUnique = Math.max(1, uniqueTexts.length);

  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (nextIdx < uniqueTexts.length) {
        if (opts.signal?.aborted) throw new DOMException('Đã hủy', 'AbortError');
        const idx = nextIdx++;
        const srcText = uniqueTexts[idx];
        try {
          const vi = await googleTranslateText(srcText, opts.signal);
          cache.set(srcText, vi);
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          cache.set(srcText, srcText);
        }
        doneUnique += 1;
        if (doneUnique === uniqueTexts.length || doneUnique % 10 === 0) {
          const pct = 20 + Math.round((doneUnique / totalUnique) * 58);
          opts.onProgress?.(
            pct,
            `Đang dịch tự động qua Google Dịch (${doneUnique}/${totalUnique} đoạn)...`,
            doneUnique,
            totalUnique
          );
        }
      }
    })
  );

  for (const item of pending) {
    translatedMatrix[item.pageIdx].set(item.blockIdx, cache.get(item.text) ?? item.text);
  }

  // Giai đoạn 3: Dựng PDF giữ nguyên hình ảnh & bố cục 2 cột
  opts.onProgress?.(78, 'Đang dựng lại file PDF tiếng Việt giữ nguyên bố cục...');
  opts.onLog?.('Đang dựng lại file PDF tiếng Việt (font NotoSans/NotoSerif, giữ nguyên hình vẽ)...');

  const payloads: PageTranslationPayload[] = extractedPages.map((page, pIdx) => {
    const entries: TranslatedBlockEntry[] = [];
    page.blocks.forEach((block, bIdx) => {
      const tr = translatedMatrix[pIdx].get(bIdx);
      if (tr !== undefined) {
        entries.push({ block, translatedText: tr });
      }
    });
    return {
      pageNumber: page.pageNumber,
      extracted: page,
      entries,
    };
  });

  const pdfBytes = await renderTranslatedPdf(srcBytes, payloads, false, (done, total) => {
    const pct = 78 + Math.round((done / Math.max(1, total)) * 14);
    opts.onProgress?.(pct, `Đang dựng trang PDF ${done}/${total}...`, done, total);
  });

  const pdfCopy = new Uint8Array(pdfBytes);
  const pdfBlobUrl = URL.createObjectURL(new Blob([pdfCopy], { type: 'application/pdf' }));
  const pdfDownloadName = `${cleanTitle}_VN.pdf`;

  let docxBlobUrl: string | undefined;
  let docxDownloadName: string | undefined;
  if (opts.exportDocx) {
    opts.onProgress?.(94, 'Đang đóng gói bản Word (.docx)...');
    const pagesText = payloads.map((pl) => pl.entries.map((e) => e.translatedText));
    const docxBlob = await buildDocxBlob(cleanTitle, pagesText);
    docxBlobUrl = URL.createObjectURL(docxBlob);
    docxDownloadName = `${cleanTitle}_VN.docx`;
  }

  const ms = Math.round(performance.now() - t0);
  opts.onProgress?.(100, 'Hoàn tất!', extractedPages.length, extractedPages.length);
  opts.onLog?.(
    `Hoàn tất dịch ${extractedPages.length} trang (${pending.length} đoạn) trong ${Math.max(1, Math.round(ms / 1000))} giây!`
  );

  return {
    totalPages,
    translatedPages: extractedPages.length,
    translatedBlocks: pending.length,
    pdfBlobUrl,
    pdfDownloadName,
    docxBlobUrl,
    docxDownloadName,
    ms,
  };
}
