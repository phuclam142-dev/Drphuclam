import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  Archive,
  Award,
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
  Square,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import {
  buildPartsZipInBrowser,
  mergeTranslatedInBrowser,
  splitPdfInBrowser,
  type BrowserSplitPart,
} from '../lib/browserFallback';
import { runWebQuickTranslate, type WebQuickTranslateResult } from '../lib/webQuickTranslate';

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
  localAutoAvailable: boolean;
  isLocalDesktop: boolean;
}

const OFFLINE_ZIP_URL = '../downloads/MedBook-PackD-MayTinh.zip';

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function nowTimeStr(): string {
  return new Date().toTimeString().slice(0, 8);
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
  localAutoAvailable,
  isLocalDesktop,
}: PackDWebAppProps) {
  const [translateStyle, setTranslateStyle] = useState<'type1' | 'type2'>(
    localAutoAvailable ? 'type2' : 'type1'
  );
  const [autoSwitchedForDesktop, setAutoSwitchedForDesktop] = useState(false);

  // Tự chuyển sang Kiểu 2 khi API /config trả về localAutoAvailable = true
  useEffect(() => {
    if (localAutoAvailable && !autoSwitchedForDesktop) {
      setTranslateStyle('type2');
      setAutoSwitchedForDesktop(true);
    }
  }, [localAutoAvailable, autoSwitchedForDesktop]);

  // Chung
  const [exportDocx, setExportDocx] = useState(true);
  const [autoDownloadDone, setAutoDownloadDone] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // ==================== KIỂU 1: DỊCH NHANH TRÊN WEB ====================
  const [t1Scope, setT1Scope] = useState<'all' | 'sample5' | 'custom'>('all');
  const [t1CustomRange, setT1CustomRange] = useState('1-20');
  const [t1Running, setT1Running] = useState(false);
  const [t1Pct, setT1Pct] = useState(0);
  const [t1Stage, setT1Stage] = useState('');
  const [t1Result, setT1Result] = useState<WebQuickTranslateResult | null>(null);
  const [t1Logs, setT1Logs] = useState<Array<{ ts: string; msg: string }>>([]);
  const [t1ShowLogs, setT1ShowLogs] = useState(false);
  const [t1Drag, setT1Drag] = useState(false);
  const t1InputRef = useRef<HTMLInputElement | null>(null);
  const t1AbortRef = useRef<AbortController | null>(null);

  // ==================== KIỂU 2: CHẤT LƯỢNG CAO (AUTO DESKTOP HOẶC THỦ CÔNG WEB) ====================
  const [localAutoDrag, setLocalAutoDrag] = useState(false);
  const [localAutoBusy, setLocalAutoBusy] = useState(false);
  const [showManualOnWeb, setShowManualOnWeb] = useState(false);

  const [session, setSession] = useState<SessionView | null>(null);
  const [browserParts, setBrowserParts] = useState<BrowserSplitPart[]>([]);
  const [manualSourceFile, setManualSourceFile] = useState<File | null>(null);
  const [sessionToken, setSessionToken] = useState<string>('');
  const [downloadedParts, setDownloadedParts] = useState<number[]>([]);
  const [translatedFiles, setTranslatedFiles] = useState<File[]>([]);
  const [busySplit, setBusySplit] = useState(false);
  const [busyMerge, setBusyMerge] = useState(false);
  const [busyDelete, setBusyDelete] = useState(false);
  const [dragSourceActive, setDragSourceActive] = useState(false);
  const [dragTransActive, setDragTransActive] = useState(false);
  const [showLogs, setShowLogs] = useState(false);

  const localAutoInputRef = useRef<HTMLInputElement | null>(null);
  const sourceInputRef = useRef<HTMLInputElement | null>(null);
  const translatedInputRef = useRef<HTMLInputElement | null>(null);
  const logBoxRef = useRef<HTMLDivElement | null>(null);
  const blobUrlsRef = useRef<string[]>([]);
  const autoTriggeredDownloadSidRef = useRef<string | null>(null);

  const trackBlobUrl = useCallback((url?: string) => {
    if (url && url.startsWith('blob:')) blobUrlsRef.current.push(url);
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
      t1AbortRef.current?.abort();
      revokeAllBlobUrls();
    };
  }, [revokeAllBlobUrls]);

  const triggerHiddenDownload = useCallback((href: string, fileName?: string) => {
    const a = document.createElement('a');
    a.href = href;
    if (fileName) a.download = fileName;
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }, []);

  const authHeaders = (): HeadersInit =>
    sessionToken ? { 'X-Session-Token': sessionToken } : {};

  const withToken = useCallback(
    (url: string): string => {
      if (!sessionToken) return url;
      const sep = url.includes('?') ? '&' : '?';
      return `${url}${sep}token=${encodeURIComponent(sessionToken)}`;
    },
    [sessionToken]
  );

  // Poll trạng thái phiên server khi đang chạy Kiểu 2 tự động hoặc đang ghép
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
          setSession({ ...json, engine: 'server' });
          if (json.mode === 'merging') {
            timer = window.setTimeout(poll, 1300);
          }
        } else {
          timer = window.setTimeout(poll, 2200);
        }
      } catch {
        if (active) timer = window.setTimeout(poll, 2200);
      }
    };

    timer = window.setTimeout(poll, 1000);
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [session?.sessionId, session?.engine, session?.mode, sessionToken]);

  // Tự động kích hoạt tải file PDF khi server hoàn tất
  useEffect(() => {
    if (
      autoDownloadDone &&
      session?.mode === 'done' &&
      session.mergeResult &&
      autoTriggeredDownloadSidRef.current !== session.sessionId
    ) {
      autoTriggeredDownloadSidRef.current = session.sessionId;
      const href =
        session.engine === 'browser'
          ? session.mergeResult.pdfBlobUrl || '#'
          : withToken(`api/web-google/${encodeURIComponent(session.sessionId)}/download/pdf`);
      if (href !== '#') {
        triggerHiddenDownload(href, session.mergeResult.pdfDownloadName);
      }
    }
  }, [autoDownloadDone, session, triggerHiddenDownload, withToken]);

  useEffect(() => {
    const el = logBoxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [session?.logs?.length]);

  // ==================== HANDLERS KIỂU 1 ====================
  const startType1File = async (file: File) => {
    setErrorMsg(null);
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setErrorMsg('Công cụ chỉ hỗ trợ tệp định dạng .PDF.');
      return;
    }
    setT1Result(null);
    setT1Running(true);
    setT1Pct(2);
    setT1Stage('Đang khởi tạo...');
    setT1Logs([]);
    revokeAllBlobUrls();

    const ctrl = new AbortController();
    t1AbortRef.current = ctrl;
    const pageRangeText =
      t1Scope === 'sample5' ? '1-5' : t1Scope === 'custom' ? t1CustomRange : undefined;

    try {
      const res = await runWebQuickTranslate(file, {
        pageRangeText,
        exportDocx,
        signal: ctrl.signal,
        onProgress: (pct, stage) => {
          setT1Pct(pct);
          setT1Stage(stage);
        },
        onLog: (msg) => setT1Logs((prev) => [...prev.slice(-79), { ts: nowTimeStr(), msg }]),
      });
      trackBlobUrl(res.pdfBlobUrl);
      trackBlobUrl(res.docxBlobUrl);
      setT1Result(res);
      if (autoDownloadDone) {
        triggerHiddenDownload(res.pdfBlobUrl, res.pdfDownloadName);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMsg('Đã dừng quá trình dịch.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi dịch nhanh PDF.');
      }
    } finally {
      setT1Running(false);
      t1AbortRef.current = null;
    }
  };

  // ==================== HANDLERS KIỂU 2 (AUTO TRÊN MÁY TÍNH) ====================
  const startLocalFullAuto = async (file: File) => {
    setErrorMsg(null);
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setErrorMsg('Công cụ chỉ hỗ trợ tệp định dạng .PDF.');
      return;
    }
    setLocalAutoBusy(true);
    autoTriggeredDownloadSidRef.current = null;
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('exportDocx', exportDocx ? 'true' : 'false');
      const resp = await fetch('api/local-auto/start', { method: 'POST', body: fd });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json?.state) {
        throw new Error(json?.error || 'Không thể bắt đầu quy trình tự động.');
      }
      setSession({ ...(json.state as SessionView), engine: 'server' });
      setSessionToken(typeof json.sessionToken === 'string' ? json.sessionToken : '');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi chạy tự động.');
    } finally {
      setLocalAutoBusy(false);
    }
  };

  // ==================== HANDLERS KIỂU 2 (THỦ CÔNG TRÊN WEB) ====================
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
    setBusySplit(true);
    setManualSourceFile(file);
    revokeAllBlobUrls();
    setBrowserParts([]);
    autoTriggeredDownloadSidRef.current = null;
    try {
      if (pymupdfAvailable) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('maxMb', '4.5');
        fd.append('maxPages', '150');
        const resp = await fetch('api/web-google/split', { method: 'POST', body: fd });
        const json = await resp.json().catch(() => ({}));
        if (!resp.ok || !json?.state) {
          throw new Error(json?.error || 'Không thể cắt file PDF.');
        }
        setSession({ ...(json.state as SessionView), engine: 'server' });
        setSessionToken(typeof json.sessionToken === 'string' ? json.sessionToken : '');
      } else {
        const res = await splitPdfInBrowser(file, 4.5, 150);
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
              ts: nowTimeStr(),
              msg: `Đã cắt thành ${res.parts.length} phần (${res.totalPages} trang).`,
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
    } else if (session.parts.length === 1) {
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
    window.open('https://translate.google.com/?sl=en&tl=vi&op=docs', '_blank', 'noopener,noreferrer');
  };

  const startMergeNow = async (filesToMerge: File[]) => {
    if (!session) return;
    const ordered = sortFilesNaturally(filesToMerge);
    setTranslatedFiles(ordered);
    setBusyMerge(true);
    setErrorMsg(null);
    autoTriggeredDownloadSidRef.current = null;
    try {
      if (session.engine === 'browser') {
        setSession((prev) =>
          prev
            ? {
                ...prev,
                mode: 'merging',
                exportDocx,
                mergeProgress: { page: 0, total: ordered.length, stage: 'Đang ghép các phần PDF...' },
              }
            : prev
        );
        const res = await mergeTranslatedInBrowser(ordered, {
          baseName: session.sourceFileName,
          exportDocx,
          sourceFile: manualSourceFile,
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
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi ghép sách.');
    } finally {
      setBusyMerge(false);
    }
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
        setDownloadedParts([]);
        setTranslatedFiles([]);
        setErrorMsg(null);
      }
    } finally {
      setBusyDelete(false);
    }
  };

  const isMerging = session?.mode === 'merging';
  const isDone = session?.mode === 'done' && Boolean(session.mergeResult);
  const mergePct =
    session?.mergeProgress && session.mergeProgress.total > 0
      ? Math.min(100, Math.round((session.mergeProgress.page / session.mergeProgress.total) * 100))
      : 0;

  return (
    <div className="space-y-5">
      {/* Thanh chọn 2 Kiểu dịch */}
      <div className="rounded-xl border border-[#cde1e3] bg-white p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-tint px-2.5 py-0.5 text-[11px] font-semibold text-teal-clinical">
                <Sparkles className="h-3 w-3 text-[#4aa37e]" />
                <span>Dịch Sách PDF Miễn Phí · Không API Key</span>
              </span>
              <span className="inline-flex items-center rounded-full bg-[#eefaf4] border border-[#b8e2cc] px-2.5 py-0.5 text-[11px] font-bold text-[#1b6750]">
                Bs.Phúc Lâm chúc bạn vui vẻ.
              </span>
            </div>
            <h1 className="mt-1 text-lg sm:text-xl font-bold text-slate-900">
              Thả sách vào → Tự cắt, tự dịch Google &amp; tự ráp file PDF trả về
            </h1>
          </div>

          {!isLocalDesktop && (
            <a
              href={OFFLINE_ZIP_URL}
              download="MedBook-PackD-MayTinh.zip"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#23818b] px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#1f737c]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Tải Bản Máy Tính Tự Động (.ZIP)</span>
            </a>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => {
              setTranslateStyle('type1');
              setErrorMsg(null);
            }}
            className={`flex items-start gap-3 rounded-xl border p-3 text-left transition cursor-pointer ${
              translateStyle === 'type1'
                ? 'border-teal-clinical bg-teal-tint/60 shadow-2xs'
                : 'border-slate-200 bg-slate-50 hover:bg-white'
            }`}
          >
            <span
              className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                translateStyle === 'type1' ? 'bg-teal-clinical text-white' : 'bg-slate-200 text-slate-600'
              }`}
            >
              <Zap className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold text-slate-900">
                Kiểu 1 · Dịch nhanh ngay trên Web
              </div>
              <div className="mt-0.5 text-[11px] text-slate-600 leading-snug">
                1 chạm tự tách chữ, gửi cổng Google Dịch và tự dựng PDF + Word (chất lượng cơ bản, đọc nhanh).
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setTranslateStyle('type2');
              setErrorMsg(null);
            }}
            className={`flex items-start gap-3 rounded-xl border p-3 text-left transition cursor-pointer ${
              translateStyle === 'type2'
                ? 'border-[#4aa37e] bg-[#eefaf4] shadow-2xs'
                : 'border-slate-200 bg-slate-50 hover:bg-white'
            }`}
          >
            <span
              className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                translateStyle === 'type2' ? 'bg-[#4aa37e] text-white' : 'bg-slate-200 text-slate-600'
              }`}
            >
              <Award className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold text-slate-900">
                Kiểu 2 · Dịch chất lượng cao (Bản Máy Tính)
              </div>
              <div className="mt-0.5 text-[11px] text-slate-600 leading-snug">
                {localAutoAvailable
                  ? 'Đang bật tự động: máy tự cắt ≤ 4.5 MB (bỏ ảnh), tự mở Chrome/Edge qua Google Dịch Tài liệu, tự tải & tự gộp PDF!'
                  : 'Tải về máy tính để máy tự mở Chrome/Edge đưa lên Google Dịch Tài liệu, tự tải & tự gộp PDF chuẩn đẹp.'}
              </div>
            </div>
          </button>
        </div>

        {/* Tùy chọn chung */}
        <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 pt-2.5 text-xs text-slate-700">
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoDownloadDone}
              onChange={(e) => setAutoDownloadDone(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#23818b]"
            />
            <span>Tự động tải file PDF về máy ngay khi xong</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={exportDocx}
              onChange={(e) => setExportDocx(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#23818b]"
            />
            <span>Xuất kèm file Word (.docx)</span>
          </label>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}

      {/* ==================== KIỂU 1: DỊCH NHANH TRÊN WEB ==================== */}
      {translateStyle === 'type1' && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                Kiểu 1 · Thả sách PDF vào — Tự tách, tự dịch Google &amp; trả ngay file PDF
              </h2>
              <p className="text-xs text-slate-500">
                Xử lý hoàn toàn trên trình duyệt của bạn, giữ nguyên hình ảnh/sơ đồ gốc.
              </p>
            </div>
            {t1Running && (
              <button
                type="button"
                onClick={() => t1AbortRef.current?.abort()}
                className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
              >
                <Square className="h-3.5 w-3.5" />
                <span>Dừng</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
            <span className="font-semibold text-slate-700">Phạm vi dịch:</span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                name="t1-scope"
                checked={t1Scope === 'all'}
                disabled={t1Running}
                onChange={() => setT1Scope('all')}
                className="accent-[#23818b]"
              />
              <span>Toàn bộ sách</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                name="t1-scope"
                checked={t1Scope === 'sample5'}
                disabled={t1Running}
                onChange={() => setT1Scope('sample5')}
                className="accent-[#23818b]"
              />
              <span>Thử 5 trang đầu</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                name="t1-scope"
                checked={t1Scope === 'custom'}
                disabled={t1Running}
                onChange={() => setT1Scope('custom')}
                className="accent-[#23818b]"
              />
              <span>Tùy chọn:</span>
            </label>
            {t1Scope === 'custom' && (
              <input
                type="text"
                value={t1CustomRange}
                disabled={t1Running}
                onChange={(e) => setT1CustomRange(e.target.value)}
                placeholder="vd: 1-20, 25"
                className="w-28 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              />
            )}
          </div>

          <input
            ref={t1InputRef}
            type="file"
            accept=".pdf,application/pdf"
            onChange={(e: ChangeEvent<HTMLInputElement>) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void startType1File(f);
            }}
            className="hidden"
          />

          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              if (!t1Running) t1InputRef.current?.click();
            }}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !t1Running) {
                e.preventDefault();
                t1InputRef.current?.click();
              }
            }}
            onDragOver={(e: DragEvent<HTMLDivElement>) => {
              e.preventDefault();
              if (!t1Running) setT1Drag(true);
            }}
            onDragLeave={() => setT1Drag(false)}
            onDrop={(e: DragEvent<HTMLDivElement>) => {
              e.preventDefault();
              setT1Drag(false);
              if (t1Running) return;
              const f = e.dataTransfer.files?.[0];
              if (f) void startType1File(f);
            }}
            className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition cursor-pointer ${
              t1Drag
                ? 'border-teal-clinical bg-teal-tint'
                : 'border-slate-300 bg-slate-50 hover:border-teal-clinical hover:bg-teal-tint/40'
            } ${t1Running ? 'opacity-65 pointer-events-none' : ''}`}
          >
            {t1Running ? (
              <>
                <Loader2 className="h-8 w-8 animate-spin text-teal-clinical" />
                <div className="text-sm font-bold text-teal-clinical">
                  {t1Stage} ({t1Pct}%)
                </div>
                <div className="mt-1 h-2.5 w-full max-w-md overflow-hidden rounded-full bg-white border border-[#cde1e3]">
                  <div
                    className="h-full rounded-full bg-teal-clinical transition-all duration-300"
                    style={{ width: `${Math.max(4, t1Pct)}%` }}
                  />
                </div>
              </>
            ) : (
              <>
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-teal-tint text-teal-clinical">
                  <FileUp className="h-6 w-6" />
                </div>
                <div className="text-sm font-bold text-slate-800">
                  Chạm để chọn hoặc kéo thả sách .PDF vào đây
                </div>
                <div className="text-xs text-slate-500">
                  Thả vào là máy tự động dịch &amp; xuất file PDF ngay — không cần bấm thêm bước nào
                </div>
              </>
            )}
          </div>

          {t1Result && (
            <div className="rounded-xl border border-[#61bb95] bg-[#eefaf4] p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-5 w-5 text-[#2d8a64] shrink-0 mt-0.5" />
                <div className="text-xs">
                  <div className="text-sm font-bold text-[#154d37]">
                    Đã dịch xong {t1Result.translatedPages}/{t1Result.totalPages} trang ({t1Result.translatedBlocks} đoạn) trong{' '}
                    {(t1Result.ms / 1000).toFixed(1)}s!
                  </div>
                  <div className="text-[#1f6b4d]">
                    File PDF kết quả đã sẵn sàng (tự tải về nếu bạn bật tự động tải).
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <a
                  href={t1Result.pdfBlobUrl}
                  download={t1Result.pdfDownloadName}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#23818b] px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-[#1f737c]"
                >
                  <Download className="h-4 w-4" />
                  <span>Tải Sách PDF ({t1Result.pdfDownloadName})</span>
                </a>
                {t1Result.docxBlobUrl && (
                  <a
                    href={t1Result.docxBlobUrl}
                    download={t1Result.docxDownloadName}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#4aa37e] bg-white px-4 py-2.5 text-xs font-bold text-[#1d6b4d] hover:bg-[#dff5ea]"
                  >
                    <FileText className="h-4 w-4" />
                    <span>Tải File Word (.docx)</span>
                  </a>
                )}
              </div>
            </div>
          )}

          {t1Logs.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setT1ShowLogs((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-teal-clinical cursor-pointer"
              >
                {t1ShowLogs ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                <span>{t1ShowLogs ? 'Ẩn nhật ký' : `Xem nhật ký (${t1Logs.length} dòng)`}</span>
              </button>
              {t1ShowLogs && (
                <div className="mt-2 max-h-40 overflow-y-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-100 space-y-1">
                  {t1Logs.map((entry, idx) => (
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

      {/* ==================== KIỂU 2: CHẤT LƯỢNG CAO (GOOGLE DỊCH TÀI LIỆU) ==================== */}
      {translateStyle === 'type2' && (
        <div className="space-y-4">
          {localAutoAvailable ? (
            /* CHẠY TRÊN BẢN MÁY TÍNH: TỰ ĐỘNG 100% */
            <section className="rounded-xl border border-[#61bb95] bg-white p-5 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm sm:text-base font-bold text-slate-900">
                    Kiểu 2 · Tự động 100% qua Google Dịch Tài liệu (Bản Máy Tính)
                  </h2>
                  <p className="text-xs text-slate-600">
                    Thả file PDF vào → máy tự cắt &lt; 6 MB → tự mở Chrome/Edge đưa từng phần lên Google Dịch Tài liệu → tự tải về → tự gộp thành 1 file PDF hoàn chỉnh!
                  </p>
                </div>
                {session && session.mode !== 'merging' && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteSession(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#b7d6d9] bg-white px-3 py-1.5 text-xs font-semibold text-teal-clinical hover:bg-teal-tint cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Dịch cuốn mới</span>
                  </button>
                )}
              </div>

              <input
                ref={localAutoInputRef}
                type="file"
                accept=".pdf,application/pdf"
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void startLocalFullAuto(f);
                }}
                className="hidden"
              />

              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (!localAutoBusy && !isMerging) localAutoInputRef.current?.click();
                }}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && !localAutoBusy && !isMerging) {
                    e.preventDefault();
                    localAutoInputRef.current?.click();
                  }
                }}
                onDragOver={(e: DragEvent<HTMLDivElement>) => {
                  e.preventDefault();
                  if (!localAutoBusy && !isMerging) setLocalAutoDrag(true);
                }}
                onDragLeave={() => setLocalAutoDrag(false)}
                onDrop={(e: DragEvent<HTMLDivElement>) => {
                  e.preventDefault();
                  setLocalAutoDrag(false);
                  if (localAutoBusy || isMerging) return;
                  const f = e.dataTransfer.files?.[0];
                  if (f) void startLocalFullAuto(f);
                }}
                className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition cursor-pointer ${
                  localAutoDrag
                    ? 'border-[#4aa37e] bg-[#eefaf4]'
                    : 'border-[#77b1b7] bg-[#f7fbfb] hover:border-[#4aa37e] hover:bg-[#eefaf4]/60'
                } ${localAutoBusy || isMerging ? 'opacity-65 pointer-events-none' : ''}`}
              >
                {localAutoBusy || isMerging ? (
                  <>
                    <Loader2 className="h-8 w-8 animate-spin text-[#2d8a64]" />
                    <div className="text-sm font-bold text-[#154d37]">
                      {session?.mergeProgress?.stage || 'Đang chạy quy trình tự động...'}
                    </div>
                    <div className="mt-1 h-2.5 w-full max-w-md overflow-hidden rounded-full bg-white border border-[#61bb95]">
                      <div
                        className="h-full rounded-full bg-[#4aa37e] transition-all duration-300"
                        style={{ width: `${Math.max(4, mergePct)}%` }}
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#eefaf4] text-[#2d8a64]">
                      <Award className="h-6 w-6" />
                    </div>
                    <div className="text-sm font-bold text-slate-900">
                      Thả sách PDF vào đây — Máy tự làm hết từ A đến Z!
                    </div>
                    <div className="text-xs text-slate-500">
                      Tự mở Chrome/Edge dịch từng phần &lt; 6 MB qua Google Dịch Tài liệu rồi tự gộp lại cho bạn
                    </div>
                  </>
                )}
              </div>
            </section>
          ) : (
            /* CHẠY TRÊN WEB: HƯỚNG DẪN TẢI BẢN MÁY TÍNH + TÙY CHỌN THỦ CÔNG */
            <section className="rounded-xl border border-[#61bb95] bg-[#eefaf4] p-5 shadow-xs space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1.5 max-w-2xl">
                  <h2 className="text-base font-bold text-[#154d37]">
                    Kiểu 2 · Dịch chất lượng cao (Tự mở trình duyệt qua Google Dịch Tài liệu)
                  </h2>
                  <p className="text-xs text-[#1f6b4d] leading-relaxed">
                    Vì trình duyệt web không cho phép trang web tự điều khiển tab <strong>translate.google.com</strong>, tính năng tự cắt &lt; 6 MB → tự mở Chrome/Edge tải lên Google Dịch Tài liệu → tự tải về → tự gộp thành 1 file PDF hoàn chỉnh chỉ chạy trên <strong>Bản Máy Tính</strong>.
                  </p>
                </div>

                <a
                  href={OFFLINE_ZIP_URL}
                  download="MedBook-PackD-MayTinh.zip"
                  className="inline-flex items-center gap-2 rounded-lg bg-[#23818b] px-4 py-3 text-xs sm:text-sm font-bold text-white shadow-xs hover:bg-[#1f737c]"
                >
                  <Download className="h-4 w-4" />
                  <span>Tải Bản Máy Tính Tự Động (.ZIP)</span>
                </a>
              </div>

              <div className="rounded-lg border border-[#b9e2cf] bg-white/80 px-3.5 py-2.5 text-xs text-slate-700">
                <strong>Cách dùng bản máy tính (2 bước):</strong> Giải nén file <code>MedBook-PackD-MayTinh.zip</code> → bấm đúp{' '}
                <code>Chay-Goi-D-Windows.bat</code> (chỉ cần Node.js 20+, không cần cài thêm gì) → kéo thả sách vào là máy tự động làm hết!
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowManualOnWeb((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1f737c] hover:underline cursor-pointer"
                >
                  <Scissors className="h-3.5 w-3.5" />
                  <span>
                    {showManualOnWeb
                      ? 'Ẩn chế độ cắt < 6 MB thủ công trên web'
                      : 'Hoặc dùng chế độ cắt < 6 MB thủ công ngay trên web (cho điện thoại / iPad)'}
                  </span>
                </button>
              </div>
            </section>
          )}

          {/* CHẾ ĐỘ THỦ CÔNG 3 BƯỚC (HIỆN KHI BẤM MỞ TRÊN WEB) */}
          {!localAutoAvailable && showManualOnWeb && (
            <div className="space-y-4">
              <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-clinical text-xs font-bold text-white">
                    1
                  </span>
                  <h3 className="text-sm font-bold text-slate-900">Chọn sách PDF để cắt &lt; 6 MB</h3>
                </div>
                <input
                  ref={sourceInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  onChange={(e: ChangeEvent<HTMLInputElement>) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void splitFileNow(f);
                  }}
                  className="hidden"
                />
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (!busySplit && !isMerging) sourceInputRef.current?.click();
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragSourceActive(true);
                  }}
                  onDragLeave={() => setDragSourceActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragSourceActive(false);
                    const f = e.dataTransfer.files?.[0];
                    if (f) void splitFileNow(f);
                  }}
                  className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center cursor-pointer ${
                    dragSourceActive ? 'border-teal-clinical bg-teal-tint' : 'border-slate-300 bg-slate-50'
                  }`}
                >
                  {busySplit ? (
                    <Loader2 className="h-6 w-6 animate-spin text-teal-clinical" />
                  ) : (
                    <FileUp className="h-6 w-6 text-teal-clinical" />
                  )}
                  <div className="text-xs font-semibold text-slate-800">
                    {busySplit ? 'Đang cắt file PDF...' : 'Chạm để chọn hoặc kéo thả sách .PDF'}
                  </div>
                </div>
              </section>

              {session && (
                <section className="rounded-xl border border-[#77b1b7] bg-white p-5 shadow-xs space-y-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-clinical text-xs font-bold text-white">
                      2
                    </span>
                    <h3 className="text-sm font-bold text-slate-900">
                      1 Chạm tải file &amp; mở Google Dịch Tài liệu
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void handleOneTouchDownloadAndOpenGoogle()}
                      className="inline-flex items-center gap-2 rounded-lg bg-teal-clinical px-4 py-2.5 text-xs font-bold text-white hover:bg-teal-clinical-dark cursor-pointer"
                    >
                      {session.parts.length === 1 ? <Download className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                      <span>
                        {session.parts.length === 1
                          ? 'Tải file PDF & Mở Google Dịch'
                          : `Tải ZIP (${session.parts.length} phần) & Mở Google Dịch`}
                      </span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {session.parts.length > 1 && (
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                      {session.parts.map((pt) => (
                        <a
                          key={pt.index}
                          href={
                            session.engine === 'browser'
                              ? pt.blobUrl || '#'
                              : withToken(
                                  `api/web-google/${encodeURIComponent(session.sessionId)}/part/${encodeURIComponent(pt.fileName)}`
                                )
                          }
                          download={pt.fileName}
                          onClick={() =>
                            setDownloadedParts((prev) =>
                              prev.includes(pt.index) ? prev : [...prev, pt.index]
                            )
                          }
                          className={`flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs ${
                            downloadedParts.includes(pt.index)
                              ? 'border-[#61bb95] bg-[#eefaf4] text-[#1d6b4d]'
                              : 'border-slate-200 bg-slate-50'
                          }`}
                        >
                          <span className="truncate">
                            Phần {pt.index} (tr. {pt.startPage}–{pt.endPage})
                          </span>
                          <span className="font-mono text-[10px] text-teal-clinical">{formatMB(pt.sizeBytes)}</span>
                        </a>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {session && (
                <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-clinical text-xs font-bold text-white">
                      3
                    </span>
                    <h3 className="text-sm font-bold text-slate-900">
                      Chọn các file PDF đã dịch từ Google Dịch để tự ghép
                    </h3>
                  </div>
                  <input
                    ref={translatedInputRef}
                    type="file"
                    multiple
                    accept=".pdf,application/pdf"
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      const list = Array.from(e.target.files ?? []);
                      e.target.value = '';
                      if (list.length > 0) void startMergeNow(list);
                    }}
                    className="hidden"
                  />
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (!busyMerge && !isMerging) translatedInputRef.current?.click();
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragTransActive(true);
                    }}
                    onDragLeave={() => setDragTransActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragTransActive(false);
                      const list = Array.from(e.dataTransfer.files ?? []);
                      if (list.length > 0) void startMergeNow(list);
                    }}
                    className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center cursor-pointer ${
                      dragTransActive ? 'border-[#4aa37e] bg-[#eefaf4]' : 'border-slate-300 bg-slate-50'
                    }`}
                  >
                    <Upload className="h-6 w-6 text-[#4aa37e]" />
                    <div className="text-xs font-semibold text-slate-800">
                      {translatedFiles.length > 0
                        ? `Đã chọn ${translatedFiles.length} file — Đang xử lý`
                        : 'Chạm để chọn hoặc kéo thả các file PDF đã dịch'}
                    </div>
                  </div>
                </section>
              )}
            </div>
          )}

          {/* KHUNG KẾT QUẢ / LỖI / NHẬT KÝ CHUNG CHO KIỂU 2 */}
          {session && (session.mode === 'error' || isDone || session.logs.length > 0) && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
              {session.mode === 'error' && session.error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
                  ⚠ {session.error}
                </div>
              )}

              {isDone && session.mergeResult && (
                <div className="rounded-xl border border-[#61bb95] bg-[#eefaf4] p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="h-5 w-5 text-[#2d8a64] shrink-0 mt-0.5" />
                    <div className="space-y-0.5 text-xs">
                      <div className="text-sm font-bold text-[#154d37]">
                        Sách đã dịch xong ({session.mergeResult.totalPages} trang ·{' '}
                        {(session.mergeResult.ms / 1000).toFixed(1)}s)
                      </div>
                      <div className="text-[#1f6b4d]">
                        {typeof session.mergeResult.restyledPages === 'number' && session.mergeResult.restyledPages > 0
                          ? `Đã dựng lại bằng font sách chuẩn (chống chồng chữ) cho ${session.mergeResult.restyledPages}/${session.mergeResult.totalPages} trang.`
                          : 'Đã ghép hoàn chỉnh toàn bộ các phần đã dịch từ Google Dịch Tài liệu.'}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <a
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
                      <span>Xóa file tạm ({sessionTtlMinutes}p tự xóa)</span>
                    </button>
                  </div>
                </div>
              )}

              {session.logs.length > 0 && (
                <div>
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
      )}
    </div>
  );
}
