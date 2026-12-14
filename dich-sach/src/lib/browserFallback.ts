import fontkit from '@pdf-lib/fontkit';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {
  drawTranslatedBlockOnPage,
  extractPageTextBlocksFromItems,
  stripImagesInPdfDoc,
  type FontBundle,
} from './pdfLayoutHelper';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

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
  const base = name
    .replace(/\.pdf$/i, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .trim();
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
    return a.name.localeCompare(b.name, undefined, { numeric: true });
  });
}

async function buildSubPdf(srcDoc: PDFDocument, startIdx: number, endIdx: number): Promise<Uint8Array> {
  const sub = await PDFDocument.create();
  const indices: number[] = [];
  for (let i = startIdx; i <= endIdx; i++) indices.push(i);
  const copied = await sub.copyPages(srcDoc, indices);
  for (const p of copied) sub.addPage(p);
  stripImagesInPdfDoc(sub);
  return sub.save({ useObjectStreams: true });
}

export async function splitPdfInBrowser(
  file: File,
  maxMb = 4.5,
  maxPages = 150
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
  const parts: BrowserSplitPart[] = [];

  let cursor = 0;
  let partIdx = 1;

  while (cursor < totalPages) {
    const count = Math.min(totalPages - cursor, maxPages);
    let endIdx = cursor + count - 1;
    let outBytes = await buildSubPdf(srcDoc, cursor, endIdx);

    while (outBytes.byteLength > maxBytes && endIdx > cursor) {
      const ratio = maxBytes / outBytes.byteLength;
      const nextCount = Math.max(1, Math.floor((endIdx - cursor + 1) * ratio * 0.85));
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

export async function buildDocxBlob(title: string, pagesText: string[][]): Promise<Blob> {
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
    `<w:p><w:pPr><w:spacing w:after="200"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/><w:color w:val="23818B"/></w:rPr><w:t xml:space="preserve">${escapeXml(title)}</w:t></w:r></w:p>`
  );
  bodyParts.push(
    `<w:p><w:pPr><w:spacing w:after="240"/></w:pPr><w:r><w:rPr><w:i/><w:sz w:val="19"/><w:color w:val="64748B"/></w:rPr><w:t xml:space="preserve">Bản dịch tiếng Việt · MedBook Translate (BS. Ngô Văn Phúc Lâm)</w:t></w:r></w:p>`
  );

  pagesText.forEach((paras, pageIdx) => {
    bodyParts.push(
      `<w:p><w:pPr><w:spacing w:before="120" w:after="80"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="18"/><w:color w:val="23818B"/></w:rPr><w:t xml:space="preserve">— Trang ${pageIdx + 1} —</w:t></w:r></w:p>`
    );
    for (const p of paras) {
      bodyParts.push(`<w:p><w:r><w:t xml:space="preserve">${escapeXml(p)}</w:t></w:r></w:p>`);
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

const browserFontCache = new Map<string, Promise<Uint8Array>>();
function fetchFontBytesBrowser(fileName: string): Promise<Uint8Array> {
  if (!browserFontCache.has(fileName)) {
    browserFontCache.set(
      fileName,
      fetch(`fonts/${fileName}`).then(async (r) => {
        if (!r.ok) throw new Error(`Không tải được font ${fileName}`);
        return new Uint8Array(await r.arrayBuffer());
      })
    );
  }
  return browserFontCache.get(fileName)!;
}

async function embedBrowserFonts(doc: PDFDocument): Promise<FontBundle> {
  doc.registerFontkit(fontkit);
  const [sr, sb, si, sbi, ar, ab, ai, abi] = await Promise.all([
    fetchFontBytesBrowser('NotoSerif-Regular.ttf'),
    fetchFontBytesBrowser('NotoSerif-Bold.ttf'),
    fetchFontBytesBrowser('NotoSerif-Italic.ttf'),
    fetchFontBytesBrowser('NotoSerif-BoldItalic.ttf'),
    fetchFontBytesBrowser('NotoSans-Regular.ttf'),
    fetchFontBytesBrowser('NotoSans-Bold.ttf'),
    fetchFontBytesBrowser('NotoSans-Italic.ttf'),
    fetchFontBytesBrowser('NotoSans-BoldItalic.ttf'),
  ]);
  return {
    serifReg: await doc.embedFont(sr, { subset: false }),
    serifBold: await doc.embedFont(sb, { subset: false }),
    serifItalic: await doc.embedFont(si, { subset: false }),
    serifBoldItalic: await doc.embedFont(sbi, { subset: false }),
    sansReg: await doc.embedFont(ar, { subset: false }),
    sansBold: await doc.embedFont(ab, { subset: false }),
    sansItalic: await doc.embedFont(ai, { subset: false }),
    sansBoldItalic: await doc.embedFont(abi, { subset: false }),
  };
}

export async function mergeTranslatedInBrowser(
  files: File[],
  opts: {
    baseName: string;
    exportDocx: boolean;
    sourceFile?: File | null;
    onProgress?: (page: number, total: number, stage: string) => void;
  }
): Promise<BrowserMergeResult> {
  const t0 = performance.now();
  const sorted = sortPartFilesSmart(files);
  const cleanTitle = sanitizeBaseName(opts.baseName);

  // Nếu có sách gốc: giữ 100% ảnh gốc & ghép chữ dịch bằng 8 font NotoSerif/NotoSans
  if (opts.sourceFile) {
    const trPagesAll: Array<{ width: number; height: number; lines: Array<{ x0: number; y0: number; x1: number; y1: number; text: string }> }> = [];
    for (let i = 0; i < sorted.length; i++) {
      opts.onProgress?.(i + 1, sorted.length, `Đang đọc bản dịch phần ${i + 1}/${sorted.length}...`);
      const pBytes = new Uint8Array(await sorted[i].arrayBuffer());
      const task = pdfjsLib.getDocument({ data: pBytes.slice() });
      const pDoc = await task.promise;
      try {
        for (let p = 1; p <= pDoc.numPages; p++) {
          const pg = await pDoc.getPage(p);
          const vp = pg.getViewport({ scale: 1 });
          const tc = await pg.getTextContent();
          const blocks = extractPageTextBlocksFromItems(
            tc.items as Array<{ str?: string; transform?: number[]; width?: number; height?: number; fontName?: string }>,
            (tc.styles || {}) as Record<string, { fontFamily?: string }>,
            vp.width
          ).filter((b) => !isGoogleWatermarkLine(b.text));
          trPagesAll.push({
            width: vp.width,
            height: vp.height,
            lines: blocks.map((b) => ({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, text: b.text })),
          });
        }
      } finally {
        await task.destroy();
      }
    }

    const srcBytes = new Uint8Array(await opts.sourceFile.arrayBuffer());
    const srcTask = pdfjsLib.getDocument({ data: srcBytes.slice() });
    const srcPdfJs = await srcTask.promise;

    if (srcPdfJs.numPages === trPagesAll.length && srcPdfJs.numPages > 0) {
      const outDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
      outDoc.setTitle(`${cleanTitle} (VN)`);
      const bundle = await embedBrowserFonts(outDoc);
      const pdfPages = outDoc.getPages();
      let restyled = 0;

      try {
        for (let pno = 1; pno <= srcPdfJs.numPages; pno++) {
          opts.onProgress?.(pno, srcPdfJs.numPages, `Đang dựng trang ${pno}/${srcPdfJs.numPages} (giữ ảnh gốc + font sách)...`);
          const sp = await srcPdfJs.getPage(pno);
          const vp = sp.getViewport({ scale: 1 });
          const tc = await sp.getTextContent();
          const srcBlocks = extractPageTextBlocksFromItems(
            tc.items as Array<{ str?: string; transform?: number[]; width?: number; height?: number; fontName?: string }>,
            (tc.styles || {}) as Record<string, { fontFamily?: string }>,
            vp.width
          );
          const trPage = trPagesAll[pno - 1];
          const sx = vp.width / Math.max(1, trPage.width);
          const sy = vp.height / Math.max(1, trPage.height);

          if (srcBlocks.length > 0 && trPage.lines.length > 0) {
            const page = pdfPages[pno - 1];
            const assigned: string[][] = srcBlocks.map(() => []);
            for (const tl of trPage.lines) {
              const cx = ((tl.x0 + tl.x1) / 2) * sx;
              const cy = ((tl.y0 + tl.y1) / 2) * sy;
              let bestIdx = -1;
              let bestDist = Infinity;
              for (let bi = 0; bi < srcBlocks.length; bi++) {
                const sb = srcBlocks[bi];
                const inside = cx >= sb.x0 - 10 && cx <= sb.x1 + 10 && cy >= sb.y0 - 10 && cy <= sb.y1 + 10;
                const dist = Math.hypot(cx - (sb.x0 + sb.x1) / 2, cy - (sb.y0 + sb.y1) / 2);
                if (inside && dist < bestDist) {
                  bestDist = dist;
                  bestIdx = bi;
                }
              }
              if (bestIdx >= 0) assigned[bestIdx].push(tl.text);
            }
            for (let bi = 0; bi < srcBlocks.length; bi++) {
              const trText = assigned[bi].join(' ').trim();
              if (trText) drawTranslatedBlockOnPage(page, srcBlocks[bi], trText, bundle);
            }
            restyled += 1;
          }
        }
      } finally {
        await srcTask.destroy();
      }

      const mergedBytes = new Uint8Array(await outDoc.save({ useObjectStreams: true }));
      const pdfBlobUrl = URL.createObjectURL(new Blob([mergedBytes], { type: 'application/pdf' }));
      const pdfDownloadName = `${cleanTitle}_VN.pdf`;

      let watermarksRemoved = restyled;
      let docxBlobUrl: string | undefined;
      let docxDownloadName: string | undefined;
      if (opts.exportDocx) {
        const extracted = await extractCleanPageParagraphs(mergedBytes, opts.onProgress);
        watermarksRemoved = Math.max(restyled, extracted.watermarksRemoved);
        const docxBlob = await buildDocxBlob(cleanTitle, extracted.pagesText);
        docxBlobUrl = URL.createObjectURL(docxBlob);
        docxDownloadName = `${cleanTitle}_VN.docx`;
      }

      return {
        totalPages: srcPdfJs.numPages,
        watermarksRemoved,
        pdfBlobUrl,
        pdfDownloadName,
        docxBlobUrl,
        docxDownloadName,
        ms: Math.round(performance.now() - t0),
      };
    } else {
      await srcTask.destroy();
    }
  }

  const mergedDoc = await PDFDocument.create();
  mergedDoc.setTitle(`${cleanTitle} (VN)`);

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
    const extracted = await extractCleanPageParagraphs(mergedCopy, opts.onProgress);
    watermarksRemoved = extracted.watermarksRemoved;
    const docxBlob = await buildDocxBlob(cleanTitle, extracted.pagesText);
    docxBlobUrl = URL.createObjectURL(docxBlob);
    docxDownloadName = `${cleanTitle}_VN.docx`;
  }

  const ms = Math.round(performance.now() - t0);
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
