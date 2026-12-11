import { db } from '../db.ts';

export interface GlossaryRow {
  id: number;
  en: string;
  vi: string;
  category: string;
  curated: string;
  source: string;
}

export interface TermFixRow {
  id: number;
  wrong: string;
  right: string;
  note: string;
  source: string;
}

interface IndexedTerm {
  enLower: string;
  vi: string;
  words: string[];
  length: number;
}

/**
 * Bộ máy thuật ngữ y khoa tối ưu hóa cho 16.422+ dòng CSV:
 * - Lọc curated=YES
 * - Lập chỉ mục theo từ đầu tiên (first-word index)
 * - Sắp xếp cụm dài nhất trước trong mỗi bucket để thay thế longest-match-first
 * - Dùng placeholder an toàn không bị Google/Edge Translate biến đổi
 */
class MedicalGlossaryEngine {
  private firstWordIndex = new Map<string, IndexedTerm[]>();
  private termFixes: Array<{ pattern: RegExp; right: string }> = [];
  private loaded = false;
  private indexedCount = 0;

  public reload(): void {
    this.firstWordIndex.clear();
    const rows = db
      .prepare(
        `SELECT en, en_lower, vi FROM GlossaryTerms
         WHERE UPPER(curated) = 'YES' AND LENGTH(TRIM(en)) >= 2 AND LENGTH(TRIM(vi)) >= 1`
      )
      .all() as Array<{ en: string; en_lower: string; vi: string }>;

    let count = 0;
    for (const row of rows) {
      const normalized = row.en_lower.replace(/\s+/g, ' ').trim();
      if (!normalized) continue;
      const words = tokenizeLower(normalized);
      if (words.length === 0) continue;

      const first = words[0];
      const bucket = this.firstWordIndex.get(first) ?? [];
      bucket.push({
        enLower: normalized,
        vi: row.vi.trim(),
        words,
        length: normalized.length,
      });
      this.firstWordIndex.set(first, bucket);
      count++;
    }

    // Sắp xếp mỗi bucket theo số từ giảm dần rồi độ dài ký tự giảm dần (cụm dài nhất trước)
    for (const [, bucket] of this.firstWordIndex) {
      bucket.sort((a, b) => b.words.length - a.words.length || b.length - a.length);
    }

    const fixRows = db
      .prepare('SELECT wrong, right FROM TermFixes ORDER BY LENGTH(wrong) DESC')
      .all() as Array<{ wrong: string; right: string }>;

    this.termFixes = fixRows
      .filter((r) => r.wrong.trim().length > 0)
      .map((r) => ({
        pattern: new RegExp(escapeRegex(r.wrong.trim()), 'gi'),
        right: r.right.trim(),
      }));

    this.indexedCount = count;
    this.loaded = true;
  }

  private ensureLoaded(): void {
    if (!this.loaded) {
      this.reload();
    }
  }

  public getIndexedTermCount(): number {
    this.ensureLoaded();
    return this.indexedCount;
  }

  /**
   * Kiểm tra khớp toàn bộ chuỗi với 1 thuật ngữ trong từ điển (không cần gọi dịch máy).
   */
  public exactMatch(text: string): string | null {
    this.ensureLoaded();
    const trimmed = text.trim();
    const lower = trimmed.toLowerCase().replace(/\s+/g, ' ');
    const words = tokenizeLower(lower);
    if (words.length === 0) return null;

    const bucket = this.firstWordIndex.get(words[0]);
    if (!bucket) return null;

    for (const entry of bucket) {
      if (entry.enLower === lower) {
        return matchCase(trimmed, entry.vi);
      }
    }
    return null;
  }

  /**
   * Thay thế thuật ngữ y khoa dài nhất trước bằng placeholder an toàn trước khi gửi dịch.
   */
  public protectTerms(text: string): {
    maskedText: string;
    replacements: Array<{ token: string; vi: string; original: string }>;
  } {
    this.ensureLoaded();
    if (!text.trim() || this.firstWordIndex.size === 0) {
      return { maskedText: text, replacements: [] };
    }

    // Tách token giữ nguyên vị trí ký tự (từ gồm chữ/số/gạch nối nội từ)
    const tokenRegex = /[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*/g;
    const tokens: Array<{ raw: string; lower: string; start: number; end: number }> = [];
    let m: RegExpExecArray | null;
    while ((m = tokenRegex.exec(text)) !== null) {
      tokens.push({
        raw: m[0],
        lower: m[0].toLowerCase(),
        start: m.index,
        end: m.index + m[0].length,
      });
    }

    if (tokens.length === 0) {
      return { maskedText: text, replacements: [] };
    }

    const matches: Array<{ start: number; end: number; vi: string; original: string }> = [];
    let i = 0;
    while (i < tokens.length) {
      const bucket = this.firstWordIndex.get(tokens[i].lower);
      let matched = false;

      if (bucket) {
        for (const entry of bucket) {
          const wLen = entry.words.length;
          if (i + wLen > tokens.length) continue;

          // Kiểm tra tất cả từ khớp và giữa chúng chỉ là khoảng trắng
          let ok = true;
          for (let k = 0; k < wLen; k++) {
            if (tokens[i + k].lower !== entry.words[k]) {
              ok = false;
              break;
            }
            if (k > 0) {
              const gap = text.slice(tokens[i + k - 1].end, tokens[i + k].start);
              if (!/^\s+$/.test(gap)) {
                ok = false;
                break;
              }
            }
          }

          if (ok) {
            const start = tokens[i].start;
            const end = tokens[i + wLen - 1].end;
            const original = text.slice(start, end);
            matches.push({ start, end, vi: entry.vi, original });
            i += wLen;
            matched = true;
            break;
          }
        }
      }

      if (!matched) i++;
    }

    if (matches.length === 0) {
      return { maskedText: text, replacements: [] };
    }

    // Dựng lại chuỗi với mã placeholder an toàn không bị dịch máy làm hỏng
    let result = '';
    let cursor = 0;
    const replacements: Array<{ token: string; vi: string; original: string }> = [];

    matches.forEach((hit, idx) => {
      result += text.slice(cursor, hit.start);
      const token = `ZXQ${String(idx + 1).padStart(4, '0')}QXZ`;
      replacements.push({ token, vi: hit.vi, original: hit.original });
      result += token;
      cursor = hit.end;
    });
    result += text.slice(cursor);

    return { maskedText: result, replacements };
  }

  /**
   * Khôi phục placeholder về thuật ngữ tiếng Việt chuẩn (chịu lỗi khoảng trắng / đổi hoa thường từ máy dịch).
   */
  public restoreTerms(
    translatedText: string,
    replacements: Array<{ token: string; vi: string; original: string }>
  ): string {
    let output = translatedText;
    for (const rep of replacements) {
      const codeNum = rep.token.slice(3, 7);
      const flexiblePattern = new RegExp(`z\\s*x\\s*q\\s*${codeNum}\\s*q\\s*x\\s*z`, 'gi');
      output = output.replace(flexiblePattern, (matched, offset, full) => {
        const atSentenceStart =
          offset === 0 || /[.!?:\n]\s*$/.test(String(full).slice(0, offset));
        const shouldCapitalize = atSentenceStart || isTitleOrSentenceCased(rep.original);
        return shouldCapitalize ? capitalizeVietnamese(rep.vi) : rep.vi;
      });
    }
    return output;
  }

  /**
   * Áp dụng hậu kiểm `term_fixes` sau khi dịch máy.
   */
  public applyTermFixes(vietnameseText: string): string {
    this.ensureLoaded();
    let out = vietnameseText;
    for (const fix of this.termFixes) {
      out = out.replace(fix.pattern, (matched) => matchCase(matched, fix.right));
    }
    // Chuẩn hóa khoảng trắng quanh dấu câu
    out = out
      .replace(/\s+([.,;:!?])/g, '$1')
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')')
      .replace(/\s{2,}/g, ' ')
      .trim();
    return out;
  }

  /**
   * Dịch dự phòng cục bộ khi mất mạng hoàn toàn: thay tối đa thuật ngữ đã biết.
   */
  public offlineGlossaryFallback(englishText: string): string {
    const { maskedText, replacements } = this.protectTerms(englishText);
    if (replacements.length === 0) return englishText;
    return this.applyTermFixes(this.restoreTerms(maskedText, replacements));
  }
}

export const glossaryEngine = new MedicalGlossaryEngine();

function tokenizeLower(str: string): string[] {
  return str.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? [];
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isTitleOrSentenceCased(original: string): boolean {
  if (!original) return false;
  const first = original[0];
  return first === first.toUpperCase() && first !== first.toLowerCase();
}

function capitalizeVietnamese(str: string): string {
  if (!str) return str;
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function matchCase(source: string, target: string): string {
  if (!source || !target) return target;
  if (source === source.toUpperCase() && source.length > 3 && /[A-Z]/.test(source)) {
    return target.toUpperCase();
  }
  const first = source[0];
  if (first === first.toUpperCase() && first !== first.toLowerCase()) {
    return capitalizeVietnamese(target);
  }
  return target;
}

/**
 * Parser CSV an toàn, hỗ trợ dấu ngoặc kép, dấu phẩy bên trong ô và BOM UTF-8.
 * Chạy nhanh cho 16.422+ dòng trong < 250ms.
 */
export function parseCsvRecords(content: string): string[][] {
  const clean = content.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && clean[i + 1] === '\n') i++;
        row.push(field.trim());
        if (row.some((cell) => cell.length > 0)) {
          rows.push(row);
        }
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Nhập nhanh `glossary_en_vi_full.csv` (hỗ trợ 16.422+ dòng, lọc curated=YES nếu có cột curated).
 */
export function importGlossaryCsv(csvContent: string): {
  totalRows: number;
  importedCount: number;
  skippedUncurated: number;
} {
  const records = parseCsvRecords(csvContent);
  if (records.length === 0) {
    return { totalRows: 0, importedCount: 0, skippedUncurated: 0 };
  }

  // Phát hiện header
  const firstRow = records[0].map((c) => c.toLowerCase().trim());
  let enIdx = 0;
  let viIdx = 1;
  let curatedIdx = -1;
  let categoryIdx = -1;
  let startRow = 0;

  const hasHeader = firstRow.some((h) =>
    ['en', 'english', 'source', 'term', 'en_term', 'vi', 'vietnamese', 'target', 'curated'].includes(h)
  );

  if (hasHeader) {
    startRow = 1;
    const foundEn = firstRow.findIndex((h) =>
      ['en', 'english', 'source', 'term', 'en_term', 'src'].includes(h)
    );
    const foundVi = firstRow.findIndex((h) =>
      ['vi', 'vietnamese', 'target', 'translation', 'vi_term', 'dst'].includes(h)
    );
    const foundCurated = firstRow.findIndex((h) => h === 'curated' || h === 'is_curated');
    const foundCat = firstRow.findIndex((h) =>
      ['category', 'specialty', 'domain', 'group', 'topic'].includes(h)
    );
    if (foundEn >= 0) enIdx = foundEn;
    if (foundVi >= 0) viIdx = foundVi;
    if (foundCurated >= 0) curatedIdx = foundCurated;
    if (foundCat >= 0) categoryIdx = foundCat;
  }

  const upsert = db.prepare(
    `INSERT INTO GlossaryTerms (en, en_lower, vi, category, curated, source)
     VALUES (?, ?, ?, ?, ?, 'csv')
     ON CONFLICT(en_lower) DO UPDATE SET
       en = excluded.en,
       vi = excluded.vi,
       category = excluded.category,
       curated = excluded.curated,
       source = 'csv'`
  );

  let importedCount = 0;
  let skippedUncurated = 0;
  const totalRows = records.length - startRow;

  const tx = db.transaction(() => {
    for (let i = startRow; i < records.length; i++) {
      const cols = records[i];
      const en = (cols[enIdx] ?? '').trim();
      const vi = (cols[viIdx] ?? '').trim();
      if (!en || !vi) continue;

      const curatedVal = curatedIdx >= 0 ? (cols[curatedIdx] ?? '').trim().toUpperCase() : 'YES';
      const isCurated = curatedVal === 'YES' || curatedVal === 'TRUE' || curatedVal === '1' || curatedIdx < 0;
      if (!isCurated) {
        skippedUncurated++;
        continue;
      }

      const category = categoryIdx >= 0 && cols[categoryIdx] ? cols[categoryIdx].trim() : 'CSV Y khoa';
      upsert.run(en, en.toLowerCase(), vi, category, 'YES');
      importedCount++;
    }
  });
  tx();
  glossaryEngine.reload();

  return { totalRows, importedCount, skippedUncurated };
}

/**
 * Nạp bộ thuật ngữ mặc định của BS Lâm (seed/glossary_en_vi_full.csv, 16.422 thuật ngữ) cho mọi người dùng.
 * Theo yêu cầu của BS Lâm: áp dụng TOÀN BỘ khi dịch (curated=YES cho mọi dòng).
 * Không ghi đè thuật ngữ người dùng đã tự thêm/sửa (source='manual').
 */
/**
 * Nạp bộ thuật ngữ từ CSV vào CSDL.
 * - source 'seed' (bộ của BS Lâm): ghi đè bản cũ, trừ thuật ngữ người dùng tự sửa (manual).
 * - source khác (nguồn mở bên ngoài): chỉ thêm thuật ngữ CHƯA có, không ghi đè bộ của BS Lâm hay của người dùng.
 */
export function seedGlossaryFromCsv(
  csvContent: string,
  source = 'seed'
): { seeded: number; curated: number } {
  const records = parseCsvRecords(csvContent);
  if (records.length < 2) return { seeded: 0, curated: 0 };
  const header = records[0].map((c) => c.replace(/^\uFEFF/, '').toLowerCase().trim());
  const enIdx = Math.max(0, header.indexOf('en'));
  const viIdx = header.indexOf('vi') >= 0 ? header.indexOf('vi') : 1;
  const catIdx = header.indexOf('domain') >= 0 ? header.indexOf('domain') : header.indexOf('category');

  const upsert =
    source === 'seed'
      ? db.prepare(
          `INSERT INTO GlossaryTerms (en, en_lower, vi, category, curated, source)
           VALUES (?, ?, ?, ?, ?, 'seed')
           ON CONFLICT(en_lower) DO UPDATE SET
             en = excluded.en,
             vi = excluded.vi,
             category = excluded.category,
             curated = excluded.curated,
             source = 'seed'
           WHERE GlossaryTerms.source <> 'manual'`
        )
      : db.prepare(
          `INSERT INTO GlossaryTerms (en, en_lower, vi, category, curated, source)
           VALUES (?, ?, ?, ?, ?, '${source.replace(/[^a-z0-9_-]/gi, '')}')
           ON CONFLICT(en_lower) DO NOTHING`
        );

  let seeded = 0;
  let curated = 0;
  const tx = db.transaction(() => {
    for (let i = 1; i < records.length; i++) {
      const cols = records[i];
      const en = (cols[enIdx] ?? '').trim();
      const vi = (cols[viIdx] ?? '').trim();
      if (!en || !vi) continue;
      if (en.length < 3) continue;
      const category = (catIdx >= 0 && cols[catIdx] ? cols[catIdx].trim() : '') || 'Thuật ngữ BS Lâm';
      upsert.run(en, en.toLowerCase(), vi, category, 'YES');
      seeded++;
      curated++;
    }
  });
  tx();
  glossaryEngine.reload();
  return { seeded, curated };
}

/**
 * Nhập `term_fixes.csv` (định dạng `wrong,right[,note]`).
 */
export function importTermFixesCsv(csvContent: string): {
  totalRows: number;
  importedCount: number;
} {
  const records = parseCsvRecords(csvContent);
  if (records.length === 0) return { totalRows: 0, importedCount: 0 };

  const firstRow = records[0].map((c) => c.toLowerCase().trim());
  let wrongIdx = 0;
  let rightIdx = 1;
  let noteIdx = 2;
  let startRow = 0;

  if (firstRow.includes('wrong') || firstRow.includes('right')) {
    startRow = 1;
    const fW = firstRow.indexOf('wrong');
    const fR = firstRow.indexOf('right');
    const fN = firstRow.findIndex((h) => h === 'note' || h === 'reason');
    if (fW >= 0) wrongIdx = fW;
    if (fR >= 0) rightIdx = fR;
    if (fN >= 0) noteIdx = fN;
  }

  const upsert = db.prepare(
    `INSERT INTO TermFixes (wrong, wrong_lower, right, note, source)
     VALUES (?, ?, ?, ?, 'csv')
     ON CONFLICT(wrong_lower) DO UPDATE SET
       wrong = excluded.wrong,
       right = excluded.right,
       note = excluded.note,
       source = 'csv'`
  );

  let importedCount = 0;
  const totalRows = records.length - startRow;

  const tx = db.transaction(() => {
    for (let i = startRow; i < records.length; i++) {
      const cols = records[i];
      const wrong = (cols[wrongIdx] ?? '').trim();
      const right = (cols[rightIdx] ?? '').trim();
      const note = (cols[noteIdx] ?? '').trim();
      if (!wrong || !right) continue;
      upsert.run(wrong, wrong.toLowerCase(), right, note);
      importedCount++;
    }
  });
  tx();
  glossaryEngine.reload();

  return { totalRows, importedCount };
}
