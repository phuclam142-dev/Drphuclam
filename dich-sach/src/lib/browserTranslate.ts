// Dịch qua trình duyệt người dùng: lấy các đoạn máy chủ cần dịch, gọi Google Dịch (miễn phí, không cần khóa)
// bằng địa chỉ IP của chính người dùng, rồi gửi kết quả về máy chủ. Máy chủ vẫn lo bộ thuật ngữ và bộ nhớ đệm.
const GOOGLE = 'https://translate.googleapis.com/translate_a/single';
const PARALLEL = 4;

async function googleTranslate(text: string): Promise<string> {
  const url = `${GOOGLE}?${new URLSearchParams({ client: 'gtx', sl: 'en', tl: 'vi', dt: 't', q: text })}`;
  const r = await fetch(url);
  if (!r.ok) {
    const e = new Error(`Google HTTP ${r.status}`) as Error & { status?: number };
    e.status = r.status;
    throw e;
  }
  const data = (await r.json()) as unknown[];
  if (!Array.isArray(data) || !Array.isArray(data[0])) throw new Error('Phản hồi Google không hợp lệ');
  return (data[0] as unknown[])
    .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
    .join('');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Chạy đến khi máy chủ báo hết bước dịch (done) hoặc shouldStop() trả true */
export async function runBrowserTranslateLoop(jobId: string, shouldStop: () => boolean): Promise<void> {
  const base = `api/jobs/${encodeURIComponent(jobId)}`;
  let backoff = 0;
  while (!shouldStop()) {
    let q: { done: boolean; items: Array<{ id: number; text: string }> };
    try {
      const r = await fetch(`${base}/translate-queue?max=24`, { cache: 'no-store' });
      if (r.status === 404) return;
      q = await r.json();
    } catch {
      await sleep(2000);
      continue;
    }
    if (q.done) return;
    if (!q.items.length) continue;
    if (backoff) await sleep(backoff);

    const results: Array<{ id: number; text?: string; error?: string }> = [];
    let rateLimited = false;
    let next = 0;
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        while (next < q.items.length) {
          const it = q.items[next++];
          if (rateLimited) {
            results.push({ id: it.id, error: 'Google tạm giới hạn' });
            continue;
          }
          try {
            results.push({ id: it.id, text: await googleTranslate(it.text) });
          } catch (e) {
            const st = (e as { status?: number }).status;
            if (st === 429 || st === 403) rateLimited = true;
            results.push({ id: it.id, error: e instanceof Error ? e.message : 'lỗi' });
          }
        }
      })
    );
    // Bị Google giới hạn: nghỉ tăng dần; dịch trơn tru thì bỏ nghỉ
    backoff = rateLimited ? Math.min(15000, (backoff || 2000) * 2) : 0;
    try {
      await fetch(`${base}/translate-results`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ results }),
      });
    } catch {
      // máy chủ sẽ tự giao lại các đoạn chưa có kết quả
    }
  }
}
