import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileWarning,
  Loader2,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookItem } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type PdfVariant = 'vi' | 'bilingual' | 'original';

interface PdfCanvasViewerProps {
  book: BookItem;
  initialVariant?: PdfVariant;
}

export function PdfCanvasViewer({ book, initialVariant = 'vi' }: PdfCanvasViewerProps) {
  const [variant, setVariant] = useState<PdfVariant>(() => {
    if (initialVariant === 'bilingual' && book.hasBilingualFile) return 'bilingual';
    if (initialVariant === 'vi' && book.hasTranslatedVi) return 'vi';
    if (book.hasTranslatedVi) return 'vi';
    return 'original';
  });

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [scale, setScale] = useState<number>(1.0);
  const [fitWidth, setFitWidth] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);

  // Đồng bộ chế độ xem khi chuyển sách
  useEffect(() => {
    if (initialVariant === 'bilingual' && book.hasBilingualFile) {
      setVariant('bilingual');
    } else if (book.hasTranslatedVi) {
      setVariant('vi');
    } else {
      setVariant('original');
    }
    setCurrentPage(1);
    setPageInput('1');
    setFitWidth(true);
  }, [book.id, book.hasTranslatedVi, book.hasBilingualFile, initialVariant]);

  const fileUrl = `api/books/${encodeURIComponent(book.id)}/file/${variant}?t=${encodeURIComponent(book.updated_at || '')}`;
  const downloadUrl = `api/books/${encodeURIComponent(book.id)}/file/${variant}?download=1`;

  // Tải tài liệu PDF bằng pdfjs-dist
  useEffect(() => {
    let active = true;

    setLoading(true);
    setError(null);
    setPdfDoc(null);

    const task = pdfjsLib.getDocument({
      url: fileUrl,
    });

    task.promise
      .then((doc) => {
        if (!active) {
          void task.destroy();
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setCurrentPage((prev) => {
          const clamped = Math.min(Math.max(1, prev), doc.numPages);
          setPageInput(String(clamped));
          return clamped;
        });
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? `Không thể hiển thị tệp PDF (${err.message})`
            : 'Không thể tải tệp PDF để xem trước'
        );
        setLoading(false);
      });

    return () => {
      active = false;
      void task.destroy();
    };
  }, [fileUrl]);

  // Render trang hiện tại lên canvas độ nét cao
  const renderPage = useCallback(async () => {
    if (!pdfDoc || !canvasRef.current || !containerRef.current) return;

    if (renderTaskRef.current) {
      try {
        renderTaskRef.current.cancel();
      } catch {
        // ignore
      }
    }

    try {
      const page = await pdfDoc.getPage(currentPage);
      const baseViewport = page.getViewport({ scale: 1.0 });

      let effectiveScale = scale;
      if (fitWidth) {
        const availWidth = Math.max(320, containerRef.current.clientWidth - 48);
        effectiveScale = Math.min(2.0, Math.max(0.4, availWidth / baseViewport.width));
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: effectiveScale });
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const renderTask = page.render({
        canvasContext: ctx,
        viewport,
        canvas,
      });
      renderTaskRef.current = renderTask;
      await renderTask.promise;
    } catch (err) {
      if ((err as { name?: string })?.name === 'RenderingCancelledException') return;
      console.error('PDF render error:', err);
    }
  }, [pdfDoc, currentPage, scale, fitWidth]);

  useEffect(() => {
    void renderPage();
  }, [renderPage]);

  // Tự cập nhật khi đổi kích thước cửa sổ ở chế độ Vừa khung
  useEffect(() => {
    if (!fitWidth) return;
    const onResize = () => {
      void renderPage();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [fitWidth, renderPage]);

  const goToPage = (next: number) => {
    const clamped = Math.min(Math.max(1, next), Math.max(1, numPages));
    setCurrentPage(clamped);
    setPageInput(String(clamped));
  };

  const handleZoom = (delta: number) => {
    setFitWidth(false);
    setScale((prev) => Number(Math.min(2.2, Math.max(0.5, prev + delta)).toFixed(2)));
  };

  return (
    <div className="flex flex-col h-full bg-[#FFFFFF] dark:bg-[#161F1E] border border-[#E5E0D8] dark:border-[#253230] rounded-xl overflow-hidden">
      {/* Thanh công cụ trình xem PDF */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[#E5E0D8] dark:border-[#253230] bg-[#FAF7F2] dark:bg-[#121A19]">
        {/* Chuyển đổi chế độ VI / Song ngữ / EN */}
        <div className="flex items-center gap-1 p-1 bg-[#EFECE5] dark:bg-[#1D2826] rounded-lg">
          <button
            type="button"
            disabled={!book.hasTranslatedVi}
            onClick={() => setVariant('vi')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              variant === 'vi'
                ? 'bg-[#0D5C5C] text-white'
                : 'text-[#3F4E4E] dark:text-[#A9B9B7] hover:text-[#172121] dark:hover:text-white'
            }`}
          >
            Bản dịch VI
          </button>
          <button
            type="button"
            disabled={!book.hasBilingualFile}
            onClick={() => setVariant('bilingual')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              variant === 'bilingual'
                ? 'bg-[#0D5C5C] text-white'
                : 'text-[#3F4E4E] dark:text-[#A9B9B7] hover:text-[#172121] dark:hover:text-white'
            }`}
          >
            Song ngữ (EN | VI)
          </button>
          <button
            type="button"
            disabled={!book.hasOriginal}
            onClick={() => setVariant('original')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              variant === 'original'
                ? 'bg-[#0D5C5C] text-white'
                : 'text-[#3F4E4E] dark:text-[#A9B9B7] hover:text-[#172121] dark:hover:text-white'
            }`}
          >
            Bản gốc EN
          </button>
        </div>

        {/* Điều hướng trang & Thu phóng */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => goToPage(currentPage - 1)}
              disabled={currentPage <= 1 || loading}
              aria-label="Trang trước"
              className="p-1.5 rounded-md border border-[#DDD7CC] dark:border-[#2C3B39] text-[#2B3737] dark:text-[#CEDAD8] hover:bg-[#EFECE5] dark:hover:bg-[#1E2A28] disabled:opacity-35 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = Number(pageInput);
                if (Number.isFinite(parsed)) goToPage(parsed);
              }}
              className="flex items-center gap-1.5 font-mono tabular-nums"
            >
              <input
                type="text"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onBlur={() => {
                  const parsed = Number(pageInput);
                  if (Number.isFinite(parsed)) goToPage(parsed);
                  else setPageInput(String(currentPage));
                }}
                className="w-11 text-center py-1 rounded-md border border-[#DDD7CC] dark:border-[#2C3B39] bg-white dark:bg-[#0F1514] text-[#172121] dark:text-[#E6ECEB] text-xs font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0D5C5C]/40"
              />
              <span className="text-[#5C6B6B] dark:text-[#8E9F9D]">/ {numPages || '—'}</span>
            </form>
            <button
              type="button"
              onClick={() => goToPage(currentPage + 1)}
              disabled={currentPage >= numPages || loading}
              aria-label="Trang sau"
              className="p-1.5 rounded-md border border-[#DDD7CC] dark:border-[#2C3B39] text-[#2B3737] dark:text-[#CEDAD8] hover:bg-[#EFECE5] dark:hover:bg-[#1E2A28] disabled:opacity-35 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="h-4 w-px bg-[#DDD7CC] dark:bg-[#2C3B39]" />

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => handleZoom(-0.15)}
              aria-label="Thu nhỏ"
              className="p-1.5 rounded-md border border-[#DDD7CC] dark:border-[#2C3B39] text-[#2B3737] dark:text-[#CEDAD8] hover:bg-[#EFECE5] dark:hover:bg-[#1E2A28] cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setFitWidth(true)}
              title="Vừa chiều rộng khung xem"
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1 ${
                fitWidth
                  ? 'border-[#0D5C5C] bg-[#0D5C5C]/10 text-[#0D5C5C] dark:border-[#2FA3A3] dark:text-[#5CD0D0]'
                  : 'border-[#DDD7CC] dark:border-[#2C3B39] text-[#2B3737] dark:text-[#CEDAD8] hover:bg-[#EFECE5] dark:hover:bg-[#1E2A28]'
              }`}
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="font-mono tabular-nums">
                {fitWidth ? 'Vừa khung' : `${Math.round(scale * 100)}%`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleZoom(0.15)}
              aria-label="Phóng to"
              className="p-1.5 rounded-md border border-[#DDD7CC] dark:border-[#2C3B39] text-[#2B3737] dark:text-[#CEDAD8] hover:bg-[#EFECE5] dark:hover:bg-[#1E2A28] cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>

          <a
            href={downloadUrl}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0D5C5C] hover:bg-[#0A4A4A] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Tải PDF này
          </a>
        </div>
      </div>

      {/* Khung hiển thị trang PDF */}
      <div
        ref={containerRef}
        className="flex-1 overflow-auto bg-[#EDEAE2] dark:bg-[#0B100F] p-6 flex justify-center items-start min-h-[560px]"
      >
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 py-24 text-[#526363] dark:text-[#8EA09E]">
            <Loader2 className="w-7 h-7 animate-spin text-[#0D5C5C] dark:text-[#2FA3A3]" />
            <p className="text-sm font-medium">Đang tải trang PDF…</p>
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center gap-3 py-24 text-center max-w-md">
            <FileWarning className="w-8 h-8 text-[#B86B28]" />
            <p className="text-sm font-medium text-[#172121] dark:text-[#E6ECEB]">{error}</p>
            <p className="text-xs text-[#5C6B6B] dark:text-[#8E9F9D]">
              Nếu bạn chưa dịch sách này, hãy chuyển sang tab Bản gốc EN hoặc quay về Studio để bắt đầu dịch.
            </p>
          </div>
        ) : (
          <div className="shadow-md border border-[#D8D3C9] dark:border-[#24312F] bg-white">
            <canvas ref={canvasRef} className="block" />
          </div>
        )}
      </div>
    </div>
  );
}
