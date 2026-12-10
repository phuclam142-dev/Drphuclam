/**
 * Nguồn font cho bộ dựng PDF, dùng chung cho máy chủ và trình duyệt.
 * - Máy chủ: fontLoader.ts đọc font từ thư mục fonts/ rồi đăng ký vào đây.
 * - Trình duyệt: tải font qua HTTP (fonts/*.ttf) rồi đăng ký vào đây.
 */
export type FontFamilyKind = 'serif' | 'sans';
export type FontStyleKind = 'regular' | 'bold' | 'italic' | 'boldItalic';

export const FONT_FILES: Record<FontFamilyKind, Record<FontStyleKind, string>> = {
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

export type FontProvider = (family: FontFamilyKind, style: FontStyleKind) => Uint8Array | Promise<Uint8Array>;

let provider: FontProvider | null = null;

export function setFontProvider(p: FontProvider) {
  provider = p;
}

export async function getFontBytes(family: FontFamilyKind, style: FontStyleKind): Promise<Uint8Array> {
  if (!provider) throw new Error('Chưa nạp font tiếng Việt cho bộ dựng PDF');
  return provider(family, style);
}
