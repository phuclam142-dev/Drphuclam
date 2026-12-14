import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import type {
  PyMuPdfMergeWebResult,
  PyMuPdfSplitForWebResult,
  WebGoogleSplitPart,
} from './pymupdfClient.ts';

async function buildSubPdf(srcDoc: PDFDocument, startIdx: number, endIdx: number): Promise<Uint8Array> {
  const sub = await PDFDocument.create();
  const indices: number[] = [];
  for (let i = startIdx; i <= endIdx; i++) indices.push(i);
  const copied = await sub.copyPages(srcDoc, indices);
  for (const p of copied) sub.addPage(p);
  return sub.save();
}

export async function splitPdfWithNodePdfLib(
  pdfPath: string,
  outDir: string,
  maxMb = 6,
  maxPages = 180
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

  const baseName = path
    .basename(pdfPath, path.extname(pdfPath))
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .trim() || 'MedBook';
  const avgBytesPerPage = Math.max(1024, srcBytes.byteLength / totalPages);
  const parts: WebGoogleSplitPart[] = [];

  let cursor = 0;
  let partIdx = 1;

  while (cursor < totalPages) {
    const estBySize = Math.max(1, Math.floor((maxBytes * 0.88) / avgBytesPerPage));
    const count = Math.min(totalPages - cursor, maxPages, estBySize);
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
    fs.writeFileSync(path.join(outDir, fileName), outBytes);

    parts.push({
      index: partIdx,
      fileName,
      startPage,
      endPage,
      pageCount: endPage - startPage + 1,
      sizeBytes: outBytes.byteLength,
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

export async function mergePdfsWithNodePdfLib(
  partPaths: string[],
  outPdfPath: string,
  title?: string,
  onProgress?: (page: number, total: number, stage?: string) => void
): Promise<PyMuPdfMergeWebResult> {
  const t0 = Date.now();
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
  const outBytes = await mergedDoc.save();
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
