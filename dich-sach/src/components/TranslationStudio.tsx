import { TranslateTroubleNotice } from './DesktopNotice.tsx';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  FileUp,
  Layers,
  Loader2,
  Play,
  Square,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { BookItem, PageMode, TranslationJob, TranslationProvider } from '../types';

interface TranslationStudioProps {
  selectedBook: BookItem | null;
  onBookReady: (book: BookItem) => void;
  onJobFinished: (bookId: string) => void;
  onOpenPreview: (bookId: string, variant?: 'vi' | 'bilingual' | 'original') => void;
}

const PROVIDER_LABELS: Record<TranslationProvider, string> = {
  google: 'Google Translate (Miễn phí)',
  edge: 'Microsoft Edge (Miễn phí)',
  cache: 'Bộ nhớ đệm SQLite',
  glossary: 'Thuật ngữ y khoa nội bộ',
  fallback: 'Dự phòng an toàn (Offline)',
};

export function TranslationStudio({
  selectedBook,
  onBookReady,
  onJobFinished,
  onOpenPreview,
}: TranslationStudioProps) {
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [creatingSample, setCreatingSample] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [pageMode, setPageMode] = useState<PageMode>('sample3');
  const [customRange, setCustomRange] = useState('1-5, 10');
  const [bilingual, setBilingual] = useState(true);
  const [useGlossary, setUseGlossary] = useState(true);
  const [clientRender, setClientRender] = useState(true);
  const browserRenderingRef = useRef<string | null>(null);
  const translateLoopRef = useRef<string | null>(null);
  const extractRef = useRef<string | null>(null);

  const [activeJob, setActiveJob] = useState<TranslationJob | null>(null);
  const [startingJob, setStartingJob] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sseRef = useRef<EventSource | null>(null);
  const pollRef = useRef<number | null>(null);

  // Tự động chọn chế độ phù hợp khi nạp sách mới
  useEffect(() => {
    if (!selectedBook) return;
    if (selectedBook.total_pages <= 3) {
      setPageMode('all');
    } else {
      setPageMode('sample3');
    }
  }, [selectedBook?.id]);

  // Dọn SSE và polling khi unmount
  useEffect(() => {
    return () => {
      sseRef.current?.close();
      if (pollRef.current) window.clearInterval(pollRef.current);
      translateLoopRef.current = null;
      extractRef.current = null;
    };
  }, []);

  const stopTracking = () => {
    sseRef.current?.close();
    sseRef.current = null;
    if (pollRef.current) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const trackJob = (jobId: string, bookId: string) => {
    stopTracking();

    const handleUpdate = (job: TranslationJob) => {
      if (job.status === 'awaiting_render') {
        // Máy chủ đã dịch xong: trình duyệt tự dựng PDF (bỏ qua bản tin lặp khi đang dựng)
        if (browserRenderingRef.current === job.id) return;
        browserRenderingRef.current = job.id;
        setActiveJob(job);
        // Tải mã dựng PDF (pdf-lib) khi cần, không làm nặng trang lúc mở
        import('../lib/browserRender.ts')
          .then(({ renderJobInBrowser }) =>
            renderJobInBrowser(job.id, bookId, (percent, message) =>
              setActiveJob((prev) => (prev && prev.id === job.id ? { ...prev, percent, message } : prev))
            )
          )
          .catch(async (err) => {
            setActiveJob((prev) =>
              prev && prev.id === job.id
                ? {
                    ...prev,
                    message: `Máy của bạn không dựng được (${err instanceof Error ? err.message : 'lỗi'}). Chuyển sang dựng trên máy chủ…`,
                  }
                : prev
            );
            await fetch(`api/jobs/${encodeURIComponent(job.id)}/render-on-server`, { method: 'POST' });
          })
          .finally(() => {
            if (browserRenderingRef.current === job.id) browserRenderingRef.current = null;
          });
        return;
      }
      setActiveJob(job);
      if (job.status === 'completed' || job.status === 'error' || job.status === 'cancelled') {
        stopTracking();
        if (job.status === 'completed') {
          onJobFinished(bookId);
        }
      }
    };

    // Dùng SSE làm luồng chính, tự fallback sang polling nếu SSE đứt
    const es = new EventSource(`api/jobs/${encodeURIComponent(jobId)}/events`);
    sseRef.current = es;

    es.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as TranslationJob;
        handleUpdate(parsed);
      } catch {
        // ignore parse glitch
      }
    };

    es.onerror = () => {
      es.close();
      sseRef.current = null;
      if (!pollRef.current) {
        pollRef.current = window.setInterval(async () => {
          try {
            const res = await fetch(`api/jobs/${encodeURIComponent(jobId)}`);
            if (res.status === 404) {
              // Tiến trình dịch đã khởi động lại (thường do thiếu bộ nhớ) nên mất phiên dịch: báo rõ thay vì chờ mãi
              setActiveJob((prev) =>
                prev
                  ? {
                      ...prev,
                      status: 'error',
                      message:
                        'Phiên dịch bị gián đoạn do máy chủ khởi động lại. Hãy bấm dịch lại; các đoạn đã dịch được lưu đệm nên lần sau nhanh hơn.',
                    }
                  : prev
              );
              stopTracking();
              return;
            }
            if (!res.ok) return;
            const data = (await res.json()) as { job: TranslationJob };
            handleUpdate(data.job);
          } catch {
            // keep retrying softly
          }
        }, 1200);
      }
    };
  };

  const uploadPdfFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setUploadError('Vui lòng chọn tệp có định dạng .pdf');
      return;
    }
    setUploadError(null);
    setUploading(true);
    try {
      const form = new FormData();
      // Đếm số trang ngay trên trình duyệt để máy chủ không phải mở file PDF nặng
      try {
        const { countPdfPages } = await import('../lib/pdfPageCount.ts');
        const n = await countPdfPages(file);
        if (n > 0) form.append('pageCount', String(n));
      } catch {
        // máy chủ sẽ tự đếm
      }
      form.append('file', file);
      const res = await fetch('api/books/upload', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Tải tệp PDF thất bại');
      }
      setActiveJob(null);
      onBookReady(data.book);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Lỗi tải tệp lên');
    } finally {
      setUploading(false);
    }
  };

  const handleLoadSampleBook = async () => {
    setUploadError(null);
    setCreatingSample(true);
    try {
      const res = await fetch('api/books/sample', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Không tạo được sách y khoa mẫu');
      }
      setActiveJob(null);
      setPageMode('all');
      setBilingual(true);
      onBookReady(data.book);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Lỗi tạo sách mẫu');
    } finally {
      setCreatingSample(false);
    }
  };

  const handleStartTranslation = async () => {
    if (!selectedBook) return;
    setUploadError(null);
    setStartingJob(true);
    try {
      const res = await fetch('api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookId: selectedBook.id,
          pageMode,
          customRange: pageMode === 'custom' ? customRange : undefined,
          bilingual,
          clientRender,
          clientTranslate: clientRender,
          clientExtract: clientRender,
          useGlossary,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Không thể bắt đầu tiến trình dịch');
      }
      setActiveJob(data.job);
      trackJob(data.job.id, selectedBook.id);
      if (data.job.clientExtract) {
        // Trình duyệt tự tách chữ/bố cục và gửi lên máy chủ theo từng lô nhỏ
        const jobId = data.job.id as string;
        const pageNumbers = (data.job.pageNumbers ?? []) as number[];
        extractRef.current = jobId;
        import('../lib/browserExtract.ts')
          .then(({ runBrowserExtract }) =>
            runBrowserExtract(jobId, selectedBook.id, pageNumbers, () => extractRef.current !== jobId)
          )
          .catch((err) => {
            setActiveJob((prev) =>
              prev && prev.id === jobId
                ? { ...prev, message: `Lỗi tách chữ trên trình duyệt: ${err instanceof Error ? err.message : 'lỗi'}` }
                : prev
            );
            void fetch(`api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
          })
          .finally(() => {
            if (extractRef.current === jobId) extractRef.current = null;
          });
      }
      if (data.job.clientTranslate) {
        // Trình duyệt tự gọi Google Dịch cho máy chủ (máy chủ hay bị Google chặn)
        const jobId = data.job.id as string;
        translateLoopRef.current = jobId;
        import('../lib/browserTranslate.ts')
          .then(({ runBrowserTranslateLoop }) => runBrowserTranslateLoop(jobId, () => translateLoopRef.current !== jobId))
          .catch(() => {})
          .finally(() => {
            if (translateLoopRef.current === jobId) translateLoopRef.current = null;
          });
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Lỗi khởi chạy tiến trình dịch');
    } finally {
      setStartingJob(false);
    }
  };

  const handleCancelJob = async () => {
    if (!activeJob) return;
    await fetch(`api/jobs/${encodeURIComponent(activeJob.id)}/cancel`, { method: 'POST' });
  };

  const isRunning =
    activeJob !== null &&
    ['queued', 'extracting', 'translating', 'rendering', 'bilingual', 'awaiting_render'].includes(activeJob.status);

  return (
    <div className="space-y-6">
      {/* Tiêu đề khu vực Editorial */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-[#E5E0D8] dark:border-[#253230]">
        <div>
          <h1
            className="text-2xl md:text-3xl font-semibold tracking-tight text-[#172121] dark:text-[#EEF3F2]"
            style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
          >
            Studio Dịch Sách PDF Y Khoa
          </h1>
          <p className="mt-1.5 text-sm text-[#526363] dark:text-[#96A7A5] max-w-2xl">
            Dịch tài liệu y khoa Anh–Việt miễn phí qua chuỗi Google & Microsoft Edge, tự giữ nguyên bố cục 2 cột, sơ đồ, mục lục và xuất bản Song ngữ.
          </p>
        </div>

        <button
          type="button"
          onClick={handleLoadSampleBook}
          disabled={creatingSample || isRunning}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-[#B86B28] text-[#9A5519] dark:text-[#E59D59] dark:border-[#B86B28]/70 bg-[#B86B28]/8 hover:bg-[#B86B28]/15 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          {creatingSample ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <BookOpen className="w-4 h-4" />
          )}
          Thử ngay sách y khoa mẫu (3 trang)
        </button>
      </div>

      {/* Bố cục chính 2 cột rộng cho màn hình máy tính */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Cột trái (7 cột): Kéo thả PDF + Tiến độ trực tiếp */}
        <div className="lg:col-span-7 space-y-6">
          {/* Vùng kéo thả / chọn tệp PDF */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void uploadPdfFile(file);
            }}
            className={`relative rounded-xl border border-dashed transition-colors p-8 text-center bg-[#FFFFFF] dark:bg-[#161F1E] ${
              dragActive
                ? 'border-[#0D5C5C] bg-[#0D5C5C]/5 dark:border-[#2FA3A3] dark:bg-[#2FA3A3]/10'
                : 'border-[#CFC8BC] dark:border-[#2F3F3D] hover:border-[#0D5C5C]/60 dark:hover:border-[#2FA3A3]/60'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void uploadPdfFile(f);
                e.target.value = '';
              }}
            />

            <div className="mx-auto w-12 h-12 rounded-xl bg-[#0D5C5C]/10 dark:bg-[#2FA3A3]/15 flex items-center justify-center text-[#0D5C5C] dark:text-[#4BB8B8] mb-4">
              {uploading ? <Loader2 className="w-6 h-6 animate-spin" /> : <FileUp className="w-6 h-6" />}
            </div>

            <h2 className="text-base font-semibold text-[#172121] dark:text-[#EEF3F2]">
              {uploading ? 'Đang nạp tệp PDF lên máy chủ…' : 'Kéo thả sách PDF tiếng Anh vào đây'}
            </h2>
            <p className="mt-1.5 text-sm text-[#5C6B6B] dark:text-[#8EA09E]">
              Hỗ trợ sách giáo khoa y khoa 300+ trang (tối đa 100 MB) · Xử lý an toàn theo lô 25 trang
            </p>

            <div className="mt-5 flex items-center justify-center gap-3 flex-wrap">
              <button
                type="button"
                disabled={uploading || isRunning}
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 rounded-lg bg-[#0D5C5C] hover:bg-[#0A4A4A] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                Chọn tệp PDF từ máy tính
              </button>
              <button
                type="button"
                disabled={creatingSample || isRunning}
                onClick={handleLoadSampleBook}
                className="px-4 py-2 rounded-lg border border-[#DDD7CC] dark:border-[#2C3B39] text-[#2B3737] dark:text-[#D5DFDD] hover:bg-[#F4F1EA] dark:hover:bg-[#1E2A28] text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                Dùng sách mẫu 3 trang
              </button>
            </div>
          </div>

          {uploadError && (
            <div className="flex items-start gap-3 p-4 rounded-xl border border-red-300 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-sm text-red-800 dark:text-red-200">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <span>{uploadError}</span>
            </div>
          )}

          {/* Thông tin sách đang chọn */}
          {selectedBook && (
            <div className="rounded-xl bg-[#FFFFFF] dark:bg-[#161F1E] border border-[#E5E0D8] dark:border-[#253230] p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-lg bg-[#F4F0E8] dark:bg-[#1E2A28] flex items-center justify-center text-[#0D5C5C] dark:text-[#4BB8B8] shrink-0">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold text-[#172121] dark:text-[#EEF3F2] truncate">
                      {selectedBook.title}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#5C6B6B] dark:text-[#90A2A0]">
                      <span className="font-mono tabular-nums">{selectedBook.total_pages} trang</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate max-w-[260px]">{selectedBook.original_filename}</span>
                      {selectedBook.is_sample === 1 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#B86B28] dark:text-[#E59D59] font-medium">
                            Sách mẫu kiểm thử đủ 3 tình huống
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenPreview(selectedBook.id, 'original')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DDD7CC] dark:border-[#2C3B39] text-xs font-medium text-[#2B3737] dark:text-[#D5DFDD] hover:bg-[#F4F1EA] dark:hover:bg-[#1E2A28] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Xem bản gốc
                </button>
              </div>
            </div>
          )}

          {/* Bảng tiến độ trực tiếp (SSE / Polling) */}
          {activeJob && (
            <div className="rounded-xl bg-[#FFFFFF] dark:bg-[#161F1E] border border-[#E5E0D8] dark:border-[#253230] p-6 space-y-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    {activeJob.status === 'completed' ? (
                      <CheckCircle2 className="w-5 h-5 text-[#0D5C5C] dark:text-[#39B5B5]" />
                    ) : activeJob.status === 'error' ? (
                      <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400" />
                    ) : (
                      <Loader2 className="w-5 h-5 animate-spin text-[#0D5C5C] dark:text-[#39B5B5]" />
                    )}
                    <h3 className="text-base font-semibold text-[#172121] dark:text-[#EEF3F2]">
                      {activeJob.status === 'completed'
                        ? 'Dịch sách hoàn tất'
                        : activeJob.status === 'cancelled'
                          ? 'Tiến trình đã hủy'
                          : activeJob.status === 'error'
                            ? 'Tiến trình gặp lỗi'
                            : 'Đang dịch sách trực tiếp'}
                    </h3>
                  </div>
                  <p className="mt-1 text-sm text-[#526363] dark:text-[#96A7A5]">{activeJob.message}</p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-2xl font-semibold font-mono tabular-nums text-[#0D5C5C] dark:text-[#4BB8B8]">
                    {activeJob.percent}%
                  </span>
                  {isRunning && (
                    <button
                      type="button"
                      onClick={handleCancelJob}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-900/70 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5" />
                      Hủy
                    </button>
                  )}
                </div>
              </div>

              {activeJob.status === 'error' && (
                <TranslateTroubleNotice reason={activeJob.error ? `Chi tiết: ${activeJob.error}` : ''} />
              )}
              {activeJob.status === 'completed' &&
                activeJob.completedBlocks > 0 &&
                (activeJob.providerCounts?.fallback ?? 0) / activeJob.completedBlocks > 0.1 && (
                  <TranslateTroubleNotice
                    reason={`${activeJob.providerCounts.fallback}/${activeJob.completedBlocks} đoạn chưa dịch được qua Google nên còn lẫn tiếng Anh.`}
                  />
                )}

              {/* Thanh tiến độ */}
              <div className="w-full h-2.5 rounded-full bg-[#ECE8DF] dark:bg-[#22302E] overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    activeJob.status === 'error'
                      ? 'bg-red-600'
                      : activeJob.status === 'cancelled'
                        ? 'bg-[#B86B28]'
                        : 'bg-[#0D5C5C] dark:bg-[#2FA3A3]'
                  }`}
                  style={{ width: `${activeJob.percent}%` }}
                />
              </div>

              {/* Thông số tiến trình dạng lưới phẳng (không pill) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-[#EFEBE3] dark:border-[#23302E]">
                <div>
                  <div className="text-xs text-[#647575] dark:text-[#899C9A]">Trang hiện tại</div>
                  <div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-[#172121] dark:text-[#EEF3F2]">
                    {activeJob.currentPage > 0 ? `Trang ${activeJob.currentPage}` : '—'} /{' '}
                    {activeJob.totalSelectedPages}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#647575] dark:text-[#899C9A]">Khối văn bản</div>
                  <div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-[#172121] dark:text-[#EEF3F2]">
                    {activeJob.completedBlocks} / {activeJob.totalBlocks || '—'}
                  </div>
                </div>
                <div className="col-span-2">
                  <div className="text-xs text-[#647575] dark:text-[#899C9A]">Nguồn dịch đang dùng</div>
                  <div className="mt-0.5 text-sm font-semibold text-[#0D5C5C] dark:text-[#4BB8B8]">
                    {PROVIDER_LABELS[activeJob.activeProvider]}
                  </div>
                </div>
              </div>

              {/* Thống kê phân bổ nguồn dịch thực tế */}
              <div className="text-xs text-[#5C6B6B] dark:text-[#8FA19F] flex flex-wrap items-center gap-x-2 gap-y-1 font-mono tabular-nums">
                <span>Google: {activeJob.providerCounts.google}</span>
                <span aria-hidden="true">·</span>
                <span>Edge: {activeJob.providerCounts.edge}</span>
                <span aria-hidden="true">·</span>
                <span>SQLite Cache: {activeJob.providerCounts.cache}</span>
                <span aria-hidden="true">·</span>
                <span>Thuật ngữ: {activeJob.providerCounts.glossary}</span>
                {activeJob.providerCounts.fallback > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#B86B28]">Dự phòng: {activeJob.providerCounts.fallback}</span>
                  </>
                )}
              </div>

              {/* Hành động khi hoàn tất */}
              {activeJob.status === 'completed' && (
                <div className="pt-4 border-t border-[#EFEBE3] dark:border-[#23302E] flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenPreview(activeJob.bookId, 'vi')}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0D5C5C] hover:bg-[#0A4A4A] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Eye className="w-4 h-4" />
                    Xem trước
                  </button>
                  <a
                    href={`api/books/${encodeURIComponent(activeJob.bookId)}/file/vi?download=1`}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#0D5C5C] text-[#0D5C5C] dark:border-[#39B5B5] dark:text-[#5CD0D0] hover:bg-[#0D5C5C]/8 text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="w-4 h-4" />
                    Tải bản VI
                  </a>
                  {activeJob.hasBilingual && (
                    <a
                      href={`api/books/${encodeURIComponent(activeJob.bookId)}/file/bilingual?download=1`}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#B86B28] text-[#9A5519] dark:text-[#E59D59] hover:bg-[#B86B28]/10 text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
                    >
                      <Layers className="w-4 h-4" />
                      Tải bản Song ngữ
                    </a>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Cột phải (5 cột): Cấu hình dịch & Bắt đầu */}
        <div className="lg:col-span-5 rounded-xl bg-[#FFFFFF] dark:bg-[#161F1E] border border-[#E5E0D8] dark:border-[#253230] p-6 space-y-6">
          <div>
            <h2 className="text-base font-semibold text-[#172121] dark:text-[#EEF3F2]">
              Thiết lập dịch sách
            </h2>
            <p className="mt-1 text-xs text-[#5C6B6B] dark:text-[#8EA09E]">
              Chọn phạm vi trang, chế độ song ngữ và bảo vệ thuật ngữ y khoa.
            </p>
          </div>

          {/* Phạm vi trang */}
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-[#344242] dark:text-[#C4D1CF]">
              Phạm vi trang cần dịch
            </label>
            <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#F2EFE8] dark:bg-[#1D2826] rounded-lg">
              {(
                [
                  { id: 'sample3', label: 'Thử 3 trang' },
                  { id: 'all', label: 'Toàn bộ' },
                  { id: 'custom', label: 'Chọn trang' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={isRunning}
                  onClick={() => setPageMode(opt.id)}
                  className={`py-2 px-2.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    pageMode === opt.id
                      ? 'bg-[#FFFFFF] dark:bg-[#0D5C5C] text-[#0D5C5C] dark:text-white shadow-xs'
                      : 'text-[#4F5F5F] dark:text-[#9BB0AE] hover:text-[#172121] dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {pageMode === 'custom' && (
              <div className="pt-1">
                <input
                  type="text"
                  value={customRange}
                  onChange={(e) => setCustomRange(e.target.value)}
                  disabled={isRunning}
                  placeholder="Ví dụ: 1-5, 10, 14-18"
                  className="w-full px-3 py-2 rounded-lg border border-[#DDD7CC] dark:border-[#2C3B39] bg-[#FBF9F5] dark:bg-[#0F1514] text-sm font-mono text-[#172121] dark:text-[#EEF3F2] focus:outline-none focus:ring-2 focus:ring-[#0D5C5C]/40"
                />
                <p className="mt-1 text-xs text-[#647575] dark:text-[#899C9A]">
                  Hỗ trợ khoảng liên tiếp và trang lẻ, ngăn cách bằng dấu phẩy.
                </p>
              </div>
            )}
          </div>

          <hr className="border-[#EFEBE3] dark:border-[#23302E]" />

          {/* Công tắc Song ngữ */}
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-[#172121] dark:text-[#EEF3F2]">
                Xuất thêm bản Song ngữ
              </div>
              <p className="mt-0.5 text-xs text-[#5C6B6B] dark:text-[#8EA09E]">
                Ghép trang gốc tiếng Anh bên trái và trang dịch tiếng Việt bên phải trên khổ ngang, có đường kẻ mảnh ở giữa.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={bilingual}
              disabled={isRunning}
              onClick={() => setBilingual((v) => !v)}
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${
                bilingual ? 'bg-[#0D5C5C] dark:bg-[#2FA3A3]' : 'bg-[#D3CEC5] dark:bg-[#31413F]'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                  bilingual ? 'translate-x-5.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          {/* Công tắc Dựng PDF trên máy người dùng */}
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-[#172121] dark:text-[#EEF3F2]">
                Dịch & dựng sách trên máy của tôi
              </div>
              <p className="mt-0.5 text-xs text-[#5C6B6B] dark:text-[#8EA09E]">
                Trình duyệt của bạn tự gọi Google Dịch (không bị chặn như máy chủ) và tự ghép sách, nên dịch đủ chữ và không bị đứng với sách dày. Giữ tab mở đến khi xong. Lần đầu tải khoảng 2–5 MB font.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={clientRender}
              disabled={isRunning}
              onClick={() => setClientRender((v) => !v)}
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${
                clientRender ? 'bg-[#0D5C5C] dark:bg-[#2FA3A3]' : 'bg-[#D3CEC5] dark:bg-[#31413F]'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                  clientRender ? 'translate-x-5.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          {/* Công tắc Thuật ngữ Y khoa */}
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-[#172121] dark:text-[#EEF3F2]">
                Chuẩn hóa thuật ngữ y khoa
              </div>
              <p className="mt-0.5 text-xs text-[#5C6B6B] dark:text-[#8EA09E]">
                Áp dụng TextFix (vá ligature ﬁ/ﬂ, kerning), bảo vệ cụm dài nhất từ Glossary và hậu kiểm Term Fixes.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={useGlossary}
              disabled={isRunning}
              onClick={() => setUseGlossary((v) => !v)}
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${
                useGlossary ? 'bg-[#0D5C5C] dark:bg-[#2FA3A3]' : 'bg-[#D3CEC5] dark:bg-[#31413F]'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                  useGlossary ? 'translate-x-5.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <hr className="border-[#EFEBE3] dark:border-[#23302E]" />

          {/* Nút hành động chính */}
          <button
            type="button"
            disabled={!selectedBook || isRunning || startingJob}
            onClick={handleStartTranslation}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg bg-[#0D5C5C] hover:bg-[#0A4A4A] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {startingJob || isRunning ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Play className="w-4 h-4" />
            )}
            {isRunning ? 'Đang dịch sách…' : 'Bắt đầu dịch'}
          </button>

          {/* Tóm tắt quy trình tự động */}
          <div className="pt-2 space-y-2 text-xs text-[#5C6B6B] dark:text-[#8EA09E]">
            <div className="font-semibold text-[#344242] dark:text-[#C4D1CF]">
              Chuỗi xử lý tự động không cần API key
            </div>
            <ol className="space-y-1.5 list-decimal list-inside leading-relaxed">
              <li>Trích xuất tọa độ, nhận diện bố cục 2 cột, sơ đồ và dòng mục lục có dấu chấm dẫn.</li>
              <li>Vá ligature ﬁ/ﬂ, nối từ gạch nối, ánh xạ tiêu đề học thuật & bảo vệ thuật ngữ y khoa.</li>
              <li>Dịch qua Google miễn phí → tự chuyển Microsoft Edge nếu bị 429/403 → lưu đệm SQLite.</li>
              <li>Vẽ đè font Noto Sans đủ dấu tiếng Việt, co cỡ chữ vừa khung cũ & xuất bản Song ngữ.</li>
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
