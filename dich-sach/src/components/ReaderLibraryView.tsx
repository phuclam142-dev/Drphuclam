import {
  BookOpen,
  Download,
  FileText,
  Layers,
  Search,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { BookItem } from '../types';
import { PdfCanvasViewer, type PdfVariant } from './PdfCanvasViewer';

interface ReaderLibraryViewProps {
  books: BookItem[];
  activeBookId: string | null;
  initialVariant: PdfVariant;
  onSelectBook: (bookId: string) => void;
  onDeleteBook: (bookId: string) => Promise<void>;
  onGoToStudio: () => void;
}

export function ReaderLibraryView({
  books,
  activeBookId,
  initialVariant,
  onSelectBook,
  onDeleteBook,
  onGoToStudio,
}: ReaderLibraryViewProps) {
  const [query, setQuery] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const filteredBooks = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return books;
    return books.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.original_filename.toLowerCase().includes(q)
    );
  }, [books, query]);

  const activeBook = useMemo(() => {
    return books.find((b) => b.id === activeBookId) ?? books[0] ?? null;
  }, [books, activeBookId]);

  const handleDelete = async (bookId: string) => {
    setDeletingId(bookId);
    try {
      await onDeleteBook(bookId);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-[#E5E0D8] dark:border-[#253230]">
        <div>
          <h1
            className="text-2xl md:text-3xl font-semibold tracking-tight text-[#172121] dark:text-[#EEF3F2]"
            style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
          >
            Xem trước PDF & Thư viện sách
          </h1>
          <p className="mt-1 text-sm text-[#526363] dark:text-[#96A7A5]">
            Kiểm tra trực tiếp bản dịch tiếng Việt, so sánh trang Song ngữ và tải xuống bất cứ lúc nào.
          </p>
        </div>
        <div className="text-xs font-mono tabular-nums text-[#5C6B6B] dark:text-[#8EA09E]">
          {books.length} tài liệu đã lưu
        </div>
      </div>

      {books.length === 0 ? (
        <div className="rounded-xl bg-[#FFFFFF] dark:bg-[#161F1E] border border-[#E5E0D8] dark:border-[#253230] p-12 text-center">
          <div className="mx-auto w-12 h-12 rounded-xl bg-[#0D5C5C]/10 dark:bg-[#2FA3A3]/15 flex items-center justify-center text-[#0D5C5C] dark:text-[#4BB8B8] mb-4">
            <BookOpen className="w-6 h-6" />
          </div>
          <h2 className="text-base font-semibold text-[#172121] dark:text-[#EEF3F2]">
            Thư viện chưa có sách PDF nào
          </h2>
          <p className="mt-1.5 text-sm text-[#5C6B6B] dark:text-[#8EA09E] max-w-md mx-auto">
            Hãy tải lên một sách y khoa tiếng Anh hoặc dùng thử ngay sách y khoa mẫu 3 trang tại Studio.
          </p>
          <button
            type="button"
            onClick={onGoToStudio}
            className="mt-5 px-4 py-2.5 rounded-lg bg-[#0D5C5C] hover:bg-[#0A4A4A] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Đi tới Studio dịch sách
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Danh sách thư viện bên trái */}
          <aside className="lg:col-span-4 xl:col-span-3 rounded-xl bg-[#FFFFFF] dark:bg-[#161F1E] border border-[#E5E0D8] dark:border-[#253230] overflow-hidden flex flex-col max-h-[760px]">
            <div className="p-3 border-b border-[#EFEBE3] dark:border-[#23302E]">
              <div className="relative">
                <Search className="w-4 h-4 text-[#788888] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm sách trong thư viện…"
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#DDD7CC] dark:border-[#2C3B39] bg-[#FBF9F5] dark:bg-[#0F1514] text-[#172121] dark:text-[#EEF3F2] focus:outline-none focus:ring-2 focus:ring-[#0D5C5C]/40"
                />
              </div>
            </div>

            <div className="overflow-y-auto divide-y divide-[#EFEBE3] dark:divide-[#23302E]">
              {filteredBooks.map((book) => {
                const isActive = activeBook?.id === book.id;
                return (
                  <div
                    key={book.id}
                    className={`p-3.5 transition-colors ${
                      isActive
                        ? 'bg-[#0D5C5C]/8 dark:bg-[#2FA3A3]/12'
                        : 'hover:bg-[#FAF7F2] dark:hover:bg-[#1B2524]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectBook(book.id)}
                      className="w-full text-left cursor-pointer"
                    >
                      <div className="flex items-start gap-2.5">
                        <FileText
                          className={`w-4 h-4 mt-0.5 shrink-0 ${
                            isActive
                              ? 'text-[#0D5C5C] dark:text-[#4BB8B8]'
                              : 'text-[#6B7C7C] dark:text-[#869997]'
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-[#172121] dark:text-[#EEF3F2] truncate">
                            {book.title}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#5C6B6B] dark:text-[#8FA19F] font-mono tabular-nums">
                            <span>{book.total_pages} trang</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {book.hasTranslatedVi ? `Đã dịch ${book.translated_pages} tr.` : 'Chưa dịch'}
                            </span>
                          </div>
                          {book.provider_summary && (
                            <div className="mt-1 text-[11px] text-[#6E7F7F] dark:text-[#7E9290] truncate">
                              {book.provider_summary}
                            </div>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="mt-2.5 pt-2 border-t border-[#EFEBE3]/80 dark:border-[#23302E] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {book.hasTranslatedVi && (
                          <a
                            href={`api/books/${encodeURIComponent(book.id)}/file/vi?download=1`}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0D5C5C] dark:text-[#4BB8B8] hover:underline whitespace-nowrap"
                          >
                            <Download className="w-3.5 h-3.5" />
                            VI
                          </a>
                        )}
                        {book.hasBilingualFile && (
                          <a
                            href={`api/books/${encodeURIComponent(book.id)}/file/bilingual?download=1`}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#B86B28] dark:text-[#E59D59] hover:underline whitespace-nowrap"
                          >
                            <Layers className="w-3.5 h-3.5" />
                            Song ngữ
                          </a>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={deletingId === book.id}
                        onClick={() => void handleDelete(book.id)}
                        aria-label="Xóa sách khỏi thư viện"
                        className="p-1 rounded text-[#7D8C8C] hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}

              {filteredBooks.length === 0 && (
                <div className="p-6 text-center text-xs text-[#647575] dark:text-[#899C9A]">
                  Không tìm thấy tài liệu phù hợp với "{query}".
                </div>
              )}
            </div>
          </aside>

          {/* Trình xem PDF trực tiếp bên phải */}
          <div className="lg:col-span-8 xl:col-span-9 min-h-[680px]">
            {activeBook ? (
              <PdfCanvasViewer book={activeBook} initialVariant={initialVariant} />
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
