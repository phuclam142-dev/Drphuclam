import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Archive,
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  Globe,
  Loader2,
  RefreshCw,
  Scissors,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import {
  buildPartsZipInBrowser,
  mergeAndBuildInBrowser,
  splitPdfInBrowser,
  translateOneClickInBrowser,
  type BrowserSplitPart,
  type OneClickTranslateResult,
} from '../lib/packdBrowserEngine';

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
  imageCount?: number;
  pdfFile?: string;
  docxFile?: string;
  pdfBlobUrl?: string;
  docxBlobUrl?: string;
  pdfDownloadName: string;
  docxDownloadName?: string;
  ms: number;
}

interface SessionView {
  sessionId: string;
  engine: 'server' | 'browser';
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

interface PackDConfig {
  maxUploadMb: number;
  sessionTtlMinutes: number;
  pymupdfAvailable: boolean;
  pymupdfInfo?: string;
}

const PACKD_DOWNLOAD_URL = '../downloads/MedBook-PackD-MayTinh.zip';

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function nowTimeStr(): string {
  return new Date().toTimeString().slice(0, 8);
}

export function PackDWebApp() {
  const [config, setConfig] = useState<PackDConfig>({
    maxUploadMb: 120,
    sessionTtlMinutes: 60,
    pymupdfAvailable: false,
  });
  const [workflowMode, setWorkflowMode] = useState<'oneclick' | 'manual'>('oneclick');
  const [engineMode, setEngineMode] = useState<'browser' | 'server'>('browser');

  // Shared file & options
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [exportDocx, setExportDocx] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // One-click state
  const [pageScope, setPageScope] = useState<'all' | 'sample5' | 'custom'>('all');
  const [customRange, setCustomRange] = useState('1-20');
  const [oneClickRunning, setOneClickRunning] = useState(false);
  const [oneClickPct, setOneClickPct] = useState(0);
  const [oneClickStage, setOneClickStage] = useState('');
  const [oneClickResult, setOneClickResult] = useState<OneClickTranslateResult | null>(null);
  const [oneClickLogs, setOneClickLogs] = useState<Array<{ ts: string; msg: string }>>([]);
  const oneClickAbortRef = useRef<AbortController | null>(null);
  const oneClickLogRef = useRef<HTMLDivElement | null>(null);

  // Manual 3-step state
  const [session, setSession] = useState<SessionView | null>(null);
  const [browserParts, setBrowserParts] = useState<BrowserSplitPart[]>([]);
  const [translatedFiles, setTranslatedFiles] = useState<File[]>([]);
  const [busySplit, setBusySplit] = useState(false);
  const [busyMerge, setBusyMerge] = useState(false);
  const [busyDelete, setBusyDelete] = useState(false);

  const sourceInputRef = useRef<HTMLInputElement | null>(null);
  const translatedInputRef = useRef<HTMLInputElement | null>(null);
  const logBoxRef = useRef<HTMLDivElement | null>(null);
  const blobUrlsRef = useRef<string[]>([]);

  const trackBlobUrl = useCallback((url?: string) => {
    if (url && url.startsWith('blob:')) {
      blobUrlsRef.current.push(url);
    }
  }, []);

  const revokeAllBlobUrls = useCallback(() => {
    for (const u of blobUrlsRef.current) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // ignore
      }
    }
    blobUrlsRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      oneClickAbortRef.current?.abort();
      revokeAllBlobUrls();
    };
  }, [revokeAllBlobUrls]);

  useEffect(() => {
    fetch('api/web-google/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: PackDConfig | null) => {
        if (d && typeof d.maxUploadMb === 'number') {
          setConfig(d);
          if (d.pymupdfAvailable) {
            setEngineMode('server');
          }
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const el = logBoxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [session?.logs?.length]);

  useEffect(() => {
    const el = oneClickLogRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [oneClickLogs.length]);

  // Poll server session status while merging (manual mode with PyMuPDF)
  useEffect(() => {
    const sid = session?.sessionId;
    if (!sid || session.engine !== 'server' || session.mode !== 'merging') return;
    let active = true;
    let timer: number | undefined;

    const poll = async () => {
      try {
        const resp = await fetch(`api/web-google/${encodeURIComponent(sid)}/status`);
        const json = (await resp.json().catch(() => null)) as Omit<SessionView, 'engine'> | null;
        if (!active) return;
        if (resp.ok && json?.sessionId) {
          setSession({ ...json, engine: 'server' });
          if (json.mode === 'merging') {
            timer = window.setTimeout(poll, 1500);
          }
        } else {
          timer = window.setTimeout(poll, 2500);
        }
      } catch {
        if (active) {
          timer = window.setTimeout(poll, 2500);
        }
      }
    };

    timer = window.setTimeout(poll, 1200);
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [session?.sessionId, session?.engine, session?.mode]);

  const handleSelectSourceFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setErrorMsg(null);
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setErrorMsg('Gói D chỉ hỗ trợ tệp định dạng .PDF.');
      return;
    }
    if (workflowMode === 'manual' && engineMode === 'server' && file.size > config.maxUploadMb * 1024 * 1024) {
      setErrorMsg(`Tệp vượt quá giới hạn ${config.maxUploadMb} MB của máy chủ.`);
      return;
    }
    setSelectedFile(file);
    setOneClickResult(null);
  };

  // === ONE-CLICK MODE ===
  const handleOneClickTranslate = async () => {
    if (!selectedFile) {
      setErrorMsg('Vui lòng chọn file .PDF cần dịch trước.');
      return;
    }
    setErrorMsg(null);
    setOneClickResult(null);
    setOneClickRunning(true);
    setOneClickPct(2);
    setOneClickStage('Đang khởi tạo...');
    setOneClickLogs([]);
    revokeAllBlobUrls();

    const ctrl = new AbortController();
    oneClickAbortRef.current = ctrl;

    const pageRangeText =
      pageScope === 'sample5' ? '1-5' : pageScope === 'custom' ? customRange : undefined;

    try {
      const res = await translateOneClickInBrowser(selectedFile, {
        pageRangeText,
        exportDocx,
        signal: ctrl.signal,
        onProgress: (pct, stage) => {
          setOneClickPct(pct);
          setOneClickStage(stage);
        },
        onLog: (msg) => {
          setOneClickLogs((prev) => [...prev.slice(-79), { ts: nowTimeStr(), msg }]);
        },
      });
      trackBlobUrl(res.pdfBlobUrl);
      trackBlobUrl(res.docxBlobUrl);
      setOneClickResult(res);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMsg('Đã dừng quá trình dịch theo yêu cầu.');
        setOneClickLogs((prev) => [...prev, { ts: nowTimeStr(), msg: 'Đã dừng quá trình dịch.' }]);
      } else {
        const msg = err instanceof Error ? err.message : 'Lỗi khi dịch sách.';
        setErrorMsg(msg);
        setOneClickLogs((prev) => [...prev, { ts: nowTimeStr(), msg: `Lỗi: ${msg}` }]);
      }
    } finally {
      setOneClickRunning(false);
      oneClickAbortRef.current = null;
    }
  };

  const handleStopOneClick = () => {
    oneClickAbortRef.current?.abort();
  };

  // === MANUAL 3-STEP MODE ===
  const handleSplitPdf = async () => {
    if (!selectedFile) {
      setErrorMsg('Vui lòng chọn file .PDF cần dịch trước.');
      return;
    }
    setBusySplit(true);
    setErrorMsg(null);
    revokeAllBlobUrls();
    setBrowserParts([]);

    try {
      if (engineMode === 'server') {
        const fd = new FormData();
        fd.append('file', selectedFile);
        fd.append('maxMb', '6');
        fd.append('maxPages', '180');
        const resp = await fetch('api/web-google/split', { method: 'POST', body: fd });
        const json = await resp.json().catch(() => ({}));
        if (!resp.ok || !json?.state) {
          throw new Error(json?.error || 'Không thể cắt file PDF trên máy chủ.');
        }
        setSession({ ...(json.state as Omit<SessionView, 'engine'>), engine: 'server' });
        setTranslatedFiles([]);
      } else {
        const sid = `browser_${Date.now()}`;
        const logs: Array<{ ts: string; msg: string }> = [
          { ts: nowTimeStr(), msg: `Đang đọc "${selectedFile.name}" (${formatMB(selectedFile.size)}) trên trình duyệt...` },
        ];
        const res = await splitPdfInBrowser(selectedFile, 6, 180, (msg) => {
          logs.push({ ts: nowTimeStr(), msg });
        });
        for (const p of res.parts) trackBlobUrl(p.blobUrl);
        logs.push({
          ts: nowTimeStr(),
          msg: `Hoàn tất cắt thành ${res.parts.length} phần (${res.totalPages} trang) trong ${Math.max(1, Math.round(res.ms / 1000))} giây.`,
        });
        setBrowserParts(res.parts);
        setSession({
          sessionId: sid,
          engine: 'browser',
          sourceFileName: selectedFile.name,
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
          logs,
          expiresAt: Date.now() + 3600 * 1000,
        });
        setTranslatedFiles([]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi cắt file PDF.');
    } finally {
      setBusySplit(false);
    }
  };

  const handleDownloadAllPartsZip = async () => {
    if (!session) return;
    if (session.engine === 'server') {
      window.location.href = `api/web-google/${encodeURIComponent(session.sessionId)}/parts-zip`;
      return;
    }
    if (browserParts.length === 0) return;
    const blob = await buildPartsZipInBrowser(browserParts);
    const url = URL.createObjectURL(blob);
    trackBlobUrl(url);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${session.sourceFileName.replace(/\.pdf$/i, '')}_Parts.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleSelectTranslatedFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files ?? []);
    if (list.length === 0) return;
    setErrorMsg(null);
    setTranslatedFiles(list);
  };

  const handleMergeAndBuild = async () => {
    if (translatedFiles.length === 0) {
      setErrorMsg('Vui lòng chọn ít nhất 1 tệp PDF đã dịch từ Google Dịch.');
      return;
    }
    if (!session && engineMode === 'server') {
      setErrorMsg('Bạn cần hoàn thành Bước 1 trước.');
      return;
    }

    setBusyMerge(true);
    setErrorMsg(null);

    try {
      if (session?.engine === 'server') {
        const fd = new FormData();
        for (const f of translatedFiles) fd.append('files', f);
        fd.append('exportDocx', exportDocx ? 'true' : 'false');
        const resp = await fetch(`api/web-google/${encodeURIComponent(session.sessionId)}/merge`, {
          method: 'POST',
          body: fd,
        });
        const json = await resp.json().catch(() => ({}));
        if (!resp.ok || !json?.state) {
          throw new Error(json?.error || 'Không thể bắt đầu ghép sách.');
        }
        setSession({ ...(json.state as Omit<SessionView, 'engine'>), engine: 'server' });
      } else {
        const baseSession: SessionView = session ?? {
          sessionId: `browser_${Date.now()}`,
          engine: 'browser',
          sourceFileName: translatedFiles[0].name.replace(/_Part\d+.*$/i, '') || 'MedBook_Translated.pdf',
          totalPages: 0,
          mode: 'merging',
          exportDocx,
          parts: [],
          logs: [],
          expiresAt: Date.now() + 3600 * 1000,
        };
        setSession({
          ...baseSession,
          mode: 'merging',
          exportDocx,
          error: undefined,
          mergeResult: undefined,
          mergeProgress: { page: 0, total: translatedFiles.length, stage: 'Đang ghép các phần PDF...' },
        });

        const res = await mergeAndBuildInBrowser(translatedFiles, {
          baseName: baseSession.sourceFileName,
          exportDocx,
          onProgress: (page, total, stage) => {
            setSession((prev) =>
              prev ? { ...prev, mergeProgress: { page, total, stage } } : prev
            );
          },
          onLog: (msg) => {
            setSession((prev) =>
              prev ? { ...prev, logs: [...prev.logs.slice(-79), { ts: nowTimeStr(), msg }] } : prev
            );
          },
        });

        trackBlobUrl(res.pdfBlobUrl);
        trackBlobUrl(res.docxBlobUrl);

        setSession((prev) =>
          prev
            ? {
                ...prev,
                totalPages: res.totalPages,
                mode: 'done',
                mergeResult: {
                  watermarksRemoved: res.watermarksRemoved,
                  totalPages: res.totalPages,
                  pdfBlobUrl: res.pdfBlobUrl,
                  docxBlobUrl: res.docxBlobUrl,
                  pdfDownloadName: res.pdfDownloadName,
                  docxDownloadName: res.docxDownloadName,
                  ms: res.ms,
                },
              }
            : prev
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi ghép sách.';
      setErrorMsg(msg);
      setSession((prev) => (prev ? { ...prev, mode: 'error', error: msg } : prev));
    } finally {
      setBusyMerge(false);
    }
  };

  const handleDeleteSession = async (resetUi: boolean) => {
    if (!session) return;
    setBusyDelete(true);
    try {
      if (session.engine === 'server') {
        await fetch(`api/web-google/${encodeURIComponent(session.sessionId)}`, { method: 'DELETE' });
      }
      if (resetUi) {
        revokeAllBlobUrls();
        setSession(null);
        setBrowserParts([]);
        setSelectedFile(null);
        setTranslatedFiles([]);
        setErrorMsg(null);
        if (sourceInputRef.current) sourceInputRef.current.value = '';
        if (translatedInputRef.current) translatedInputRef.current.value = '';
      }
    } finally {
      setBusyDelete(false);
    }
  };

  const mergePct =
    session?.mergeProgress && session.mergeProgress.total > 0
      ? Math.min(100, Math.round((session.mergeProgress.page / session.mergeProgress.total) * 100))
      : 0;

  return (
    <div className="space-y-6">
      {/* Intro Banner + Mode Switcher */}
      <section className="rounded-xl border border-[#DCE8E8] dark:border-[#243534] bg-[#EEF6F7] dark:bg-[#132222] px-5 py-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1
              className="text-xl font-semibold text-[#172121] dark:text-[#EEF3F2]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              Dịch sách PDF Y khoa qua Google Dịch · Phiên bản Cải tiến (Gói D)
            </h1>
            <p className="mt-1 text-sm text-[#475569] dark:text-[#A9B9B7] leading-relaxed">
              Hỗ trợ cả <strong>Chế độ 1 chạm</strong> (tự tách, tự dịch qua Google Dịch và tự đóng gói PDF + Word) lẫn{' '}
              <strong>Chế độ Thủ công 3 bước</strong> (cắt ≤ 6 MB đưa vào Google Dịch Tài liệu rồi ghép lại).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={PACKD_DOWNLOAD_URL}
              download="MedBook-PackD-MayTinh.zip"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D5C5C] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0A4A4A] transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Tải bản Gói D chạy riêng (.ZIP)</span>
            </a>
            {workflowMode === 'manual' && config.pymupdfAvailable && (
              <div className="inline-flex rounded-lg border border-[#CBD5E1] dark:border-[#2D3E3D] bg-white dark:bg-[#161F1E] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setEngineMode('server')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium cursor-pointer transition-colors ${
                    engineMode === 'server'
                      ? 'bg-[#0D5C5C] text-white'
                      : 'text-[#475569] dark:text-[#A9B9B7] hover:text-[#0D5C5C]'
                  }`}
                >
                  <Cpu className="h-3.5 w-3.5" />
                  <span>Máy chủ PyMuPDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEngineMode('browser')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium cursor-pointer transition-colors ${
                    engineMode === 'browser'
                      ? 'bg-[#0D5C5C] text-white'
                      : 'text-[#475569] dark:text-[#A9B9B7] hover:text-[#0D5C5C]'
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" />
                  <span>Trình duyệt</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Workflow Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-[#D3E3E4] dark:border-[#223332]">
          <div className="inline-flex rounded-lg border border-[#CBD5E1] dark:border-[#2D3E3D] bg-white dark:bg-[#161F1E] p-1 text-xs">
            <button
              type="button"
              onClick={() => {
                setWorkflowMode('oneclick');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold cursor-pointer transition-colors ${
                workflowMode === 'oneclick'
                  ? 'bg-[#0D5C5C] text-white'
                  : 'text-[#475569] dark:text-[#A9B9B7] hover:text-[#0D5C5C]'
              }`}
            >
              <Zap className="h-3.5 w-3.5" />
              <span>Tự động 1 chạm (Khuyên dùng)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setWorkflowMode('manual');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold cursor-pointer transition-colors ${
                workflowMode === 'manual'
                  ? 'bg-[#0D5C5C] text-white'
                  : 'text-[#475569] dark:text-[#A9B9B7] hover:text-[#0D5C5C]'
              }`}
            >
              <Scissors className="h-3.5 w-3.5" />
              <span>Thủ công 3 bước (Google Dịch Tài liệu)</span>
            </button>
          </div>

          <span className="text-xs text-[#475569] dark:text-[#A9B9B7]">
            Bản tải riêng kèm kịch bản 1 chạm Windows / macOS / Linux · Hỗ trợ PyMuPDF không giới hạn dung lượng.
          </span>
        </div>
      </section>

      {errorMsg && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {/* Hidden shared source input */}
      <input
        ref={sourceInputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={handleSelectSourceFile}
        className="hidden"
      />

      {/* ==================== CHẾ ĐỘ 1: TỰ ĐỘNG 1 CHẠM ==================== */}
      {workflowMode === 'oneclick' && (
        <section className="rounded-xl border border-[#E5E0D8] dark:border-[#23302E] bg-white dark:bg-[#161F1E] p-5 space-y-5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0D5C5C] text-white">
                <Zap className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-base font-semibold text-[#172121] dark:text-[#EEF3F2]">
                  Dịch tự động 1 chạm — Chọn sách &amp; Nhận ngay bản PDF + Word
                </h2>
                <p className="text-xs text-[#647575] dark:text-[#8EA09E]">
                  Xử lý trực tiếp trên trình duyệt: tự tách bố cục 2 cột, dịch qua Google Dịch và dựng lại file hoàn chỉnh.
                </p>
              </div>
            </div>
          </div>

          {/* File picker & options */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={oneClickRunning}
              onClick={() => sourceInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-lg border border-dashed border-[#0D5C5C]/50 bg-[#EEF6F7] dark:bg-[#132222] px-4 py-2.5 text-sm font-medium text-[#0D5C5C] dark:text-[#5CD0D0] hover:bg-[#E1F0F2] dark:hover:bg-[#192D2D] disabled:opacity-50 cursor-pointer"
            >
              <FileUp className="h-4 w-4" />
              <span>{selectedFile ? selectedFile.name : 'Chọn file sách .PDF cần dịch'}</span>
            </button>

            {selectedFile && (
              <span className="text-xs text-[#647575] dark:text-[#8EA09E] tabular-nums">
                Dung lượng: <strong>{formatMB(selectedFile.size)}</strong>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4 rounded-lg border border-[#E5E0D8] dark:border-[#23302E] bg-[#FBF9F5] dark:bg-[#121A19] px-4 py-3 text-xs">
            <span className="font-semibold text-[#3B4A4A] dark:text-[#C5D2D0]">Phạm vi trang:</span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                name="packd-scope"
                checked={pageScope === 'all'}
                disabled={oneClickRunning}
                onChange={() => setPageScope('all')}
                className="accent-[#0D5C5C]"
              />
              <span>Toàn bộ sách</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                name="packd-scope"
                checked={pageScope === 'sample5'}
                disabled={oneClickRunning}
                onChange={() => setPageScope('sample5')}
                className="accent-[#0D5C5C]"
              />
              <span>Thử 5 trang đầu</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                name="packd-scope"
                checked={pageScope === 'custom'}
                disabled={oneClickRunning}
                onChange={() => setPageScope('custom')}
                className="accent-[#0D5C5C]"
              />
              <span>Tùy chọn:</span>
            </label>
            {pageScope === 'custom' && (
              <input
                type="text"
                value={customRange}
                disabled={oneClickRunning}
                onChange={(e) => setCustomRange(e.target.value)}
                placeholder="vd: 1-20, 25"
                className="w-32 rounded-md border border-[#CBD5E1] dark:border-[#2D3E3D] bg-white dark:bg-[#161F1E] px-2.5 py-1 text-xs"
              />
            )}

            <label className="inline-flex items-center gap-2 cursor-pointer select-none ml-auto">
              <input
                type="checkbox"
                checked={exportDocx}
                disabled={oneClickRunning}
                onChange={(e) => setExportDocx(e.target.checked)}
                className="h-4 w-4 accent-[#0D5C5C] rounded"
              />
              <span>Xuất kèm bản Word (.docx) để chỉnh sửa</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={!selectedFile || oneClickRunning}
              onClick={() => void handleOneClickTranslate()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0D5C5C] px-5 py-3 text-sm font-semibold text-white hover:bg-[#0A4A4A] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-2xs"
            >
              {oneClickRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
              <span>{oneClickRunning ? 'Đang tự động dịch & đóng gói...' : 'Dịch & Xuất sách ngay (1 chạm)'}</span>
            </button>

            {oneClickRunning && (
              <button
                type="button"
                onClick={handleStopOneClick}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 dark:border-red-900 bg-white dark:bg-[#161F1E] px-4 py-3 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 cursor-pointer"
              >
                <Square className="h-3.5 w-3.5" />
                <span>Dừng</span>
              </button>
            )}
          </div>

          {oneClickRunning && (
            <div className="rounded-lg border border-[#DCE8E8] dark:border-[#243534] bg-[#EEF6F7] dark:bg-[#132222] p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-2 font-medium text-[#172121] dark:text-[#EEF3F2]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0D5C5C]" />
                  <span>{oneClickStage}</span>
                </span>
                <span className="font-mono font-semibold text-[#0D5C5C] dark:text-[#5CD0D0] tabular-nums">
                  {oneClickPct}%
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-white dark:bg-[#0F1514]">
                <div
                  className="h-full rounded-full bg-[#0D5C5C] transition-all duration-300"
                  style={{ width: `${Math.max(4, oneClickPct)}%` }}
                />
              </div>
            </div>
          )}

          {oneClickResult && (
            <div className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 p-5 space-y-4">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-5 w-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-emerald-950 dark:text-emerald-200">
                    Sách tiếng Việt đã sẵn sàng tải về máy!
                  </div>
                  <div className="text-xs text-emerald-800 dark:text-emerald-300">
                    Đã dịch {oneClickResult.translatedPages}/{oneClickResult.totalPages} trang ({oneClickResult.translatedBlocks} đoạn) ·
                    Thời gian: {Math.max(1, Math.round(oneClickResult.ms / 1000))} giây.
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <a
                  href={oneClickResult.pdfBlobUrl}
                  download={oneClickResult.pdfDownloadName}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white shadow-2xs hover:bg-emerald-800"
                >
                  <Download className="h-4 w-4" />
                  <span>Tải sách PDF về máy ({oneClickResult.pdfDownloadName})</span>
                </a>

                {oneClickResult.docxBlobUrl && (
                  <a
                    href={oneClickResult.docxBlobUrl}
                    download={oneClickResult.docxDownloadName}
                    className="inline-flex items-center gap-2 rounded-lg border border-emerald-400 bg-white dark:bg-[#161F1E] px-4 py-2.5 text-sm font-semibold text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/40"
                  >
                    <FileText className="h-4 w-4" />
                    <span>Tải bản Word về máy ({oneClickResult.docxDownloadName || 'VN.docx'})</span>
                  </a>
                )}
              </div>
            </div>
          )}

          {oneClickLogs.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[#475569] dark:text-[#A9B9B7]">Nhật ký xử lý</div>
              <div
                ref={oneClickLogRef}
                className="max-h-40 overflow-y-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-100 space-y-1"
              >
                {oneClickLogs.map((entry, idx) => (
                  <div key={`${entry.ts}-${idx}`}>
                    <span className="text-slate-400">[{entry.ts}]</span> <span>{entry.msg}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* ==================== CHẾ ĐỘ 2: THỦ CÔNG 3 BƯỚC ==================== */}
      {workflowMode === 'manual' && (
        <>
          {/* BƯỚC 1: CHỌN VÀ CẮT FILE */}
          <section className="rounded-xl border border-[#E5E0D8] dark:border-[#23302E] bg-white dark:bg-[#161F1E] p-5 space-y-4 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0D5C5C] text-xs font-bold text-white">
                  1
                </span>
                <h2 className="text-base font-semibold text-[#172121] dark:text-[#EEF3F2]">
                  Chọn sách PDF gốc &amp; Cắt thành các phần vừa Google Dịch
                </h2>
              </div>
              {session && (
                <button
                  type="button"
                  disabled={busyDelete}
                  onClick={() => void handleDeleteSession(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D8] dark:border-[#2D3E3D] px-3 py-1.5 text-xs font-medium text-[#475569] dark:text-[#A9B9B7] hover:bg-[#F5F1E9] dark:hover:bg-[#1E2A29] cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Làm phiên mới</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => sourceInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-lg border border-dashed border-[#0D5C5C]/50 bg-[#EEF6F7] dark:bg-[#132222] px-4 py-2.5 text-sm font-medium text-[#0D5C5C] dark:text-[#5CD0D0] hover:bg-[#E1F0F2] dark:hover:bg-[#192D2D] cursor-pointer"
              >
                <FileUp className="h-4 w-4" />
                <span>{selectedFile ? selectedFile.name : 'Chọn file sách .PDF gốc'}</span>
              </button>

              {selectedFile && (
                <span className="text-xs text-[#647575] dark:text-[#8EA09E] tabular-nums">
                  Dung lượng: <strong>{formatMB(selectedFile.size)}</strong>
                </span>
              )}

              <button
                type="button"
                disabled={!selectedFile || busySplit}
                onClick={() => void handleSplitPdf()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0D5C5C] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0A4A4A] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ml-auto"
              >
                {busySplit ? <Loader2 className="h-4 w-4 animate-spin" /> : <Scissors className="h-4 w-4" />}
                <span>{busySplit ? 'Đang cắt PDF...' : 'Cắt thành các phần'}</span>
              </button>
            </div>

            {session && session.parts.length > 0 && (
              <div className="rounded-lg border border-[#E5E0D8] dark:border-[#23302E] bg-[#FBF9F5] dark:bg-[#121A19] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-medium text-[#3B4A4A] dark:text-[#C5D2D0]">
                    Đã tách <strong>{session.sourceFileName}</strong> ({session.totalPages} trang) thành{' '}
                    <strong>{session.parts.length} phần</strong>:
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDownloadAllPartsZip()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#0D5C5C]/30 bg-white dark:bg-[#161F1E] px-3 py-1.5 text-xs font-semibold text-[#0D5C5C] dark:text-[#5CD0D0] hover:bg-[#EEF6F7] dark:hover:bg-[#1B2A29] cursor-pointer"
                  >
                    <Archive className="h-3.5 w-3.5" />
                    <span>Tải tất cả (.ZIP)</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {session.parts.map((part) => {
                    const href =
                      session.engine === 'server'
                        ? `api/web-google/${encodeURIComponent(session.sessionId)}/part/${encodeURIComponent(part.fileName)}`
                        : part.blobUrl || '#';
                    return (
                      <a
                        key={part.index}
                        href={href}
                        download={part.fileName}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[#E5E0D8] dark:border-[#23302E] bg-white dark:bg-[#161F1E] px-3 py-2 text-xs hover:border-[#0D5C5C] transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[#172121] dark:text-[#EEF3F2] truncate">
                            Phần {part.index} · Tr. {part.startPage}–{part.endPage}
                          </div>
                          <div className="text-[11px] text-[#647575] dark:text-[#8EA09E] tabular-nums">
                            {part.pageCount} trang · {formatMB(part.sizeBytes)}
                          </div>
                        </div>
                        <Download className="h-4 w-4 shrink-0 text-[#0D5C5C] dark:text-[#5CD0D0]" />
                      </a>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* BƯỚC 2: DỊCH QUA GOOGLE DỊCH */}
          <section className="rounded-xl border border-[#E5E0D8] dark:border-[#23302E] bg-white dark:bg-[#161F1E] p-5 space-y-3 shadow-2xs">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0D5C5C] text-xs font-bold text-white">
                2
              </span>
              <h2 className="text-base font-semibold text-[#172121] dark:text-[#EEF3F2]">
                Dịch từng phần miễn phí qua Google Dịch Tài liệu
              </h2>
            </div>
            <p className="text-sm text-[#475569] dark:text-[#A9B9B7] leading-relaxed">
              Mở Google Dịch (tab <strong>Tài liệu / Documents</strong>) → chọn <strong>Anh → Việt</strong> → tải lên lần lượt từng file{' '}
              <code>Part01</code>, <code>Part02</code>... ở Bước 1 rồi bấm <strong>Tải bản dịch xuống</strong>.
            </p>
            <div>
              <a
                href="https://translate.google.com/?sl=en&tl=vi&op=docs"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-lg border border-[#0D5C5C] bg-[#EEF6F7] dark:bg-[#132222] px-4 py-2 text-sm font-semibold text-[#0D5C5C] dark:text-[#5CD0D0] hover:bg-[#DDF0F2] dark:hover:bg-[#192D2D]"
              >
                <ExternalLink className="h-4 w-4" />
                <span>Mở Google Dịch Tài liệu (Anh → Việt) ↗</span>
              </a>
            </div>
          </section>

          {/* BƯỚC 3: GHÉP SÁCH & XUẤT WORD */}
          <section className="rounded-xl border border-[#E5E0D8] dark:border-[#23302E] bg-white dark:bg-[#161F1E] p-5 space-y-4 shadow-2xs">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0D5C5C] text-xs font-bold text-white">
                3
              </span>
              <h2 className="text-base font-semibold text-[#172121] dark:text-[#EEF3F2]">
                Ghép các file đã dịch thành 1 sách PDF hoàn chỉnh + Word (.docx)
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={translatedInputRef}
                type="file"
                multiple
                accept=".pdf,application/pdf"
                onChange={handleSelectTranslatedFiles}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => translatedInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-lg border border-dashed border-[#0D5C5C]/50 bg-[#EEF6F7] dark:bg-[#132222] px-4 py-2.5 text-sm font-medium text-[#0D5C5C] dark:text-[#5CD0D0] hover:bg-[#E1F0F2] dark:hover:bg-[#192D2D] cursor-pointer"
              >
                <Upload className="h-4 w-4" />
                <span>
                  {translatedFiles.length > 0
                    ? `Đã chọn ${translatedFiles.length} file PDF đã dịch`
                    : 'Chọn các file PDF đã tải từ Google Dịch (chọn nhiều file)'}
                </span>
              </button>

              <label className="inline-flex items-center gap-2 text-sm text-[#3B4A4A] dark:text-[#C5D2D0] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={exportDocx}
                  onChange={(e) => setExportDocx(e.target.checked)}
                  className="h-4 w-4 accent-[#0D5C5C] rounded"
                />
                <span>Xuất kèm bản Word (.docx) để chỉnh sửa</span>
              </label>

              <button
                type="button"
                disabled={translatedFiles.length === 0 || busyMerge || session?.mode === 'merging'}
                onClick={() => void handleMergeAndBuild()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0D5C5C] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0A4A4A] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ml-auto"
              >
                {busyMerge || session?.mode === 'merging' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                <span>{session?.mode === 'merging' ? 'Đang ghép sách...' : 'Ghép sách & Xuất bản'}</span>
              </button>
            </div>

            {session?.mode === 'merging' && session.mergeProgress && (
              <div className="rounded-lg border border-[#DCE8E8] dark:border-[#243534] bg-[#EEF6F7] dark:bg-[#132222] p-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-2 font-medium text-[#172121] dark:text-[#EEF3F2]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0D5C5C]" />
                    <span>
                      {session.mergeProgress.stage}
                      {session.mergeProgress.total > 0
                        ? ` · ${session.mergeProgress.page}/${session.mergeProgress.total}`
                        : ''}
                    </span>
                  </span>
                  <span className="font-mono font-semibold text-[#0D5C5C] dark:text-[#5CD0D0] tabular-nums">
                    {mergePct}%
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-white dark:bg-[#0F1514]">
                  <div
                    className="h-full rounded-full bg-[#0D5C5C] transition-all duration-300"
                    style={{ width: `${Math.max(4, mergePct)}%` }}
                  />
                </div>
              </div>
            )}

            {session?.mode === 'error' && session.error && (
              <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs text-red-700 dark:text-red-300">
                ⚠ {session.error}
              </div>
            )}

            {session?.mode === 'done' && session.mergeResult && (
              <div className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 p-5 space-y-4">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-5 w-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-emerald-950 dark:text-emerald-200">
                      Sách tiếng Việt đã sẵn sàng tải về máy!
                    </div>
                    <div className="text-xs text-emerald-800 dark:text-emerald-300">
                      Đã xử lý {session.mergeResult.totalPages} trang
                      {typeof session.mergeResult.restyledPages === 'number'
                        ? ` · Dựng lại bằng font sách chuẩn cho ${session.mergeResult.restyledPages} trang`
                        : ` · Lọc ${session.mergeResult.watermarksRemoved} dòng watermark Google`}
                      {' · '}Thời gian: {Math.max(1, Math.round(session.mergeResult.ms / 1000))} giây.
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <a
                    href={
                      session.engine === 'server'
                        ? `api/web-google/${encodeURIComponent(session.sessionId)}/download/pdf`
                        : session.mergeResult.pdfBlobUrl || '#'
                    }
                    download={session.mergeResult.pdfDownloadName}
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white shadow-2xs hover:bg-emerald-800"
                  >
                    <Download className="h-4 w-4" />
                    <span>Tải sách PDF về máy ({session.mergeResult.pdfDownloadName})</span>
                  </a>

                  {(session.mergeResult.docxFile || session.mergeResult.docxBlobUrl) && (
                    <a
                      href={
                        session.engine === 'server'
                          ? `api/web-google/${encodeURIComponent(session.sessionId)}/download/docx`
                          : session.mergeResult.docxBlobUrl || '#'
                      }
                      download={session.mergeResult.docxDownloadName}
                      className="inline-flex items-center gap-2 rounded-lg border border-emerald-400 bg-white dark:bg-[#161F1E] px-4 py-2.5 text-sm font-semibold text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/40"
                    >
                      <FileText className="h-4 w-4" />
                      <span>
                        Tải bản Word về máy ({session.mergeResult.docxDownloadName || 'VN.docx'})
                      </span>
                    </a>
                  )}

                  <button
                    type="button"
                    disabled={busyDelete}
                    onClick={() => void handleDeleteSession(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-[#161F1E] px-3 py-2.5 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer ml-auto"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Xóa phiên tạm</span>
                  </button>
                </div>
              </div>
            )}

            {session && session.logs.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-[#475569] dark:text-[#A9B9B7]">Nhật ký xử lý</div>
                <div
                  ref={logBoxRef}
                  className="max-h-40 overflow-y-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-100 space-y-1"
                >
                  {session.logs.map((entry, idx) => (
                    <div key={`${entry.ts}-${idx}`}>
                      <span className="text-slate-400">[{entry.ts}]</span> <span>{entry.msg}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
