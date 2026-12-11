// Tách chữ + bố cục ngay trên trình duyệt người dùng (cùng mã với máy chủ), gửi lên từng lô nhỏ.
// Máy chủ không phải mở file PDF nặng nữa → không còn bị tràn bộ nhớ với sách 300–500 trang.
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { extractPagesFromDoc, openPdfForExtraction } from '../../server/pdf/pdfExtractor.ts';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const BATCH = 5; // ~5 trang/lần gửi để mỗi yêu cầu nhỏ hơn giới hạn 2 MB của máy chủ
const MAX_QUEUED = 20; // máy chủ còn nhiều trang chờ dịch thì tạm dừng tách, đỡ tốn bộ nhớ
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runBrowserExtract(
  jobId: string,
  bookId: string,
  pageNumbers: number[],
  shouldStop: () => boolean
): Promise<void> {
  const res = await fetch(`api/books/${encodeURIComponent(bookId)}/file/original`);
  if (!res.ok) throw new Error(`Không tải được sách gốc (${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const { doc, destroy } = await openPdfForExtraction(bytes);
  const url = `api/jobs/${encodeURIComponent(jobId)}/pages`;

  const send = async (pages: unknown[], done: boolean): Promise<number> => {
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pages, done }),
        });
        if (r.status === 404) throw Object.assign(new Error('Phiên dịch đã kết thúc'), { fatal: true });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return ((await r.json()) as { queued: number }).queued;
      } catch (e) {
        if ((e as { fatal?: boolean }).fatal || attempt >= 4) throw e;
        await sleep(2000 * (attempt + 1));
      }
    }
  };

  try {
    for (let i = 0; i < pageNumbers.length; i += BATCH) {
      if (shouldStop()) return;
      const pages = await extractPagesFromDoc(doc, pageNumbers.slice(i, i + BATCH));
      const isLast = i + BATCH >= pageNumbers.length;
      let queued = await send(pages, isLast);
      // Điều tốc: chờ máy chủ dịch bớt trước khi tách tiếp
      while (!isLast && queued > MAX_QUEUED && !shouldStop()) {
        await sleep(3000);
        queued = await send([], false);
      }
    }
    if (pageNumbers.length === 0) await send([], true);
  } finally {
    await destroy();
  }
}
