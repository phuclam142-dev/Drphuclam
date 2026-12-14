import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import {
  clearTranslationCache,
  db,
  deleteBookRecord,
  getBookById,
  getCacheStats,
  getSafeBookDir,
  listBooks,
  upsertBook,
} from './server/db.ts';
import { getPdfPageCount } from './server/pdf/pdfExtractor.ts';
import { generateSampleMedicalBookPdf } from './server/pdf/sampleBookGenerator.ts';
import {
  glossaryEngine,
  importGlossaryCsv,
  importTermFixesCsv,
  seedGlossaryFromCsv,
} from './server/text/glossary.ts';
import { jobManager } from './server/translate/jobManager.ts';
import { translationEngine } from './server/translate/translateEngine.ts';
import { createPackDRouter } from './server/packd/packDRoutes.ts';

const PORT = Number(process.env.DICHSACH_PORT || process.env.PORT || 3000);
const HOST = process.env.DICHSACH_HOST || '0.0.0.0';
const isProduction = process.env.NODE_ENV === 'production';

// Multer ghi thẳng file tải lên xuống thư mục tạm (không giữ cả cuốn sách 50–100 MB trong RAM)
const pdfUpload = multer({
  storage: multer.diskStorage({}),
  limits: { fileSize: 100 * 1024 * 1024 }, // tối đa 100MB cho sách y khoa dài
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === '.pdf' || file.mimetype === 'application/pdf') {
      cb(null, true);
    } else {
      cb(new Error('Chỉ chấp nhận tệp định dạng PDF (.pdf)'));
    }
  },
});

const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // tối đa 25MB cho glossary 16.422+ dòng
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === '.csv' || file.mimetype === 'text/csv' || file.mimetype === 'text/plain') {
      cb(null, true);
    } else {
      cb(new Error('Chỉ chấp nhận tệp CSV (.csv)'));
    }
  },
});

function sanitizeDisplayTitle(filename: string): string {
  const base = path.basename(filename, path.extname(filename));
  const cleaned = base.replace(/[^\p{L}\p{N}\s._\-()]/gu, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || 'Sach_Y_Khoa';
}

function buildContentDisposition(filename: string, inline: boolean): string {
  const safeAscii = filename
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 120);
  const encodedUtf8 = encodeURIComponent(filename.replace(/[\r\n"/\\]/g, '_'));
  const type = inline ? 'inline' : 'attachment';
  return `${type}; filename="${safeAscii || 'document.pdf'}"; filename*=UTF-8''${encodedUtf8}`;
}

function seedDefaultGlossary() {
  // Bộ thuật ngữ đi kèm mã nguồn: bộ của BS Lâm (glossary_en_vi_full.csv) + nguồn mở (glossary_external.csv).
  // Nạp lại khi CSDL trống (Render xoá ổ đĩa khi khởi động lại) hoặc khi file thuật ngữ thay đổi.
  try {
    const seedDir = path.resolve(process.cwd(), 'seed');
    const files = [
      { file: 'glossary_en_vi_full.csv', source: 'seed' },
      { file: 'glossary_external.csv', source: 'external' },
    ].filter((f) => fs.existsSync(path.join(seedDir, f.file)));
    if (files.length === 0) return;
    const version = files
      .map((f) => {
        const st = fs.statSync(path.join(seedDir, f.file));
        return `${f.file}:${st.size}`;
      })
      .join('|');
    const row = db.prepare("SELECT value FROM AppMeta WHERE key = 'seed_version'").get() as { value?: string } | undefined;
    const seedCount = (db.prepare("SELECT COUNT(*) as c FROM GlossaryTerms WHERE source = 'seed'").get() as { c: number }).c;
    if (row?.value === version && seedCount > 0) return;
    for (const f of files) {
      const r = seedGlossaryFromCsv(fs.readFileSync(path.join(seedDir, f.file), 'utf8'), f.source);
      console.log(`[DichSachPDF] Đã nạp ${r.seeded} thuật ngữ từ ${f.file}.`);
    }
    db.prepare("INSERT INTO AppMeta (key, value) VALUES ('seed_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(version);
  } catch (err) {
    console.error('[DichSachPDF] Không nạp được bộ thuật ngữ mặc định:', err);
  }
}

async function startServer() {
  seedDefaultGlossary();
  const app = express();
  app.use('/api/web-google', createPackDRouter());
  app.use(express.json({ limit: '2mb' }));

  // =========================================================================
  // 1. SÁCH PDF & TẢI LÊN / TẠO SÁCH MẪU
  // =========================================================================

  app.get('/api/books', (_req, res) => {
    const books = listBooks().map((b) => {
      const dir = getSafeBookDir(b.id);
      return {
        ...b,
        hasOriginal: fs.existsSync(path.join(dir, 'original.pdf')),
        hasTranslatedVi: fs.existsSync(path.join(dir, 'translated_vi.pdf')),
        hasBilingualFile: fs.existsSync(path.join(dir, 'bilingual.pdf')),
      };
    });
    res.json({ books });
  });

  app.post('/api/books/upload', pdfUpload.single('file'), async (req, res) => {
    try {
      if (!req.file || !req.file.path) {
        return res.status(400).json({ error: 'Vui lòng chọn một tệp PDF hợp lệ' });
      }
      const tmpPath = req.file.path;
      const cleanupTmp = () => { try { fs.unlinkSync(tmpPath); } catch { /* đã chuyển */ } };

      // Kiểm tra magic header %PDF (chỉ đọc 5 byte đầu)
      const head = Buffer.alloc(5);
      const hfd = fs.openSync(tmpPath, 'r');
      fs.readSync(hfd, head, 0, 5, 0);
      fs.closeSync(hfd);
      if (!head.toString('ascii').startsWith('%PDF')) {
        cleanupTmp();
        return res.status(400).json({ error: 'Tệp tải lên không đúng chuẩn cấu trúc PDF' });
      }

      // Trình duyệt đã đếm số trang bằng pdf.js và gửi kèm → máy chủ khỏi mở file nặng.
      // Không có thì mới tự đếm (nạp pdf.js tốn nhiều RAM).
      let totalPages = Number(req.body?.pageCount);
      if (!Number.isInteger(totalPages) || totalPages <= 0 || totalPages > 10000) {
        totalPages = await getPdfPageCount(new Uint8Array(fs.readFileSync(tmpPath)));
      }
      if (totalPages <= 0) {
        cleanupTmp();
        return res.status(400).json({ error: 'Không đọc được trang nào từ tệp PDF này' });
      }

      const bookId = `book_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
      const bookDir = getSafeBookDir(bookId);
      fs.mkdirSync(bookDir, { recursive: true });
      try {
        fs.renameSync(tmpPath, path.join(bookDir, 'original.pdf'));
      } catch {
        fs.copyFileSync(tmpPath, path.join(bookDir, 'original.pdf'));
        cleanupTmp();
      }

      // Giải mã tên file UTF-8 an toàn từ multer latin1
      const decodedName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
      const title = sanitizeDisplayTitle(decodedName);

      upsertBook({
        id: bookId,
        title,
        original_filename: decodedName,
        total_pages: totalPages,
        translated_pages: 0,
        page_range: 'all',
        has_bilingual: 0,
        is_sample: 0,
        status: 'uploaded',
        provider_summary: '',
      });

      const created = getBookById(bookId);
      res.json({ book: created });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi xử lý tệp PDF tải lên';
      res.status(400).json({ error: msg });
    }
  });

  // Tạo sách y khoa mẫu 3 trang dùng thử ngay
  app.post('/api/books/sample', async (_req, res) => {
    try {
      const pdfBytes = await generateSampleMedicalBookPdf();
      const bookId = `sample_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
      const bookDir = getSafeBookDir(bookId);
      fs.mkdirSync(bookDir, { recursive: true });
      fs.writeFileSync(path.join(bookDir, 'original.pdf'), pdfBytes);

      const title = 'Clinical_Medicine_Sample_3Pages';
      upsertBook({
        id: bookId,
        title: 'Sách Y khoa mẫu — Clinical Medicine (3 trang)',
        original_filename: `${title}.pdf`,
        total_pages: 3,
        translated_pages: 0,
        page_range: 'Toàn bộ (3 trang)',
        has_bilingual: 0,
        is_sample: 1,
        status: 'uploaded',
        provider_summary: '',
      });

      const created = getBookById(bookId);
      res.json({ book: created });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể tạo sách mẫu';
      res.status(500).json({ error: msg });
    }
  });

  // Xem trước hoặc tải xuống tệp PDF (variant: original | vi | bilingual)
  app.get('/api/books/:bookId/file/:variant', (req, res) => {
    try {
      const { bookId, variant } = req.params;
      const download = req.query.download === '1';
      const book = getBookById(bookId);
      if (!book) {
        return res.status(404).json({ error: 'Không tìm thấy sách' });
      }

      const bookDir = getSafeBookDir(bookId);
      const baseSlug = sanitizeDisplayTitle(book.original_filename || book.title).replace(/\s+/g, '_');

      let fileNameOnDisk = '';
      let exportFileName = '';
      if (variant === 'original') {
        fileNameOnDisk = 'original.pdf';
        exportFileName = `${baseSlug}_EN.pdf`;
      } else if (variant === 'vi') {
        fileNameOnDisk = 'translated_vi.pdf';
        exportFileName = `${baseSlug}_VI.pdf`;
      } else if (variant === 'bilingual') {
        fileNameOnDisk = 'bilingual.pdf';
        exportFileName = `${baseSlug}_SongNgu.pdf`;
      } else {
        return res.status(400).json({ error: 'Loại tệp không hợp lệ' });
      }

      const fullPath = path.resolve(bookDir, fileNameOnDisk);
      if (!fullPath.startsWith(bookDir + path.sep) || !fs.existsSync(fullPath)) {
        return res.status(404).json({ error: 'Tệp PDF chưa được tạo hoặc không tồn tại' });
      }

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', buildContentDisposition(exportFileName, !download));
      res.setHeader('Cache-Control', 'no-store');
      fs.createReadStream(fullPath).pipe(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi đọc tệp PDF';
      res.status(400).json({ error: msg });
    }
  });

  app.delete('/api/books/:bookId', (req, res) => {
    try {
      const { bookId } = req.params;
      const bookDir = getSafeBookDir(bookId);
      if (fs.existsSync(bookDir)) {
        fs.rmSync(bookDir, { recursive: true, force: true });
      }
      deleteBookRecord(bookId);
      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể xóa sách';
      res.status(400).json({ error: msg });
    }
  });

  // =========================================================================
  // 2. TIẾN TRÌNH DỊCH & SSE LIVE STREAM
  // =========================================================================

  app.post('/api/translate', (req, res) => {
    try {
      const { bookId, pageMode, customRange, bilingual, useGlossary, clientRender, clientTranslate, clientExtract } = req.body ?? {};
      if (typeof bookId !== 'string' || !bookId.trim()) {
        return res.status(400).json({ error: 'Thiếu mã sách PDF cần dịch' });
      }
      const normalizedMode =
        pageMode === 'sample3' || pageMode === 'all' || pageMode === 'custom' ? pageMode : 'all';

      const job = jobManager.startJob({
        bookId: bookId.trim(),
        pageMode: normalizedMode,
        customRange: typeof customRange === 'string' ? customRange : undefined,
        bilingual: Boolean(bilingual),
        useGlossary: useGlossary !== false,
        clientRender: clientRender === true,
        clientTranslate: clientTranslate === true,
        clientExtract: clientExtract === true,
      });

      res.json({ job });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể bắt đầu dịch';
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/jobs/:jobId', (req, res) => {
    const job = jobManager.getJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Không tìm thấy tiến trình dịch' });
    }
    res.json({ job });
  });

  app.get('/api/jobs/:jobId/events', (req, res) => {
    const jobId = req.params.jobId;
    const job = jobManager.getJob(jobId);
    if (!job) {
      return res.status(404).json({ error: 'Không tìm thấy tiến trình dịch' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    // Gửi trạng thái hiện tại ngay lập tức
    send(job);

    if (job.status === 'completed' || job.status === 'error' || job.status === 'cancelled') {
      return res.end();
    }

    const listener = (updated: typeof job) => {
      send(updated);
      if (
        updated.status === 'completed' ||
        updated.status === 'error' ||
        updated.status === 'cancelled'
      ) {
        cleanup();
        res.end();
      }
    };

    const heartbeat = setInterval(() => {
      res.write(': ping\n\n');
    }, 15_000);

    const cleanup = () => {
      clearInterval(heartbeat);
      jobManager.events.off(`job:${jobId}`, listener);
    };

    jobManager.events.on(`job:${jobId}`, listener);
    req.on('close', cleanup);
  });

  app.post('/api/jobs/:jobId/cancel', (req, res) => {
    const ok = jobManager.cancelJob(req.params.jobId);
    res.json({ ok });
  });

  // ---- Trình duyệt gửi các trang đã tách chữ (chế độ máy chủ nhẹ) ----
  app.post('/api/jobs/:jobId/pages', (req, res) => {
    const pages = Array.isArray(req.body?.pages) ? req.body.pages : [];
    const queued = jobManager.pushClientPages(req.params.jobId, pages, req.body?.done === true);
    if (queued === null) return res.status(404).json({ error: 'Phiên dịch không nhận trang' });
    res.json({ ok: true, queued });
  });

  // ---- Dịch qua trình duyệt người dùng ----
  // Trình duyệt lấy các đoạn cần dịch (chờ tối đa 8 giây nếu chưa có); done=true khi hết bước dịch
  app.get('/api/jobs/:jobId/translate-queue', async (req, res) => {
    const max = Math.min(40, Math.max(1, Number(req.query.max) || 20));
    const items = await jobManager.takeRemoteWork(req.params.jobId, max, 8000);
    res.setHeader('Cache-Control', 'no-store');
    if (items === null) return res.json({ done: true, items: [] });
    res.json({ done: false, items });
  });

  app.post('/api/jobs/:jobId/translate-results', (req, res) => {
    const results = Array.isArray(req.body?.results) ? req.body.results : [];
    jobManager.resolveRemoteWork(
      req.params.jobId,
      results
        .filter((r: unknown) => r && typeof (r as { id?: unknown }).id === 'number')
        .map((r: { id: number; text?: unknown; error?: unknown }) => ({
          id: r.id,
          text: typeof r.text === 'string' ? r.text : undefined,
          error: typeof r.error === 'string' ? r.error : undefined,
        }))
    );
    res.json({ ok: true });
  });

  // ---- Dựng PDF trên trình duyệt người dùng ----
  // Font tiếng Việt cho trình duyệt (tải 1 lần, trình duyệt lưu đệm)
  app.use('/fonts', express.static(path.resolve(process.cwd(), 'fonts'), { maxAge: '30d', immutable: true }));

  // Kết quả dịch (vị trí khối chữ + bản dịch) để trình duyệt dựng PDF
  app.get('/api/jobs/:jobId/payloads', (req, res) => {
    const p = jobManager.getPayloadsPath(req.params.jobId);
    if (!p) return res.status(404).json({ error: 'Không có dữ liệu chờ dựng PDF cho phiên này' });
    res.setHeader('Cache-Control', 'no-store');
    res.type('application/json').sendFile(p);
  });

  const renderResultUpload = multer({
    storage: multer.diskStorage({}), // ghi thẳng xuống đĩa, không giữ vài trăm MB trong RAM
    limits: { fileSize: 600 * 1024 * 1024, files: 2 },
  }).fields([{ name: 'vi', maxCount: 1 }, { name: 'bilingual', maxCount: 1 }]);

  const isPdfFile = (p: string) => {
    const b = Buffer.alloc(5);
    const fd = fs.openSync(p, 'r');
    fs.readSync(fd, b, 0, 5, 0);
    fs.closeSync(fd);
    return b.toString('ascii') === '%PDF-';
  };

  // Trình duyệt gửi PDF đã dựng xong
  app.post('/api/jobs/:jobId/render-result', renderResultUpload, (req, res) => {
    const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
    const vi = files.vi?.[0];
    const bi = files.bilingual?.[0];
    const cleanup = () => [vi, bi].forEach((f) => { if (f) try { fs.unlinkSync(f.path); } catch { /* đã chuyển */ } });
    try {
      if (!vi || !isPdfFile(vi.path)) {
        cleanup();
        return res.status(400).json({ error: 'Thiếu file PDF bản dịch' });
      }
      if (bi && !isPdfFile(bi.path)) {
        cleanup();
        return res.status(400).json({ error: 'File song ngữ không hợp lệ' });
      }
      jobManager.acceptClientResult(req.params.jobId, vi.path, bi ? bi.path : null);
      cleanup();
      res.json({ ok: true, job: jobManager.getJob(req.params.jobId) });
    } catch (err) {
      cleanup();
      res.status(400).json({ error: err instanceof Error ? err.message : 'Không lưu được kết quả' });
    }
  });

  // Trình duyệt không dựng được: chuyển sang dựng trên máy chủ (cách cũ)
  app.post('/api/jobs/:jobId/render-on-server', (req, res) => {
    const job = jobManager.getJob(req.params.jobId);
    if (!job || job.status !== 'awaiting_render') {
      return res.status(400).json({ error: 'Phiên dịch không ở trạng thái chờ dựng PDF' });
    }
    void jobManager.renderOnServer(req.params.jobId);
    res.json({ ok: true });
  });

  // =========================================================================
  // 3. BỘ THUẬT NGỮ Y KHOA (GLOSSARY) & HẬU KIỂM (TERM FIXES)
  // =========================================================================

  app.get('/api/glossary', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(10, Number(req.query.limit) || 30));
    const offset = (page - 1) * limit;

    let total = 0;
    let items: unknown[] = [];

    if (q) {
      const like = `%${q}%`;
      total = (
        db
          .prepare(
            'SELECT COUNT(*) as c FROM GlossaryTerms WHERE en LIKE ? OR vi LIKE ? OR category LIKE ?'
          )
          .get(like, like, like) as { c: number }
      ).c;
      items = db
        .prepare(
          `SELECT id, en, vi, category, curated, source
           FROM GlossaryTerms
           WHERE en LIKE ? OR vi LIKE ? OR category LIKE ?
           ORDER BY id DESC
           LIMIT ? OFFSET ?`
        )
        .all(like, like, like, limit, offset);
    } else {
      total = (db.prepare('SELECT COUNT(*) as c FROM GlossaryTerms').get() as { c: number }).c;
      items = db
        .prepare(
          `SELECT id, en, vi, category, curated, source
           FROM GlossaryTerms
           ORDER BY id DESC
           LIMIT ? OFFSET ?`
        )
        .all(limit, offset);
    }

    res.json({
      items,
      total,
      indexedCuratedCount: glossaryEngine.getIndexedTermCount(),
      page,
      limit,
    });
  });

  app.post('/api/glossary', (req, res) => {
    const en = typeof req.body?.en === 'string' ? req.body.en.trim() : '';
    const vi = typeof req.body?.vi === 'string' ? req.body.vi.trim() : '';
    const category =
      typeof req.body?.category === 'string' && req.body.category.trim()
        ? req.body.category.trim()
        : 'Thủ công';

    if (!en || !vi) {
      return res.status(400).json({ error: 'Vui lòng nhập đầy đủ thuật ngữ tiếng Anh và tiếng Việt' });
    }

    db.prepare(
      `INSERT INTO GlossaryTerms (en, en_lower, vi, category, curated, source)
       VALUES (?, ?, ?, ?, 'YES', 'manual')
       ON CONFLICT(en_lower) DO UPDATE SET
         en = excluded.en,
         vi = excluded.vi,
         category = excluded.category,
         curated = 'YES',
         source = 'manual'`
    ).run(en, en.toLowerCase(), vi, category);

    glossaryEngine.reload();
    res.json({ ok: true, indexedCuratedCount: glossaryEngine.getIndexedTermCount() });
  });

  app.delete('/api/glossary/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'ID thuật ngữ không hợp lệ' });
    }
    db.prepare('DELETE FROM GlossaryTerms WHERE id = ?').run(id);
    glossaryEngine.reload();
    res.json({ ok: true, indexedCuratedCount: glossaryEngine.getIndexedTermCount() });
  });

  app.post('/api/glossary/upload', csvUpload.single('file'), (req, res) => {
    try {
      if (!req.file || !req.file.buffer) {
        return res.status(400).json({ error: 'Vui lòng chọn tệp CSV thuật ngữ (glossary_en_vi_full.csv)' });
      }
      const csvText = req.file.buffer.toString('utf8');
      const result = importGlossaryCsv(csvText);
      res.json({
        ...result,
        indexedCuratedCount: glossaryEngine.getIndexedTermCount(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi đọc tệp CSV thuật ngữ';
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/term-fixes', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    let items: unknown[] = [];
    if (q) {
      const like = `%${q}%`;
      items = db
        .prepare(
          `SELECT id, wrong, right, note, source
           FROM TermFixes
           WHERE wrong LIKE ? OR right LIKE ? OR note LIKE ?
           ORDER BY id DESC`
        )
        .all(like, like, like);
    } else {
      items = db
        .prepare('SELECT id, wrong, right, note, source FROM TermFixes ORDER BY id DESC')
        .all();
    }
    res.json({ items, total: items.length });
  });

  app.post('/api/term-fixes', (req, res) => {
    const wrong = typeof req.body?.wrong === 'string' ? req.body.wrong.trim() : '';
    const right = typeof req.body?.right === 'string' ? req.body.right.trim() : '';
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';

    if (!wrong || !right) {
      return res.status(400).json({ error: 'Vui lòng nhập cụm từ dịch sai và cụm từ chuẩn' });
    }

    db.prepare(
      `INSERT INTO TermFixes (wrong, wrong_lower, right, note, source)
       VALUES (?, ?, ?, ?, 'manual')
       ON CONFLICT(wrong_lower) DO UPDATE SET
         wrong = excluded.wrong,
         right = excluded.right,
         note = excluded.note,
         source = 'manual'`
    ).run(wrong, wrong.toLowerCase(), right, note);

    glossaryEngine.reload();
    res.json({ ok: true });
  });

  app.delete('/api/term-fixes/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'ID quy tắc không hợp lệ' });
    }
    db.prepare('DELETE FROM TermFixes WHERE id = ?').run(id);
    glossaryEngine.reload();
    res.json({ ok: true });
  });

  app.post('/api/term-fixes/upload', csvUpload.single('file'), (req, res) => {
    try {
      if (!req.file || !req.file.buffer) {
        return res.status(400).json({ error: 'Vui lòng chọn tệp CSV hậu kiểm (term_fixes.csv)' });
      }
      const csvText = req.file.buffer.toString('utf8');
      const result = importTermFixesCsv(csvText);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi đọc tệp term_fixes.csv';
      res.status(400).json({ error: msg });
    }
  });

  // =========================================================================
  // 4. HỆ THỐNG: SQLITE CACHE & TRẠNG THÁI NGUỒN DỊCH MIỄN PHÍ
  // =========================================================================

  app.get('/api/system/stats', (_req, res) => {
    const cache = getCacheStats();
    const providers = translationEngine.getStatus();
    const glossaryCount = glossaryEngine.getIndexedTermCount();
    const termFixesCount = (
      db.prepare('SELECT COUNT(*) as c FROM TermFixes').get() as { c: number }
    ).c;
    const booksCount = (
      db.prepare('SELECT COUNT(*) as c FROM Books').get() as { c: number }
    ).c;

    res.json({
      cache,
      providers,
      glossaryCount,
      termFixesCount,
      booksCount,
    });
  });

  app.delete('/api/system/cache', (_req, res) => {
    const deleted = clearTranslationCache();
    res.json({ ok: true, deleted });
  });

  app.post('/api/system/providers/reset', (_req, res) => {
    translationEngine.resetCircuits();
    res.json({ ok: true, providers: translationEngine.getStatus() });
  });

  // Kiểm thử nhanh 1 đoạn văn bản qua toàn bộ pipeline TextFix + Glossary + Free Translate
  app.post('/api/system/test-text', async (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      return res.status(400).json({ error: 'Vui lòng nhập đoạn văn bản tiếng Anh cần thử' });
    }
    const result = await translationEngine.translateBlock(text, true);
    res.json(result);
  });

  // Xử lý lỗi upload từ Multer gọn gàng bằng JSON
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof multer.MulterError) {
      return res.status(400).json({ error: `Lỗi tải tệp lên: ${err.message}` });
    }
    if (err instanceof Error) {
      return res.status(400).json({ error: err.message });
    }
    next(err);
  });

  // =========================================================================
  // 5. VITE MIDDLEWARE (DEV) HOẶC DIST STATIC (PROD)
  // =========================================================================
  if (!isProduction) {
    // Chỉ nạp Vite khi phát triển (bản chạy trên máy tính người dùng không kèm Vite)
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Bản chạy trên máy tính: tự mở trình duyệt khi sẵn sàng; nếu đã có một cửa sổ đang chạy thì chỉ mở lại trang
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
    if (isDesktop) {
      console.log('');
      console.log(`  Đã sẵn sàng: http://localhost:${PORT}/  (trình duyệt sẽ tự mở)`);
      console.log('  Giữ cửa sổ này mở trong lúc dịch. Đóng cửa sổ = tắt chương trình.');
      openBrowser(`http://localhost:${PORT}/`);
    }
  });
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && isDesktop) {
      console.log(`Chương trình đã chạy sẵn — mở lại http://localhost:${PORT}/`);
      openBrowser(`http://localhost:${PORT}/`);
      setTimeout(() => process.exit(0), 1500);
      return;
    }
    console.error('[DichSachPDF] Không mở được cổng:', err.message);
    process.exit(1);
  });
}

startServer().catch((err) => {
  console.error('[DichSachPDF] Failed to start server:', err);
  process.exit(1);
});
