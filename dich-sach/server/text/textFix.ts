/**
 * TextFix: Tiền xử lý văn bản y khoa trích xuất từ PDF trước khi dịch
 * và chuẩn hóa tiêu đề học thuật chuẩn tiếng Việt.
 */

// Các tiêu đề chuẩn học thuật được ánh xạ trực tiếp (exact match, case-insensitive)
const EXACT_HEADING_MAP: Record<string, string> = {
  'contents': 'Mục lục',
  'table of contents': 'Mục lục',
  'brief contents': 'Mục lục tóm tắt',
  'detailed contents': 'Mục lục chi tiết',
  'preface': 'Lời nói đầu',
  'foreword': 'Lời tựa',
  'references': 'Tài liệu tham khảo',
  'selected references': 'Tài liệu tham khảo chọn lọc',
  'further reading': 'Tài liệu đọc thêm',
  'bibliography': 'Tài liệu tham khảo',
  'index': 'Chỉ mục',
  'subject index': 'Chỉ mục chủ đề',
  'appendix': 'Phụ lục',
  'appendices': 'Các phụ lục',
  'acknowledgments': 'Lời cảm ơn',
  'acknowledgements': 'Lời cảm ơn',
  'contributors': 'Danh sách tác giả đóng góp',
  'introduction': 'Giới thiệu',
  'overview': 'Tổng quan',
  'summary': 'Tóm tắt',
  'conclusion': 'Kết luận',
  'conclusions': 'Kết luận',
  'abbreviations': 'Danh mục chữ viết tắt',
  'list of abbreviations': 'Danh mục chữ viết tắt',
  'glossary': 'Bảng thuật ngữ',
  'clinical pearls': 'Điểm nhấn lâm sàng',
  'key points': 'Điểm chính',
};

// Sửa các từ hay bị vỡ do kerning PDF
const KERNING_WORD_REPAIRS: Array<[RegExp, string]> = [
  [/\bPref\s+ace\b/gi, 'Preface'],
  [/\bFore\s+word\b/gi, 'Foreword'],
  [/\bCon\s+tents\b/gi, 'Contents'],
  [/\bRef\s+erences\b/gi, 'References'],
  [/\bCh\s+apter\b/gi, 'Chapter'],
  [/\bT\s+able\b/g, 'Table'],
  [/\bF\s+igure\b/g, 'Figure'],
  [/\bIn\s*fl\s+ammat/gi, 'Inflammat'],
  [/\bIn\s*fi\s+ltrat/gi, 'Infiltrat'],
  [/\bEf\s*fi\s+cac/gi, 'Efficac'],
  [/\bEf\s*fi\s+cien/gi, 'Efficien'],
  [/\bEf\s*fe\s+ct/gi, 'Effect'],
  [/\bAf\s*fe\s+ct/gi, 'Affect'],
  [/\bDif\s*fe\s+rent/gi, 'Different'],
  [/\bDif\s*fi\s+cult/gi, 'Difficult'],
  [/\bSuf\s*fi\s+cien/gi, 'Sufficien'],
  [/\bSigni\s*fi\s+cant/gi, 'Significant'],
  [/\bIdenti\s*fi\s+cation/gi, 'Identification'],
  [/\bClassi\s*fi\s+cation/gi, 'Classification'],
  [/\bSpeci\s*fi\s+c/gi, 'Specific'],
  [/\bDe\s*fi\s+nit/gi, 'Definit'],
  [/\bDe\s*fi\s+cien/gi, 'Deficien'],
  [/\bPro\s*fi\s+le/gi, 'Profile'],
  [/\bIn\s*fe\s+ction/gi, 'Infection'],
  [/\bFl\s+uid\b/g, 'Fluid'],
  [/\bfl\s+uid\b/g, 'fluid'],
  [/\bFi\s+brosis\b/g, 'Fibrosis'],
  [/\bfi\s+brosis\b/g, 'fibrosis'],
  [/\bFi\s+brin/g, 'Fibrin'],
  [/\bfi\s+brin/g, 'fibrin'],
  [/\bMicro\s*fl\s+ora\b/gi, 'Microflora'],
  [/\bPatho\s+physiology\b/gi, 'Pathophysiology'],
  [/\bAnti\s+microbial\b/gi, 'Antimicrobial'],
  [/\bCardio\s+vascular\b/gi, 'Cardiovascular'],
  [/\bPulmo\s+nary\b/gi, 'Pulmonary'],
];

/**
 * Vá chữ ghép Unicode (ﬁ, ﬂ, ﬀ, ﬃ, ﬄ, ﬅ, ﬆ) kể cả khi PDF chèn khoảng trắng quanh nó.
 * Ví dụ:
 *   "Inﬂ ammatory" -> "Inflammatory"
 *   "ﬁ brosis"     -> "fibrosis"
 *   "ef ﬁ cacy"    -> "efficacy"
 *   "microﬂ ora"   -> "microflora"
 */
export function fixLigatures(input: string): string {
  let s = input;

  // 1. Khi ligature dính liền sau chữ cái (không có khoảng trắng trước nó), kể cả bị tách sau nó:
  //    "Inﬂ ammatory" -> "Inflammatory", "microﬂ ora" -> "microflora"
  s = s.replace(/([A-Za-z])([\uFB00-\uFB06])\s*([a-z]+)/g, (_, prev, lig, rest) => {
    return prev + expandSingleLigature(lig) + rest;
  });

  // 2. Các tiền tố ngắn thường bị tách khoảng trắng trước ligature trong PDF:
  //    "ef ﬁ cacy" -> "efficacy", "in ﬂ ammatory" -> "inflammatory", "dif ﬁ cult" -> "difficult"
  const splitPrefixes =
    '(ef|in|de|di|dif|af|of|su|suf|re|un|co|pro|micro|speci|signi|identi|classi|modi|certi|justi|noti|veri)';
  s = s.replace(
    new RegExp(`\\b${splitPrefixes}\\s+([\\uFB00-\\uFB06])\\s*([a-z]+)`, 'gi'),
    (_, pre, lig, rest) => pre + expandSingleLigature(lig) + rest
  );

  // 3. Khi ligature đứng đầu từ nhưng bị tách khỏi phần sau: "ﬁ brosis" -> "fibrosis", "ﬂ uid" -> "fluid"
  s = s.replace(/(^|[\s([{"'–—-])([\uFB00-\uFB06])\s+([a-z]{2,})/g, (_, lead, lig, rest) => {
    return lead + expandSingleLigature(lig) + rest;
  });

  // 4. Thay mọi ligature còn lại
  s = s
    .replace(/\uFB00/g, 'ff')
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl')
    .replace(/\uFB05/g, 'ft')
    .replace(/\uFB06/g, 'st');

  return s;
}

function expandSingleLigature(ch: string): string {
  switch (ch) {
    case '\uFB00': return 'ff';
    case '\uFB01': return 'fi';
    case '\uFB02': return 'fl';
    case '\uFB03': return 'ffi';
    case '\uFB04': return 'ffl';
    case '\uFB05': return 'ft';
    case '\uFB06': return 'st';
    default: return ch;
  }
}

/**
 * Nối từ bị ngắt dòng bằng dấu gạch nối ("inflam-\nmation" -> "inflammation")
 * nhưng giữ nguyên các từ ghép thật có dấu gạch nối như "broad-spectrum", "gram-negative".
 */
export function repairHyphenation(input: string): string {
  const keepHyphenPrefixes = new Set([
    'anti', 'non', 'post', 'pre', 'sub', 'co', 're', 'self', 'well', 'high', 'low',
    'long', 'short', 'first', 'second', 'third', 'broad', 'narrow', 'multi', 'gram',
    'beta', 'alpha', 'gamma', 'cross', 'double', 'single', 'open', 'end', 'mid',
    'intra', 'extra', 'inter', 'super', 'ultra', 'over', 'under', 'half', 'full',
    'life', 'time', 'dose', 'drug', 'evidence', 'ventilator', 'hospital', 'community',
    'healthcare', 'fluid', 'organ', 'acute', 'chronic', 'left', 'right', 'upper', 'lower',
  ]);

  return input.replace(/([A-Za-z]{2,})[\-\u00AD\u2010]\s*\n\s*([a-z]{2,})/g, (match, left, right) => {
    if (keepHyphenPrefixes.has(left.toLowerCase())) {
      return `${left}-${right}`;
    }
    return `${left}${right}`;
  });
}

/**
 * Sửa toàn diện văn bản nguồn tiếng Anh từ PDF.
 */
export function cleanPdfEnglishText(raw: string): string {
  let text = raw
    .replace(/\u00A0/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'");

  text = fixLigatures(text);
  text = repairHyphenation(text);

  // Nối dòng trong đoạn thành khoảng trắng sạch
  text = text.replace(/\r?\n+/g, ' ');

  // Sửa kerning word splits
  for (const [pattern, replacement] of KERNING_WORD_REPAIRS) {
    text = text.replace(pattern, replacement);
  }

  // Gọn khoảng trắng thừa
  text = text.replace(/\s{2,}/g, ' ').trim();
  return text;
}

export interface NumberedHeadingMatch {
  prefixVi: string;
  remainderEn: string;
}

/**
 * Kiểm tra xem chuỗi có khớp tiêu đề học thuật chuẩn dịch trực tiếp không.
 */
export function matchDirectAcademicHeading(cleaned: string): string | null {
  const normalized = cleaned.replace(/[:.\s]+$/g, '').trim().toLowerCase();
  if (EXACT_HEADING_MAP[normalized]) {
    return EXACT_HEADING_MAP[normalized];
  }
  return null;
}

/**
 * Nhận diện tiêu đề có đánh số như:
 *  - "Part III Infections" -> { prefixVi: "Phần III.", remainderEn: "Infections" }
 *  - "Chapter 4 Antimicrobial Stewardship" -> { prefixVi: "Chương 4.", remainderEn: "Antimicrobial Stewardship" }
 *  - "Figure 1.1 Pathophysiology of Sepsis" -> { prefixVi: "Hình 1.1.", remainderEn: "Pathophysiology of Sepsis" }
 *  - "Table 2.1 Clinical Criteria" -> { prefixVi: "Bảng 2.1.", remainderEn: "Clinical Criteria" }
 *  - "Appendix A Reference Values" -> { prefixVi: "Phụ lục A.", remainderEn: "Reference Values" }
 */
export function parseNumberedHeading(cleaned: string): NumberedHeadingMatch | null {
  const patterns: Array<{ regex: RegExp; label: string }> = [
    { regex: /^Part\s+([IVXLCDM]+|\d+)\s*[:.\-–—]?\s*(.*)$/i, label: 'Phần' },
    { regex: /^Chapter\s+([IVXLCDM]+|\d+)\s*[:.\-–—]?\s*(.*)$/i, label: 'Chương' },
    { regex: /^Section\s+([IVXLCDM]+|\d+(?:\.\d+)*)\s*[:.\-–—]?\s*(.*)$/i, label: 'Mục' },
    { regex: /^(?:Figure|Fig\.?)\s+(\d+(?:\.\d+)*[A-Za-z]?)\s*[:.\-–—]?\s*(.*)$/i, label: 'Hình' },
    { regex: /^Table\s+(\d+(?:\.\d+)*[A-Za-z]?)\s*[:.\-–—]?\s*(.*)$/i, label: 'Bảng' },
    { regex: /^Box\s+(\d+(?:\.\d+)*[A-Za-z]?)\s*[:.\-–—]?\s*(.*)$/i, label: 'Hộp' },
    { regex: /^Appendix\s+([A-Z]|\d+)\s*[:.\-–—]?\s*(.*)$/i, label: 'Phụ lục' },
  ];

  for (const { regex, label } of patterns) {
    const m = cleaned.match(regex);
    if (m) {
      const num = m[1].trim();
      const rest = (m[2] || '').trim();
      return {
        prefixVi: rest ? `${label} ${num}.` : `${label} ${num}`,
        remainderEn: rest,
      };
    }
  }
  return null;
}

/**
 * Kiểm tra chuỗi không cần dịch (chỉ số trang, số thuần, ký hiệu, URL/DOI).
 */
export function shouldSkipTranslation(cleaned: string): boolean {
  if (!cleaned) return true;
  if (/^[\d\s.,\-–—()[\]/%+:;•·]+$/.test(cleaned)) return true;
  if (/^(https?:\/\/|doi:|www\.)/i.test(cleaned)) return true;
  if (/^[IVXLCDM]{1,6}$/.test(cleaned)) return true; // số trang La Mã đơn lẻ
  if (cleaned.length <= 1) return true;
  return false;
}
