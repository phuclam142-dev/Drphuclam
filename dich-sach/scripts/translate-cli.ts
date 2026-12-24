import fs from 'node:fs';
import path from 'node:path';
import {
  getPyMuPdfStatus,
  mergeWebTranslatedPdfs,
  splitPdfForWebGoogle,
} from '../src/lib/pymupdfClient.ts';
import {
  mergePdfsWithNodePdfLib,
  splitPdfWithNodePdfLib,
} from '../src/lib/nodePdfFallback.ts';
import { autoTranslatePartsViaGoogleDocs } from '../src/lib/googleDocsBrowserAuto.ts';

function argVal(flag: string): string {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : '';
}

function reportProgress(pct: number, stage: string): void {
  const clamped = Math.max(0, Math.min(99, Math.round(pct)));
  console.log(`PROGRESS:${clamped}:${stage}`);
}

async function main(): Promise<void> {
  const rawInput = argVal('--input');
  const rawOutput = argVal('--output');
  if (!rawInput) {
    throw new Error('Thiếu tham số --input <source.pdf>');
  }
  if (!rawOutput) {
    throw new Error('Thiếu tham số --output <result.pdf>');
  }
  const inputPath = path.resolve(rawInput);
  const outputPath = path.resolve(rawOutput);
  const workDir = path.resolve(argVal('--work-dir') || path.join(path.dirname(outputPath), '_work'));

  if (!fs.existsSync(inputPath)) {
    throw new Error(`Không tìm thấy file PDF nguồn: ${inputPath}`);
  }

  const partsDir = path.join(workDir, 'parts');
  const translatedDir = path.join(workDir, 'translated');
  fs.mkdirSync(partsDir, { recursive: true });
  fs.mkdirSync(translatedDir, { recursive: true });
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  const baseName = path.basename(inputPath, path.extname(inputPath));
  const py = await getPyMuPdfStatus();

  reportProgress(10, 'Bước 1/3 · Đang cắt nhỏ sách PDF...');
  const splitRes = py.available
    ? await splitPdfForWebGoogle(inputPath, partsDir, 4.5, 150)
    : await splitPdfWithNodePdfLib(inputPath, partsDir, 4.5, 150);

  const partPaths = splitRes.parts.map((p) => path.join(partsDir, p.fileName));
  reportProgress(20, `Bước 2/3 · Bắt đầu dịch ${partPaths.length} phần (${splitRes.totalPages} trang)...`);

  const translatedPaths = await autoTranslatePartsViaGoogleDocs(
    partPaths,
    translatedDir,
    (partIdx, totalParts, msg) => {
      const pct = 20 + Math.round(((partIdx - 0.3) / Math.max(1, totalParts)) * 58);
      reportProgress(pct, `Bước 2/3 · ${msg}`);
    }
  );

  reportProgress(80, 'Bước 3/3 · Đang gộp thành 1 file PDF hoàn chỉnh...');
  if (py.available) {
    await mergeWebTranslatedPdfs(translatedPaths, outputPath, undefined, baseName, inputPath, (p, t, s) => {
      const pct = 80 + Math.round((p / Math.max(1, t)) * 18);
      reportProgress(pct, `Bước 3/3 · ${s || 'Đang dựng PDF'}`);
    });
  } else {
    await mergePdfsWithNodePdfLib(translatedPaths, outputPath, baseName, inputPath, (p, t, s) => {
      const pct = 80 + Math.round((p / Math.max(1, t)) * 18);
      reportProgress(pct, `Bước 3/3 · ${s || 'Đang gộp PDF'}`);
    });
  }

  console.log(`DONE:${outputPath}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
