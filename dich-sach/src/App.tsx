import { WebLimitNotice } from './components/DesktopNotice.tsx';
import {
  BookMarked,
  BookOpen,
  Info,
  FileUp,
  Library,
  Moon,
  Scissors,
  Sun,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { GlossarySystemView } from './components/GlossarySystemView';
import { PackDWebApp } from './components/PackDWebApp';
import type { PdfVariant } from './components/PdfCanvasViewer';
import { ReaderLibraryView } from './components/ReaderLibraryView';
import { TranslationStudio } from './components/TranslationStudio';
import type { BookItem, WorkspaceTab } from './types';

const TAB_META: Record<WorkspaceTab, { label: string; breadcrumb: string }> = {
  packd: { label: 'Google Dịch · Gói D', breadcrumb: 'Dịch Sách PDF / Google Dịch · Gói D (Cải tiến)' },
  studio: { label: 'Dịch trực tiếp (Studio)', breadcrumb: 'Dịch Sách PDF / Studio dịch thuật' },
  reader: { label: 'Xem trước & Thư viện', breadcrumb: 'Dịch Sách PDF / Xem trước & Thư viện' },
  glossary: { label: 'Thuật ngữ & Hệ thống', breadcrumb: 'Dịch Sách PDF / Thuật ngữ & Hệ thống' },
};

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('packd');
  const [books, setBooks] = useState<BookItem[]>([]);
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [previewVariant, setPreviewVariant] = useState<PdfVariant>('vi');

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('dichsach_theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('dichsach_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  const loadBooks = useCallback(async () => {
    try {
      const res = await fetch('api/books');
      if (!res.ok) return;
      const data = (await res.json()) as { books: BookItem[] };
      setBooks(data.books ?? []);
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    void loadBooks();
  }, [loadBooks]);

  const selectedBook = books.find((b) => b.id === selectedBookId) ?? null;

  const handleBookReady = (book: BookItem) => {
    setBooks((prev) => [
      { ...book, hasOriginal: true, hasTranslatedVi: false, hasBilingualFile: false },
      ...prev.filter((item) => item.id !== book.id),
    ]);
    setSelectedBookId(book.id);
  };

  const handleJobFinished = async (bookId: string) => {
    await loadBooks();
    setSelectedBookId(bookId);
  };

  const handleOpenPreview = (bookId: string, variant: PdfVariant = 'vi') => {
    setSelectedBookId(bookId);
    setPreviewVariant(variant);
    setActiveTab('reader');
  };

  const handleDeleteBook = async (bookId: string) => {
    const res = await fetch(`api/books/${encodeURIComponent(bookId)}`, { method: 'DELETE' });
    if (res.ok) {
      setBooks((prev) => {
        const remaining = prev.filter((b) => b.id !== bookId);
        if (selectedBookId === bookId) {
          setSelectedBookId(remaining[0]?.id ?? null);
        }
        return remaining;
      });
    }
  };

  const navItems: Array<{ id: WorkspaceTab; label: string; icon: typeof FileUp; count?: number; badge?: string }> = [
    { id: 'packd', label: 'Google Dịch · Gói D', icon: Scissors, badge: 'Mới' },
    { id: 'studio', label: 'Dịch trực tiếp (Studio)', icon: FileUp },
    { id: 'reader', label: 'Xem trước & Thư viện', icon: Library, count: books.length },
    { id: 'glossary', label: 'Thuật ngữ & Hệ thống', icon: BookMarked },
  ];

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#FBF9F5] dark:bg-[#0F1514] text-[#172121] dark:text-[#E6ECEB]">
      {/* Sidebar điều hướng 3 khu vực */}
      <aside className="lg:w-64 lg:shrink-0 border-b lg:border-b-0 lg:border-r border-[#E5E0D8] dark:border-[#23302E] bg-[#F5F1E9] dark:bg-[#121A19] flex flex-col">
        <div className="px-5 py-5 border-b border-[#E5E0D8] dark:border-[#23302E]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#0D5C5C] flex items-center justify-center text-white shrink-0">
              <BookOpen className="w-4.5 h-4.5" />
            </div>
            <span
              className="text-lg font-semibold tracking-tight text-[#172121] dark:text-[#EEF3F2] whitespace-nowrap"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              Dịch Sách PDF
            </span>
          </div>
          <p className="mt-2 text-xs text-[#5C6B6B] dark:text-[#8EA09E] leading-relaxed">
            Ấn bản Y khoa v2.0 · Cải tiến Gói D Google Dịch &amp; Studio 13.000+ thuật ngữ
          </p>
          <a
            href="../"
            className="mt-2 inline-block text-xs font-medium text-[#0D5C5C] dark:text-[#5CD0D0] hover:underline"
          >
            ← Về trang BS. Ngô Văn Phúc Lâm
          </a>
        </div>

        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#0D5C5C] text-white'
                    : 'text-[#3B4A4A] dark:text-[#A9B9B7] hover:bg-[#EAE4D9] dark:hover:bg-[#1B2625]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.badge && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                      active ? 'bg-white/20 text-white' : 'bg-[#0D5C5C]/15 text-[#0D5C5C] dark:text-[#5CD0D0]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
                {typeof item.count === 'number' && item.count > 0 && (
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      active ? 'text-white/85' : 'text-[#647575] dark:text-[#869997]'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="hidden lg:block mt-auto p-5 border-t border-[#E5E0D8] dark:border-[#23302E] text-xs text-[#5C6B6B] dark:text-[#879997] space-y-2.5">
          <div className="font-semibold text-[#2E3C3C] dark:text-[#C5D3D1]">
            Vận hành hoàn toàn miễn phí
          </div>
          <p className="leading-relaxed">
            Không yêu cầu API key hay AI server. Dữ liệu dịch được lưu đệm SQLite cục bộ để tái sử dụng tức thì.
          </p>
        </div>
      </aside>

      {/* Khu vực nội dung chính */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Thanh trên cùng gọn 1 dòng */}
        <header className="h-14 px-6 border-b border-[#E5E0D8] dark:border-[#23302E] bg-[#FBF9F5]/90 dark:bg-[#0F1514]/90 backdrop-blur-sm flex items-center justify-between gap-6 sticky top-0 z-20">
          <div className="text-xs font-medium text-[#5C6B6B] dark:text-[#91A3A1] truncate">
            {TAB_META[activeTab].breadcrumb}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              aria-label={darkMode ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DDD7CC] dark:border-[#2C3B39] bg-[#FFFFFF] dark:bg-[#161F1E] text-xs font-medium text-[#2B3737] dark:text-[#D5DFDD] hover:bg-[#F3EFE7] dark:hover:bg-[#1E2A28] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5 text-[#E59D59]" /> : <Moon className="w-3.5 h-3.5 text-[#0D5C5C]" />}
              <span>{darkMode ? 'Chế độ sáng' : 'Chế độ tối'}</span>
            </button>
          </div>
        </header>

        {/* Nội dung từng khu vực */}
        <main className="flex-1 p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          <div
            role="note"
            className="mb-6 flex gap-3 rounded-xl border border-[#E8C98E] dark:border-[#5A4A2A] bg-[#FFF8E8] dark:bg-[#231E14] px-4 py-3.5 text-sm leading-relaxed text-[#4A3B1A] dark:text-[#E8DCC0]"
          >
            <Info className="w-5 h-5 shrink-0 mt-0.5 text-[#B7791F] dark:text-[#E0B25C]" />
            <p>
              <strong className="font-semibold">Lưu ý:</strong> App dịch này chạy trên nền tảng Google Dịch là chủ yếu,
              do đó chất lượng dịch có thể sẽ không được chuẩn như dịch bằng AI. Khuyến khích mọi người đọc song song
              cùng bản gốc để không bị &ldquo;brain rot&rdquo; và học được thêm nhiều thuật ngữ y khoa. Bạn cũng có thể
              tự tay xây dựng app bằng cách chỉnh sửa hoặc thêm vào các thuật ngữ mà bạn cho là dịch chưa phù hợp (mục{' '}
              <button
                type="button"
                onClick={() => setActiveTab('glossary')}
                className="underline underline-offset-2 font-medium cursor-pointer"
              >
                Thuật ngữ &amp; Hệ thống
              </button>
              ).
            </p>
          </div>
          <WebLimitNotice />
          {activeTab === 'packd' && <PackDWebApp />}

          {activeTab === 'studio' && (
            <TranslationStudio
              selectedBook={selectedBook}
              onBookReady={handleBookReady}
              onJobFinished={handleJobFinished}
              onOpenPreview={handleOpenPreview}
            />
          )}

          {activeTab === 'reader' && (
            <ReaderLibraryView
              books={books}
              activeBookId={selectedBookId}
              initialVariant={previewVariant}
              onSelectBook={(id) => setSelectedBookId(id)}
              onDeleteBook={handleDeleteBook}
              onGoToStudio={() => setActiveTab('studio')}
            />
          )}

          {activeTab === 'glossary' && <GlossarySystemView />}
        </main>
      </div>

    </div>
  );
}
