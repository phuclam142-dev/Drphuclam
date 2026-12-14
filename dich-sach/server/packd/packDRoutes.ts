import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import JSZip from 'jszip';
import multer from 'multer';
import {
  getPyMuPdfStatus,
  mergeWebTranslatedPdfs,
  splitPdfForWebGoogle,
  type WebGoogleSplitPart,
} from './pymupdfClient.ts';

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

const MAX_UPLOAD_MB = Math.min(300, Math.max(10, Number(process.env.MAX_UPLOAD_MB) || 120));
const MAX_CONCURRENT_MERGES = Math.min(8, Math.max(1, Number(process.env.MAX_CONCURRENT_MERGES) || 2));
const SESSION_TTL_MINUTES = Math.min(1440, Math.max(10, Number(process.env.SESSION_TTL_MINUTES) || 60));
const SESSION_TTL_MS = SESSION_TTL_MINUTES * 60 * 1000;
const BRAND_NAME = 'BS. Ngô Văn Phúc Lâm';

const OWNER_COOKIE_NAME = 'medbook_owned_sessions';
const OWNER_COOKIE_TTL_SEC = 7 * 24 * 60 * 60;

const SESSIONS_ROOT = path.resolve(process.cwd(), 'sessions');
const UPLOADS_TMP_ROOT = path.join(SESSIONS_ROOT, '_tmp_uploads');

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
  opts: { maxAgeSec: number; httpOnly: boolean; secure: boolean; sameSite: 'Lax' | 'Strict' }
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
  appendSetCookie(
    res,
    serializeCookie(OWNER_COOKIE_NAME, signed, {
      maxAgeSec: OWNER_COOKIE_TTL_SEC,
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttpsRequest(req),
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
  if (activeMergesCount >= MAX_CONCURRENT_MERGES) {
    st.mode = 'error';
    st.error = 'Máy chủ đang xử lý nhiều yêu cầu cùng lúc. Vui lòng thử lại sau ít giây.';
    persistSession(st);
    return;
  }

  activeMergesCount += 1;
  st.mode = 'merging';
  st.exportDocx = exportDocx;
  st.error = undefined;
  st.mergeResult = undefined;
  st.mergeProgress = { page: 0, total: Math.max(1, st.totalPages), stage: 'Chuẩn bị ghép các phần...' };
  appendLog(st, `Bắt đầu ghép ${partPaths.length} phần đã dịch từ Google Dịch...`);
  persistSession(st);

  try {
    const mergedDir = path.join(st.sessionDir, 'merged');
    fs.mkdirSync(mergedDir, { recursive: true });
    const baseName = sanitizeOutputBaseName(st.sourceFileName);
    const pdfFile = 'output_VN.pdf';
    const docxFile = exportDocx ? 'output_VN.docx' : undefined;
    const outPdfPath = path.join(mergedDir, pdfFile);
    const outDocxPath = docxFile ? path.join(mergedDir, docxFile) : undefined;
    const sourcePdfPath = fs.existsSync(st.sourcePdfPath) ? st.sourcePdfPath : undefined;

    let lastStage = '';
    const res = await mergeWebTranslatedPdfs(
      partPaths,
      outPdfPath,
      outDocxPath,
      baseName,
      sourcePdfPath,
      (page, total, stage) => {
        const s = stage || 'Đang dựng trang sách...';
        st.mergeProgress = { page, total, stage: s };
        if (s !== lastStage) {
          lastStage = s;
          appendLog(st, s);
        }
        if (page === total || page % 25 === 0) {
          persistSession(st);
        }
      }
    );

    st.mode = 'done';
    st.expiresAt = Date.now() + SESSION_TTL_MS;
    st.mergeResult = {
      watermarksRemoved: res.watermarksRemoved,
      restyledPages: res.restyledPages,
      restyleMode: res.restyleMode,
      totalPages: res.totalPages,
      imageCount: res.imageCount,
      pdfFile,
      docxFile: outDocxPath && fs.existsSync(outDocxPath) ? docxFile : undefined,
      pdfDownloadName: `${baseName}_VN.pdf`,
      docxDownloadName: outDocxPath && fs.existsSync(outDocxPath) ? `${baseName}_VN.docx` : undefined,
      ms: res.ms,
    };
    appendLog(
      st,
      `Hoàn tất! ${res.totalPages} trang · ${Math.max(1, Math.round(res.ms / 1000))} giây.`
    );
    persistSession(st);
  } catch (err) {
    st.mode = 'error';
    st.error = err instanceof Error ? err.message : 'Lỗi khi ghép sách tiếng Việt.';
    appendLog(st, `Lỗi: ${st.error}`);
    persistSession(st);
  } finally {
    activeMergesCount = Math.max(0, activeMergesCount - 1);
  }
}

function cleanupUploadedFiles(files: Express.Multer.File[]): void {
  for (const f of files) {
    try {
      if (f.path && fs.existsSync(f.path)) fs.unlinkSync(f.path);
    } catch {
      // Ignore
    }
  }
}

function requireSessionOwner(req: Request, res: Response, next: NextFunction): void {
  const { sessionId } = req.params;
  if (!isValidUuid(sessionId)) {
    res.status(400).json({ error: 'Mã phiên không hợp lệ.' });
    return;
  }
  const st = loadSession(sessionId);
  if (!st) {
    res.status(404).json({ error: 'Phiên làm việc không tồn tại hoặc đã hết hạn.' });
    return;
  }
  if (Date.now() > st.expiresAt && st.mode !== 'merging') {
    sessionsCache.delete(sessionId);
    try {
      fs.rmSync(st.sessionDir, { recursive: true, force: true });
    } catch {
      // Ignore
    }
    res.status(404).json({ error: 'Phiên làm việc đã hết hạn và bị xóa tự động.' });
    return;
  }
  const owned = readOwnedSessionsMap(req);
  const token = owned[sessionId];
  if (!token || !safeEqualStrings(token, st.ownerToken)) {
    res.status(403).json({ error: 'Bạn không có quyền truy cập phiên này.' });
    return;
  }
  next();
}

export function createPackDRouter(): Router {
  fs.mkdirSync(UPLOADS_TMP_ROOT, { recursive: true });

  const cleanupTimer = setInterval(() => {
    cleanupExpiredSessions();
    rateLimiter.prune(15 * 60 * 1000);
  }, 5 * 60 * 1000);
  cleanupTimer.unref();

  const upload = multer({
    dest: UPLOADS_TMP_ROOT,
    limits: {
      fileSize: MAX_UPLOAD_MB * 1024 * 1024,
      files: 50,
    },
    fileFilter: (_req, file, cb) => {
      if (!file.originalname.toLowerCase().endsWith('.pdf')) {
        cb(new Error('Chỉ chấp nhận tệp định dạng .PDF.'));
        return;
      }
      cb(null, true);
    },
  });

  const router = express.Router();

  router.get('/config', async (_req, res) => {
    const py = await getPyMuPdfStatus();
    res.json({
      maxUploadMb: MAX_UPLOAD_MB,
      sessionTtlMinutes: SESSION_TTL_MINUTES,
      brand: BRAND_NAME,
      pymupdfAvailable: py.available,
      pymupdfInfo: py.versionInfo,
    });
  });

  router.post('/split', upload.single('file'), async (req, res) => {
    const ip = getClientIp(req);
    const rl = rateLimiter.check(`split:${ip}`, 15, 15 * 60 * 1000);
    if (!rl.ok) {
      if (req.file) cleanupUploadedFiles([req.file]);
      res.status(429).json({
        error: `Bạn thao tác quá nhanh. Vui lòng thử lại sau ${rl.retryAfterSec} giây.`,
      });
      return;
    }

    const uploaded = req.file;
    if (!uploaded) {
      res.status(400).json({ error: 'Chưa nhận được tệp PDF.' });
      return;
    }

    if (!hasValidPdfHeader(uploaded.path)) {
      cleanupUploadedFiles([uploaded]);
      res.status(400).json({ error: 'Tệp tải lên không đúng định dạng PDF hợp lệ.' });
      return;
    }

    const sessionId = crypto.randomUUID();
    const ownerToken = crypto.randomBytes(24).toString('hex');
    const sessionDir = path.join(SESSIONS_ROOT, sessionId);
    const partsDir = path.join(sessionDir, 'parts');
    fs.mkdirSync(partsDir, { recursive: true });

    const sourcePdfPath = path.join(sessionDir, 'source.pdf');
    try {
      try {
        fs.renameSync(uploaded.path, sourcePdfPath);
      } catch {
        fs.copyFileSync(uploaded.path, sourcePdfPath);
        fs.unlinkSync(uploaded.path);
      }

      const maxMb = Math.min(9.5, Math.max(2, Number(req.body?.maxMb) || 6));
      const maxPages = Math.min(280, Math.max(20, Number(req.body?.maxPages) || 180));
      const splitRes = await splitPdfForWebGoogle(sourcePdfPath, partsDir, maxMb, maxPages);

      const now = Date.now();
      const st: WebSessionState = {
        sessionId,
        ownerToken,
        sessionDir,
        partsDir,
        sourceFileName: uploaded.originalname || 'MedBook.pdf',
        sourcePdfPath,
        totalPages: splitRes.totalPages,
        mode: 'idle',
        exportDocx: true,
        parts: splitRes.parts,
        logs: [
          {
            ts: nowTimeStr(),
            msg: `Đã cắt thành ${splitRes.parts.length} phần (${splitRes.totalPages} trang) trong ${Math.max(1, Math.round(splitRes.ms / 1000))} giây.`,
          },
        ],
        createdAt: now,
        updatedAt: now,
        expiresAt: now + SESSION_TTL_MS,
      };
      sessionsCache.set(sessionId, st);
      persistSession(st);
      grantSessionOwnershipCookie(req, res, sessionId, ownerToken);

      res.json({ ok: true, state: toPublicView(st) });
    } catch (err) {
      try {
        fs.rmSync(sessionDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup failure
      }
      const msg = err instanceof Error ? err.message : 'Lỗi khi cắt file PDF.';
      res.status(500).json({ error: msg });
    }
  });

  router.get('/:sessionId/part/:fileName', requireSessionOwner, (req, res) => {
    const { sessionId, fileName } = req.params;
    if (!isSafeSingleSegment(fileName) || !fileName.toLowerCase().endsWith('.pdf')) {
      res.status(400).json({ error: 'Tên tệp không hợp lệ.' });
      return;
    }
    const st = loadSession(sessionId);
    if (!st) {
      res.status(404).json({ error: 'Phiên không tồn tại.' });
      return;
    }
    const target = path.join(st.partsDir, fileName);
    if (!fs.existsSync(target)) {
      res.status(404).json({ error: 'Không tìm thấy phần PDF.' });
      return;
    }
    res.setHeader('Content-Disposition', buildContentDisposition(fileName));
    res.setHeader('Content-Type', 'application/pdf');
    res.sendFile(target);
  });

  router.get('/:sessionId/parts-zip', requireSessionOwner, async (req, res) => {
    const st = loadSession(req.params.sessionId);
    if (!st || st.parts.length === 0) {
      res.status(404).json({ error: 'Chưa có các phần PDF để nén.' });
      return;
    }
    try {
      const zip = new JSZip();
      for (const p of st.parts) {
        const fp = path.join(st.partsDir, p.fileName);
        if (fs.existsSync(fp)) {
          zip.file(p.fileName, fs.readFileSync(fp));
        }
      }
      const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
      const baseName = sanitizeOutputBaseName(st.sourceFileName);
      res.setHeader('Content-Disposition', buildContentDisposition(`${baseName}_Parts.zip`));
      res.setHeader('Content-Type', 'application/zip');
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi khi tạo file ZIP.' });
    }
  });

  router.post('/:sessionId/merge', requireSessionOwner, upload.array('files', 50), async (req, res) => {
    const ip = getClientIp(req);
    const rl = rateLimiter.check(`merge:${ip}`, 15, 15 * 60 * 1000);
    const uploadedFiles = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (!rl.ok) {
      cleanupUploadedFiles(uploadedFiles);
      res.status(429).json({
        error: `Bạn thao tác quá nhanh. Vui lòng thử lại sau ${rl.retryAfterSec} giây.`,
      });
      return;
    }

    const st = loadSession(req.params.sessionId);
    if (!st) {
      cleanupUploadedFiles(uploadedFiles);
      res.status(404).json({ error: 'Phiên không tồn tại.' });
      return;
    }
    if (st.mode === 'merging') {
      cleanupUploadedFiles(uploadedFiles);
      res.status(409).json({ error: 'Phiên đang trong quá trình ghép, vui lòng chờ.' });
      return;
    }
    if (uploadedFiles.length === 0) {
      res.status(400).json({ error: 'Chưa nhận được các file PDF đã dịch.' });
      return;
    }

    for (const f of uploadedFiles) {
      if (!hasValidPdfHeader(f.path)) {
        cleanupUploadedFiles(uploadedFiles);
        res.status(400).json({ error: `Tệp "${f.originalname}" không đúng định dạng PDF.` });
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
  });

  router.get('/:sessionId/status', requireSessionOwner, (req, res) => {
    const st = loadSession(req.params.sessionId);
    if (!st) {
      res.status(404).json({ error: 'Phiên không tồn tại.' });
      return;
    }
    res.json(toPublicView(st));
  });

  router.get('/:sessionId/download/:kind', requireSessionOwner, (req, res) => {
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

  router.delete('/:sessionId', requireSessionOwner, (req, res) => {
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

  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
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

  return router;
}
