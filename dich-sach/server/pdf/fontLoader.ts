import fs from 'fs';
import path from 'path';

/**
 * Font tiếng Việt đi kèm mã nguồn (Noto Serif + Noto Sans, giấy phép SIL OFL 1.1, xem fonts/OFL.txt).
 * Không còn phụ thuộc font hệ thống Linux, nên chạy giống nhau trên Windows, macOS và máy chủ.
 * - Serif dùng cho thân bài sách giáo khoa (sách y khoa gốc phần lớn in chữ có chân).
 * - Sans dùng cho tiêu đề, nhãn sơ đồ, bảng và những khối mà bản gốc in chữ không chân.
 */
const FONT_DIR = path.resolve(process.cwd(), 'fonts');

export type FontFamilyKind = 'serif' | 'sans';
export type FontStyleKind = 'regular' | 'bold' | 'italic' | 'boldItalic';

const FILES: Record<FontFamilyKind, Record<FontStyleKind, string>> = {
  serif: {
    regular: 'NotoSerif_400Regular.ttf',
    bold: 'NotoSerif_700Bold.ttf',
    italic: 'NotoSerif_400Regular_Italic.ttf',
    boldItalic: 'NotoSerif_700Bold_Italic.ttf',
  },
  sans: {
    regular: 'NotoSans_400Regular.ttf',
    bold: 'NotoSans_700Bold.ttf',
    italic: 'NotoSans_400Regular_Italic.ttf',
    boldItalic: 'NotoSans_700Bold_Italic.ttf',
  },
};

const SYSTEM_FALLBACK: Record<FontStyleKind, string[]> = {
  regular: [
    '/usr/share/fonts/truetype/noto/NotoSerif-Regular.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  ],
  bold: [
    '/usr/share/fonts/truetype/noto/NotoSerif-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  ],
  italic: [
    '/usr/share/fonts/truetype/noto/NotoSerif-Italic.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf',
  ],
  boldItalic: [
    '/usr/share/fonts/truetype/noto/NotoSerif-BoldItalic.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf',
  ],
};

const cache = new Map<string, Uint8Array>();

function loadFont(family: FontFamilyKind, style: FontStyleKind): Uint8Array {
  const key = `${family}:${style}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const candidates = [path.join(FONT_DIR, FILES[family][style]), ...SYSTEM_FALLBACK[style]];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const bytes = new Uint8Array(fs.readFileSync(p));
      cache.set(key, bytes);
      return bytes;
    }
  }
  throw new Error('Không tìm thấy font TrueType hỗ trợ tiếng Việt (thư mục fonts/ bị thiếu)');
}

export type VietnameseFontSet = Record<FontFamilyKind, Record<FontStyleKind, Uint8Array>>;

export function getVietnameseFontBytes(): VietnameseFontSet {
  const out = { serif: {}, sans: {} } as VietnameseFontSet;
  for (const family of ['serif', 'sans'] as FontFamilyKind[]) {
    for (const style of ['regular', 'bold', 'italic', 'boldItalic'] as FontStyleKind[]) {
      out[family][style] = loadFont(family, style);
    }
  }
  return out;
}
