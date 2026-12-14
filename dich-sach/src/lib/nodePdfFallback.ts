import fs from 'node:fs';
import path from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  drawTranslatedBlockOnPage,
  extractPageTextBlocksFromItems,
  stripImagesInPdfDoc,
  type FontBundle,
} from './pdfLayoutHelper.ts';
import type {
  PyMuPdfMergeWebResult,
  PyMuPdfSplitForWebResult,
  WebGoogleSplitPart,
} from './pymupdfClient.ts';

async function buildSubPdfNoImages(
  srcDoc: PDFDocument,
  startIdx: number,
  endIdx: number
): Promise<Uint8Array> {
  const sub = await PDFDocument.create();
  const indices: number[] = [];
  for (let i = startIdx; i <= endIdx; i++) indices.push(i);
  const copied = await sub.copyPages(srcDoc, indices);
  for (const p of copied) sub.addPage(p);
  stripImagesInPdfDoc(sub);
  return sub.save({ useObjectStreams: true });
}

export async function splitPdfWithNodePdfLib(
  pdfPath: string,
  outDir: string,
  maxMb = 4.5,
  maxPages = 150
): Promise<PyMuPdfSplitForWebResult> {
  const t0 = Date.now();
  fs.mkdirSync(outDir, { recursive: true });
  const maxBytes = Math.floor(maxMb * 1024 * 1024);
  const srcBytes = new Uint8Array(fs.readFileSync(pdfPath));
  const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  if (totalPages <= 0) {
    throw new Error('Không đọc được trang nào từ tệp PDF.');
  }

  const baseName =
    path
      .basename(pdfPath, path.extname(pdfPath))
      .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
      .trim() || 'MedBook';
  const parts: WebGoogleSplitPart[] = [];

  let cursor = 0;
  let partIdx = 1;

  while (cursor < totalPages) {
    let count = Math.min(totalPages - cursor, maxPages);
    let endIdx = cursor + count - 1;
    let outBytes = await buildSubPdfNoImages(srcDoc, cursor, endIdx);

    while (outBytes.byteLength > maxBytes && endIdx > cursor) {
      const ratio = maxBytes / outBytes.byteLength;
      const nextCount = Math.max(1, Math.floor((endIdx - cursor + 1) * ratio * 0.85));
      endIdx = Math.min(endIdx - 1, cursor + nextCount - 1);
      outBytes = await buildSubPdfNoImages(srcDoc, cursor, endIdx);
    }

    const startPage = cursor + 1;
    const endPage = endIdx + 1;
    const fileName = `${baseName}_Part${String(partIdx).padStart(2, '0')}_p${startPage}-${endPage}.pdf`;
    fs.writeFileSync(path.join(outDir, fileName), outBytes);

    parts.push({
      index: partIdx,
      fileName,
      startPage,
      endPage,
      pageCount: endPage - startPage + 1,
      sizeBytes: outBytes.byteLength,
      hasText: true,
    });

    cursor = endIdx + 1;
    partIdx += 1;
  }

  return {
    totalPages,
    parts,
    ms: Date.now() - t0,
  };
}

function loadNodeFonts(): FontBundle | null {
  const fontsDir = path.resolve(process.cwd(), 'fonts');
  if (!fs.existsSync(path.join(fontsDir, 'NotoSerif-Regular.ttf'))) return null;
  // Returned bytes are embedded per PDFDocument below
  return null;
}

async function embedNodeFonts(doc: PDFDocument): Promise<FontBundle> {
  const fontsDir = path.resolve(process.cwd(), 'fonts');
  const readF = (f: string) => new Uint8Array(fs.readFileSync(path.join(fontsDir, f)));
  doc.registerFontkit(fontkit);
  return {
    serifReg: await doc.embedFont(readF('NotoSerif-Regular.ttf'), { subset: false }),
    serifBold: await doc.embedFont(readF('NotoSerif-Bold.ttf'), { subset: false }),
    serifItalic: await doc.embedFont(readF('NotoSerif-Italic.ttf'), { subset: false }),
    serifBoldItalic: await doc.embedFont(readF('NotoSerif-BoldItalic.ttf'), { subset: false }),
    sansReg: await doc.embedFont(readF('NotoSans-Regular.ttf'), { subset: false }),
    sansBold: await doc.embedFont(readF('NotoSans-Bold.ttf'), { subset: false }),
    sansItalic: await doc.embedFont(readF('NotoSans-Italic.ttf'), { subset: false }),
    sansBoldItalic: await doc.embedFont(readF('NotoSans-BoldItalic.ttf'), { subset: false }),
  };
}

function isWatermarkText(t: string): boolean {
  const low = t.toLowerCase();
  return low.includes('machine translated by google') || low.includes('translated by google');
}

async function extractTranslatedLinesPerPage(pdfBytes: Uint8Array): Promise<Array<{ width: number; height: number; lines: Array<{ x0: number; y0: number; x1: number; y1: number; text: string }> }>> {
  const task = pdfjsLib.getDocument({ data: pdfBytes.slice(), disableWorker: true } as unknown as Parameters<typeof pdfjsLib.getDocument>[0]);
  const doc = await task.promise;
  const out: Array<{ width: number; height: number; lines: Array<{ x0: number; y0: number; x1: number; y1: number; text: string }> }> = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const blocks = extractPageTextBlocksFromItems(
        tc.items as Array<{ str?: string; transform?: number[]; width?: number; height?: number; fontName?: string }>,
        (tc.styles || {}) as Record<string, { fontFamily?: string }>,
        vp.width
      ).filter((b) => !isWatermarkText(b.text));
      out.push({
        width: vp.width,
        height: vp.height,
        lines: blocks.map((b) => ({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, text: b.text })),
      });
    }
  } finally {
    await task.destroy();
  }
  return out;
}

export async function mergePdfsWithNodePdfLib(
  partPaths: string[],
  outPdfPath: string,
  title?: string,
  sourcePdfPath?: string,
  onProgress?: (page: number, total: number, stage?: string) => void
): Promise<PyMuPdfMergeWebResult> {
  const t0 = Date.now();
  const fontsExist = fs.existsSync(path.resolve(process.cwd(), 'fonts', 'NotoSerif-Regular.ttf'));

  if (sourcePdfPath && fs.existsSync(sourcePdfPath) && fontsExist) {
    const trPagesAll: Array<{ width: number; height: number; lines: Array<{ x0: number; y0: number; x1: number; y1: number; text: string }> }> = [];
    for (let i = 0; i < partPaths.length; i++) {
      onProgress?.(i + 1, partPaths.length, `Đang đọc bản dịch phần ${i + 1}/${partPaths.length}...`);
      const pBytes = new Uint8Array(fs.readFileSync(partPaths[i]));
      trPagesAll.push(...(await extractTranslatedLinesPerPage(pBytes)));
    }

    const srcBytes = new Uint8Array(fs.readFileSync(sourcePdfPath));
    const srcPdfJsTask = pdfjsLib.getDocument({ data: srcBytes.slice(), disableWorker: true } as unknown as Parameters<typeof pdfjsLib.getDocument>[0]);
    const srcPdfJs = await srcPdfJsTask.promise;

    if (srcPdfJs.numPages === trPagesAll.length && srcPdfJs.numPages > 0) {
      const outDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
      if (title && title.trim()) outDoc.setTitle(`${title.trim()} (VN)`);
      const bundle = await embedNodeFonts(outDoc);
      const pdfPages = outDoc.getPages();
      let restyled = 0;

      try {
        for (let pno = 1; pno <= srcPdfJs.numPages; pno++) {
          onProgress?.(pno, srcPdfJs.numPages, `Đang dựng trang ${pno}/${srcPdfJs.numPages} (giữ ảnh gốc + font sách)...`);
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
                const scx = (sb.x0 + sb.x1) / 2;
                const scy = (sb.y0 + sb.y1) / 2;
                const dist = Math.hypot(cx - scx, cy - scy);
                if (inside && dist < bestDist) {
                  bestDist = dist;
                  bestIdx = bi;
                }
              }
              if (bestIdx < 0) {
                for (let bi = 0; bi < srcBlocks.length; bi++) {
                  const sb = srcBlocks[bi];
                  const dist = Math.hypot(cx - (sb.x0 + sb.x1) / 2, cy - (sb.y0 + sb.y1) / 2);
                  if (dist < 48 && dist < bestDist) {
                    bestDist = dist;
                    bestIdx = bi;
                  }
                }
              }
              if (bestIdx >= 0) assigned[bestIdx].push(tl.text);
            }

            for (let bi = 0; bi < srcBlocks.length; bi++) {
              const trText = assigned[bi].join(' ').trim();
              if (trText) {
                drawTranslatedBlockOnPage(page, srcBlocks[bi], trText, bundle);
              }
            }
            restyled += 1;
          }
        }
      } finally {
        await srcPdfJsTask.destroy();
      }

      const outBytes = await outDoc.save({ useObjectStreams: true });
      fs.mkdirSync(path.dirname(outPdfPath), { recursive: true });
      fs.writeFileSync(outPdfPath, outBytes);
      return {
        totalPages: srcPdfJs.numPages,
        watermarksRemoved: restyled,
        restyledPages: restyled,
        restyleMode: 'book_fonts',
        pdfBytes: outBytes.byteLength,
        docxBytes: 0,
        imageCount: 0,
        ms: Date.now() - t0,
      };
    } else {
      await srcPdfJsTask.destroy();
    }
  }

  // Fallback nếu không có sourcePdfPath: ghép trực tiếp các phần
  void loadNodeFonts;
  const mergedDoc = await PDFDocument.create();
  if (title && title.trim()) {
    mergedDoc.setTitle(`${title.trim()} (VN)`);
  }

  for (let i = 0; i < partPaths.length; i++) {
    onProgress?.(i + 1, partPaths.length, `Đang ghép phần ${i + 1}/${partPaths.length}...`);
    const bytes = new Uint8Array(fs.readFileSync(partPaths[i]));
    const partDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const copied = await mergedDoc.copyPages(partDoc, partDoc.getPageIndices());
    for (const p of copied) mergedDoc.addPage(p);
  }

  const totalPages = mergedDoc.getPageCount();
  const outBytes = await mergedDoc.save({ useObjectStreams: true });
  fs.mkdirSync(path.dirname(outPdfPath), { recursive: true });
  fs.writeFileSync(outPdfPath, outBytes);

  return {
    totalPages,
    watermarksRemoved: 0,
    pdfBytes: outBytes.byteLength,
    docxBytes: 0,
    imageCount: 0,
    ms: Date.now() - t0,
  };
}
