/**
 * Cầu nối dịch qua trình duyệt người dùng: máy chủ xếp các đoạn (đã che thuật ngữ) vào hàng đợi,
 * trình duyệt lấy về, gọi Google Dịch bằng IP của chính người dùng, rồi gửi kết quả lại.
 * Trình duyệt không còn hỏi (đóng tab, mất mạng) thì đoạn bị từ chối và máy chủ tự dịch bằng nguồn của mình.
 */
interface Item {
  id: number;
  text: string;
  resolve: (t: string) => void;
  reject: (e: Error) => void;
  handedAt: number;
  errors: number;
  timer: ReturnType<typeof setTimeout>;
}

const CLIENT_GONE_MS = 45_000; // quá lâu không thấy trình duyệt hỏi hàng đợi → coi như đã rời
const ITEM_TIMEOUT_MS = 5 * 60_000; // một đoạn chờ quá lâu → để máy chủ tự dịch
const MAX_ERRORS = 4; // trình duyệt báo lỗi quá số lần này (Google giới hạn kéo dài) → máy chủ tự dịch
const REHAND_MS = 30_000; // đã giao mà chưa có kết quả → giao lại

export class RemoteTranslator {
  private seq = 0;
  private items = new Map<number, Item>();
  private lastPoll = Date.now();
  private closed = false;
  private waiters: Array<() => void> = [];

  translate = (text: string): Promise<string> => {
    if (this.closed || Date.now() - this.lastPoll > CLIENT_GONE_MS) {
      return Promise.reject(new Error('Trình duyệt không còn kết nối'));
    }
    return new Promise<string>((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(() => {
        if (this.items.delete(id)) reject(new Error('Hết thời gian chờ trình duyệt dịch'));
      }, ITEM_TIMEOUT_MS);
      this.items.set(id, { id, text, resolve, reject, handedAt: 0, errors: 0, timer });
      this.waiters.splice(0).forEach((w) => w());
    });
  };

  /** Trình duyệt lấy việc: chờ tối đa waitMs nếu hàng đợi trống */
  async take(max: number, waitMs: number): Promise<Array<{ id: number; text: string }>> {
    this.lastPoll = Date.now();
    const pick = () => {
      const now = Date.now();
      const out: Array<{ id: number; text: string }> = [];
      for (const it of this.items.values()) {
        if (out.length >= max) break;
        if (it.handedAt === 0 || now - it.handedAt > REHAND_MS) {
          it.handedAt = now;
          out.push({ id: it.id, text: it.text });
        }
      }
      return out;
    };
    let got = pick();
    if (got.length === 0 && waitMs > 0 && !this.closed) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, waitMs);
        this.waiters.push(() => { clearTimeout(t); resolve(); });
      });
      got = pick();
    }
    this.lastPoll = Date.now();
    return got;
  }

  /** Trình duyệt trả kết quả (text) hoặc báo lỗi (error) cho từng đoạn */
  resolve(results: Array<{ id: number; text?: string; error?: string }>) {
    this.lastPoll = Date.now();
    for (const r of results) {
      const it = this.items.get(r.id);
      if (!it) continue;
      if (typeof r.text === 'string' && r.text.trim()) {
        this.items.delete(r.id);
        clearTimeout(it.timer);
        it.resolve(r.text);
      } else if (++it.errors < MAX_ERRORS) {
        it.handedAt = 0; // xếp lại hàng, trình duyệt thử lại sau khi nghỉ
      } else {
        this.items.delete(r.id);
        clearTimeout(it.timer);
        it.reject(new Error(r.error || 'Trình duyệt không dịch được đoạn này'));
      }
    }
  }

  close() {
    this.closed = true;
    for (const it of this.items.values()) {
      clearTimeout(it.timer);
      it.reject(new Error('Phiên dịch đã kết thúc'));
    }
    this.items.clear();
    this.waiters.splice(0).forEach((w) => w());
  }
}
