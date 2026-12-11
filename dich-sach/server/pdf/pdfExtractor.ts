import type * as PdfjsTypes from 'pdfjs-dist/legacy/build/pdf.mjs';

// pdf.js rất nặng (~100–200 MB khi nạp trên máy chủ) → chỉ nạp khi thật sự cần
let pdfjsPromise: Promise<typeof PdfjsTypes> | null = null;
function loadPdfjs(): Promise<typeof PdfjsTypes> {
  pdfjsPromise ??= import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsPromise;
}
import { cleanPdfEnglishText } from '../text/textFix.ts';

export type BlockRole =
  | 'title'
  | 'heading'
  | 'toc'
  | 'paragraph'
  | 'caption'
  | 'header_footer'
  | 'reference'
  | 'diagram_label'
  | 'table_cell';

export interface RgbColor {
  r: number; // 0..1
  g: number; // 0..1
  b: number; // 0..1
}

export interface FilledRect {
  x: number;
  y: number;
  width: number;
  height: number;
  color: RgbColor;
}

export interface LineRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ExtractedBlock {
  id: string;
  pageNumber: number;
  role: BlockRole;
  text: string;
  x: number;
  y: number; // bottom-left Y of block bounding box in PDF points
  width: number;
  height: number;
  topY: number; // top Y in PDF points (y + height)
  fontSize: number;
  bold: boolean;
  italic: boolean;
  serif: boolean;
  column: 'full' | 'left' | 'right';
  lineHeight: number;
  lineRects: LineRect[];
  bgColor: RgbColor;
  tocTitle?: string;
  tocPageNum?: string;
}

export interface ExtractedPage {
  pageNumber: number;
  width: number;
  height: number;
  isTwoColumn: boolean;
  gutterX: number | null;
  blocks: ExtractedBlock[];
  /** Vùng hình ảnh raster trên trang (để không vẽ chữ dịch đè lên hình) */
  imageRects: LineRect[];
}

interface RawTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  serif: boolean;
}

interface RawLine {
  text: string;
  x: number;
  y: number; // baseline Y
  width: number;
  height: number;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  serif: boolean;
  column: 'full' | 'left' | 'right';
  items: RawTextItem[];
}

/**
 * Mở tài liệu PDF với pdfjs-dist và lấy tổng số trang.
 */
export async function getPdfPageCount(pdfBytes: Uint8Array): Promise<number> {
  const pdfjsLib = await loadPdfjs();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(pdfBytes),
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });
  const doc = await loadingTask.promise;
  const count = doc.numPages;
  await loadingTask.destroy();
  return count;
}

/**
 * Trích xuất chi tiết bố cục, tọa độ, màu nền banner/hộp sơ đồ, cột, mục lục và vai trò khối
 * cho danh sách các trang được chỉ định (1-indexed).
 */
export async function extractPdfPages(
  pdfBytes: Uint8Array,
  pageNumbers: number[]
): Promise<ExtractedPage[]> {
  const pdfjsLib = await loadPdfjs();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(pdfBytes),
    useSystemFonts: true,
    disableFontFace: true,
    // Giữ tên font thật (vd "TimesLTStd-Bold") để nhận biết chữ đậm/nghiêng/có chân chính xác
    fontExtraProperties: true,
    verbosity: 0,
  });

  const doc = await loadingTask.promise;
  try {
    return await extractPagesFromDoc(doc, pageNumbers);
  } finally {
    await loadingTask.destroy();
  }
}

/** Mở PDF một lần để tách nhiều lô trang (dùng cho trình duyệt, tránh chép lại cả file mỗi lô) */
export async function openPdfForExtraction(pdfBytes: Uint8Array) {
  const pdfjsLib = await loadPdfjs();
  const loadingTask = pdfjsLib.getDocument({
    data: pdfBytes,
    useSystemFonts: true,
    disableFontFace: true,
    fontExtraProperties: true,
    verbosity: 0,
  });
  const doc = await loadingTask.promise;
  return { doc, destroy: () => loadingTask.destroy() };
}

type PdfDoc = Awaited<ReturnType<typeof PdfjsTypes.getDocument>['promise']>;

/** Tách bố cục + chữ của các trang chỉ định từ một tài liệu đã mở */
export async function extractPagesFromDoc(doc: PdfDoc, pageNumbers: number[]): Promise<ExtractedPage[]> {
  const results: ExtractedPage[] = [];
  {
    for (const pageNum of pageNumbers) {
      if (pageNum < 1 || pageNum > doc.numPages) continue;
      const page = await doc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1.0 });
      const pageWidth = viewport.width;
      const pageHeight = viewport.height;

      // 1. Trích các hình chữ nhật tô màu nền (banner tối, hộp sơ đồ, header bảng)
      const { rects: filledRects, images: imageRects } = await extractFilledRectangles(page);

      // 2. Trích các phần tử văn bản kèm tọa độ
      const textContent = await page.getTextContent();
      const styles = (textContent.styles ?? {}) as Record<string, { fontFamily?: string }>;
      const rawItems: RawTextItem[] = [];

      for (const item of textContent.items) {
        if (!('str' in item)) continue;
        const str = item.str;
        if (!str || !str.trim()) continue;

        const tx = item.transform; // [a, b, c, d, e, f]
        // Bỏ qua chữ xoay/dọc (tab chương bên lề, nhãn trục biểu đồ): giữ nguyên bản gốc, không phủ đè
        if (Math.abs(tx[1]) > 0.01 || Math.abs(tx[2]) > 0.01 || tx[0] <= 0) continue;
        const fontSize = Math.max(5, Math.hypot(tx[0], tx[1]) || Math.hypot(tx[2], tx[3]) || item.height || 10);
        const x = tx[4];
        const y = tx[5];
        const width = Math.max(item.width || 0, str.length * fontSize * 0.35);
        const height = Math.max(item.height || fontSize * 1.05, fontSize);

        const fontKey = item.fontName || '';
        const family = styles[fontKey]?.fontFamily || '';
        const realName = getRealFontName(page, fontKey);
        const combinedFont = `${realName} ${family}`.toLowerCase();
        const bold = /bold|black|heavy|semibold|demi|medium|-md\b|-sb\b|-bd\b/.test(combinedFont);
        const italic = /italic|oblique|-it\b|-bdit\b/.test(combinedFont);
        const serif = detectSerif(realName, family);

        rawItems.push({ str, x, y, width, height, fontSize, bold, italic, serif });
      }

      // 3. Gom thành các dòng theo baseline Y (và tách các khoảng hở ngang lớn của 2 cột / sơ đồ)
      const pageData = buildPageStructure(
        pageNum,
        pageWidth,
        pageHeight,
        rawItems,
        filledRects
      );
      pageData.imageRects = imageRects;
      results.push(pageData);
      page.cleanup();
    }
  }

  return results;
}

function parsePdfColorArgs(args: unknown[]): RgbColor | null {
  if (!Array.isArray(args) || args.length === 0) return null;
  if (typeof args[0] === 'string') {
    const hex = args[0].trim();
    const m = hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
    if (m) {
      return {
        r: parseInt(m[1], 16) / 255,
        g: parseInt(m[2], 16) / 255,
        b: parseInt(m[3], 16) / 255,
      };
    }
    return null;
  }
  if (args.length >= 3 && typeof args[0] === 'number') {
    const [r, g, b] = args as number[];
    const scale = r > 1 || g > 1 || b > 1 ? 255 : 1;
    return { r: r / scale, g: g / scale, b: b / scale };
  }
  return null;
}

function multiplyMatrix(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function transformPoint(m: number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/**
 * Quét operatorList của pdf.js (hỗ trợ cả v5 hex color + constructPath minMax và v3/v4)
 * để tìm các hình chữ nhật có tô màu (banner, hộp sơ đồ, tiêu đề bảng).
 */
async function extractFilledRectangles(page: any): Promise<{ rects: FilledRect[]; images: LineRect[] }> {
  const rects: FilledRect[] = [];
  const images: LineRect[] = [];
  try {
    const opList = await page.getOperatorList();
    const OPS = (await loadPdfjs()).OPS;
    let currentColor: RgbColor = { r: 1, g: 1, b: 1 };
    let currentCtm = [1, 0, 0, 1, 0, 0];
    const stateStack: Array<{ color: RgbColor; ctm: number[] }> = [];
    let pendingRects: Array<{ x: number; y: number; width: number; height: number }> = [];

    const fillPaintOps = new Set<number>([
      OPS.fill,
      OPS.eoFill,
      OPS.fillStroke,
      OPS.eoFillStroke,
      OPS.closeFillStroke,
      OPS.closeEOFillStroke,
    ]);

    const pushBoxFromMinMax = (minX: number, minY: number, maxX: number, maxY: number) => {
      const [x1, y1] = transformPoint(currentCtm, minX, minY);
      const [x2, y2] = transformPoint(currentCtm, maxX, maxY);
      const rx = Math.min(x1, x2);
      const ry = Math.min(y1, y2);
      const w = Math.abs(x2 - x1);
      const h = Math.abs(y2 - y1);
      if (w >= 20 && h >= 10) {
        rects.push({ x: rx, y: ry, width: w, height: h, color: { ...currentColor } });
      }
    };

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === OPS.save) {
        stateStack.push({ color: { ...currentColor }, ctm: [...currentCtm] });
      } else if (fn === OPS.restore) {
        const prev = stateStack.pop();
        if (prev) {
          currentColor = prev.color;
          currentCtm = prev.ctm;
        }
      } else if (
        (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) &&
        images.length < 200
      ) {
        // Ảnh được vẽ vào hình vuông đơn vị (0,0)-(1,1) theo ma trận CTM hiện tại
        const pts = [
          transformPoint(currentCtm, 0, 0),
          transformPoint(currentCtm, 1, 0),
          transformPoint(currentCtm, 0, 1),
          transformPoint(currentCtm, 1, 1),
        ];
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        const w = Math.max(...xs) - Math.min(...xs);
        const h = Math.max(...ys) - Math.min(...ys);
        if (w >= 8 && h >= 8) {
          images.push({ x: Math.min(...xs), y: Math.min(...ys), width: w, height: h });
        }
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        currentCtm = multiplyMatrix(currentCtm, args as number[]);
      } else if (fn === OPS.setFillRGBColor && Array.isArray(args)) {
        const parsed = parsePdfColorArgs(args);
        if (parsed) currentColor = parsed;
      } else if (fn === OPS.setFillGray && Array.isArray(args)) {
        const g = Number(args[0]);
        if (Number.isFinite(g)) {
          const val = g > 1 ? g / 255 : g;
          currentColor = { r: val, g: val, b: val };
        }
      } else if (fn === OPS.rectangle && Array.isArray(args) && args.length >= 4) {
        pendingRects.push({
          x: args[0],
          y: args[1],
          width: args[2],
          height: args[3],
        });
      } else if (fn === OPS.constructPath && Array.isArray(args) && args.length >= 3) {
        // pdfjs v5: args = [paintOp, [pathOpsTypedArray], minMaxFloat32Array]
        const paintOp = args[0];
        const minMax = args[2];
        if (typeof paintOp === 'number' && fillPaintOps.has(paintOp) && minMax && minMax.length >= 4) {
          pushBoxFromMinMax(minMax[0], minMax[1], minMax[2], minMax[3]);
        }
      } else if (fillPaintOps.has(fn)) {
        for (const r of pendingRects) {
          pushBoxFromMinMax(r.x, r.y, r.x + r.width, r.y + r.height);
        }
        pendingRects = [];
      } else if (fn === OPS.stroke || fn === OPS.endPath) {
        pendingRects = [];
      }
    }
  } catch {
    // Bỏ qua nếu trang không hỗ trợ operatorList chuẩn
  }
  return { rects, images };
}

const SERIF_NAME_RE =
  /times|serif|roman|minion|garamond|georgia|palatino|book ?antiqua|baskerville|caslon|cambria|century|bodoni|utopia|charter|stix|cmr\d|nimbusrom|lora|merriweather|janson|sabon|plantin|bembo|perpetua|joanna|warnock|scala(?!sans)|meridien|aldus|dante|electra|fournier|goudy|granjon|stone ?serif|swift|trump|walbaum|newton|pt ?serif|droid ?serif/i;
const SANS_NAME_RE = /sans|arial|helvetica|frutiger|myriad|univers|futura|gill|verdana|tahoma|segoe|calibri|optima|syntax|meta|din|avenir|roboto|open ?sans|lato|source ?sans|thesans|rotis|franklin|interstate|news ?gothic|trade ?gothic|akzidenz|stone ?sans/i;

function getRealFontName(page: any, fontKey: string): string {
  try {
    if (fontKey && page.commonObjs?.has?.(fontKey)) {
      const fontObj = page.commonObjs.get(fontKey);
      return String(fontObj?.name || '').replace(/^[A-Z]{6}\+/, '');
    }
  } catch {
    // ignore
  }
  return '';
}

/** Đoán chữ gốc có chân (serif) hay không chân (sans) để chọn font tiếng Việt tương ứng */
function detectSerif(realName: string, fallbackFamily: string): boolean {
  if (realName && !/^CIDFont\+F\d+$/i.test(realName)) {
    if (SANS_NAME_RE.test(realName)) return false;
    if (SERIF_NAME_RE.test(realName)) return true;
  }
  if (/sans/i.test(fallbackFamily)) return false;
  return true; // sách giáo khoa y khoa phần lớn in thân bài chữ có chân
}

function findBackgroundColor(
  x: number,
  y: number,
  width: number,
  height: number,
  filledRects: FilledRect[],
  pageWidth: number,
  pageHeight: number
): { color: RgbColor; insideSmallBox: boolean; boxWidth: number } {
  const cx = x + width / 2;
  const cy = y + height / 2;

  // Quét từ cuối lên đầu (lớp vẽ sau cùng nằm trên cùng)
  for (let i = filledRects.length - 1; i >= 0; i--) {
    const r = filledRects[i];
    if (cx >= r.x - 1 && cx <= r.x + r.width + 1 && cy >= r.y - 1 && cy <= r.y + r.height + 1) {
      const isFullPageBg = r.width > pageWidth * 0.9 && r.height > pageHeight * 0.9;
      const isSmallBox = !isFullPageBg && r.width < pageWidth * 0.45 && r.height < pageHeight * 0.25;
      const isWhite = r.color.r > 0.97 && r.color.g > 0.97 && r.color.b > 0.97;
      // Nhãn ngắn trong khung sơ đồ / ô bảng có nền màu: xử lý như nhãn sơ đồ (vẽ tại chỗ, không gộp đoạn)
      const isShortLabelInPanel = !isFullPageBg && !isWhite && width < r.width * 0.45;
      return { color: r.color, insideSmallBox: isSmallBox || isShortLabelInPanel, boxWidth: r.width };
    }
  }
  return { color: { r: 1, g: 1, b: 1 }, insideSmallBox: false, boxWidth: pageWidth };
}

function buildPageStructure(
  pageNumber: number,
  pageWidth: number,
  pageHeight: number,
  rawItems: RawTextItem[],
  filledRects: FilledRect[]
): ExtractedPage {
  // Nhóm các item theo cùng baseline Y
  const sortedByY = [...rawItems].sort((a, b) => b.y - a.y || a.x - b.x);
  const baselineGroups: RawTextItem[][] = [];

  for (const item of sortedByY) {
    let placed = false;
    for (let i = baselineGroups.length - 1; i >= Math.max(0, baselineGroups.length - 8); i--) {
      const group = baselineGroups[i];
      const refY = group[0].y;
      const tol = Math.max(2.6, Math.min(item.fontSize, group[0].fontSize) * 0.35);
      if (Math.abs(item.y - refY) <= tol) {
        group.push(item);
        placed = true;
        break;
      }
    }
    if (!placed) {
      baselineGroups.push([item]);
    }
  }

  // Kiểm tra xem trang này có phải trang Mục lục (Contents) không
  const rawPageText = baselineGroups
    .map((g) =>
      [...g]
        .sort((a, b) => a.x - b.x)
        .map((it) => it.str)
        .join(' ')
    )
    .join('\n');
  const hasContentsHeader = /\b(table of contents|contents)\b/i.test(rawPageText.slice(0, 450));

  // Phân tích các baseline thành các đoạn dòng (tách nếu có khoảng hở lớn của cột/sơ đồ, ngoại trừ dòng TOC)
  const rawLines: RawLine[] = [];
  const itemGutter = detectGutterFromItems(rawItems, pageWidth, pageHeight);

  for (const group of baselineGroups) {
    group.sort((a, b) => a.x - b.x);
    const fullJoined = joinLineItems(group);
    const isPossibleToc = isTocBaseline(fullJoined, group, pageWidth, hasContentsHeader);

    if (isPossibleToc) {
      rawLines.push(makeRawLine(group, 'full'));
      continue;
    }

    // Tách theo khoảng hở ngang lớn (chỉ báo rãnh giữa 2 cột, bảng hoặc 2 hộp sơ đồ song song)
    const segments: RawTextItem[][] = [[group[0]]];
    for (let i = 1; i < group.length; i++) {
      const prev = group[i - 1];
      const curr = group[i];
      const gap = curr.x - (prev.x + prev.width);
      const splitThreshold = Math.max(18, Math.max(prev.fontSize, curr.fontSize) * 2.1);
      // Luôn tách tại rãnh giữa 2 cột: nhiều sách có rãnh hẹp (< 18pt) khiến dòng cột trái
      // và cột phải bị gộp thành 1 dòng ngang trang -> bản dịch vẽ tràn qua cả 2 cột (chồng chữ)
      const gutterMid = itemGutter ? (itemGutter.left + itemGutter.right) / 2 : 0;
      const crossesGutter =
        itemGutter !== null && gap >= 6 && prev.x + prev.width <= gutterMid + 1 && curr.x >= gutterMid - 1;

      if (gap > splitThreshold || crossesGutter) {
        segments.push([curr]);
      } else {
        segments[segments.length - 1].push(curr);
      }
    }

    for (const seg of segments) {
      rawLines.push(makeRawLine(seg, 'full'));
    }
  }

  // Phát hiện trang 2 cột qua khoảng trống rãnh giữa (gutter)
  const detected = detectTwoColumnLayout(rawLines, pageWidth, pageHeight);
  const isTwoColumn = detected.isTwoColumn || itemGutter !== null;
  const gutterX = itemGutter !== null ? (itemGutter.left + itemGutter.right) / 2 : detected.gutterX;

  // Gán cột cho từng dòng
  for (const line of rawLines) {
    if (!isTwoColumn || gutterX === null) {
      line.column = 'full';
      continue;
    }
    const lineRight = line.x + line.width;
    const isWide = line.width > pageWidth * 0.54 || (line.x < gutterX - 18 && lineRight > gutterX + 18);
    if (isWide) {
      line.column = 'full';
    } else if (lineRight <= gutterX + 12) {
      line.column = 'left';
    } else if (line.x >= gutterX - 12) {
      line.column = 'right';
    } else {
      line.column = 'full';
    }
  }

  // Sắp xếp theo thứ tự đọc tự nhiên (phân khu full-width trên/dưới và cột trái -> cột phải)
  const orderedLines = orderLinesForReading(rawLines, isTwoColumn);

  // Phân vai từng dòng và gom thành khối (blocks)
  const blocks = mergeLinesIntoBlocks(
    orderedLines,
    pageNumber,
    pageWidth,
    pageHeight,
    filledRects,
    hasContentsHeader
  );

  return {
    pageNumber,
    width: pageWidth,
    height: pageHeight,
    isTwoColumn,
    gutterX,
    blocks,
    imageRects: [],
  };
}

/**
 * Tìm rãnh giữa 2 cột ở mức từng mảnh chữ: dải dọc ở vùng 38–62% bề ngang trang mà
 * gần như không có chữ nào đè lên, trong khi hai bên đều có nhiều dòng chữ.
 */
function detectGutterFromItems(
  items: RawTextItem[],
  pageWidth: number,
  pageHeight: number
): { left: number; right: number } | null {
  // Gom theo hàng (baseline) và chỉ xét các hàng trải rộng (dòng ngang trang hoặc hàng có 2 cột)
  const body = items.filter((i) => i.y > pageHeight * 0.06 && i.y < pageHeight * 0.94);
  if (body.length < 16) return null;
  const rows = new Map<number, RawTextItem[]>();
  for (const it of body) {
    const key = Math.round(it.y / 2);
    const arr = rows.get(key) ?? [];
    arr.push(it);
    rows.set(key, arr);
  }
  const wideRows: Array<Array<[number, number]>> = [];
  for (const arr of rows.values()) {
    arr.sort((a, b) => a.x - b.x);
    const minX = arr[0].x;
    const maxX = Math.max(...arr.map((i) => i.x + i.width));
    if (maxX - minX < pageWidth * 0.62) continue;
    const gaps: Array<[number, number]> = [];
    let right = arr[0].x + arr[0].width;
    for (let i = 1; i < arr.length; i++) {
      if (arr[i].x - right >= 7) gaps.push([right, arr[i].x]);
      right = Math.max(right, arr[i].x + arr[i].width);
    }
    wideRows.push(gaps);
  }
  if (wideRows.length < 6) return null;

  // Vị trí x ở vùng giữa trang mà nhiều hàng rộng nhất đều có khoảng trống đi qua
  let bestX = -1;
  let bestCount = 0;
  for (let x = Math.floor(pageWidth * 0.4); x <= Math.ceil(pageWidth * 0.6); x++) {
    let c = 0;
    for (const gaps of wideRows) {
      if (gaps.some(([l, r]) => l <= x && r >= x)) c++;
    }
    if (c > bestCount) {
      bestCount = c;
      bestX = x;
    }
  }
  if (bestCount < 5 || bestCount < wideRows.length * 0.25) return null;

  // Rãnh = phần giao của các khoảng trống đi qua bestX
  let left = -Infinity;
  let right = Infinity;
  const spans: Array<[number, number]> = [];
  for (const gaps of wideRows) {
    const g = gaps.find(([l, r]) => l <= bestX && r >= bestX);
    if (g) spans.push(g);
  }
  spans.sort((a, b) => a[0] - b[0]);
  // dùng trung vị để bền với hàng lệch
  const ls = spans.map((g) => g[0]).sort((a, b) => a - b);
  const rs = spans.map((g) => g[1]).sort((a, b) => a - b);
  left = ls[Math.floor(ls.length / 2)];
  right = rs[Math.floor(rs.length / 2)];
  if (!(right > left)) return { left: bestX - 3, right: bestX + 3 };
  return { left: Math.min(left, bestX), right: Math.max(right, bestX) };
}

/**
 * Khối nào nên dịch & vẽ đè. Giữ nguyên bản gốc cho: tài liệu tham khảo, đầu/chân trang
 * (thường nằm trên dải màu/ảnh, phủ nền dễ thành ô trắng lệch màu) và chữ nằm trên ảnh chụp.
 */
export function isOverlayableBlock(block: ExtractedBlock, page: ExtractedPage): boolean {
  if (block.role === 'reference' || block.role === 'header_footer') return false;
  const area = Math.max(1, block.width * block.height);
  for (const r of page.imageRects ?? []) {
    if (r.width > page.width * 0.95 && r.height > page.height * 0.95) continue; // ảnh nền toàn trang
    const ix = Math.max(0, Math.min(block.x + block.width, r.x + r.width) - Math.max(block.x, r.x));
    const iy = Math.max(0, Math.min(block.y + block.height, r.y + r.height) - Math.max(block.y, r.y));
    if ((ix * iy) / area > 0.4) return false;
  }
  return true;
}

function joinLineItems(items: RawTextItem[]): string {
  if (items.length === 0) return '';
  let out = items[0].str;
  for (let i = 1; i < items.length; i++) {
    const prev = items[i - 1];
    const curr = items[i];
    const gap = curr.x - (prev.x + prev.width);
    const spaceThreshold = Math.max(1.2, Math.min(prev.fontSize, curr.fontSize) * 0.18);
    if (gap > spaceThreshold && !out.endsWith(' ') && !curr.str.startsWith(' ')) {
      out += ' ' + curr.str;
    } else {
      out += curr.str;
    }
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

function makeRawLine(items: RawTextItem[], column: 'full' | 'left' | 'right'): RawLine {
  const minX = Math.min(...items.map((i) => i.x));
  const maxX = Math.max(...items.map((i) => i.x + i.width));
  const avgY = items.reduce((s, i) => s + i.y, 0) / items.length;
  // Cỡ chữ của dòng = cỡ chiếm nhiều ký tự nhất (không lấy max: dấu * / chỉ số trên có thể bị đo sai rất lớn)
  const sizeWeights = new Map<number, number>();
  for (const it of items) {
    const k = Math.round(it.fontSize * 4) / 4;
    sizeWeights.set(k, (sizeWeights.get(k) ?? 0) + Math.max(1, it.str.trim().length));
  }
  let maxFont = items[0].fontSize;
  let bestW = -1;
  for (const [k, w] of sizeWeights) {
    if (w > bestW || (w === bestW && k > maxFont)) {
      bestW = w;
      maxFont = k;
    }
  }
  const maxHeight = Math.min(Math.max(...items.map((i) => i.height)), maxFont * 1.4);

  // Tính tỷ lệ chữ đậm
  const totalChars = items.reduce((s, i) => s + i.str.trim().length, 0) || 1;
  const boldChars = items.reduce((s, i) => s + (i.bold ? i.str.trim().length : 0), 0);
  const italicChars = items.reduce((s, i) => s + (i.italic ? i.str.trim().length : 0), 0);
  const serifChars = items.reduce((s, i) => s + (i.serif ? i.str.trim().length : 0), 0);

  return {
    text: joinLineItems(items),
    x: minX,
    y: avgY,
    width: Math.max(1, maxX - minX),
    height: Math.max(maxHeight, maxFont * 1.15),
    fontSize: maxFont,
    bold: boldChars / totalChars >= 0.55,
    italic: italicChars / totalChars >= 0.55,
    serif: serifChars / totalChars >= 0.5,
    column,
    items,
  };
}

function isTocBaseline(
  text: string,
  items: RawTextItem[],
  pageWidth: number,
  hasContentsHeader: boolean
): boolean {
  // Dạng dấu chấm dẫn rõ ràng: "Title . . . . 21" hoặc "Title......21"
  if (/\.(\s*\.){2,}\s*(\d{1,4}|[ivxlcdm]{1,6})\s*$/i.test(text)) {
    return true;
  }
  // Hoặc trên trang Contents có chữ bên trái + số trang nằm sát mép phải
  if (hasContentsHeader && items.length >= 2) {
    const last = items[items.length - 1];
    const first = items[0];
    if (
      /^(\d{1,4}|[ivxlcdm]{1,6})$/i.test(last.str.trim()) &&
      last.x > pageWidth * 0.72 &&
      first.x < pageWidth * 0.4 &&
      !/^(contents|table of contents)$/i.test(text.trim())
    ) {
      return true;
    }
  }
  return false;
}

export function parseTocLine(text: string): { title: string; pageNum: string } | null {
  // Khớp "Title . . . . 21" hoặc "Title ... 21"
  const dotMatch = text.match(/^(.*?)\s*(?:\.\s*){3,}\s*(\d{1,4}|[ivxlcdm]{1,6})\s*$/i);
  if (dotMatch && dotMatch[1].trim().length > 0) {
    return {
      title: dotMatch[1].replace(/\.+\s*$/, '').trim(),
      pageNum: dotMatch[2].trim(),
    };
  }
  // Khớp "Title    21" trên trang Contents
  const spaceMatch = text.match(/^(.*\S)\s+(\d{1,4}|[ivxlcdm]{1,6})\s*$/i);
  if (spaceMatch && spaceMatch[1].trim().length >= 3) {
    return {
      title: spaceMatch[1].replace(/\.+\s*$/, '').trim(),
      pageNum: spaceMatch[2].trim(),
    };
  }
  return null;
}

function detectTwoColumnLayout(
  lines: RawLine[],
  pageWidth: number,
  pageHeight: number
): { isTwoColumn: boolean; gutterX: number | null } {
  // Chỉ xét các dòng thân bài (bỏ header/footer sát mép trên dưới)
  const bodyLines = lines.filter(
    (l) => l.y > pageHeight * 0.08 && l.y < pageHeight * 0.92 && l.text.length >= 4
  );

  // Thử các vị trí rãnh giữa khả dĩ từ 44% đến 56% chiều rộng trang
  let bestGutter: number | null = null;
  let bestScore = 0;

  for (let frac = 0.44; frac <= 0.56; frac += 0.02) {
    const gx = pageWidth * frac;
    let leftCount = 0;
    let rightCount = 0;
    let crossNarrowCount = 0;

    for (const l of bodyLines) {
      const right = l.x + l.width;
      if (l.width > pageWidth * 0.56) continue; // dòng tiêu đề full-width
      if (right <= gx + 4) {
        leftCount++;
      } else if (l.x >= gx - 4) {
        rightCount++;
      } else {
        crossNarrowCount++;
      }
    }

    if (leftCount >= 3 && rightCount >= 3 && crossNarrowCount <= Math.min(leftCount, rightCount) * 0.35) {
      const score = Math.min(leftCount, rightCount) * 2 - crossNarrowCount * 3;
      if (score > bestScore) {
        bestScore = score;
        bestGutter = gx;
      }
    }
  }

  return {
    isTwoColumn: bestGutter !== null,
    gutterX: bestGutter,
  };
}

function orderLinesForReading(lines: RawLine[], isTwoColumn: boolean): RawLine[] {
  if (!isTwoColumn) {
    return [...lines].sort((a, b) => b.y - a.y || a.x - b.x);
  }

  // Chia trang thành các băng ngang (bands) bởi các dòng full-width (vd tiêu đề chương, sơ đồ, chú thích toàn trang)
  const sortedTopDown = [...lines].sort((a, b) => b.y - a.y || a.x - b.x);
  const fullLines = sortedTopDown.filter((l) => l.column === 'full');
  const colLines = sortedTopDown.filter((l) => l.column !== 'full');

  if (fullLines.length === 0) {
    const left = colLines.filter((l) => l.column === 'left').sort((a, b) => b.y - a.y);
    const right = colLines.filter((l) => l.column === 'right').sort((a, b) => b.y - a.y);
    return [...left, ...right];
  }

  const ordered: RawLine[] = [];
  let upperY = Infinity;

  for (const fl of fullLines) {
    const inBand = colLines.filter((l) => l.y < upperY && l.y > fl.y + 4);
    const left = inBand.filter((l) => l.column === 'left').sort((a, b) => b.y - a.y);
    const right = inBand.filter((l) => l.column === 'right').sort((a, b) => b.y - a.y);
    ordered.push(...left, ...right, fl);
    upperY = fl.y + 4;
  }

  const bottomBand = colLines.filter((l) => l.y <= upperY);
  const bLeft = bottomBand.filter((l) => l.column === 'left').sort((a, b) => b.y - a.y);
  const bRight = bottomBand.filter((l) => l.column === 'right').sort((a, b) => b.y - a.y);
  ordered.push(...bLeft, ...bRight);

  return ordered;
}

function mergeLinesIntoBlocks(
  lines: RawLine[],
  pageNumber: number,
  pageWidth: number,
  pageHeight: number,
  filledRects: FilledRect[],
  hasContentsHeader: boolean
): ExtractedBlock[] {
  // Tìm cỡ chữ thân bài phổ biến nhất (median body fontSize)
  const sizes = lines.map((l) => l.fontSize).sort((a, b) => a - b);
  const medianFontSize = sizes.length > 0 ? sizes[Math.floor(sizes.length * 0.5)] : 10;

  let inReferencesSection = false;
  const blocks: ExtractedBlock[] = [];
  let currentGroup: {
    role: BlockRole;
    column: 'full' | 'left' | 'right';
    lines: RawLine[];
    bgColor: RgbColor;
  } | null = null;

  const flushCurrent = () => {
    if (!currentGroup || currentGroup.lines.length === 0) return;
    blocks.push(finalizeBlock(currentGroup.lines, currentGroup.role, currentGroup.column, currentGroup.bgColor, pageNumber, blocks.length));
    currentGroup = null;
  };

  const lastLineByColumn = new Map<string, RawLine>();
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    const cleanedLine = cleanPdfEnglishText(line.text);
    const bgInfo = findBackgroundColor(
      line.x,
      line.y - line.fontSize * 0.25,
      line.width,
      line.height,
      filledRects,
      pageWidth,
      pageHeight
    );

    // Phát hiện vào phần Tài liệu tham khảo
    if (/^(references|selected references|bibliography)$/i.test(cleanedLine)) {
      inReferencesSection = true;
    }

    // Kiểm tra dòng TOC (luôn giữ đúng 1 dòng độc lập)
    const tocParsed = hasContentsHeader || /\.(\s*\.){2,}\s*\d+\s*$/.test(line.text)
      ? parseTocLine(line.text)
      : null;

    if (tocParsed && !/^(contents|table of contents)$/i.test(cleanedLine)) {
      flushCurrent();
      const blk = finalizeBlock([line], 'toc', 'full', bgInfo.color, pageNumber, blocks.length);
      blk.tocTitle = cleanPdfEnglishText(tocParsed.title);
      blk.tocPageNum = tocParsed.pageNum;
      blocks.push(blk);
      continue;
    }

    let role = classifyLineRole(
      line,
      cleanedLine,
      medianFontSize,
      pageWidth,
      pageHeight,
      bgInfo.insideSmallBox,
      inReferencesSection
    );

    // Tiêu đề mục không nhận ra được chữ đậm (font bị ẩn tên kiểu "CIDFont+F3"):
    // dòng ngắn, không có dấu chấm câu cuối, có khoảng trống rõ phía trên và dòng dưới sát ngay sau
    const prevSameCol = lastLineByColumn.get(line.column);
    const nextLine = lines[lineIdx + 1];
    if (role === 'paragraph' && !inReferencesSection) {
      const colWidth = line.column === 'full' ? pageWidth * 0.72 : pageWidth * 0.36;
      const words = cleanedLine.split(/\s+/).filter(Boolean).length;
      const gapAbove = prevSameCol ? prevSameCol.y - line.y : Infinity;
      const gapBelow = nextLine && nextLine.column === line.column ? line.y - nextLine.y : Infinity;
      if (
        line.width < colWidth * 0.6 &&
        words <= 9 &&
        /^[A-Z0-9]/.test(cleanedLine) &&
        !/[.,;:!?)\]]$/.test(cleanedLine) &&
        gapAbove > line.fontSize * 1.9 &&
        gapBelow < line.fontSize * 1.6 &&
        Math.abs(line.fontSize - medianFontSize) <= medianFontSize * 0.25
      ) {
        role = 'heading';
        line.bold = true;
      }
    }
    lastLineByColumn.set(line.column, line);

    // Các khối đơn lẻ không gộp đa dòng ngẫu nhiên: title, header_footer, diagram_label, table_cell
    const isStandaloneRole =
      role === 'title' ||
      role === 'header_footer' ||
      role === 'diagram_label' ||
      role === 'table_cell';

    if (isStandaloneRole) {
      // Cho phép gộp nhãn sơ đồ 2 dòng bên trong CÙNG 1 hộp nhỏ nếu sát nhau
      if (
        role === 'diagram_label' &&
        currentGroup &&
        currentGroup.role === 'diagram_label' &&
        Math.abs(currentGroup.lines[currentGroup.lines.length - 1].y - line.y) <= line.fontSize * 1.55 &&
        Math.abs(currentGroup.lines[0].x - line.x) <= 35 &&
        sameColor(currentGroup.bgColor, bgInfo.color)
      ) {
        currentGroup.lines.push(line);
        continue;
      }

      flushCurrent();
      currentGroup = { role, column: line.column, lines: [line], bgColor: bgInfo.color };
      if (role !== 'diagram_label') {
        flushCurrent();
      }
      continue;
    }

    // Kiểm tra có thể gộp vào khối hiện tại không (để câu dịch tự nhiên)
    if (currentGroup && canMergeWithGroup(currentGroup, line, role, bgInfo.color, pageWidth)) {
      currentGroup.lines.push(line);
    } else {
      flushCurrent();
      currentGroup = { role, column: line.column, lines: [line], bgColor: bgInfo.color };
    }
  }

  flushCurrent();
  return blocks;
}

function classifyLineRole(
  line: RawLine,
  cleaned: string,
  medianFontSize: number,
  pageWidth: number,
  pageHeight: number,
  insideSmallBox: boolean,
  inReferences: boolean
): BlockRole {
  // Đầu trang / Chân trang
  if (line.y < pageHeight * 0.065 || line.y > pageHeight * 0.945) {
    if (line.fontSize <= medianFontSize * 1.05) {
      return 'header_footer';
    }
  }
  // Dòng chữ nhỏ sát mép dưới/trên (bản quyền, "Downloaded for…"): giữ nguyên
  if ((line.y < pageHeight * 0.08 || line.y > pageHeight * 0.93) && line.fontSize <= medianFontSize * 0.9) {
    return 'header_footer';
  }

  // Nhãn nằm trong hộp sơ đồ vector
  if (insideSmallBox) {
    return 'diagram_label';
  }

  // Chú thích Hình / Bảng
  if (/^(?:Figure|Fig\.?|Table|Box)\s+\d+/i.test(cleaned)) {
    return 'caption';
  }

  // Tiêu đề chính lớn (banner / tên chương / Part)
  if (
    line.fontSize >= medianFontSize * 1.45 ||
    /^(Part\s+[IVXLCDM\d]+|Chapter\s+\d+|Contents|Table of Contents|Preface|Foreword|References|Index)$/i.test(
      cleaned
    )
  ) {
    return 'title';
  }

  // Tiêu đề phụ (đậm và ngắn hoặc lớn hơn thân bài)
  if (
    (line.bold && line.fontSize >= medianFontSize * 1.08 && cleaned.length <= 90) ||
    (line.bold && cleaned.length <= 55 && !/[.,;]$/.test(cleaned))
  ) {
    return 'heading';
  }

  // Tài liệu tham khảo
  if (inReferences) {
    return 'reference';
  }

  // Dòng bảng (nhiều ô ngắn cùng hàng — đã tách thành đoạn hẹp)
  if (line.width < pageWidth * 0.2 && line.fontSize <= medianFontSize * 0.96 && /^\d+\.|^[A-Z][a-z]+/.test(cleaned)) {
    // Chỉ coi là paragraph/table bình thường để không làm hỏng các dòng cuối đoạn ngắn
  }

  return 'paragraph';
}

function canMergeWithGroup(
  group: { role: BlockRole; column: 'full' | 'left' | 'right'; lines: RawLine[]; bgColor: RgbColor },
  nextLine: RawLine,
  nextRole: BlockRole,
  nextBg: RgbColor,
  pageWidth: number
): boolean {
  if (group.column !== nextLine.column) return false;
  if (!sameColor(group.bgColor, nextBg)) return false;

  // Cho phép dòng tiếp theo của chú thích Hình/Bảng (thường là chữ thường ngay dưới dòng "Figure 1.1 ...") gộp vào caption
  const compatibleRole =
    group.role === nextRole || (group.role === 'caption' && nextRole === 'paragraph');
  if (!compatibleRole) return false;

  if (group.role === 'heading') {
    // Chỉ gộp tiêu đề 2 dòng rất sát nhau
    const prev = group.lines[group.lines.length - 1];
    const dy = prev.y - nextLine.y;
    return dy > 0 && dy <= prev.fontSize * 1.45 && Math.abs(prev.fontSize - nextLine.fontSize) <= 1;
  }

  const prev = group.lines[group.lines.length - 1];
  const dy = prev.y - nextLine.y;
  if (dy <= 0 || dy > Math.max(prev.fontSize, nextLine.fontSize) * 1.95) {
    return false;
  }

  if (Math.abs(prev.fontSize - nextLine.fontSize) > 1.3) {
    return false;
  }

  // Nếu là tài liệu tham khảo và dòng mới bắt đầu bằng "1. ", "2. ", "[1]" -> tách mục mới
  if (group.role === 'reference' && /^(\d+\.|\[\d+\])/.test(nextLine.text.trim())) {
    return false;
  }

  // Nếu dòng mới thụt đầu dòng rõ rệt so với mép trái của khối -> đoạn văn mới
  const blockLeft = Math.min(...group.lines.map((l) => l.x));
  if (nextLine.x - blockLeft >= 10 && /[.!?:"]$/.test(prev.text.trim())) {
    return false;
  }

  // Nếu dòng trước ngắn rõ rệt và kết thúc bằng dấu chấm câu -> kết thúc đoạn cũ
  const expectedColWidth = group.column === 'full' ? pageWidth * 0.72 : pageWidth * 0.36;
  if (prev.width < expectedColWidth * 0.68 && /[.!?]$/.test(prev.text.trim())) {
    return false;
  }

  return true;
}

function finalizeBlock(
  lines: RawLine[],
  role: BlockRole,
  column: 'full' | 'left' | 'right',
  bgColor: RgbColor,
  pageNumber: number,
  index: number
): ExtractedBlock {
  const minX = Math.min(...lines.map((l) => l.x));
  const maxX = Math.max(...lines.map((l) => l.x + l.width));
  const avgFontSize = lines.reduce((s, l) => s + l.fontSize, 0) / lines.length;

  // PDF baseline y là đường chân chữ; descender khoảng 0.25*fontSize, ascender khoảng 0.88*fontSize
  const bottomY = Math.min(...lines.map((l) => l.y - l.fontSize * 0.28));
  const topY = Math.max(...lines.map((l) => l.y + l.fontSize * 0.92));

  let lineHeight = avgFontSize * 1.28;
  if (lines.length >= 2) {
    let totalDy = 0;
    for (let i = 1; i < lines.length; i++) {
      totalDy += Math.abs(lines[i - 1].y - lines[i].y);
    }
    const avgDy = totalDy / (lines.length - 1);
    if (avgDy > avgFontSize * 0.85 && avgDy < avgFontSize * 2.2) {
      lineHeight = avgDy;
    }
  }

  // Nối văn bản giữa các dòng bằng \n để repairHyphenation nối được từ gạch nối cuối dòng
  const rawJoined = lines.map((l) => l.text).join('\n');
  const boldCount = lines.filter((l) => l.bold).length;
  const italicCount = lines.filter((l) => l.italic).length;
  const serifCount = lines.filter((l) => l.serif).length;

  const lineRects: LineRect[] = lines.map((l) => ({
    x: l.x,
    y: l.y - l.fontSize * 0.26,
    width: l.width,
    height: l.fontSize * 1.18,
  }));

  return {
    id: `p${pageNumber}_b${index}`,
    pageNumber,
    role,
    text: rawJoined,
    x: minX,
    y: bottomY,
    width: Math.max(10, maxX - minX),
    height: Math.max(avgFontSize * 1.2, topY - bottomY),
    topY,
    fontSize: avgFontSize,
    bold: boldCount >= lines.length / 2,
    italic: italicCount > lines.length / 2,
    serif: serifCount >= lines.length / 2,
    column,
    lineHeight,
    lineRects,
    bgColor,
  };
}

function sameColor(a: RgbColor, b: RgbColor): boolean {
  return Math.abs(a.r - b.r) < 0.08 && Math.abs(a.g - b.g) < 0.08 && Math.abs(a.b - b.b) < 0.08;
}
