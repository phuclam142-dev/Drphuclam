import crypto from 'crypto';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import { getBookById, getSafeBookDir, upsertBook } from '../db.ts';
import { extractPdfPages, isOverlayableBlock, type ExtractedPage } from '../pdf/pdfExtractor.ts';
import {
  createBilingualPdf,
  renderTranslatedPdf,
  type PageTranslationPayload,
  type TranslatedBlockEntry,
} from '../pdf/pdfOverlayRenderer.ts';
import { shouldSkipTranslation } from '../text/textFix.ts';
import '../pdf/fontLoader.ts'; // nạp font từ ổ đĩa cho việc dựng PDF phía máy chủ
import { translationEngine, type TranslationProvider } from './translateEngine.ts';
import { RemoteTranslator } from './remoteTranslator.ts';

export type JobStatus =
  | 'queued'
  | 'extracting'
  | 'translating'
  | 'rendering'
  | 'bilingual'
  | 'awaiting_render'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface TranslationJobState {
  id: string;
  bookId: string;
  bookTitle: string;
  status: JobStatus;
  percent: number;
  currentPage: number;
  totalSelectedPages: number;
  pageNumbers: number[];
  completedBlocks: number;
  totalBlocks: number;
  activeProvider: TranslationProvider;
  providerCounts: Record<TranslationProvider, number>;
  hasBilingual: boolean;
  /** Đang dịch qua trình duyệt người dùng */
  clientTranslate: boolean;
  /** Trình duyệt tự tách chữ */
  clientExtract: boolean;
  message: string;
  startedAt: number;
  finishedAt: number | null;
  error: string | null;
}

export interface StartJobOptions {
  bookId: string;
  pageMode: 'sample3' | 'all' | 'custom';
  customRange?: string;
  bilingual: boolean;
  useGlossary: boolean;
  /** Dựng PDF trên trình duyệt người dùng (máy chủ chỉ tách chữ + dịch) */
  clientRender?: boolean;
  /** Gọi Google Dịch từ trình duyệt người dùng (máy chủ bị Google chặn/giới hạn) */
  clientTranslate?: boolean;
  /** Trình duyệt tự tách chữ/bố cục bằng pdf.js và gửi lên (máy chủ không mở file PDF → không tràn RAM) */
  clientExtract?: boolean;
}

export function parsePageRange(
  mode: 'sample3' | 'all' | 'custom',
  customRange: string | undefined,
  totalPages: number
): number[] {
  if (totalPages <= 0) return [];
  if (mode === 'all') {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  if (mode === 'sample3') {
    const count = Math.min(3, totalPages);
    return Array.from({ length: count }, (_, i) => i + 1);
  }

  const raw = (customRange ?? '').trim();
  if (!raw) {
    throw new Error('Vui lòng nhập phạm vi trang hợp lệ (ví dụ: 1-5, 10)');
  }

  const set = new Set<number>();
  const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);

  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      if (a < 1 || b < 1 || a > b) {
        throw new Error(`Khoảng trang không hợp lệ: "${part}"`);
      }
      const end = Math.min(b, totalPages);
      for (let p = a; p <= end; p++) {
        set.add(p);
      }
    } else if (/^\d+$/.test(part)) {
      const p = Number(part);
      if (p >= 1 && p <= totalPages) {
        set.add(p);
      }
    } else {
      throw new Error(`Định dạng trang không hợp lệ: "${part}". Ví dụ đúng: 1-5, 10`);
    }
  }

  const sorted = Array.from(set).sort((a, b) => a - b);
  if (sorted.length === 0) {
    throw new Error(`Không có trang nào nằm trong phạm vi 1–${totalPages}`);
  }
  return sorted;
}

class TranslationJobManager {
  private jobs = new Map<string, TranslationJobState>();
  private cancelledIds = new Set<string>();
  /** Phiên đã dịch xong, đang chờ trình duyệt dựng PDF */
  private awaiting = new Map<string, { bookDir: string; options: StartJobOptions }>();
  /** Trang do trình duyệt tách sẵn, chờ dịch */
  private pageQueues = new Map<
    string,
    { pages: ExtractedPage[]; done: boolean; lastPush: number; wake?: () => void }
  >();

  /** Trình duyệt gửi một lô trang đã tách; trả số trang đang chờ để trình duyệt tự điều tốc */
  public pushClientPages(jobId: string, pages: ExtractedPage[], done: boolean): number | null {
    const q = this.pageQueues.get(jobId);
    if (!q) return null;
    const job = this.jobs.get(jobId);
    const allowed = new Set(job?.pageNumbers ?? []);
    for (const p of pages) {
      if (p && typeof p.pageNumber === 'number' && allowed.has(p.pageNumber) && Array.isArray(p.blocks) && p.blocks.length < 5000) {
        q.pages.push(p);
      }
    }
    q.done = q.done || done;
    q.lastPush = Date.now();
    q.wake?.();
    return q.pages.length;
  }

  /** Cầu nối dịch qua trình duyệt cho từng phiên */
  private remotes = new Map<string, RemoteTranslator>();

  public async takeRemoteWork(jobId: string, max: number, waitMs: number) {
    const r = this.remotes.get(jobId);
    if (!r) return null;
    return r.take(max, waitMs);
  }

  public resolveRemoteWork(jobId: string, results: Array<{ id: number; text?: string; error?: string }>) {
    this.remotes.get(jobId)?.resolve(results);
  }

  private closeRemote(jobId: string) {
    this.remotes.get(jobId)?.close();
    this.remotes.delete(jobId);
  }
  public events = new EventEmitter();

  constructor() {
    this.events.setMaxListeners(100);
  }

  public getJob(jobId: string): TranslationJobState | undefined {
    return this.jobs.get(jobId);
  }

  public cancelJob(jobId: string): boolean {
    const job = this.jobs.get(jobId);
    if (!job) return false;
    if (job.status === 'completed' || job.status === 'error' || job.status === 'cancelled') {
      return false;
    }
    this.cancelledIds.add(jobId);
    this.closeRemote(jobId);
    this.pageQueues.get(jobId)?.wake?.();
    this.pageQueues.delete(jobId);
    job.status = 'cancelled';
    job.message = 'Đã hủy tiến trình dịch theo yêu cầu.';
    job.finishedAt = Date.now();
    this.emitUpdate(job);
    return true;
  }

  public startJob(options: StartJobOptions): TranslationJobState {
    const book = getBookById(options.bookId);
    if (!book) {
      throw new Error('Không tìm thấy sách PDF cần dịch');
    }

    const bookDir = getSafeBookDir(book.id);
    const origPath = path.join(bookDir, 'original.pdf');
    if (!fs.existsSync(origPath)) {
      throw new Error('Không tìm thấy tệp PDF gốc trên máy chủ');
    }

    const pageNumbers = parsePageRange(options.pageMode, options.customRange, book.total_pages);
    const jobId = `job_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;

    const job: TranslationJobState = {
      id: jobId,
      bookId: book.id,
      bookTitle: book.title,
      status: 'queued',
      percent: 0,
      currentPage: 0,
      totalSelectedPages: pageNumbers.length,
      pageNumbers,
      completedBlocks: 0,
      totalBlocks: 0,
      activeProvider: 'google',
      providerCounts: { google: 0, edge: 0, cache: 0, glossary: 0, fallback: 0 },
      hasBilingual: options.bilingual,
      clientTranslate: Boolean(options.clientTranslate),
      clientExtract: Boolean(options.clientExtract),
      message: 'Đang khởi tạo tiến trình trích xuất PDF…',
      startedAt: Date.now(),
      finishedAt: null,
      error: null,
    };

    this.jobs.set(jobId, job);
    // Tạo cầu nối ngay từ đầu để trình duyệt bắt đầu hỏi việc cả trong lúc máy chủ còn tách chữ
    if (options.clientTranslate) this.remotes.set(jobId, new RemoteTranslator());
    this.emitUpdate(job);

    // Chạy bất đồng bộ không chặn HTTP request
    if (options.clientExtract) {
      this.pageQueues.set(jobId, { pages: [], done: false, lastPush: Date.now() });
      void this.runClientPagesPipeline(job, bookDir, options);
    } else {
      void this.runJobPipeline(job, origPath, bookDir, options);
    }
    return job;
  }

  private emitUpdate(job: TranslationJobState) {
    this.events.emit(`job:${job.id}`, { ...job, providerCounts: { ...job.providerCounts } });
  }

  private isCancelled(jobId: string): boolean {
    return this.cancelledIds.has(jobId);
  }

  private async runJobPipeline(
    job: TranslationJobState,
    origPath: string,
    bookDir: string,
    options: StartJobOptions
  ) {
    try {
      const originalBytes = new Uint8Array(fs.readFileSync(origPath));
      const book = getBookById(job.bookId);

      // Bước 1: Trích xuất tọa độ từng lô 25 trang để tiết kiệm RAM cho sách 300+ trang
      job.status = 'extracting';
      job.percent = 3;
      job.message = `Đang trích xuất tọa độ và phân tích bố cục (${job.pageNumbers.length} trang)…`;
      this.emitUpdate(job);

      const extractedPages: ExtractedPage[] = [];
      const EXTRACT_BATCH = 25;
      for (let i = 0; i < job.pageNumbers.length; i += EXTRACT_BATCH) {
        if (this.isCancelled(job.id)) return;
        const batchNums = job.pageNumbers.slice(i, i + EXTRACT_BATCH);
        const batchPages = await extractPdfPages(originalBytes, batchNums);
        extractedPages.push(...batchPages);
        job.percent = Math.min(12, 3 + Math.round(((i + batchNums.length) / job.pageNumbers.length) * 9));
        this.emitUpdate(job);
      }

      // Đếm tổng khối cần dịch
      const translatablePerPage = extractedPages.map((ep) =>
        ep.blocks.filter((b) => {
          if (!isOverlayableBlock(b, ep)) return false; // Giữ nguyên TLTK, đầu/chân trang, chữ trên ảnh
          const src = b.role === 'toc' ? (b.tocTitle ?? b.text) : b.text;
          return !shouldSkipTranslation(src);
        })
      );

      job.totalBlocks = translatablePerPage.reduce((sum, list) => sum + list.length, 0);
      job.status = 'translating';
      job.percent = 14;
      job.message = `Bắt đầu dịch ${job.totalBlocks} khối văn bản trên ${extractedPages.length} trang…`;
      this.emitUpdate(job);

      // Bước 2: Dịch từng trang (xử lý song song 3 khối mỗi nhịp để nhanh và tránh 429)
      const pagePayloads: PageTranslationPayload[] = [];
      // Dịch qua trình duyệt: mỗi nhịp gửi nhiều khối hơn để bù độ trễ mạng
      const remote = this.remotes.get(job.id) ?? null;
      const CONCURRENCY = remote ? 16 : 3;

      for (let pIdx = 0; pIdx < extractedPages.length; pIdx++) {
        if (this.isCancelled(job.id)) return;

        const ep = extractedPages[pIdx];
        const blocksToTranslate = translatablePerPage[pIdx];
        job.currentPage = ep.pageNumber;

        const entries: TranslatedBlockEntry[] = new Array(blocksToTranslate.length);

        for (let bStart = 0; bStart < blocksToTranslate.length; bStart += CONCURRENCY) {
          if (this.isCancelled(job.id)) return;
          const slice = blocksToTranslate.slice(bStart, bStart + CONCURRENCY);

          await Promise.all(
            slice.map(async (blk, localIdx) => {
              const sourceText = blk.role === 'toc' ? (blk.tocTitle ?? blk.text) : blk.text;
              const res = await translationEngine.translateBlock(sourceText, options.useGlossary, remote?.translate);

              entries[bStart + localIdx] = {
                block: blk,
                translatedText: res.text,
              };

              job.completedBlocks += 1;
              job.activeProvider = res.provider;
              job.providerCounts[res.provider] = (job.providerCounts[res.provider] ?? 0) + 1;
            })
          );

          const progressRatio = job.totalBlocks > 0 ? job.completedBlocks / job.totalBlocks : 1;
          job.percent = Math.min(82, 14 + Math.round(progressRatio * 68));
          job.message = `Đang dịch trang ${ep.pageNumber} (${pIdx + 1}/${extractedPages.length}) — ${job.completedBlocks}/${job.totalBlocks} khối`;
          this.emitUpdate(job);
        }

        pagePayloads.push({
          pageNumber: ep.pageNumber,
          extracted: ep,
          entries: entries.filter(Boolean),
        });
      }

      if (this.isCancelled(job.id)) return;

      this.closeRemote(job.id);

      if (options.clientRender) {
        // Bước 3 (mới): lưu kết quả dịch, để trình duyệt người dùng tự dựng PDF (không tốn RAM máy chủ)
        fs.writeFileSync(
          path.join(bookDir, 'payloads.json'),
          JSON.stringify({ pageNumbers: job.pageNumbers, bilingual: options.bilingual, payloads: pagePayloads })
        );
        pagePayloads.length = 0;
        this.awaiting.set(job.id, { bookDir, options });
        job.status = 'awaiting_render';
        job.percent = 85;
        job.message = 'Đã dịch xong. Trình duyệt của bạn đang dựng sách PDF…';
        this.emitUpdate(job);
        return;
      }

      await this.renderOnServerFrom(job, bookDir, options, originalBytes, pagePayloads);
    } catch (err) {
      this.closeRemote(job.id);
      if (this.isCancelled(job.id)) return;
      const msg = err instanceof Error ? err.message : 'Đã xảy ra lỗi không xác định khi dịch PDF';
      job.status = 'error';
      job.error = msg;
      job.message = msg;
      job.finishedAt = Date.now();
      this.emitUpdate(job);
    }
  }

  /**
   * Chế độ nhẹ cho máy chủ: trình duyệt tách chữ và gửi từng lô trang; máy chủ dịch (kèm thuật ngữ, bộ đệm)
   * và ghi kết quả từng trang xuống ổ đĩa ngay, không giữ cả cuốn sách trong RAM.
   */
  private async runClientPagesPipeline(job: TranslationJobState, bookDir: string, options: StartJobOptions) {
    const q = this.pageQueues.get(job.id)!;
    const outPath = path.join(bookDir, 'payloads.json');
    let fd: number | null = null;
    try {
      job.status = 'extracting';
      job.percent = 3;
      job.message = `Trình duyệt của bạn đang tách chữ và bố cục (${job.pageNumbers.length} trang)…`;
      this.emitUpdate(job);

      fd = fs.openSync(outPath, 'w');
      fs.writeSync(
        fd,
        `{"pageNumbers":${JSON.stringify(job.pageNumbers)},"bilingual":${options.bilingual ? 'true' : 'false'},"payloads":[`
      );
      let first = true;
      let pagesDone = 0;
      const total = job.pageNumbers.length;
      const remote = this.remotes.get(job.id) ?? null;
      const CONCURRENCY = remote ? 16 : 3;
      const IDLE_LIMIT = 5 * 60_000;

      while (true) {
        if (this.isCancelled(job.id)) return;
        if (q.pages.length === 0) {
          if (q.done) break;
          if (Date.now() - q.lastPush > IDLE_LIMIT) {
            throw new Error('Trình duyệt ngừng gửi trang quá 5 phút (có thể đã đóng tab). Hãy mở lại và bấm dịch lại.');
          }
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 5000);
            q.wake = () => { clearTimeout(t); resolve(); };
          });
          q.wake = undefined;
          continue;
        }

        const ep = q.pages.shift()!;
        job.status = 'translating';
        job.currentPage = ep.pageNumber;
        const blocks = ep.blocks.filter((b) => {
          if (!isOverlayableBlock(b, ep)) return false;
          const src = b.role === 'toc' ? (b.tocTitle ?? b.text) : b.text;
          return !shouldSkipTranslation(src);
        });
        job.totalBlocks += blocks.length;
        const entries: TranslatedBlockEntry[] = new Array(blocks.length);

        for (let bStart = 0; bStart < blocks.length; bStart += CONCURRENCY) {
          if (this.isCancelled(job.id)) return;
          const slice = blocks.slice(bStart, bStart + CONCURRENCY);
          await Promise.all(
            slice.map(async (blk, localIdx) => {
              const sourceText = blk.role === 'toc' ? (blk.tocTitle ?? blk.text) : blk.text;
              const res = await translationEngine.translateBlock(sourceText, options.useGlossary, remote?.translate);
              entries[bStart + localIdx] = { block: blk, translatedText: res.text };
              job.completedBlocks += 1;
              job.activeProvider = res.provider;
              job.providerCounts[res.provider] = (job.providerCounts[res.provider] ?? 0) + 1;
            })
          );
        }

        const payload: PageTranslationPayload = { pageNumber: ep.pageNumber, extracted: ep, entries: entries.filter(Boolean) };
        fs.writeSync(fd, (first ? '' : ',') + JSON.stringify(payload));
        first = false;
        pagesDone += 1;
        job.percent = Math.min(84, 4 + Math.round((pagesDone / total) * 80));
        job.message = `Đang dịch trang ${ep.pageNumber} (${pagesDone}/${total}) — ${job.completedBlocks} khối`;
        this.emitUpdate(job);
      }

      fs.writeSync(fd, ']}');
      fs.closeSync(fd);
      fd = null;
      this.closeRemote(job.id);
      this.pageQueues.delete(job.id);

      this.awaiting.set(job.id, { bookDir, options });
      job.status = 'awaiting_render';
      job.percent = 85;
      job.message = 'Đã dịch xong. Trình duyệt của bạn đang dựng sách PDF…';
      this.emitUpdate(job);
    } catch (err) {
      if (fd !== null) { try { fs.closeSync(fd); } catch { /* ignore */ } }
      this.closeRemote(job.id);
      this.pageQueues.delete(job.id);
      if (this.isCancelled(job.id)) return;
      const msg = err instanceof Error ? err.message : 'Đã xảy ra lỗi khi dịch';
      job.status = 'error';
      job.error = msg;
      job.message = msg;
      job.finishedAt = Date.now();
      this.emitUpdate(job);
    }
  }

  /** Dựng PDF trên máy chủ (cách cũ, dùng làm dự phòng) */
  private async renderOnServerFrom(
    job: TranslationJobState,
    bookDir: string,
    options: StartJobOptions,
    originalBytes: Uint8Array,
    pagePayloads: PageTranslationPayload[]
  ) {
    job.status = 'rendering';
    job.percent = 85;
    job.message = 'Đang nhúng font tiếng Việt và vẽ đè giữ nguyên bố cục PDF…';
    this.emitUpdate(job);

    let lastEmit = 0;
    const viBytes = await renderTranslatedPdf(originalBytes, pagePayloads, false, (done, total) => {
      job.percent = 85 + Math.round((done / total) * 7);
      job.message = `Đang vẽ bản dịch lên trang ${done}/${total}…`;
      if (Date.now() - lastEmit > 1000 || done === total) { lastEmit = Date.now(); this.emitUpdate(job); }
    });
    pagePayloads.length = 0;

    let bilingualBytes: Uint8Array | null = null;
    if (options.bilingual) {
      if (this.isCancelled(job.id)) return;
      job.status = 'bilingual';
      job.percent = 93;
      job.message = 'Đang ghép trang Song ngữ (EN trái — VI phải)…';
      this.emitUpdate(job);
      bilingualBytes = await createBilingualPdf(originalBytes, viBytes, job.pageNumbers, (done, total) => {
        job.percent = 93 + Math.round((done / total) * 6);
        job.message = `Đang ghép trang Song ngữ ${done}/${total}…`;
        if (Date.now() - lastEmit > 1000) { lastEmit = Date.now(); this.emitUpdate(job); }
      });
    }
    this.saveAndFinalize(job, bookDir, options, viBytes, bilingualBytes);
  }

  /** Ghi file PDF kết quả, cập nhật thư viện và đánh dấu hoàn tất */
  private saveAndFinalize(
    job: TranslationJobState,
    bookDir: string,
    options: StartJobOptions,
    viBytes: Uint8Array | string,
    bilingualBytes: Uint8Array | string | null
  ) {
    // Dữ liệu là đường dẫn file tạm (trình duyệt gửi lên) thì chuyển file, không đọc vào RAM
    const put = (target: string, src: Uint8Array | string) => {
      if (typeof src !== 'string') return fs.writeFileSync(target, src);
      try { fs.renameSync(src, target); } catch { fs.copyFileSync(src, target); }
    };
    put(path.join(bookDir, 'translated_vi.pdf'), viBytes);
    const bilingualPath = path.join(bookDir, 'bilingual.pdf');
    if (bilingualBytes) {
      put(bilingualPath, bilingualBytes);
    } else if (fs.existsSync(bilingualPath)) {
      try { fs.unlinkSync(bilingualPath); } catch { /* ignore */ }
    }
    try { fs.unlinkSync(path.join(bookDir, 'payloads.json')); } catch { /* ignore */ }

    const rangeLabel =
      options.pageMode === 'all'
        ? `Toàn bộ (${job.pageNumbers.length} trang)`
        : options.pageMode === 'sample3'
          ? `Thử 3 trang (1–${job.pageNumbers.length})`
          : options.customRange || `${job.pageNumbers.length} trang`;

    const summaryParts: string[] = [];
    if (job.providerCounts.google > 0) summaryParts.push(`Google: ${job.providerCounts.google}`);
    if (job.providerCounts.edge > 0) summaryParts.push(`Edge: ${job.providerCounts.edge}`);
    if (job.providerCounts.cache > 0) summaryParts.push(`Cache: ${job.providerCounts.cache}`);
    if (job.providerCounts.glossary > 0) summaryParts.push(`Thuật ngữ: ${job.providerCounts.glossary}`);
    if (job.providerCounts.fallback > 0) summaryParts.push(`Dự phòng: ${job.providerCounts.fallback}`);

    const book = getBookById(job.bookId);
    if (book) {
      upsertBook({
        id: book.id,
        title: book.title,
        original_filename: book.original_filename,
        total_pages: book.total_pages,
        translated_pages: job.pageNumbers.length,
        page_range: rangeLabel,
        has_bilingual: bilingualBytes ? 1 : 0,
        is_sample: book.is_sample,
        status: 'completed',
        provider_summary: summaryParts.join(' · '),
      });
    }

    this.awaiting.delete(job.id);
    job.hasBilingual = Boolean(bilingualBytes);
    job.status = 'completed';
    job.percent = 100;
    job.finishedAt = Date.now();
    const secs = ((job.finishedAt - job.startedAt) / 1000).toFixed(1);
    job.message = `Hoàn tất dịch ${job.pageNumbers.length} trang trong ${secs} giây.`;
    this.emitUpdate(job);
  }

  /** Đường dẫn file kết quả dịch (JSON) cho trình duyệt dựng PDF */
  public getPayloadsPath(jobId: string): string | null {
    const w = this.awaiting.get(jobId);
    if (!w) return null;
    const p = path.join(w.bookDir, 'payloads.json');
    return fs.existsSync(p) ? p : null;
  }

  /** Trình duyệt gửi PDF đã dựng xong */
  public acceptClientResult(jobId: string, viBytes: Uint8Array | string, bilingualBytes: Uint8Array | string | null) {
    const job = this.jobs.get(jobId);
    const w = this.awaiting.get(jobId);
    if (!job || !w || job.status !== 'awaiting_render') throw new Error('Phiên dịch không ở trạng thái chờ dựng PDF');
    this.saveAndFinalize(job, w.bookDir, w.options, viBytes, w.options.bilingual ? bilingualBytes : null);
  }

  /** Trình duyệt không dựng được (máy yếu, lỗi): chuyển sang dựng trên máy chủ */
  public async renderOnServer(jobId: string) {
    const job = this.jobs.get(jobId);
    const w = this.awaiting.get(jobId);
    if (!job || !w || job.status !== 'awaiting_render') throw new Error('Phiên dịch không ở trạng thái chờ dựng PDF');
    try {
      const data = JSON.parse(fs.readFileSync(path.join(w.bookDir, 'payloads.json'), 'utf8'));
      const originalBytes = new Uint8Array(fs.readFileSync(path.join(w.bookDir, 'original.pdf')));
      await this.renderOnServerFrom(job, w.bookDir, w.options, originalBytes, data.payloads);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi dựng PDF trên máy chủ';
      job.status = 'error';
      job.error = msg;
      job.message = msg;
      job.finishedAt = Date.now();
      this.emitUpdate(job);
    }
  }
}

export const jobManager = new TranslationJobManager();
