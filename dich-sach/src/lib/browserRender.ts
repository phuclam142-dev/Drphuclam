// Dựng PDF bản dịch ngay trên trình duyệt người dùng (máy chủ chỉ tách chữ + dịch).
// Dùng chung mã dựng với máy chủ (server/pdf/pdfOverlayRenderer.ts), font tải qua HTTP và được trình duyệt lưu đệm.
import {
  createBilingualPdf,
  renderTranslatedPdf,
  type PageTranslationPayload,
} from '../../server/pdf/pdfOverlayRenderer.ts';
import { FONT_FILES, setFontProvider } from '../../server/pdf/fontRegistry.ts';

const fontCache = new Map<string, Promise<Uint8Array>>();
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

async function fetchBytes(url: string): Promise<Uint8Array> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Không tải được ${url} (${r.status})`);
  return new Uint8Array(await r.arrayBuffer());
}

export async function renderJobInBrowser(
  jobId: string,
  bookId: string,
  onProgress: (percent: number, message: string) => void
): Promise<void> {
  onProgress(85, 'Đang tải sách gốc và kết quả dịch về máy của bạn…');
  const [original, payloadRes] = await Promise.all([
    fetchBytes(`api/books/${encodeURIComponent(bookId)}/file/original`),
    fetch(`api/jobs/${encodeURIComponent(jobId)}/payloads`),
  ]);
  if (!payloadRes.ok) throw new Error('Không tải được kết quả dịch');
  const data = (await payloadRes.json()) as {
    pageNumbers: number[];
    bilingual: boolean;
    payloads: PageTranslationPayload[];
  };

  const vi = await renderTranslatedPdf(original, data.payloads, false, (done, total) =>
    onProgress(86 + Math.round((done / total) * 7), `Máy của bạn đang dựng bản dịch: trang ${done}/${total}…`)
  );

  let bilingual: Uint8Array | null = null;
  if (data.bilingual) {
    bilingual = await createBilingualPdf(original, vi, data.pageNumbers, (done, total) =>
      onProgress(93 + Math.round((done / total) * 5), `Máy của bạn đang ghép bản Song ngữ: trang ${done}/${total}…`)
    );
  }

  onProgress(98, 'Đang lưu sách đã dựng vào thư viện…');
  const form = new FormData();
  form.append('vi', new Blob([vi as BlobPart], { type: 'application/pdf' }), 'translated_vi.pdf');
  if (bilingual) form.append('bilingual', new Blob([bilingual as BlobPart], { type: 'application/pdf' }), 'bilingual.pdf');
  const up = await fetch(`api/jobs/${encodeURIComponent(jobId)}/render-result`, { method: 'POST', body: form });
  if (!up.ok) {
    const j = await up.json().catch(() => ({}));
    throw new Error(j.error || `Không lưu được kết quả (${up.status})`);
  }
}

/** Dự phòng: nhờ máy chủ dựng PDF khi trình duyệt không làm được */
export async function fallbackRenderOnServer(jobId: string) {
  await fetch(`api/jobs/${encodeURIComponent(jobId)}/render-on-server`, { method: 'POST' });
}
