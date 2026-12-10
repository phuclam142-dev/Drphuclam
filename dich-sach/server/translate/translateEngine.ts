import { getCachedTranslation, setCachedTranslation } from '../db.ts';
import { glossaryEngine } from '../text/glossary.ts';
import {
  cleanPdfEnglishText,
  matchDirectAcademicHeading,
  parseNumberedHeading,
  shouldSkipTranslation,
} from '../text/textFix.ts';

/** Hàm dịch qua trình duyệt người dùng (tùy chọn) */
export type RemoteTranslateFn = (text: string) => Promise<string>;

export type TranslationProvider = 'google' | 'edge' | 'cache' | 'glossary' | 'fallback';

export interface TranslateResult {
  text: string;
  provider: TranslationProvider;
  cleanedSource: string;
}

interface ProviderCircuit {
  failures: number;
  cooldownUntil: number;
  lastError: string | null;
  totalCalls: number;
  totalErrors: number;
}

const GOOGLE_ENDPOINT = 'https://translate.googleapis.com/translate_a/single';
const EDGE_AUTH_ENDPOINT = 'https://edge.microsoft.com/translate/auth';
const EDGE_TRANSLATE_ENDPOINT =
  'https://api-edge.cognitive.microsofttranslator.com/translate?from=en&to=vi&api-version=3.0';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';

// Một số tiêu đề ngắn chuẩn học thuật bổ sung để dịch chính xác tức thì
const SHORT_ACADEMIC_PHRASES: Record<string, string> = {
  'infections': 'Nhiễm trùng',
  'infection': 'Nhiễm trùng',
  'infectious diseases': 'Bệnh truyền nhiễm',
  'cardiology': 'Tim mạch học',
  'pulmonology': 'Hô hấp học',
  'nephrology': 'Thận học',
  'neurology': 'Thần kinh học',
  'gastroenterology': 'Tiêu hóa học',
  'endocrinology': 'Nội tiết học',
  'pharmacology': 'Dược lý học',
  'immunology': 'Miễn dịch học',
};

class FreeTranslationEngine {
  private circuits: Record<'google' | 'edge', ProviderCircuit> = {
    google: { failures: 0, cooldownUntil: 0, lastError: null, totalCalls: 0, totalErrors: 0 },
    edge: { failures: 0, cooldownUntil: 0, lastError: null, totalCalls: 0, totalErrors: 0 },
  };

  private edgeToken: string | null = null;
  private edgeTokenExpiresAt = 0;

  public getStatus() {
    const now = Date.now();
    return {
      google: {
        available: now >= this.circuits.google.cooldownUntil,
        cooldownSeconds: Math.max(0, Math.ceil((this.circuits.google.cooldownUntil - now) / 1000)),
        lastError: this.circuits.google.lastError,
        totalCalls: this.circuits.google.totalCalls,
        totalErrors: this.circuits.google.totalErrors,
      },
      edge: {
        available: now >= this.circuits.edge.cooldownUntil,
        cooldownSeconds: Math.max(0, Math.ceil((this.circuits.edge.cooldownUntil - now) / 1000)),
        lastError: this.circuits.edge.lastError,
        totalCalls: this.circuits.edge.totalCalls,
        totalErrors: this.circuits.edge.totalErrors,
      },
    };
  }

  public resetCircuits() {
    for (const key of ['google', 'edge'] as const) {
      this.circuits[key].failures = 0;
      this.circuits[key].cooldownUntil = 0;
      this.circuits[key].lastError = null;
    }
  }

  /**
   * Dịch hoàn chỉnh 1 khối văn bản y khoa với toàn bộ quy trình:
   * TextFix -> Direct Academic Heading -> Numbered Heading -> SQLite Cache -> Glossary Protect -> Google/Edge Failover -> Term Fixes -> SQLite Cache.
   */
  public async translateBlock(rawText: string, useGlossary = true, remote?: RemoteTranslateFn): Promise<TranslateResult> {
    const cleaned = cleanPdfEnglishText(rawText);
    if (shouldSkipTranslation(cleaned)) {
      return { text: cleaned, provider: 'cache', cleanedSource: cleaned };
    }

    // 1. Tiêu đề học thuật chuẩn (Contents -> Mục lục, Preface -> Lời nói đầu...)
    const directHeading = matchDirectAcademicHeading(cleaned);
    if (directHeading) {
      return { text: directHeading, provider: 'glossary', cleanedSource: cleaned };
    }

    // 2. Tiêu đề có đánh số ("Part III Infections" -> "Phần III. Nhiễm trùng")
    const numbered = parseNumberedHeading(cleaned);
    if (numbered) {
      if (!numbered.remainderEn) {
        return { text: numbered.prefixVi, provider: 'glossary', cleanedSource: cleaned };
      }
      const sub = await this.translateCoreText(numbered.remainderEn, useGlossary, remote);
      const formattedSub =
        sub.text.length > 0 ? sub.text.charAt(0).toUpperCase() + sub.text.slice(1) : '';
      return {
        text: `${numbered.prefixVi} ${formattedSub}`.trim(),
        provider: sub.provider,
        cleanedSource: cleaned,
      };
    }

    return this.translateCoreText(cleaned, useGlossary, remote);
  }

  private async translateCoreText(
    cleaned: string,
    useGlossary: boolean,
    remote?: RemoteTranslateFn
  ): Promise<TranslateResult> {
    const lower = cleaned.toLowerCase();
    if (SHORT_ACADEMIC_PHRASES[lower]) {
      return {
        text: SHORT_ACADEMIC_PHRASES[lower],
        provider: 'glossary',
        cleanedSource: cleaned,
      };
    }

    // Kiểm tra SQLite cache trước
    const cached = getCachedTranslation(cleaned);
    if (cached) {
      return {
        text: glossaryEngine.applyTermFixes(cached.text),
        provider: 'cache',
        cleanedSource: cleaned,
      };
    }

    // Nếu khớp 100% 1 thuật ngữ trong glossary
    if (useGlossary) {
      const exactTerm = glossaryEngine.exactMatch(cleaned);
      if (exactTerm) {
        const fixed = glossaryEngine.applyTermFixes(exactTerm);
        setCachedTranslation(cleaned, fixed, 'glossary');
        return { text: fixed, provider: 'glossary', cleanedSource: cleaned };
      }
    }

    // Bảo vệ thuật ngữ y khoa dài nhất trước bằng placeholder an toàn
    const protectedData = useGlossary
      ? glossaryEngine.protectTerms(cleaned)
      : { maskedText: cleaned, replacements: [] };

    // Tách đoạn quá dài thành các phần nhỏ <= 1200 ký tự
    const chunks = splitIntoSafeChunks(protectedData.maskedText, 1200);
    const translatedChunks: string[] = [];
    let finalProvider: TranslationProvider = 'google';

    for (const chunk of chunks) {
      const res = await this.translateChunkWithFailover(chunk, remote);
      translatedChunks.push(res.text);
      finalProvider = res.provider;
    }

    let merged = translatedChunks.join(' ');
    if (protectedData.replacements.length > 0) {
      merged = glossaryEngine.restoreTerms(merged, protectedData.replacements);
    }
    merged = glossaryEngine.applyTermFixes(merged);

    // Chỉ lưu vào SQLite cache nếu dịch thành công từ nguồn online
    if (finalProvider === 'google' || finalProvider === 'edge') {
      setCachedTranslation(cleaned, merged, finalProvider);
    }

    return { text: merged, provider: finalProvider, cleanedSource: cleaned };
  }

  private async translateChunkWithFailover(
    chunk: string,
    remote?: RemoteTranslateFn
  ): Promise<{ text: string; provider: TranslationProvider }> {
    // Ưu tiên dịch qua trình duyệt người dùng (Google Dịch bằng IP của họ, không bị chặn như máy chủ)
    if (remote) {
      try {
        const text = await remote(chunk);
        if (text && text.trim()) return { text, provider: 'google' };
      } catch {
        // trình duyệt không dịch được → máy chủ tự dịch như cũ
      }
    }

    const order: Array<'google' | 'edge'> = this.getProviderOrder();

    for (const provider of order) {
      if (!this.isProviderReady(provider)) continue;

      // Thử tối đa 2 lần (retry nhẹ 1 lần cho lỗi tạm thời)
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const translated =
            provider === 'google'
              ? await this.callGoogleFree(chunk)
              : await this.callEdgeFree(chunk);

          this.recordSuccess(provider);
          return { text: translated, provider };
        } catch (err) {
          const status = (err as { status?: number })?.status;
          const message = err instanceof Error ? err.message : String(err);

          // 429 / 403 -> mở circuit-breaker ngay, chuyển nguồn khác
          if (status === 429 || status === 403) {
            this.tripCircuit(provider, 60_000, `HTTP ${status} (tạm nghỉ 60s)`);
            break;
          }

          if (attempt === 0) {
            await delay(300);
          } else {
            this.recordFailure(provider, message);
          }
        }
      }
    }

    // Chế độ dự phòng an toàn: không bao giờ làm crash tiến trình nếu mất mạng
    return {
      text: glossaryEngine.offlineGlossaryFallback(chunk),
      provider: 'fallback',
    };
  }

  private getProviderOrder(): Array<'google' | 'edge'> {
    const now = Date.now();
    const gReady = now >= this.circuits.google.cooldownUntil;
    const eReady = now >= this.circuits.edge.cooldownUntil;
    if (gReady) return ['google', 'edge'];
    if (eReady) return ['edge', 'google'];
    // Nếu cả hai đang nghỉ, thử nguồn sắp hết nghỉ trước
    return this.circuits.google.cooldownUntil <= this.circuits.edge.cooldownUntil
      ? ['google', 'edge']
      : ['edge', 'google'];
  }

  private isProviderReady(provider: 'google' | 'edge'): boolean {
    return Date.now() >= this.circuits[provider].cooldownUntil;
  }

  private recordSuccess(provider: 'google' | 'edge') {
    this.circuits[provider].failures = 0;
    this.circuits[provider].lastError = null;
    this.circuits[provider].totalCalls += 1;
  }

  private recordFailure(provider: 'google' | 'edge', message: string) {
    const c = this.circuits[provider];
    c.failures += 1;
    c.totalErrors += 1;
    c.lastError = message;
    if (c.failures >= 3) {
      c.cooldownUntil = Date.now() + 45_000;
    }
  }

  private tripCircuit(provider: 'google' | 'edge', ms: number, reason: string) {
    const c = this.circuits[provider];
    c.failures += 1;
    c.totalErrors += 1;
    c.lastError = reason;
    c.cooldownUntil = Date.now() + ms;
  }

  /**
   * Nguồn 1: Google Translate miễn phí (không cần API key)
   */
  private async callGoogleFree(text: string): Promise<string> {
    const params = new URLSearchParams({
      client: 'gtx',
      sl: 'en',
      tl: 'vi',
      dt: 't',
      q: text,
    });

    const url = `${GOOGLE_ENDPOINT}?${params.toString()}`;
    const res = await fetchWithTimeout(url, {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json,text/plain,*/*',
      },
    }, 9000);

    if (!res.ok) {
      const error = new Error(`Google Translate HTTP ${res.status}`) as Error & { status?: number };
      error.status = res.status;
      throw error;
    }

    const data = (await res.json()) as unknown[];
    if (!Array.isArray(data) || !Array.isArray(data[0])) {
      throw new Error('Phản hồi Google Translate không hợp lệ');
    }

    const parts: string[] = [];
    for (const seg of data[0] as unknown[]) {
      if (Array.isArray(seg) && typeof seg[0] === 'string') {
        parts.push(seg[0]);
      }
    }
    const output = parts.join('').trim();
    if (!output) throw new Error('Google Translate trả về chuỗi rỗng');
    return output;
  }

  /**
   * Nguồn 2: Microsoft Edge Translate miễn phí (JWT từ edge.microsoft.com/translate/auth)
   */
  private async getEdgeJwt(): Promise<string> {
    if (this.edgeToken && Date.now() < this.edgeTokenExpiresAt) {
      return this.edgeToken;
    }
    const res = await fetchWithTimeout(EDGE_AUTH_ENDPOINT, {
      method: 'GET',
      headers: { 'User-Agent': USER_AGENT },
    }, 8000);

    if (!res.ok) {
      const error = new Error(`Edge Auth HTTP ${res.status}`) as Error & { status?: number };
      error.status = res.status;
      throw error;
    }
    const token = (await res.text()).trim();
    if (!token) throw new Error('Không lấy được Edge JWT token');
    this.edgeToken = token;
    this.edgeTokenExpiresAt = Date.now() + 8 * 60 * 1000;
    return token;
  }

  private async callEdgeFree(text: string): Promise<string> {
    const token = await this.getEdgeJwt();
    const res = await fetchWithTimeout(EDGE_TRANSLATE_ENDPOINT, {
      method: 'POST',
      headers: {
        'User-Agent': USER_AGENT,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify([{ Text: text }]),
    }, 9000);

    if (res.status === 401) {
      // Token hết hạn -> xóa cache token và báo lỗi để retry lấy lại
      this.edgeToken = null;
      this.edgeTokenExpiresAt = 0;
    }

    if (!res.ok) {
      const error = new Error(`Edge Translate HTTP ${res.status}`) as Error & { status?: number };
      error.status = res.status;
      throw error;
    }

    const data = (await res.json()) as Array<{
      translations?: Array<{ text?: string }>;
    }>;
    const translated = data?.[0]?.translations?.[0]?.text?.trim();
    if (!translated) {
      throw new Error('Edge Translate trả về chuỗi rỗng');
    }
    return translated;
  }
}

function splitIntoSafeChunks(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text];
  const sentences = text.split(/(?<=[.!?])\s+/);
  const chunks: string[] = [];
  let current = '';

  for (const s of sentences) {
    if ((current + ' ' + s).trim().length > maxLen && current.length > 0) {
      chunks.push(current.trim());
      current = s;
    } else {
      current = (current ? current + ' ' : '') + s;
    }
  }
  if (current.trim()) {
    chunks.push(current.trim());
  }
  return chunks.length > 0 ? chunks : [text];
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const translationEngine = new FreeTranslationEngine();
