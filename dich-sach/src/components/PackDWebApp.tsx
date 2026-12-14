import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  Loader2,
  RefreshCw,
  Scissors,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  buildPartsZipInBrowser,
  mergeTranslatedInBrowser,
  splitPdfInBrowser,
  type BrowserSplitPart,
} from '../lib/browserFallback';

interface SplitPartView {
  index: number;
  fileName: string;
  startPage: number;
  endPage: number;
  pageCount: number;
  sizeBytes: number;
  blobUrl?: string;
}

interface MergeProgressView {
  page: number;
  total: number;
  stage: string;
}

interface MergeResultView {
  watermarksRemoved: number;
  restyledPages?: number;
  restyleMode?: string;
  totalPages: number;
  imageCount: number;
  pdfFile: string;
  docxFile?: string;
  pdfBlobUrl?: string;
  docxBlobUrl?: string;
  pdfDownloadName: string;
  docxDownloadName?: string;
  ms: number;
}

interface SessionView {
  sessionId: string;
  engine?: 'server' | 'browser';
  sourceFileName: string;
  totalPages: number;
  mode: 'idle' | 'merging' | 'done' | 'error';
  exportDocx: boolean;
  parts: SplitPartView[];
  mergeProgress?: MergeProgressView;
  mergeResult?: MergeResultView;
  error?: string;
  logs: Array<{ ts: string; msg: string }>;
  expiresAt: number;
}

interface PackDWebAppProps {
  maxUploadMb: number;
  sessionTtlMinutes: number;
  pymupdfAvailable: boolean;
  isLocalDesktop: boolean;
}

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sortFilesNaturally(files: File[]): File[] {
  const getOrder = (name: string): number => {
    const m1 = /part[_\-\s]*(\d+)/i.exec(name);
    if (m1) return Number(m1[1]);
    const m2 = /p(\d+)[_\-]/i.exec(name);
    if (m2) return Number(m2[1]);
    const m3 = /(\d+)/.exec(name);
    return m3 ? Number(m3[1]) : Number.MAX_SAFE_INTEGER;
  };
  return [...files].sort((a, b) => {
    const oa = getOrder(a.name);
    const ob = getOrder(b.name);
    if (oa !== ob) return oa - ob;
    return a.name.localeCompare(b.name, undefined, { numeric: true });
  });
}

export function PackDWebApp({
  maxUploadMb,
  sessionTtlMinutes,
  pymupdfAvailable,
  isLocalDesktop,
}: PackDWebAppProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [session, setSession] = useState<SessionView | null>(null);
  const [browserParts, setBrowserParts] = useState<BrowserSplitPart[]>([]);
  const [sessionToken, setSessionToken] = useState<string>('');
  const [downloadedParts, setDownloadedParts] = useState<number[]>([]);
  const [translatedFiles, setTranslatedFiles] = useState<File[]>([]);
  const [exportDocx, setExportDocx] = useState(true);
  const [busySplit, setBusySplit] = useState(false);
  const [busyMerge, setBusyMerge] = useState(false);
  const [busyDelete, setBusyDelete] = useState(false);
  const [dragSourceActive, setDragSourceActive] = useState(false);
  const [dragTransActive, setDragTransActive] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sourceInputRef = useRef<HTMLInputElement | null>(null);
  const translatedInputRef = useRef<HTMLInputElement | null>(null);
  const logBoxRef = useRef<HTMLDivElement | null>(null);
  const blobUrlsRef = useRef<string[]>([]);

  const trackBlobUrl = useCallback((url?: string) => {
    if (url && url.startsWith('blob:')) blobUrlsRef.current.push(url);
  }, []);

  const revokeAllBlobUrls = useCallback(() => {
    for (const u of blobUrlsRef.current) {
      try { URL.revokeObjectURL(u); } catch {}
    }
    blobUrlsRef.current = [];
  }, []);

  useEffect(() => () => revokeAllBlobUrls(), [revokeAllBlobUrls]);

  const authHeaders = (): HeadersInit =>
    sessionToken ? { 'X-Session-Token': sessionToken } : {};

  const withToken = (url: string): string => {
    if (!sessionToken) return url;
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}token=${encodeURIComponent(sessionToken)}`;
  };

  // Poll session status while merging (server mode)
  useEffect(() => {
    const sid = session?.sessionId;
    if (!sid || session.engine === 'browser' || session.mode !== 'merging') return;
    let active = true;
    let timer: number | undefined;

    const poll = async () => {
      try {
        const resp = await fetch(`api/web-google/${encodeURIComponent(sid)}/status`, {
          headers: sessionToken ? { 'X-Session-Token': sessionToken } : undefined,
        });
        const json = (await resp.json().catch(() => null)) as SessionView | null;
        if (!active) return;
        if (resp.ok && json?.sessionId) {
          setSession(json);
          if (json.mode === 'merging') {
            timer = window.setTimeout(poll, 1400);
          }
        } else {
          timer = window.setTimeout(poll, 2400);
        }
      } catch {
        if (active) {
          timer = window.setTimeout(poll, 2400);
        }
      }
    };

    timer = window.setTimeout(poll, 1100);
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [session?.sessionId, session?.mode, sessionToken]);

  useEffect(() => {
    const el = logBoxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [session?.logs?.length]);

  const splitFileNow = async (file: File) => {
    setErrorMsg(null);
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setErrorMsg('Công cụ chỉ hỗ trợ tệp định dạng .PDF.');
      return;
    }
    if (pymupdfAvailable && file.size > maxUploadMb * 1024 * 1024) {
      setErrorMsg(`Tệp "${file.name}" vượt quá giới hạn ${maxUploadMb} MB của máy chủ.`);
      return;
    }
    setSelectedFile(file);
    setBusySplit(true);
    revokeAllBlobUrls();
    setBrowserParts([]);
    try {
      if (pymupdfAvailable) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('maxMb', '6');
        fd.append('maxPages', '180');
        const resp = await fetch('api/web-google/split', { method: 'POST', body: fd });
        const json = await resp.json().catch(() => ({}));
        if (!resp.ok || !json?.state) {
          throw new Error(json?.error || 'Không thể cắt file PDF.');
        }
        setSession({ ...(json.state as SessionView), engine: 'server' });
        setSessionToken(typeof json.sessionToken === 'string' ? json.sessionToken : '');
      } else {
        const res = await splitPdfInBrowser(file, 6, 180);
        for (const p of res.parts) trackBlobUrl(p.blobUrl);
        setBrowserParts(res.parts);
        setSession({
          sessionId: `browser_${Date.now()}`,
          engine: 'browser',
          sourceFileName: file.name,
          totalPages: res.totalPages,
          mode: 'idle',
          exportDocx: true,
          parts: res.parts.map((p) => ({
            index: p.index,
            fileName: p.fileName,
            startPage: p.startPage,
            endPage: p.endPage,
            pageCount: p.pageCount,
            sizeBytes: p.sizeBytes,
            blobUrl: p.blobUrl,
          })),
          logs: [
            {
              ts: new Date().toTimeString().slice(0, 8),
              msg: `Đã cắt trên trình duyệt thành ${res.parts.length} phần (${res.totalPages} trang) trong ${Math.max(1, Math.round(res.ms / 1000))} giây.`,
            },
          ],
          expiresAt: Date.now() + 3600 * 1000,
        });
        setSessionToken('');
      }
      setDownloadedParts([]);
      setTranslatedFiles([]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi cắt file PDF.');
    } finally {
      setBusySplit(false);
    }
  };

  const handleSelectSourceFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (file) void splitFileNow(file);
  };

  const handleDropSourceFile = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragSourceActive(false);
    if (busySplit || isMerging) return;
    const file = e.dataTransfer.files?.[0] ?? null;
    if (file) void splitFileNow(file);
  };

  const triggerHiddenDownload = (href: string, fileName?: string) => {
    const a = document.createElement('a');
    a.href = href;
    if (fileName) a.download = fileName;
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleOneTouchDownloadAndOpenGoogle = async () => {
    if (!session || session.parts.length === 0) return;
    if (session.engine === 'browser') {
      if (session.parts.length === 1) {
        const p = session.parts[0];
        if (p.blobUrl) triggerHiddenDownload(p.blobUrl, p.fileName);
        setDownloadedParts([p.index]);
      } else {
        const blob = await buildPartsZipInBrowser(browserParts);
        const url = URL.createObjectURL(blob);
        trackBlobUrl(url);
        triggerHiddenDownload(url, `${session.sourceFileName.replace(/\.pdf$/i, '')}_Parts.zip`);
        setDownloadedParts(session.parts.map((p) => p.index));
      }
      window.open(
        'https://translate.google.com/?sl=en&tl=vi&op=docs',
        '_blank',
        'noopener,noreferrer'
      );
      return;
    }
    if (session.parts.length === 1) {
      const p = session.parts[0];
      triggerHiddenDownload(
        withToken(
          `api/web-google/${encodeURIComponent(session.sessionId)}/part/${encodeURIComponent(p.fileName)}`
        ),
        p.fileName
      );
      setDownloadedParts([p.index]);
    } else {
      triggerHiddenDownload(
        withToken(`api/web-google/${encodeURIComponent(session.sessionId)}/parts-zip`)
      );
      setDownloadedParts(session.parts.map((p) => p.index));
    }
    window.open(
      'https://translate.google.com/?sl=en&tl=vi&op=docs',
      '_blank',
      'noopener,noreferrer'
    );
  };

  const startMergeNow = async (filesToMerge: File[]) => {
    if (!session) {
      setErrorMsg('Bạn cần chọn sách PDF ở Bước 1 trước.');
      return;
    }
    if (filesToMerge.length === 0) {
      setErrorMsg('Vui lòng chọn các file PDF đã tải về từ Google Dịch.');
      return;
    }
    const ordered = sortFilesNaturally(filesToMerge);
    setTranslatedFiles(ordered);
    setBusyMerge(true);
    setErrorMsg(null);
    try {
      for (const f of ordered) {
        if (!f.name.toLowerCase().endsWith('.pdf')) {
          throw new Error(`Tệp "${f.name}" không phải PDF. Hãy chọn đúng file PDF đã dịch từ Google Dịch.`);
        }
      }
      if (session.engine === 'browser') {
        setSession((prev) =>
          prev
            ? {
                ...prev,
                mode: 'merging',
                exportDocx,
                error: undefined,
                mergeResult: undefined,
                mergeProgress: { page: 0, total: ordered.length, stage: 'Đang ghép các phần PDF...' },
              }
            : prev
        );
        const res = await mergeTranslatedInBrowser(ordered, {
          baseName: session.sourceFileName,
          exportDocx,
          onProgress: (page, total, stage) => {
            setSession((prev) =>
              prev ? { ...prev, mergeProgress: { page, total, stage } } : prev
            );
          },
        });
        trackBlobUrl(res.pdfBlobUrl);
        trackBlobUrl(res.docxBlobUrl);
        setSession((prev) =>
          prev
            ? {
                ...prev,
                mode: 'done',
                mergeResult: {
                  watermarksRemoved: res.watermarksRemoved,
                  totalPages: res.totalPages,
                  imageCount: 0,
                  pdfFile: res.pdfDownloadName,
                  docxFile: res.docxDownloadName,
                  pdfBlobUrl: res.pdfBlobUrl,
                  docxBlobUrl: res.docxBlobUrl,
                  pdfDownloadName: res.pdfDownloadName,
                  docxDownloadName: res.docxDownloadName,
                  ms: res.ms,
                },
                logs: [
                  ...prev.logs,
                  {
                    ts: new Date().toTimeString().slice(0, 8),
                    msg: `Hoàn tất ghép ${res.totalPages} trang, lọc ${res.watermarksRemoved} watermark Google (${(res.ms / 1000).toFixed(1)}s).`,
                  },
                ],
              }
            : prev
        );
      } else {
        const fd = new FormData();
        for (const f of ordered) fd.append('files', f);
        fd.append('exportDocx', exportDocx ? 'true' : 'false');
        const resp = await fetch(`api/web-google/${encodeURIComponent(session.sessionId)}/merge`, {
          method: 'POST',
          headers: authHeaders(),
          body: fd,
        });
        const json = await resp.json().catch(() => ({}));
        if (!resp.ok || !json?.state) {
          throw new Error(json?.error || 'Không thể bắt đầu ghép sách.');
        }
        setSession({ ...(json.state as SessionView), engine: 'server' });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi gửi các phần đã dịch.');
    } finally {
      setBusyMerge(false);
    }
  };

  const handleSelectTranslatedFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (list.length === 0) return;
    void startMergeNow(list);
  };

  const handleDropTranslatedFiles = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragTransActive(false);
    if (!session || busyMerge || isMerging) return;
    const list = Array.from(e.dataTransfer.files ?? []);
    if (list.length > 0) void startMergeNow(list);
  };

  const handleDeleteSession = async (resetUi: boolean) => {
    if (!session) return;
    setBusyDelete(true);
    try {
      if (session.engine !== 'browser') {
        await fetch(`api/web-google/${encodeURIComponent(session.sessionId)}`, {
          method: 'DELETE',
          headers: authHeaders(),
        });
      }
      if (resetUi) {
        revokeAllBlobUrls();
        setBrowserParts([]);
        setSession(null);
        setSessionToken('');
        setSelectedFile(null);
        setDownloadedParts([]);
        setTranslatedFiles([]);
        setErrorMsg(null);
      }
    } finally {
      setBusyDelete(false);
    }
  };

  const handleStartNewBook = () => {
    if (session && session.mode !== 'merging') {
      void handleDeleteSession(true);
      return;
    }
    setSession(null);
    setSessionToken('');
    setSelectedFile(null);
    setDownloadedParts([]);
    setTranslatedFiles([]);
    setErrorMsg(null);
  };

  const isMerging = session?.mode === 'merging';
  const isDone = session?.mode === 'done' && Boolean(session.mergeResult);
  const currentStep = !session ? 1 : isDone || isMerging || downloadedParts.length > 0 ? 3 : 2;
  const mergePct =
    session?.mergeProgress && session.mergeProgress.total > 0
      ? Math.min(100, Math.round((session.mergeProgress.page / session.mergeProgress.total) * 100))
      : 0;

  return (
    <div className="space-y-5">
      {/* Compact 3-Step Visual Stepper */}
      {!isLocalDesktop && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#b7d6d9] bg-white px-4 py-2.5 text-xs shadow-xs">
          <span className="text-slate-700">
            Muốn dịch sách dày bằng PyMuPDF (dựng lại font sách chống chồng chữ &amp; xuất Word kèm ảnh) ngay trên máy tính?
          </span>
          <a
            href="../downloads/MedBook-PackD-MayTinh.zip"
            download="MedBook-PackD-MayTinh.zip"
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-clinical px-3 py-1.5 font-semibold text-white hover:bg-teal-clinical-dark"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Tải bản offline máy tính (.ZIP)</span>
          </a>
        </div>
      )}
      <div className="rounded-xl border border-[#cde1e3] bg-white p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-tint px-2.5 py-0.5 text-[11px] font-semibold text-teal-clinical">
              <Sparkles className="h-3 w-3 text-[#4aa37e]" />
              <span>Dịch Sách PDF 1 Chạm · Miễn Phí (Google Dịch)</span>
            </span>
            <h1 className="mt-1 text-lg sm:text-xl font-bold text-slate-900">
              Chọn sách → Dịch Google → Nhận lại bản PDF + Word giữ nguyên bố cục
            </h1>
          </div>
          {session && session.mode !== 'merging' && (
            <button
              type="button"
              onClick={handleStartNewBook}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#b7d6d9] bg-white px-3 py-1.5 text-xs font-semibold text-teal-clinical hover:bg-teal-tint cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Dịch cuốn mới</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2 pt-1">
          {[
            { num: 1, title: 'Chọn sách PDF', sub: 'Tự cắt ≤ 6 MB' },
            { num: 2, title: 'Dịch Google Web', sub: '1 chạm tải & mở' },
            { num: 3, title: 'Nhận PDF + Word', sub: 'Tự ghép & chống đè chữ' },
          ].map((st) => {
            const completed = st.num < currentStep || isDone;
            const active = st.num === currentStep && !isDone;
            return (
              <div
                key={st.num}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition ${
                  completed
                    ? 'border-[#61bb95] bg-[#eefaf4] text-[#1d6b4d]'
                    : active
                      ? 'border-teal-clinical bg-teal-tint text-teal-clinical-dark font-semibold'
                      : 'border-slate-200 bg-slate-50 text-slate-500'
                }`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    completed
                      ? 'bg-[#4aa37e] text-white'
                      : active
                        ? 'bg-teal-clinical text-white'
                        : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {completed ? '✓' : st.num}
                </span>
                <div className="min-w-0 leading-tight">
                  <div className="truncate font-semibold">{st.title}</div>
                  <div className="hidden sm:block truncate text-[10px] opacity-80">{st.sub}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {errorMsg && (
        <div
          data-testid="packd-error-alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700"
        >
          {errorMsg}
        </div>
      )}

      {/* STEP 1: 1-TOUCH SELECT / DROP -> AUTO SPLIT */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-clinical text-xs font-bold text-white">
              1
            </span>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                Chạm chọn hoặc kéo thả sách PDF (Tự động cắt nhỏ ngay)
              </h2>
              <p className="text-xs text-slate-500">
                Google Dịch giới hạn ≤ 10 MB/file — công cụ tự chia ngay thành các phần ≤ 6 MB (tối đa {maxUploadMb} MB/sách).
              </p>
            </div>
          </div>
          {session && (
            <span className="shrink-0 rounded-full bg-[#eefaf4] px-2.5 py-1 text-[11px] font-semibold text-[#1d6b4d]">
              ✓ Đã cắt {session.parts.length} phần
            </span>
          )}
        </div>

        <input
          ref={sourceInputRef}
          data-testid="packd-source-input"
          type="file"
          accept=".pdf,application/pdf"
          onChange={handleSelectSourceFile}
          className="hidden"
        />

        <div
          role="button"
          tabIndex={0}
          data-testid="packd-drop-source"
          onClick={() => {
            if (!busySplit && !isMerging) sourceInputRef.current?.click();
          }}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !busySplit && !isMerging) {
              e.preventDefault();
              sourceInputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (!busySplit && !isMerging) setDragSourceActive(true);
          }}
          onDragLeave={() => setDragSourceActive(false)}
          onDrop={handleDropSourceFile}
          className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition cursor-pointer ${
            dragSourceActive
              ? 'border-teal-clinical bg-teal-tint'
              : session
                ? 'border-[#77b1b7] bg-[#f4fbfb]'
                : 'border-slate-300 bg-slate-50 hover:border-teal-clinical hover:bg-teal-tint/50'
          } ${busySplit || isMerging ? 'opacity-65 pointer-events-none' : ''}`}
        >
          {busySplit ? (
            <>
              <Loader2 className="h-7 w-7 animate-spin text-teal-clinical" />
              <div className="text-sm font-semibold text-teal-clinical">
                Đang tải lên &amp; tự động cắt nhỏ "{selectedFile?.name}"...
              </div>
              <div className="text-xs text-slate-500">Vui lòng đợi vài giây, không cần bấm thêm nút nào.</div>
            </>
          ) : session ? (
            <>
              <Scissors className="h-6 w-6 text-teal-clinical" />
              <div className="text-sm font-semibold text-slate-900">
                {session.sourceFileName} ({session.totalPages} trang → {session.parts.length} phần)
              </div>
              <div className="text-xs text-teal-clinical font-medium">
                Bấm vào đây hoặc thả file khác nếu muốn đổi cuốn sách
              </div>
            </>
          ) : (
            <>
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-teal-tint text-teal-clinical">
                <FileUp className="h-5 w-5" />
              </div>
              <div className="text-sm font-semibold text-slate-800">
                Chạm để chọn file .PDF hoặc kéo thả sách vào đây
              </div>
              <div className="text-xs text-slate-500">
                Chọn file xong hệ thống tự động tải lên và cắt ngay lập tức
              </div>
            </>
          )}
        </div>
      </section>

      {/* STEP 2: 1-TOUCH DOWNLOAD & OPEN GOOGLE TRANSLATE */}
      {session && (
        <section
          data-testid="packd-step2-section"
          className="rounded-xl border border-[#77b1b7] bg-white p-5 shadow-xs space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-clinical text-xs font-bold text-white">
                2
              </span>
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  1 Chạm tải file &amp; mở Google Dịch Tài liệu
                </h2>
                <p className="text-xs text-slate-500">
                  Tải phần PDF đã cắt → kéo vào tab <strong>Google Dịch Tài liệu</strong> vừa mở → bấm <strong>Dịch</strong> → <strong>Tải bản dịch</strong>.
                </p>
              </div>
            </div>
            {downloadedParts.length >= session.parts.length && (
              <span className="shrink-0 rounded-full bg-[#eefaf4] px-2.5 py-1 text-[11px] font-semibold text-[#1d6b4d]">
                ✓ Đã tải đủ phần
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              data-testid="packd-one-touch-google-btn"
              onClick={() => void handleOneTouchDownloadAndOpenGoogle()}
              className="inline-flex flex-1 sm:flex-none items-center justify-center gap-2 rounded-lg bg-teal-clinical px-5 py-3 text-sm font-bold text-white shadow-xs transition hover:bg-teal-clinical-dark cursor-pointer"
            >
              {session.parts.length === 1 ? (
                <Download className="h-4 w-4" />
              ) : (
                <Archive className="h-4 w-4" />
              )}
              <span>
                {session.parts.length === 1
                  ? '1 Chạm · Tải file PDF & Mở Google Dịch'
                  : `1 Chạm · Tải ZIP (${session.parts.length} phần) & Mở Google Dịch`}
              </span>
              <ExternalLink className="h-4 w-4 opacity-90" />
            </button>

            <a
              href="https://translate.google.com/?sl=en&tl=vi&op=docs"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="packd-open-google-btn"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#61bb95] bg-[#eefaf4] px-3.5 py-2.5 text-xs font-semibold text-[#1d6b4d] hover:bg-[#dff5ea]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Chỉ mở Google Dịch</span>
            </a>
          </div>

          {session.parts.length > 1 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-slate-600">
                Hoặc chạm tải lẻ từng phần (nhớ giải nén nếu tải ZIP ở trên):
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {session.parts.map((pt) => {
                  const isDl = downloadedParts.includes(pt.index);
                  return (
                    <a
                      key={pt.index}
                      href={
                        session.engine === 'browser'
                          ? pt.blobUrl || '#'
                          : withToken(
                              `api/web-google/${encodeURIComponent(session.sessionId)}/part/${encodeURIComponent(
                                pt.fileName
                              )}`
                            )
                      }
                      download={pt.fileName}
                      onClick={() =>
                        setDownloadedParts((prev) =>
                          prev.includes(pt.index) ? prev : [...prev, pt.index]
                        )
                      }
                      className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-xs transition ${
                        isDl
                          ? 'border-[#61bb95] bg-[#eefaf4] text-[#1d6b4d]'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-teal-clinical hover:bg-teal-tint/40'
                      }`}
                    >
                      <span className="truncate font-medium">
                        {isDl ? '✓ ' : ''}Phần {pt.index} (tr. {pt.startPage}–{pt.endPage})
                      </span>
                      <span className="inline-flex items-center gap-1 shrink-0 font-mono text-[10px] font-semibold text-teal-clinical">
                        <Download className="h-3 w-3" />
                        <span>{formatMB(pt.sizeBytes)}</span>
                      </span>
                    </a>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* STEP 3: 1-TOUCH UPLOAD TRANSLATED PDFs -> AUTO MERGE & EXPORT */}
      {session && (
        <section
          data-testid="packd-step3-section"
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-clinical text-xs font-bold text-white">
                3
              </span>
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  Thả bản đã dịch từ Google vào đây → Tự động ghép &amp; xuất PDF + Word
                </h2>
                <p className="text-xs text-slate-500">
                  Hệ thống tự sắp xếp đúng thứ tự trang, gỡ watermark Google, dựng lại font sách chuẩn và tự co cỡ chữ tránh chồng chéo.
                </p>
              </div>
            </div>

            <label className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={exportDocx}
                disabled={isMerging || busyMerge}
                onChange={(e) => setExportDocx(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-teal-clinical"
              />
              <span>Xuất kèm file Word (.docx)</span>
            </label>
          </div>

          <input
            ref={translatedInputRef}
            data-testid="packd-translated-input"
            type="file"
            multiple
            accept=".pdf,application/pdf"
            onChange={handleSelectTranslatedFiles}
            className="hidden"
          />

          <div
            role="button"
            tabIndex={0}
            data-testid="packd-drop-translated"
            onClick={() => {
              if (!busyMerge && !isMerging) translatedInputRef.current?.click();
            }}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !busyMerge && !isMerging) {
                e.preventDefault();
                translatedInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              if (!busyMerge && !isMerging) setDragTransActive(true);
            }}
            onDragLeave={() => setDragTransActive(false)}
            onDrop={handleDropTranslatedFiles}
            className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition cursor-pointer ${
              dragTransActive
                ? 'border-[#4aa37e] bg-[#eefaf4]'
                : 'border-slate-300 bg-slate-50 hover:border-teal-clinical hover:bg-teal-tint/40'
            } ${busyMerge || isMerging ? 'opacity-65 pointer-events-none' : ''}`}
          >
            {busyMerge || isMerging ? (
              <>
                <Loader2 className="h-7 w-7 animate-spin text-teal-clinical" />
                <div className="text-sm font-semibold text-teal-clinical">
                  {session.mergeProgress?.stage || 'Đang dựng lại sách & xuất file hoàn chỉnh...'}
                </div>
                <div className="text-xs text-slate-500">
                  {session.mergeProgress && session.mergeProgress.total > 0 && session.mergeProgress.page > 0
                    ? `Trang ${session.mergeProgress.page}/${session.mergeProgress.total} (${mergePct}%)`
                    : 'Đang xử lý...'}
                </div>
              </>
            ) : (
              <>
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#eefaf4] text-[#4aa37e]">
                  <Upload className="h-5 w-5" />
                </div>
                <div className="text-sm font-semibold text-slate-800">
                  Chạm để chọn (hoặc kéo thả) {session.parts.length > 1 ? `cả ${session.parts.length} file PDF` : 'file PDF'} đã dịch
                </div>
                <div className="text-xs text-slate-500">
                  Chọn xong hệ thống tự động ghép, dựng font chuẩn &amp; tạo Word ngay lập tức
                </div>
              </>
            )}
          </div>

          {translatedFiles.length > 0 && !isDone && !isMerging && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <span className="text-slate-700 truncate">
                Đã chọn {translatedFiles.length} file: {translatedFiles.map((f) => f.name).join(', ')}
              </span>
              <button
                type="button"
                data-testid="packd-merge-btn"
                disabled={busyMerge || isMerging}
                onClick={() => void startMergeNow(translatedFiles)}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-clinical px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-clinical-dark cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Ghép lại ngay</span>
              </button>
            </div>
          )}

          {/* Live 4-Stage Progress Bar */}
          {(isMerging || session.mode === 'error') && (
            <div className="rounded-lg border border-[#cde1e3] bg-teal-tint/40 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-teal-clinical-dark inline-flex items-center gap-1.5">
                  {isMerging && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>
                    {session.mergeProgress?.stage ||
                      (session.mode === 'error' ? 'Có lỗi khi ghép sách' : 'Đang ghép sách...')}
                  </span>
                </span>
                <span className="font-mono font-bold text-teal-clinical tabular-nums">
                  {session.mergeProgress && session.mergeProgress.total > 0
                    ? `${session.mergeProgress.page}/${session.mergeProgress.total} trang (${mergePct}%)`
                    : ''}
                </span>
              </div>
              {isMerging && (
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-white border border-[#cde1e3]">
                  <div
                    className="h-full rounded-full bg-teal-clinical transition-all duration-300"
                    style={{ width: `${Math.max(4, mergePct)}%` }}
                  />
                </div>
              )}
              {session.error && (
                <div className="text-xs font-medium text-red-700">{session.error}</div>
              )}
            </div>
          )}

          {/* Completion Card */}
          {isDone && session.mergeResult && (
            <div
              data-testid="packd-done-box"
              className="rounded-xl border border-[#61bb95] bg-[#eefaf4] p-4 space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-5 w-5 text-[#2d8a64] shrink-0 mt-0.5" />
                <div className="space-y-0.5 text-xs">
                  <div className="text-sm font-bold text-[#154d37]">
                    Sách đã dịch xong ({session.mergeResult.totalPages} trang · {(session.mergeResult.ms / 1000).toFixed(1)}s)
                  </div>
                  <div className="text-[#1f6b4d]">
                    {typeof session.mergeResult.restyledPages === 'number'
                      ? `Đã dựng lại bằng font sách chuẩn (chống chồng chữ) cho ${session.mergeResult.restyledPages}/${session.mergeResult.totalPages} trang.`
                      : `Đã gỡ ${session.mergeResult.watermarksRemoved} dấu watermark Google.`}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <a
                  data-testid="packd-download-pdf"
                  href={
                    session.engine === 'browser'
                      ? session.mergeResult.pdfBlobUrl || '#'
                      : withToken(
                          `api/web-google/${encodeURIComponent(session.sessionId)}/download/pdf`
                        )
                  }
                  download={session.mergeResult.pdfDownloadName}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#23818b] px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-[#1f737c]"
                >
                  <Download className="h-4 w-4" />
                  <span>Tải Sách PDF ({session.mergeResult.pdfDownloadName})</span>
                </a>

                {(session.mergeResult.docxFile || session.mergeResult.docxBlobUrl) && (
                  <a
                    data-testid="packd-download-docx"
                    href={
                      session.engine === 'browser'
                        ? session.mergeResult.docxBlobUrl || '#'
                        : withToken(
                            `api/web-google/${encodeURIComponent(session.sessionId)}/download/docx`
                          )
                    }
                    download={session.mergeResult.docxDownloadName}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#4aa37e] bg-white px-4 py-2.5 text-xs font-bold text-[#1d6b4d] hover:bg-[#dff5ea]"
                  >
                    <FileText className="h-4 w-4" />
                    <span>Tải File Word (.docx)</span>
                  </a>
                )}

                <button
                  type="button"
                  disabled={busyDelete}
                  onClick={() => void handleDeleteSession(true)}
                  className="ml-auto inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-[11px] font-medium text-slate-600 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Xóa file tạm ngay</span>
                </button>
              </div>

              <div className="text-[11px] text-[#287054]">
                File tạm trên máy chủ sẽ tự động xóa sau {sessionTtlMinutes} phút để bảo vệ riêng tư tài liệu của bạn.
              </div>
            </div>
          )}

          {/* Collapsible Execution Log */}
          {session.logs.length > 0 && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowLogs((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-teal-clinical cursor-pointer"
              >
                {showLogs ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                <span>{showLogs ? 'Ẩn nhật ký xử lý' : `Xem nhật ký xử lý (${session.logs.length} dòng)`}</span>
              </button>
              {showLogs && (
                <div
                  ref={logBoxRef}
                  className="mt-2 max-h-40 overflow-y-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-100 space-y-1"
                >
                  {session.logs.map((entry, idx) => (
                    <div key={`${entry.ts}-${idx}`}>
                      <span className="text-slate-400">[{entry.ts}]</span> <span>{entry.msg}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
