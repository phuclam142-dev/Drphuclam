import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import JSZip from 'jszip';
import multer from 'multer';
import {
  getPyMuPdfStatus,
  mergeWebTranslatedPdfs,
  splitPdfForWebGoogle,
  type WebGoogleSplitPart,
} from './src/lib/pymupdfClient.ts';
import {
  mergePdfsWithNodePdfLib,
  splitPdfWithNodePdfLib,
} from './src/lib/nodePdfFallback.ts';
import { autoTranslatePartsViaGoogleDocs } from './src/lib/googleDocsBrowserAuto.ts';

dotenv.config();

type PackDMode = 'idle' | 'merging' | 'done' | 'error';

interface PackDMergeProgress {
  page: number;
  total: number;
  stage: string;
}

interface PackDMergeResult {
  watermarksRemoved: number;
  restyledPages?: number;
  restyleMode?: string;
  totalPages: number;
  imageCount: number;
  pdfFile: string;
  docxFile?: string;
  pdfDownloadName: string;
  docxDownloadName?: string;
  ms: number;
}

interface WebSessionState {
  sessionId: string;
  ownerToken: string;
  sessionDir: string;
  partsDir: string;
  sourceFileName: string;
  sourcePdfPath: string;
  totalPages: number;
  mode: PackDMode;
  exportDocx: boolean;
  parts: WebGoogleSplitPart[];
  mergeProgress?: PackDMergeProgress;
  mergeResult?: PackDMergeResult;
  error?: string;
  logs: Array<{ ts: string; msg: string }>;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}

const PORT = Number(process.env.DICHSACH_PORT || process.env.PORT || 3311);
const HOST = process.env.DICHSACH_HOST || '0.0.0.0';
const MAX_UPLOAD_MB = Math.min(300, Math.max(10, Number(process.env.MAX_UPLOAD_MB) || 120));
const MAX_CONCURRENT_MERGES = Math.min(8, Math.max(1, Number(process.env.MAX_CONCURRENT_MERGES) || 2));
const SESSION_TTL_MINUTES = Math.min(1440, Math.max(10, Number(process.env.SESSION_TTL_MINUTES) || 60));
const SESSION_TTL_MS = SESSION_TTL_MINUTES * 60 * 1000;
const ALLOW_IFRAME_ORIGIN = (
  process.env.ALLOW_IFRAME_ORIGIN || 'https://bs-ngo-van-phuc-lam-blog-0crb.onrender.com'
).trim();
const BLOG_HOME_URL = (
  process.env.BLOG_HOME_URL || 'https://bs-ngo-van-phuc-lam-blog-0crb.onrender.com/'
).trim();
const BRAND_NAME = 'BS. Ngô Văn Phúc Lâm';

const OWNER_COOKIE_NAME = 'medbook_owned_sessions';
const OWNER_COOKIE_TTL_SEC = 7 * 24 * 60 * 60;

const SESSIONS_ROOT = path.resolve(process.cwd(), 'sessions');
const UPLOADS_TMP_ROOT = path.join(SESSIONS_ROOT, '_tmp_uploads');
fs.mkdirSync(UPLOADS_TMP_ROOT, { recursive: true });

const SESSION_SECRET =
  (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');

function nowTimeStr(): string {
  return new Date().toTimeString().slice(0, 8);
}

function isHttpsRequest(req: Request): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return req.secure || xfProto === 'https';
}

function getClientIp(req: Request): string {
  const xf = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  return xf || req.ip || req.socket.remoteAddress || 'unknown';
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function signPayload(payloadB64: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
}

function safeEqualStrings(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function createSignedCookieValue(obj: unknown): string {
  const payloadB64 = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${payloadB64}.${signPayload(payloadB64)}`;
}

function verifySignedCookieValue<T>(raw: string | undefined): T | null {
  if (!raw) return null;
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;
  const payloadB64 = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = signPayload(payloadB64);
  if (!safeEqualStrings(sig, expected)) return null;
  try {
    return JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

function serializeCookie(
  name: string,
  value: string,
  opts: { maxAgeSec: number; httpOnly: boolean; secure: boolean; sameSite: 'Lax' | 'Strict' | 'None' }
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(opts.maxAgeSec))}`,
    `SameSite=${opts.sameSite}`,
  ];
  if (opts.httpOnly) parts.push('HttpOnly');
  if (opts.secure) parts.push('Secure');
  return parts.join('; ');
}

function appendSetCookie(res: Response, cookieStr: string): void {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) {
    res.setHeader('Set-Cookie', cookieStr);
  } else if (Array.isArray(prev)) {
    res.setHeader('Set-Cookie', [...prev.map(String), cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [String(prev), cookieStr]);
  }
}

function readOwnedSessionsMap(req: Request): Record<string, string> {
  const cookies = parseCookies(req);
  const parsed = verifySignedCookieValue<{ m?: Record<string, string> }>(cookies[OWNER_COOKIE_NAME]);
  if (!parsed || !parsed.m || typeof parsed.m !== 'object') return {};
  return parsed.m;
}

function grantSessionOwnershipCookie(
  req: Request,
  res: Response,
  sessionId: string,
  ownerToken: string
): void {
  const current = readOwnedSessionsMap(req);
  const keys = Object.keys(current).filter((k) => k !== sessionId);
  const trimmed: Record<string, string> = {};
  for (const k of keys.slice(-9)) {
    trimmed[k] = current[k];
  }
  trimmed[sessionId] = ownerToken;
  const signed = createSignedCookieValue({ m: trimmed });
  const httpsReq = isHttpsRequest(req);
  const useCrossSiteCookie = Boolean(ALLOW_IFRAME_ORIGIN && httpsReq);
  appendSetCookie(
    res,
    serializeCookie(OWNER_COOKIE_NAME, signed, {
      maxAgeSec: OWNER_COOKIE_TTL_SEC,
      httpOnly: true,
      sameSite: useCrossSiteCookie ? 'None' : 'Lax',
      secure: httpsReq,
    })
  );
}

class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  check(key: string, maxHits: number, windowMs: number): { ok: true } | { ok: false; retryAfterSec: number } {
    const now = Date.now();
    const cutoff = now - windowMs;
    const prev = (this.hits.get(key) || []).filter((ts) => ts > cutoff);
    if (prev.length >= maxHits) {
      const oldest = prev[0] || now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.hits.set(key, prev);
      return { ok: false, retryAfterSec };
    }
    prev.push(now);
    this.hits.set(key, prev);
    return { ok: true };
  }

  prune(maxWindowMs: number): void {
    const cutoff = Date.now() - maxWindowMs;
    for (const [k, arr] of this.hits.entries()) {
      const kept = arr.filter((ts) => ts > cutoff);
      if (kept.length === 0) {
        this.hits.delete(k);
      } else {
        this.hits.set(k, kept);
      }
    }
  }
}

const rateLimiter = new RateLimiter();
const sessionsCache = new Map<string, WebSessionState>();
let activeMergesCount = 0;

function isValidUuid(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

function isSafeSingleSegment(val: string): boolean {
  return Boolean(val) && !val.includes('..') && !val.includes('/') && !val.includes('\\');
}

function isLocalHostRequest(req: Request): boolean {
  if (req.headers['x-forwarded-for']) return false;
  const host = String(req.hostname || req.headers.host || '').toLowerCase();
  const ip = String(req.ip || req.socket.remoteAddress || '').toLowerCase();
  const isLoopbackHost = host === 'localhost' || host.startsWith('localhost:') || host === '127.0.0.1' || host.startsWith('127.0.0.1:');
  const isLoopbackIp = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  return isLoopbackHost && isLoopbackIp;
}

function isBlockedSourceOrConfigPath(reqPath: string): boolean {
  const lower = reqPath.toLowerCase();
  if (
    lower.startsWith('/src/') ||
    lower.startsWith('/scripts/') ||
    lower.startsWith('/sessions/') ||
    lower.startsWith('/dist-server/') ||
    lower.startsWith('/node_modules/')
  ) {
    return true;
  }
  const exactBlocked = new Set([
    '/.env',
    '/.env.example',
    '/package.json',
    '/package-lock.json',
    '/tsconfig.json',
    '/vite.config.ts',
    '/server.ts',
    '/dockerfile',
    '/docker-compose.yml',
    '/render.yaml',
    '/requirements.txt',
    '/readme_deploy.md',
  ]);
  if (exactBlocked.has(lower)) return true;
  return /\.(?:ts|tsx|py|pyc|map|env|yml|yaml|lock)$/i.test(lower);
}

function hasValidPdfHeader(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(5);
      const read = fs.readSync(fd, buf, 0, 5, 0);
      return read === 5 && buf.toString('ascii') === '%PDF-';
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function sanitizeOutputBaseName(sourceFileName: string): string {
  const base = path
    .basename(sourceFileName, path.extname(sourceFileName))
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .trim();
  return base || 'MedBook_Translated';
}

function buildContentDisposition(fileName: string): string {
  const asciiFallback =
    fileName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7E]+/g, '_')
      .replace(/["\\]/g, '_') || 'download';
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function persistSession(st: WebSessionState): void {
  try {
    const file = path.join(st.sessionDir, 'session-state.json');
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(st, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch {
    // Non-fatal persistence error
  }
}

function appendLog(st: WebSessionState, msg: string): void {
  st.logs.push({ ts: nowTimeStr(), msg });
  if (st.logs.length > 80) st.logs = st.logs.slice(-80);
  st.updatedAt = Date.now();
}

function loadSession(sessionId: string): WebSessionState | null {
  const cached = sessionsCache.get(sessionId);
  if (cached) return cached;

  const statePath = path.join(SESSIONS_ROOT, sessionId, 'session-state.json');
  if (!fs.existsSync(statePath)) return null;
  try {
    const loaded = JSON.parse(fs.readFileSync(statePath, 'utf8')) as WebSessionState;
    if (loaded.mode === 'merging') {
      loaded.mode = 'error';
      loaded.error = 'Tiến trình ghép trước đó bị ngắt do server khởi động lại. Bạn có thể bấm ghép lại.';
    }
    sessionsCache.set(sessionId, loaded);
    return loaded;
  } catch {
    return null;
  }
}

function toPublicView(st: WebSessionState) {
  return {
    sessionId: st.sessionId,
    sourceFileName: st.sourceFileName,
    totalPages: st.totalPages,
    mode: st.mode,
    exportDocx: st.exportDocx,
    parts: st.parts,
    mergeProgress: st.mergeProgress,
    mergeResult: st.mergeResult,
    error: st.error,
    logs: st.logs,
    updatedAt: st.updatedAt,
    expiresAt: st.expiresAt,
  };
}

function cleanupExpiredSessions(): number {
  let removed = 0;
  const now = Date.now();
  if (!fs.existsSync(SESSIONS_ROOT)) return 0;

  try {
    for (const ent of fs.readdirSync(SESSIONS_ROOT, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name === '_tmp_uploads') continue;
      const sid = ent.name;
      const dir = path.join(SESSIONS_ROOT, sid);
      const st = loadSession(sid);
      if (st) {
        if (st.mode === 'merging') continue;
        if (now > st.expiresAt) {
          sessionsCache.delete(sid);
          try {
            fs.rmSync(dir, { recursive: true, force: true });
            removed += 1;
          } catch {
            // Ignore cleanup failure
          }
        }
      } else {
        try {
          const stat = fs.statSync(dir);
          if (now - stat.mtimeMs > SESSION_TTL_MS) {
            fs.rmSync(dir, { recursive: true, force: true });
            removed += 1;
          }
        } catch {
          // Ignore
        }
      }
    }
  } catch {
    // Ignore scan failure
  }
  return removed;
}

function sortPartFilesSmart(files: Express.Multer.File[]): Express.Multer.File[] {
  const extractPartOrder = (name: string): number => {
    const m1 = /part[_\-\s]*(\d+)/i.exec(name);
    if (m1) return Number(m1[1]);
    const m2 = /p(\d+)[_\-]/i.exec(name);
    if (m2) return Number(m2[1]);
    const m3 = /(\d+)/.exec(name);
    return m3 ? Number(m3[1]) : Number.MAX_SAFE_INTEGER;
  };
  return [...files].sort((a, b) => {
    const oa = extractPartOrder(a.originalname);
    const ob = extractPartOrder(b.originalname);
    if (oa !== ob) return oa - ob;
    return a.originalname.localeCompare(b.originalname);
  });
}

async function runMergeInBackground(
  st: WebSessionState,
  partPaths: string[],
  exportDocx: boolean
): Promise<void> {
  activeMergesCount += 1;
  st.mode = 'merging';
  st.exportDocx = exportDocx;
  st.error = undefined;
  st.mergeResult = undefined;
  st.mergeProgress = {
    page: 0,
    total: st.totalPages,
    stage: 'Bước 1/4 · Phân tích bố cục sách gốc',
  };
  appendLog(
    st,
    `🧹 Bắt đầu gỡ watermark Google & dựng lại font sách (${partPaths.length} phần${exportDocx ? ' + xuất Word' : ''})...`
  );
  persistSession(st);

  const stageLabels: Record<string, string> = {
    extract: 'Bước 1/4 · Phân tích bố cục sách gốc',
    map: 'Bước 2/4 · Ghép câu dịch vào bố cục',
    render: 'Bước 3/4 · Dựng PDF bằng font sách',
    docx: 'Bước 4/4 · Xuất file Word (.docx)',
  };
  let lastStageKey: string | undefined;

  try {
    const mergedDir = path.join(st.sessionDir, 'merged');
    fs.mkdirSync(mergedDir, { recursive: true });
    const baseName = sanitizeOutputBaseName(st.sourceFileName);
    const outPdfPath = path.join(mergedDir, 'merged_vi.pdf');
    const outDocxPath = exportDocx ? path.join(mergedDir, 'merged_vi.docx') : undefined;
    const py = await getPyMuPdfStatus();

    const progressCb = (page: number, total: number, stage?: string) => {
      const label = (stage && stageLabels[stage]) || stage || 'Đang dựng PDF tiếng Việt';
      const stageChanged = stage !== lastStageKey;
      lastStageKey = stage;
      st.mergeProgress = { page, total, stage: label };
      st.updatedAt = Date.now();
      if (stageChanged || page === total || page % 25 === 0) {
        persistSession(st);
      }
    };

    const stats = py.available
      ? await mergeWebTranslatedPdfs(partPaths, outPdfPath, outDocxPath, baseName, st.sourcePdfPath, progressCb)
      : await mergePdfsWithNodePdfLib(partPaths, outPdfPath, baseName, st.sourcePdfPath, progressCb);

    const hasDocx = Boolean(exportDocx && outDocxPath && fs.existsSync(outDocxPath));
    st.mode = 'done';
    st.expiresAt = Date.now() + SESSION_TTL_MS;
    st.mergeProgress = {
      page: stats.totalPages,
      total: stats.totalPages,
      stage: 'Hoàn tất',
    };
    st.mergeResult = {
      watermarksRemoved: stats.watermarksRemoved,
      restyledPages: stats.restyledPages,
      restyleMode: stats.restyleMode,
      totalPages: stats.totalPages,
      imageCount: stats.imageCount,
      pdfFile: 'merged_vi.pdf',
      ...(hasDocx ? { docxFile: 'merged_vi.docx' } : {}),
      pdfDownloadName: `${baseName} VN.pdf`,
      ...(hasDocx ? { docxDownloadName: `${baseName} VN.docx` } : {}),
      ms: stats.ms,
    };
    appendLog(
      st,
      stats.restyleMode === 'book_fonts' && stats.restyledPages
        ? `✅ Hoàn tất ${stats.totalPages} trang · Dựng lại bằng font sách chuẩn cho ${stats.restyledPages} trang (${Math.round(stats.ms / 1000)}s).`
        : `✅ Hoàn tất ghép ${stats.totalPages} trang · Đã gỡ ${stats.watermarksRemoved} watermark (${Math.round(stats.ms / 1000)}s).`
    );
    persistSession(st);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi khi ghép file.';
    st.mode = 'error';
    st.mergeProgress = undefined;
    st.error = msg;
    st.expiresAt = Date.now() + SESSION_TTL_MS;
    appendLog(st, `⚠ Lỗi ghép file: ${msg}`);
    persistSession(st);
  } finally {
    activeMergesCount = Math.max(0, activeMergesCount - 1);
  }
}

async function runLocalFullAutoPipeline(
  st: WebSessionState,
  exportDocx: boolean
): Promise<void> {
  if (activeMergesCount >= MAX_CONCURRENT_MERGES) {
    st.mode = 'error';
    st.error = 'Đang có tiến trình khác xử lý, vui lòng đợi xong rồi thử lại.';
    persistSession(st);
    return;
  }

  activeMergesCount += 1;
  st.mode = 'merging';
  st.exportDocx = exportDocx;
  st.error = undefined;
  st.mergeResult = undefined;
  st.mergeProgress = { page: 0, total: 100, stage: 'Bước 1/3 · Đang cắt nhỏ sách PDF (bỏ ảnh, ≤ 4.5 MB)...' };
  appendLog(st, `Bắt đầu quy trình tự động 100% cho "${st.sourceFileName}"...`);
  persistSession(st);

  try {
    const py = await getPyMuPdfStatus();
    const splitRes = py.available
      ? await splitPdfForWebGoogle(st.sourcePdfPath, st.partsDir, 4.5, 150)
      : await splitPdfWithNodePdfLib(st.sourcePdfPath, st.partsDir, 4.5, 150);

    st.totalPages = splitRes.totalPages;
    st.parts = splitRes.parts;
    appendLog(st, `✂ Đã tự cắt ${splitRes.totalPages} trang thành ${splitRes.parts.length} phần ≤ 4.5 MB (không chứa ảnh).`);
    persistSession(st);

    const partPaths = splitRes.parts.map((p) => path.join(st.partsDir, p.fileName));
    const translatedDir = path.join(st.sessionDir, 'translated');

    st.mergeProgress = {
      page: 10,
      total: 100,
      stage: `Bước 2/3 · Đang mở trình duyệt dịch 1/${partPaths.length} phần qua Google Dịch Tài liệu...`,
    };
    persistSession(st);

    const translatedPaths = await autoTranslatePartsViaGoogleDocs(
      partPaths,
      translatedDir,
      (partIdx, totalParts, msg) => {
        const pct = 10 + Math.round(((partIdx - 0.3) / Math.max(1, totalParts)) * 65);
        st.mergeProgress = { page: pct, total: 100, stage: `Bước 2/3 · ${msg}` };
        appendLog(st, msg);
        persistSession(st);
      }
    );

    const mergedDir = path.join(st.sessionDir, 'merged');
    fs.mkdirSync(mergedDir, { recursive: true });
    const baseName = sanitizeOutputBaseName(st.sourceFileName);
    const outPdfPath = path.join(mergedDir, 'merged_vi.pdf');
    const outDocxPath = exportDocx && py.available ? path.join(mergedDir, 'merged_vi.docx') : undefined;

    st.mergeProgress = { page: 80, total: 100, stage: 'Bước 3/3 · Đang tự gộp thành 1 file PDF hoàn chỉnh...' };
    appendLog(st, `Đang gộp ${translatedPaths.length} phần đã dịch thành sách hoàn chỉnh...`);
    persistSession(st);

    const stats = py.available
      ? await mergeWebTranslatedPdfs(translatedPaths, outPdfPath, outDocxPath, baseName, st.sourcePdfPath, (p, t, s) => {
          const pct = 80 + Math.round((p / Math.max(1, t)) * 19);
          st.mergeProgress = { page: pct, total: 100, stage: `Bước 3/3 · ${s || 'Đang dựng PDF'}` };
        })
      : await mergePdfsWithNodePdfLib(translatedPaths, outPdfPath, baseName, st.sourcePdfPath, (p, t, s) => {
          const pct = 80 + Math.round((p / Math.max(1, t)) * 19);
          st.mergeProgress = { page: pct, total: 100, stage: `Bước 3/3 · ${s || 'Đang dựng PDF'}` };
        });

    const hasDocx = Boolean(outDocxPath && fs.existsSync(outDocxPath));
    st.mode = 'done';
    st.expiresAt = Date.now() + SESSION_TTL_MS;
    st.mergeProgress = { page: 100, total: 100, stage: 'Hoàn tất' };
    st.mergeResult = {
      watermarksRemoved: stats.watermarksRemoved,
      restyledPages: stats.restyledPages,
      restyleMode: stats.restyleMode,
      totalPages: stats.totalPages,
      imageCount: stats.imageCount,
      pdfFile: 'merged_vi.pdf',
      ...(hasDocx ? { docxFile: 'merged_vi.docx' } : {}),
      pdfDownloadName: `${baseName} VN.pdf`,
      ...(hasDocx ? { docxDownloadName: `${baseName} VN.docx` } : {}),
      ms: stats.ms,
    };
    appendLog(st, `✅ Hoàn tất toàn bộ ${stats.totalPages} trang! Đã sẵn sàng tải file PDF về máy.`);
    persistSession(st);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi trong quy trình tự động.';
    st.mode = 'error';
    st.mergeProgress = undefined;
    st.error = msg;
    st.expiresAt = Date.now() + SESSION_TTL_MS;
    appendLog(st, `⚠ Lỗi: ${msg}`);
    persistSession(st);
  } finally {
    activeMergesCount = Math.max(0, activeMergesCount - 1);
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' || fs.existsSync(path.join(distDir, 'index.html'));

  // Security headers & direct source-path blocker (in production, block any request to source/config paths)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (ALLOW_IFRAME_ORIGIN) {
      res.setHeader(
        'Content-Security-Policy',
        `frame-ancestors 'self' ${ALLOW_IFRAME_ORIGIN}`
      );
    } else {
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
    }

    if (isProd && isBlockedSourceOrConfigPath(req.path)) {
      res.status(404).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  const upload = multer({
    dest: UPLOADS_TMP_ROOT,
    limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 },
  });

  cleanupExpiredSessions();
  setInterval(() => {
    cleanupExpiredSessions();
    rateLimiter.prune(15 * 60 * 1000);
  }, 5 * 60 * 1000).unref();

  // General API rate limit
  app.use('/api', (req, res, next) => {
    if (req.path === '/health' || req.path === '/config') {
      next();
      return;
    }
    const ip = getClientIp(req);
    const lim = rateLimiter.check(`api:${ip}`, 180, 60 * 1000);
    if (!lim.ok) {
      res.status(429).json({
        error: `Bạn thao tác quá nhanh. Vui lòng thử lại sau ${lim.retryAfterSec} giây.`,
      });
      return;
    }
    next();
  });

  // Public healthcheck & config (no password gate)
  app.get('/api/health', async (_req, res) => {
    const py = await getPyMuPdfStatus();
    res.json({
      ok: py.available,
      pythonAvailable: py.available,
      versionInfo: py.versionInfo,
      ocrEnabled: false,
      readOnlyProtected: true,
      maxUploadMb: MAX_UPLOAD_MB,
      sessionTtlMinutes: SESSION_TTL_MINUTES,
      brand: BRAND_NAME,
      blogHomeUrl: BLOG_HOME_URL,
    });
  });

  app.get('/api/config', async (req, res) => {
    const py = await getPyMuPdfStatus();
    res.json({
      maxUploadMb: MAX_UPLOAD_MB,
      sessionTtlMinutes: SESSION_TTL_MINUTES,
      brand: BRAND_NAME,
      blogHomeUrl: BLOG_HOME_URL,
      pymupdfAvailable: py.available,
      localAutoAvailable: isLocalHostRequest(req),
    });
  });

  // Kiểu 2 (Chỉ chạy trên máy tính cục bộ): Tự cắt < 6MB -> Tự mở trình duyệt Google Dịch Tài liệu -> Tự tải về -> Tự gộp PDF
  app.post('/api/local-auto/start', upload.single('file'), async (req, res) => {
    const tempUploadPath = req.file?.path;
    try {
      if (!isLocalHostRequest(req)) {
        res.status(403).json({
          error: 'Chế độ tự mở trình duyệt Google Dịch chỉ chạy trên Bản Máy Tính (localhost). Hãy tải bản offline về máy để sử dụng.',
        });
        return;
      }
      if (!tempUploadPath || !fs.existsSync(tempUploadPath)) {
        res.status(400).json({ error: 'Vui lòng chọn tệp PDF.' });
        return;
      }
      const sourceFileName = req.file?.originalname || 'book.pdf';
      if (!sourceFileName.toLowerCase().endsWith('.pdf') || !hasValidPdfHeader(tempUploadPath)) {
        res.status(400).json({ error: 'Chỉ hỗ trợ tệp định dạng .PDF hợp lệ.' });
        return;
      }

      const sessionId = crypto.randomUUID();
      const ownerToken = crypto.randomBytes(24).toString('hex');
      const sessionDir = path.join(SESSIONS_ROOT, sessionId);
      const partsDir = path.join(sessionDir, 'parts');
      fs.mkdirSync(partsDir, { recursive: true });

      const sourcePath = path.join(sessionDir, 'source.pdf');
      try {
        fs.renameSync(tempUploadPath, sourcePath);
      } catch {
        fs.copyFileSync(tempUploadPath, sourcePath);
        fs.unlinkSync(tempUploadPath);
      }

      const now = Date.now();
      const exportDocx = String(req.body?.exportDocx ?? 'true') !== 'false';
      const st: WebSessionState = {
        sessionId,
        ownerToken,
        sessionDir,
        partsDir,
        sourceFileName,
        sourcePdfPath: sourcePath,
        totalPages: 0,
        mode: 'merging',
        exportDocx,
        parts: [],
        mergeProgress: { page: 2, total: 100, stage: 'Đang chuẩn bị tự động...' },
        logs: [],
        createdAt: now,
        updatedAt: now,
        expiresAt: now + SESSION_TTL_MS,
      };
      sessionsCache.set(sessionId, st);
      persistSession(st);

      grantSessionOwnershipCookie(req, res, sessionId, ownerToken);
      void runLocalFullAutoPipeline(st, exportDocx);
      res.json({ ok: true, sessionToken: ownerToken, state: toPublicView(st) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Không thể bắt đầu quy trình tự động.' });
    } finally {
      if (tempUploadPath && fs.existsSync(tempUploadPath)) {
        try { fs.unlinkSync(tempUploadPath); } catch {}
      }
    }
  });

  // Ownership guard for per-session routes (supports HttpOnly cookie OR iframe header/query token)
  const requireSessionOwner = (req: Request, res: Response, next: NextFunction) => {
    const { sessionId } = req.params;
    if (!isValidUuid(sessionId)) {
      res.status(400).json({ error: 'Mã phiên không hợp lệ.' });
      return;
    }
    const st = loadSession(sessionId);
    if (!st) {
      res.status(404).json({ error: 'Phiên này không tồn tại hoặc đã tự động xóa do hết hạn.' });
      return;
    }
    const owned = readOwnedSessionsMap(req);
    const cookieToken = owned[sessionId];
    const headerRaw = req.headers['x-session-token'];
    const headerToken = Array.isArray(headerRaw) ? headerRaw[0] : headerRaw;
    const queryToken = typeof req.query.token === 'string' ? req.query.token : undefined;
    const supplied = cookieToken || headerToken || queryToken || '';
    if (!supplied || !safeEqualStrings(supplied.trim(), st.ownerToken)) {
      res.status(403).json({ error: 'Bạn không có quyền truy cập phiên của người dùng khác.' });
      return;
    }
    next();
  };

  // Step 1: Split PDF <= 6 MB (open for all visitors, isolated per browser cookie)
  app.post('/api/web-google/split', upload.single('file'), async (req, res) => {
    const tempUploadPath = req.file?.path;
    try {
      const ip = getClientIp(req);
      const lim = rateLimiter.check(`heavy:${ip}`, 15, 15 * 60 * 1000);
      if (!lim.ok) {
        res.status(429).json({
          error: `Quá giới hạn số lần cắt/ghép liên tiếp. Vui lòng thử lại sau ${lim.retryAfterSec} giây.`,
        });
        return;
      }

      if (!tempUploadPath || !fs.existsSync(tempUploadPath)) {
        res.status(400).json({ error: 'Vui lòng chọn tệp PDF để tải lên.' });
        return;
      }

      const sourceFileName = req.file?.originalname || 'book.pdf';
      if (!sourceFileName.toLowerCase().endsWith('.pdf') || !hasValidPdfHeader(tempUploadPath)) {
        res.status(400).json({ error: 'Chỉ hỗ trợ tệp định dạng .PDF hợp lệ.' });
        return;
      }

      const sessionId = crypto.randomUUID();
      const ownerToken = crypto.randomBytes(24).toString('hex');
      const sessionDir = path.join(SESSIONS_ROOT, sessionId);
      const partsDir = path.join(sessionDir, 'parts');
      fs.mkdirSync(partsDir, { recursive: true });

      const sourcePath = path.join(sessionDir, 'source.pdf');
      try {
        fs.renameSync(tempUploadPath, sourcePath);
      } catch {
        fs.copyFileSync(tempUploadPath, sourcePath);
        fs.unlinkSync(tempUploadPath);
      }

      const maxMb = Math.min(9, Math.max(2, Number(req.body?.maxMb) || 4.5));
      const maxPages = Math.min(250, Math.max(10, Number(req.body?.maxPages) || 150));
      const py = await getPyMuPdfStatus();
      const splitRes = py.available
        ? await splitPdfForWebGoogle(sourcePath, partsDir, maxMb, maxPages)
        : await splitPdfWithNodePdfLib(sourcePath, partsDir, maxMb, maxPages);

      const now = Date.now();
      const st: WebSessionState = {
        sessionId,
        ownerToken,
        sessionDir,
        partsDir,
        sourceFileName,
        sourcePdfPath: sourcePath,
        totalPages: splitRes.totalPages,
        mode: 'idle',
        exportDocx: true,
        parts: splitRes.parts,
        logs: [
          {
            ts: nowTimeStr(),
            msg: `✂ Đã cắt "${sourceFileName}" (${splitRes.totalPages} trang) thành ${splitRes.parts.length} phần ≤ ${maxMb} MB.`,
          },
        ],
        createdAt: now,
        updatedAt: now,
        expiresAt: now + SESSION_TTL_MS,
      };
      sessionsCache.set(sessionId, st);
      persistSession(st);

      grantSessionOwnershipCookie(req, res, sessionId, ownerToken);
      res.json({ ok: true, sessionToken: ownerToken, state: toPublicView(st) });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể cắt tệp PDF.';
      res.status(500).json({ error: msg });
    } finally {
      if (tempUploadPath && fs.existsSync(tempUploadPath)) {
        try {
          fs.unlinkSync(tempUploadPath);
        } catch {
          // Ignore cleanup
        }
      }
    }
  });

  // Download 1 split part
  app.get('/api/web-google/:sessionId/part/:fileName', requireSessionOwner, (req, res) => {
    const { sessionId, fileName } = req.params;
    if (!isSafeSingleSegment(fileName) || !fileName.toLowerCase().endsWith('.pdf')) {
      res.status(400).json({ error: 'Tên tệp phần không hợp lệ.' });
      return;
    }
    const st = loadSession(sessionId);
    const target = path.join(SESSIONS_ROOT, sessionId, 'parts', fileName);
    if (!st || !fs.existsSync(target)) {
      res.status(404).json({ error: 'Không tìm thấy tệp phần này.' });
      return;
    }
    res.setHeader('Content-Disposition', buildContentDisposition(fileName));
    res.setHeader('Content-Type', 'application/pdf');
    res.sendFile(target);
  });

  // Download all split parts as ZIP
  app.get('/api/web-google/:sessionId/parts-zip', requireSessionOwner, async (req, res) => {
    const { sessionId } = req.params;
    const st = loadSession(sessionId);
    if (!st || !fs.existsSync(st.partsDir)) {
      res.status(404).json({ error: 'Không tìm thấy thư mục các phần đã cắt.' });
      return;
    }
    try {
      const zip = new JSZip();
      for (const p of st.parts) {
        const full = path.join(st.partsDir, p.fileName);
        if (fs.existsSync(full)) {
          zip.file(p.fileName, fs.readFileSync(full));
        }
      }
      const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
      const zipName = `${sanitizeOutputBaseName(st.sourceFileName)}_parts.zip`;
      res.setHeader('Content-Disposition', buildContentDisposition(zipName));
      res.setHeader('Content-Type', 'application/zip');
      res.send(zipBuf);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể nén ZIP các phần.';
      res.status(500).json({ error: msg });
    }
  });

  // Step 3: Upload translated parts & merge in background
  app.post(
    '/api/web-google/:sessionId/merge',
    requireSessionOwner,
    upload.array('files', 40),
    (req, res) => {
      const { sessionId } = req.params;
      const uploadedFiles = (req.files as Express.Multer.File[] | undefined) ?? [];
      const cleanupUploaded = () => {
        for (const f of uploadedFiles) {
          try {
            if (fs.existsSync(f.path)) fs.unlinkSync(f.path);
          } catch {
            // Ignore
          }
        }
      };

      const st = loadSession(sessionId);
      if (!st) {
        cleanupUploaded();
        res.status(404).json({ error: 'Không tìm thấy phiên làm việc.' });
        return;
      }

      const ip = getClientIp(req);
      const lim = rateLimiter.check(`heavy:${ip}`, 15, 15 * 60 * 1000);
      if (!lim.ok) {
        cleanupUploaded();
        res.status(429).json({
          error: `Quá giới hạn số lần ghép liên tiếp. Vui lòng thử lại sau ${lim.retryAfterSec} giây.`,
        });
        return;
      }

      if (st.mode === 'merging') {
        cleanupUploaded();
        res.json({ ok: true, state: toPublicView(st) });
        return;
      }

      if (activeMergesCount >= MAX_CONCURRENT_MERGES) {
        cleanupUploaded();
        res.status(503).json({
          error: 'Server đang xử lý tối đa số cuốn cùng lúc. Vui lòng bấm lại sau ít phút.',
        });
        return;
      }

      if (uploadedFiles.length === 0) {
        res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 tệp PDF đã dịch từ Google Dịch.' });
        return;
      }

      for (const f of uploadedFiles) {
        if (!hasValidPdfHeader(f.path)) {
          cleanupUploaded();
          res.status(400).json({ error: `Tệp "${f.originalname}" không phải PDF hợp lệ.` });
          return;
        }
      }

      const sorted = sortPartFilesSmart(uploadedFiles);
      const translatedDir = path.join(st.sessionDir, 'translated');
      fs.rmSync(translatedDir, { recursive: true, force: true });
      fs.mkdirSync(translatedDir, { recursive: true });

      const savedPartPaths: string[] = [];
      for (let i = 0; i < sorted.length; i++) {
        const f = sorted[i];
        const dst = path.join(translatedDir, `tr_${String(i + 1).padStart(3, '0')}.pdf`);
        try {
          fs.renameSync(f.path, dst);
        } catch {
          fs.copyFileSync(f.path, dst);
          fs.unlinkSync(f.path);
        }
        savedPartPaths.push(dst);
      }

      const exportDocx = String(req.body?.exportDocx ?? 'true') !== 'false';
      st.expiresAt = Date.now() + SESSION_TTL_MS;
      void runMergeInBackground(st, savedPartPaths, exportDocx);
      res.json({ ok: true, state: toPublicView(st) });
    }
  );

  // Live status poll
  app.get('/api/web-google/:sessionId/status', requireSessionOwner, (req, res) => {
    const st = loadSession(req.params.sessionId);
    if (!st) {
      res.status(404).json({ error: 'Phiên không tồn tại.' });
      return;
    }
    res.json(toPublicView(st));
  });

  // Direct browser download for final PDF or DOCX
  app.get('/api/web-google/:sessionId/download/:kind', requireSessionOwner, (req, res) => {
    const { sessionId, kind } = req.params;
    const st = loadSession(sessionId);
    if (!st || st.mode !== 'done' || !st.mergeResult) {
      res.status(404).json({ error: 'Tệp kết quả chưa sẵn sàng hoặc đã hết hạn.' });
      return;
    }

    let filePath = '';
    let downloadName = '';
    let contentType = 'application/octet-stream';

    if (kind === 'pdf') {
      filePath = path.join(st.sessionDir, 'merged', st.mergeResult.pdfFile);
      downloadName = st.mergeResult.pdfDownloadName;
      contentType = 'application/pdf';
    } else if (kind === 'docx' && st.mergeResult.docxFile) {
      filePath = path.join(st.sessionDir, 'merged', st.mergeResult.docxFile);
      downloadName = st.mergeResult.docxDownloadName || 'MedBook_VN.docx';
      contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    } else {
      res.status(404).json({ error: 'Định dạng tải xuống không tồn tại.' });
      return;
    }

    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Không tìm thấy tệp trên máy chủ.' });
      return;
    }

    res.setHeader('Content-Disposition', buildContentDisposition(downloadName));
    res.setHeader('Content-Type', contentType);
    res.sendFile(filePath);
  });

  // Delete session temporary files on request
  app.delete('/api/web-google/:sessionId', requireSessionOwner, (req, res) => {
    const { sessionId } = req.params;
    const st = loadSession(sessionId);
    if (st?.mode === 'merging') {
      res.status(409).json({ error: 'Không thể xóa khi tiến trình đang ghép.' });
      return;
    }
    sessionsCache.delete(sessionId);
    const dir = path.join(SESSIONS_ROOT, sessionId);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    res.json({ ok: true });
  });

  // Multer & fallback API error handler
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith('/api/')) {
      next(err);
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: `Tệp tải lên vượt quá giới hạn tối đa ${MAX_UPLOAD_MB} MB.`,
        });
        return;
      }
      res.status(400).json({ error: `Lỗi tải tệp: ${err.message}` });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Lỗi máy chủ nội bộ.';
    res.status(500).json({ error: msg });
  });

  // Serve fonts for browser-side Type 1 PDF rendering
  const fontsDir = path.resolve(process.cwd(), 'fonts');
  if (fs.existsSync(fontsDir)) {
    app.use('/fonts', express.static(fontsDir, { maxAge: '7d' }));
  }

  // Serve frontend (static dist in production, Vite middleware in dev)
  if (isProd && fs.existsSync(path.join(distDir, 'index.html'))) {
    app.use(express.static(distDir, { index: 'index.html' }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const pyStatus = await getPyMuPdfStatus();
  console.log(
    `[PyMuPDF Web Pack D] ${pyStatus.available ? `Active (${pyStatus.pythonPath} · ${pyStatus.versionInfo})` : `Unavailable: ${pyStatus.versionInfo}`}`
  );
  console.log('[Access] Open public usage (no password) · Source files read-only locked');

  const isDesktop = process.env.DICHSACH_DESKTOP === '1';
  const openBrowser = (url: string) => {
    if (!isDesktop) return;
    const cmd =
      process.platform === 'win32'
        ? `start "" "${url}"`
        : process.platform === 'darwin'
          ? `open "${url}"`
          : `xdg-open "${url}"`;
    import('node:child_process').then(({ exec }) => exec(cmd)).catch(() => {});
  };

  const server = app.listen(PORT, HOST, () => {
    console.log(`[DichSachPDF] Server ready at http://${HOST}:${PORT}`);
    console.log(`MedBook Pack D Web (${BRAND_NAME}) listening on http://${HOST}:${PORT}`);
    if (isDesktop) {
      openBrowser(`http://localhost:${PORT}/`);
    }
  });
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && isDesktop) {
      openBrowser(`http://localhost:${PORT}/`);
      setTimeout(() => process.exit(0), 1200);
      return;
    }
    console.error('[DichSachPDF] Không mở được cổng:', err.message);
    process.exit(1);
  });
  server.requestTimeout = 30 * 60 * 1000;
  server.headersTimeout = 60 * 1000;
}

void startServer();
