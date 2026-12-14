import { useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, Download, ShieldCheck } from 'lucide-react';
import { PackDWebApp } from './components/PackDWebApp';

interface AppConfigView {
  maxUploadMb: number;
  sessionTtlMinutes: number;
  brand: string;
  blogHomeUrl?: string;
  pymupdfAvailable?: boolean;
  localAutoAvailable?: boolean;
}

const DEFAULT_BLOG_URL = '../';

export default function App() {
  const [config, setConfig] = useState<AppConfigView>({
    maxUploadMb: 120,
    sessionTtlMinutes: 60,
    brand: 'BS. Ngô Văn Phúc Lâm',
    blogHomeUrl: DEFAULT_BLOG_URL,
    pymupdfAvailable: false,
    localAutoAvailable: false,
  });

  const isEmbed =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('embed') === '1';
  const isLocalDesktop =
    typeof window !== 'undefined' &&
    ['localhost', '127.0.0.1'].includes(window.location.hostname);

  useEffect(() => {
    fetch('api/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: AppConfigView | null) => {
        if (d && typeof d.maxUploadMb === 'number') {
          setConfig(d);
        }
      })
      .catch(() => {});
  }, []);

  const blogUrl = config.blogHomeUrl || DEFAULT_BLOG_URL;

  return (
    <div className={`min-h-screen flex flex-col bg-paper text-ink ${isEmbed ? 'bg-white' : ''}`}>
      {!isEmbed && (
        <header className="border-b-2 border-[#1b6770] bg-gradient-to-r from-[#1c5e66] via-[#23818b] to-[#2c939e] text-white shadow-sm">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-white/70 bg-white/15 text-xl shadow-xs">
                <span role="img" aria-label="Bác sĩ">
                  🩺
                </span>
              </div>
              <div>
                <div className="font-brand-script text-2xl sm:text-[28px] font-bold leading-none tracking-wide text-white drop-shadow-xs">
                  {config.brand || 'BS. Ngô Văn Phúc Lâm'}
                </div>
                <div className="mt-1 text-[11px] sm:text-xs font-medium text-white/90">
                  Chuyên khoa Nội khoa · Da liễu · Thẩm mỹ nội khoa · Công cụ Dịch Sách Y Khoa 1 Chạm
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!isLocalDesktop && (
                <a
                  href="../downloads/MedBook-PackD-MayTinh.zip"
                  download="MedBook-PackD-MayTinh.zip"
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#61bb95] px-3 py-1.5 text-xs font-bold text-[#0e3429] shadow-xs transition hover:bg-[#77cca7]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Tải bản offline máy tính (.ZIP)</span>
                </a>
              )}
              <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-[11px] font-medium text-white">
                <ShieldCheck className="h-3.5 w-3.5 text-[#9ee6c7]" />
                <span>Miễn phí · Không giới hạn trang</span>
              </span>
              <a
                href={blogUrl}
                className="inline-flex items-center gap-1.5 rounded-md border border-white/40 bg-white/15 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white hover:text-[#1f737c]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Về trang chủ Blog</span>
              </a>
            </div>
          </div>

          <div className="border-t border-white/15 bg-[#195960]/90">
            <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-1.5 text-[11px] text-white/90 sm:px-6">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <BookOpen className="h-3.5 w-3.5 text-[#61bb95]" />
                <span>Dịch sách PDF qua Google Dịch · Giữ nguyên bố cục, hình ảnh &amp; chống chồng chữ</span>
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#61bb95]/25 px-2.5 py-0.5 text-[11px] font-semibold text-[#b8f3da]">
                Bs.Phúc Lâm chúc bạn vui vẻ.
              </span>
            </div>
          </div>
        </header>
      )}

      <main className={`mx-auto w-full max-w-4xl flex-1 ${isEmbed ? 'p-2 sm:p-3' : 'px-4 py-6 sm:px-6'}`}>
        <PackDWebApp
          maxUploadMb={config.maxUploadMb}
          sessionTtlMinutes={config.sessionTtlMinutes}
          pymupdfAvailable={Boolean(config.pymupdfAvailable)}
          localAutoAvailable={Boolean(config.localAutoAvailable)}
          isLocalDesktop={isLocalDesktop}
        />
      </main>

      {!isEmbed && (
        <footer className="border-t border-[#d8e6e8] bg-white py-4 text-center text-xs text-slate-600">
          <div className="mx-auto max-w-5xl px-4">
            Công cụ bổ trợ bởi{' '}
            <a
              href={blogUrl}
              className="font-semibold text-[#23818b] hover:underline"
            >
              BS. Ngô Văn Phúc Lâm
            </a>{' '}
            · Chuyên khoa Nội khoa · Da liễu · Thẩm mỹ nội khoa ·{' '}
            <span className="font-semibold text-[#1c5e66]">Bs.Phúc Lâm chúc bạn vui vẻ.</span>
          </div>
        </footer>
      )}
    </div>
  );
}
