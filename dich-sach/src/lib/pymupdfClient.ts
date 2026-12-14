import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface PyMuPdfStatus {
  available: boolean;
  pythonPath: string;
  versionInfo: string;
}

export interface WebGoogleSplitPart {
  index: number;
  fileName: string;
  startPage: number;
  endPage: number;
  pageCount: number;
  sizeBytes: number;
  hasText?: boolean;
}

export interface PyMuPdfSplitForWebResult {
  totalPages: number;
  parts: WebGoogleSplitPart[];
  ms: number;
}

export interface PyMuPdfMergeWebResult {
  totalPages: number;
  watermarksRemoved: number;
  restyledPages?: number;
  fallbackPages?: number;
  restyleMode?: string;
  pdfBytes: number;
  docxBytes: number;
  imageCount: number;
  ms: number;
}

const WORKER_PYC_PATH = path.resolve(process.cwd(), 'scripts', 'pymupdf_worker.pyc');
const WORKER_PY_PATH = path.resolve(process.cwd(), 'scripts', 'pymupdf_worker.py');
const WORKER_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const WORKER_HARD_TIMEOUT_MS = 180 * 60 * 1000;

function resolveWorkerScriptPath(): string {
  if (fs.existsSync(WORKER_PYC_PATH)) return WORKER_PYC_PATH;
  return WORKER_PY_PATH;
}

let cachedStatusPromise: Promise<PyMuPdfStatus> | null = null;

function getPythonCandidates(): string[] {
  const candidates: string[] = [];
  const envPy = process.env.MEDBOOK_PYTHON?.trim();
  if (envPy) candidates.push(envPy);

  const dockerVenv = '/opt/venv/bin/python';
  const localVenvWin = path.resolve(process.cwd(), '.venv', 'Scripts', 'python.exe');
  const parentVenvWin = path.resolve(process.cwd(), '..', '.venv', 'Scripts', 'python.exe');
  const publicVenvWin = 'C:\\Users\\Public\\project_dich_sach\\.venv\\Scripts\\python.exe';
  const dVenvWin = 'D:\\project dịch sách\\.venv\\Scripts\\python.exe';
  const localVenvPosix = path.resolve(process.cwd(), '.venv', 'bin', 'python');
  const parentVenvPosix = path.resolve(process.cwd(), '..', '.venv', 'bin', 'python');

  for (const p of [
    dockerVenv,
    localVenvWin,
    parentVenvWin,
    publicVenvWin,
    dVenvWin,
    localVenvPosix,
    parentVenvPosix,
  ]) {
    if (fs.existsSync(p)) candidates.push(p);
  }
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const pyDir = path.join(localAppData, 'Programs', 'Python');
    try {
      if (fs.existsSync(pyDir)) {
        for (const ent of fs.readdirSync(pyDir)) {
          const exe = path.join(pyDir, ent, 'python.exe');
          if (fs.existsSync(exe)) candidates.push(exe);
        }
      }
    } catch {
      // ignore
    }
  }
  candidates.push('python3', 'python');
  return Array.from(new Set(candidates));
}

async function probePyMuPdf(): Promise<PyMuPdfStatus> {
  if (!fs.existsSync(WORKER_PYC_PATH) && !fs.existsSync(WORKER_PY_PATH)) {
    return { available: false, pythonPath: '', versionInfo: 'Thiếu worker PyMuPDF' };
  }

  for (const py of getPythonCandidates()) {
    try {
      const { stdout } = await execFileAsync(
        py,
        [
          '-c',
          "import warnings; warnings.filterwarnings('ignore'); import pymupdf, docx; print((pymupdf.__doc__ or 'PyMuPDF').splitlines()[0])",
        ],
        { timeout: 8000, windowsHide: true }
      );
      const raw = stdout.trim();
      if (raw) {
        return {
          available: true,
          pythonPath: py,
          versionInfo: raw,
        };
      }
    } catch {
      // Try next candidate
    }
  }

  return { available: false, pythonPath: '', versionInfo: 'Không tìm thấy Python có pymupdf & python-docx' };
}

export function getPyMuPdfStatus(): Promise<PyMuPdfStatus> {
  if (!cachedStatusPromise) {
    cachedStatusPromise = probePyMuPdf();
  }
  return cachedStatusPromise;
}

function runWorkerCommand<T>(
  pythonPath: string,
  args: string[],
  onProgress?: (page: number, total: number, stage?: string) => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonPath, [resolveWorkerScriptPath(), ...args], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    let lastJsonLine = '';
    let settled = false;
    let currentStage: string | undefined;

    let idleTimer: NodeJS.Timeout | null = null;
    const clearTimers = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      clearTimeout(hardTimer);
    };

    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        clearTimers();
        child.kill('SIGKILL');
        reject(new Error('PyMuPDF worker không phản hồi tiến độ mới sau 15 phút.'));
      }, WORKER_IDLE_TIMEOUT_MS);
    };

    const hardTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      clearTimers();
      child.kill('SIGKILL');
      reject(new Error('PyMuPDF worker vượt quá giới hạn tối đa (180 phút).'));
    }, WORKER_HARD_TIMEOUT_MS);

    resetIdleTimer();

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdoutBuf += chunk;
      let nl: number;
      while ((nl = stdoutBuf.indexOf('\n')) !== -1) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (!line) continue;
        if (line.startsWith('PROGRESS_STAGE ')) {
          resetIdleTimer();
          currentStage = line.slice('PROGRESS_STAGE '.length).trim() || undefined;
        } else if (line.startsWith('PROGRESS ')) {
          resetIdleTimer();
          const m = /^PROGRESS\s+(\d+)\/(\d+)/.exec(line);
          if (m && onProgress) {
            onProgress(Number(m[1]), Number(m[2]), currentStage);
          }
        } else if (line.startsWith('{')) {
          lastJsonLine = line;
        }
      }
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderrBuf += chunk;
      if (stderrBuf.length > 4000) {
        stderrBuf = stderrBuf.slice(-4000);
      }
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimers();
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimers();

      const rem = stdoutBuf.trim();
      if (rem.startsWith('{')) lastJsonLine = rem;

      if (code !== 0) {
        reject(new Error(`PyMuPDF thoát với mã ${code}: ${stderrBuf.trim() || 'Lỗi không xác định'}`));
        return;
      }
      if (!lastJsonLine) {
        reject(new Error(`PyMuPDF không trả về JSON kết quả. ${stderrBuf.trim()}`));
        return;
      }
      try {
        resolve(JSON.parse(lastJsonLine) as T);
      } catch (err) {
        reject(new Error(`Không phân tích được JSON từ PyMuPDF: ${String(err)}`));
      }
    });
  });
}

export async function splitPdfForWebGoogle(
  pdfPath: string,
  outDir: string,
  maxMb = 4.5,
  maxPages = 150
): Promise<PyMuPdfSplitForWebResult> {
  const status = await getPyMuPdfStatus();
  if (!status.available) {
    throw new Error(status.versionInfo || 'PyMuPDF không khả dụng.');
  }
  return runWorkerCommand<PyMuPdfSplitForWebResult>(status.pythonPath, [
    'split_for_web',
    '--pdf',
    pdfPath,
    '--out-dir',
    outDir,
    '--max-mb',
    String(maxMb),
    '--max-pages',
    String(maxPages),
  ]);
}

export async function mergeWebTranslatedPdfs(
  partPaths: string[],
  outPdfPath: string,
  outDocxPath?: string,
  title?: string,
  sourcePdfPath?: string,
  onProgress?: (page: number, total: number, stage?: string) => void
): Promise<PyMuPdfMergeWebResult> {
  const status = await getPyMuPdfStatus();
  if (!status.available) {
    throw new Error(status.versionInfo || 'PyMuPDF không khả dụng.');
  }

  const dir = path.dirname(outPdfPath);
  fs.mkdirSync(dir, { recursive: true });
  const partsJsonPath = path.join(
    dir,
    `.web-parts-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.json`
  );
  fs.writeFileSync(partsJsonPath, JSON.stringify(partPaths), 'utf8');

  try {
    const args = [
      'merge_web_translated',
      '--parts-json',
      partsJsonPath,
      '--out-pdf',
      outPdfPath,
    ];
    if (outDocxPath && outDocxPath.trim()) {
      args.push('--out-docx', outDocxPath.trim());
    }
    if (title && title.trim()) {
      args.push('--title', title.trim());
    }
    if (sourcePdfPath && sourcePdfPath.trim() && fs.existsSync(sourcePdfPath.trim())) {
      args.push('--source-pdf', sourcePdfPath.trim());
    }
    return await runWorkerCommand<PyMuPdfMergeWebResult>(status.pythonPath, args, onProgress);
  } finally {
    try {
      if (fs.existsSync(partsJsonPath)) fs.unlinkSync(partsJsonPath);
    } catch {
      // Ignore cleanup errors
    }
  }
}

export interface PyMuPdfExtractResult {
  ok: boolean;
  pageCount: number;
  ms: number;
}

export interface PyMuPdfRenderResult {
  ok: boolean;
  outputPages: number;
  renderedBlocks: number;
  outputBytes: number;
  ms: number;
}

export async function extractPdfLayoutWithPyMuPdf(
  pdfPath: string,
  layoutJsonPath: string,
  onProgress?: (page: number, total: number, stage?: string) => void
): Promise<PyMuPdfExtractResult> {
  const status = await getPyMuPdfStatus();
  if (!status.available) {
    throw new Error(status.versionInfo || 'PyMuPDF không khả dụng.');
  }
  return runWorkerCommand<PyMuPdfExtractResult>(
    status.pythonPath,
    ['extract', '--pdf', pdfPath, '--layout', layoutJsonPath],
    onProgress
  );
}

export async function renderTranslatedWithPyMuPdf(
  pdfPath: string,
  layoutJsonPath: string,
  translationsJsonPath: string,
  outPdfPath: string,
  outDocxPath?: string,
  title?: string,
  onProgress?: (page: number, total: number, stage?: string) => void
): Promise<PyMuPdfRenderResult> {
  const status = await getPyMuPdfStatus();
  if (!status.available) {
    throw new Error(status.versionInfo || 'PyMuPDF không khả dụng.');
  }
  const renderRes = await runWorkerCommand<PyMuPdfRenderResult>(
    status.pythonPath,
    [
      'render',
      '--pdf',
      pdfPath,
      '--layout',
      layoutJsonPath,
      '--translations',
      translationsJsonPath,
      '--out',
      outPdfPath,
    ],
    onProgress
  );

  if (outDocxPath && outDocxPath.trim()) {
    const args = [
      'export_docx',
      '--pdf',
      pdfPath,
      '--layout',
      layoutJsonPath,
      '--translations',
      translationsJsonPath,
      '--out',
      outDocxPath.trim(),
    ];
    if (title && title.trim()) {
      args.push('--title', title.trim());
    }
    await runWorkerCommand<Record<string, unknown>>(status.pythonPath, args, onProgress);
  }

  return renderRes;
}
