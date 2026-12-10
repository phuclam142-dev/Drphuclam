import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PDFFont, PDFPage, rgb } from 'pdf-lib';
import { getVietnameseFontBytes } from './fontLoader.ts';

/**
 * Tạo sách y khoa mẫu 3 trang chuẩn học thuật để kiểm thử ngay mọi tình huống:
 * - Trang 1: Banner tối màu + "Contents" + Mục lục dấu chấm dẫn (Pref ace, Part III Infections, Inﬂ ammatory Response...)
 * - Trang 2: "Pref ace" bố cục 2 cột + Sơ đồ vector minh họa sinh lý bệnh nhiễm khuẩn huyết (Figure 1.1)
 * - Trang 3: "Part III Infections" bố cục 2 cột chứa ligature ﬁ/ﬂ tách khoảng trắng, từ gạch nối cuối dòng, bảng Table 2.1 và References
 */
export async function generateSampleMedicalBookPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const fonts = getVietnameseFontBytes();
  const regular = await doc.embedFont(fonts.serif.regular, { subset: false });
  const bold = await doc.embedFont(fonts.serif.bold, { subset: false });
  const italic = await doc.embedFont(fonts.serif.italic, { subset: false });

  const pageW = 595.28; // A4 width in pt
  const pageH = 841.89; // A4 height in pt
  const margin = 48;

  const tealDark = rgb(0.051, 0.361, 0.361); // #0D5C5C
  const tealSoft = rgb(0.91, 0.955, 0.95);
  const amberAccent = rgb(0.722, 0.42, 0.157); // #B86B28
  const amberSoft = rgb(0.985, 0.945, 0.905);
  const ink = rgb(0.11, 0.14, 0.15);
  const muted = rgb(0.38, 0.43, 0.45);
  const paper = rgb(1, 1, 1);

  // =========================================================================
  // TRANG 1: CONTENTS (Mục lục với dấu chấm dẫn & các ca kiểm thử TextFix)
  // =========================================================================
  const p1 = doc.addPage([pageW, pageH]);
  p1.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: paper });

  // Banner tối màu đầu trang
  p1.drawRectangle({ x: 0, y: pageH - 138, width: pageW, height: 138, color: tealDark });
  p1.drawText('CLINICAL MEDICINE MONOGRAPH — SAMPLE EDITION', {
    x: margin,
    y: pageH - 52,
    size: 9.5,
    font: bold,
    color: rgb(0.76, 0.9, 0.89),
  });
  p1.drawText('Contents', {
    x: margin,
    y: pageH - 94,
    size: 26,
    font: bold,
    color: rgb(1, 1, 1),
  });
  p1.drawText('Pathophysiology, Diagnosis, and Antimicrobial Management in Acute Care', {
    x: margin,
    y: pageH - 118,
    size: 11,
    font: regular,
    color: rgb(0.88, 0.94, 0.94),
  });

  // Danh sách mục lục có dấu chấm dẫn chuẩn
  const tocEntries: Array<{ title: string; page: string; isBold?: boolean; indent?: number }> = [
    { title: 'Pref ace', page: '2', isBold: true },
    { title: 'Evidence-Based Medicine and Bedside Evaluation', page: '2', indent: 16 },
    { title: 'Figure 1.1 Pathophysiology of Sepsis', page: '2', indent: 16 },
    { title: 'Part III Infections', page: '3', isBold: true },
    { title: 'In\uFB02 ammatory Response and Septic Shock', page: '3', indent: 16 },
    { title: 'Empirical Antibiotic Therapy and Fluid Resuscitation', page: '3', indent: 16 },
    { title: 'Table 2.1 Clinical Diagnostic Criteria', page: '3', indent: 16 },
    { title: 'Chapter 4 Antimicrobial Stewardship', page: '14', isBold: true },
    { title: 'Chapter 5 Acute Respiratory Distress Syndrome', page: '26', isBold: true },
    { title: 'Chapter 6 Acute Kidney Injury in Critical Illness', page: '35', isBold: true },
    { title: 'References', page: '3', isBold: true },
    { title: 'Appendix A Reference Laboratory Values', page: '44', isBold: true },
    { title: 'Index', page: '48', isBold: true },
  ];

  let tocY = pageH - 190;
  for (const item of tocEntries) {
    const f = item.isBold ? bold : regular;
    const sz = item.isBold ? 11.5 : 10.5;
    const indent = item.indent ?? 0;
    const leftX = margin + indent;
    const rightEdge = pageW - margin;

    const titleW = f.widthOfTextAtSize(item.title, sz);
    const numW = f.widthOfTextAtSize(item.page, sz);
    const dotStr = ' .';
    const dotW = regular.widthOfTextAtSize(dotStr, sz);
    const avail = rightEdge - numW - 8 - (leftX + titleW + 6);
    const dotCount = Math.max(3, Math.floor(avail / dotW));
    const lineText = `${item.title} ${dotStr.repeat(dotCount)} ${item.page}`;

    p1.drawText(lineText, {
      x: leftX,
      y: tocY,
      size: sz,
      font: f,
      color: item.isBold ? tealDark : ink,
    });

    tocY -= item.isBold ? 34 : 28;
  }

  // Ghi chú cuối trang 1
  p1.drawLine({
    start: { x: margin, y: 112 },
    end: { x: pageW - margin, y: 112 },
    thickness: 0.7,
    color: rgb(0.84, 0.87, 0.87),
  });
  drawWrappedLines(
    p1,
    'This 3-page clinical sample tests Unicode ligature repair, kerning fixes, two-column layout preservation, vector diagram protection, table rendering, and bilingual side-by-side export.',
    margin,
    92,
    pageW - margin * 2,
    regular,
    9.5,
    14,
    muted
  );
  p1.drawText('1', { x: pageW / 2 - 3, y: 32, size: 9.5, font: regular, color: muted });

  // =========================================================================
  // TRANG 2: PREF ACE (2 Cột + Sơ đồ Vector Minh họa Figure 1.1)
  // =========================================================================
  const p2 = doc.addPage([pageW, pageH]);
  p2.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: paper });

  // Header chạy đầu trang
  p2.drawText('Clinical Medicine Monograph — Pref ace', {
    x: margin,
    y: pageH - 36,
    size: 8.5,
    font: italic,
    color: muted,
  });
  p2.drawLine({
    start: { x: margin, y: pageH - 44 },
    end: { x: pageW - margin, y: pageH - 44 },
    thickness: 0.6,
    color: rgb(0.85, 0.88, 0.88),
  });

  // Tiêu đề bị vỡ kerning "Pref ace"
  p2.drawText('Pref ace', {
    x: margin,
    y: pageH - 84,
    size: 22,
    font: bold,
    color: tealDark,
  });

  const colGap = 24;
  const colW = (pageW - margin * 2 - colGap) / 2;
  const leftColX = margin;
  const rightColX = margin + colW + colGap;

  // Cột trái trang 2
  let ly = pageH - 120;
  ly = drawWrappedLines(
    p2,
    'Modern internal medicine demands rapid integration of pathophysiology with evidence-based medicine at the bedside. Clinicians caring for critically ill patients must recognize early organ dysfunction before irreversible tissue hypoperfusion develops.',
    leftColX,
    ly,
    colW,
    regular,
    10,
    14.5,
    ink
  );
  ly -= 10;
  p2.drawText('Scope of This Edition', { x: leftColX, y: ly, size: 11.5, font: bold, color: tealDark });
  ly -= 18;
  ly = drawWrappedLines(
    p2,
    'This edition updates clinical practice guidelines for sepsis, myocardial infarction, acute respiratory distress syndrome, and acute kidney injury. Special attention is given to antimicrobial stewardship and early de-escalation based on blood culture results.',
    leftColX,
    ly,
    colW,
    regular,
    10,
    14.5,
    ink
  );
  ly -= 10;
  drawWrappedLines(
    p2,
    'Each chapter highlights differential diagnosis, diagnostic criteria, and first-line therapy supported by randomized controlled trial data and multidisciplinary team collaboration.',
    leftColX,
    ly,
    colW,
    regular,
    10,
    14.5,
    ink
  );

  // Cột phải trang 2
  let ry = pageH - 120;
  ry = drawWrappedLines(
    p2,
    'Accurate bedside evaluation begins with hemodynamic assessment, including mean arterial pressure, serum lactate, and arterial blood gas analysis. Timely fluid resuscitation and vasopressor therapy remain cornerstones of resuscitation.',
    rightColX,
    ry,
    colW,
    regular,
    10,
    14.5,
    ink
  );
  ry -= 10;
  p2.drawText('Using Clinical Diagrams', { x: rightColX, y: ry, size: 11.5, font: bold, color: tealDark });
  ry -= 18;
  ry = drawWrappedLines(
    p2,
    'Visual schematics throughout the text summarize complex biological cascades such as endothelial dysfunction, vascular permeability, and microvascular thrombosis. Preserving exact spatial layout allows physicians to review pathways without visual distortion.',
    rightColX,
    ry,
    colW,
    regular,
    10,
    14.5,
    ink
  );
  ry -= 10;
  drawWrappedLines(
    p2,
    'We gratefully acknowledge the infectious disease specialists, intensivists, and clinical pharmacists who reviewed every protocol.',
    rightColX,
    ry,
    colW,
    regular,
    10,
    14.5,
    ink
  );

  // Sơ đồ vector minh họa (Figure 1.1) ở nửa dưới trang 2
  const diagX = margin;
  const diagY = 128;
  const diagW = pageW - margin * 2;
  const diagH = 264;

  // Khung ngoài sơ đồ
  p2.drawRectangle({
    x: diagX,
    y: diagY,
    width: diagW,
    height: diagH,
    color: rgb(0.985, 0.982, 0.972),
    borderColor: rgb(0.8, 0.85, 0.85),
    borderWidth: 1,
  });

  // 4 hộp sơ đồ vector nối với nhau bằng mũi tên
  const boxW = 198;
  const boxH = 54;
  const b1 = { x: diagX + 28, y: diagY + 186 };
  const b2 = { x: diagX + diagW - boxW - 28, y: diagY + 186 };
  const b3 = { x: diagX + 28, y: diagY + 72 };
  const b4 = { x: diagX + diagW - boxW - 28, y: diagY + 72 };

  drawDiagramBox(p2, b1.x, b1.y, boxW, boxH, tealDark, rgb(1, 1, 1), 'Pathogen & Endotoxin', bold, 10.5);
  drawDiagramBox(p2, b2.x, b2.y, boxW, boxH, tealSoft, tealDark, 'Proinflammatory Cytokines', bold, 10, tealDark);
  drawDiagramBox(p2, b3.x, b3.y, boxW, boxH, amberSoft, amberAccent, 'Endothelial Dysfunction', bold, 10, amberAccent);
  drawDiagramBox(p2, b4.x, b4.y, boxW, boxH, amberAccent, rgb(1, 1, 1), 'Septic Shock & Organ Dysfunction', bold, 9.8);

  // Vẽ mũi tên vector nối b1 -> b2, b2 -> b3 (đường chéo/gấp khúc), b3 -> b4
  drawArrowRight(p2, b1.x + boxW + 4, b1.y + boxH / 2, b2.x - 4, b2.y + boxH / 2, tealDark);
  // Đường nối bậc từ đáy b2 sang đỉnh b3
  const midFlowY = diagY + 154;
  p2.drawLine({
    start: { x: b2.x + boxW / 2, y: b2.y },
    end: { x: b2.x + boxW / 2, y: midFlowY },
    thickness: 1.4,
    color: tealDark,
  });
  p2.drawLine({
    start: { x: b2.x + boxW / 2, y: midFlowY },
    end: { x: b3.x + boxW / 2, y: midFlowY },
    thickness: 1.4,
    color: tealDark,
  });
  drawArrowDown(p2, b3.x + boxW / 2, midFlowY, b3.x + boxW / 2, b3.y + boxH + 4, tealDark);
  drawArrowRight(p2, b3.x + boxW + 4, b3.y + boxH / 2, b4.x - 4, b4.y + boxH / 2, amberAccent);

  // Chú thích Hình 1.1 dưới các hộp sơ đồ
  drawWrappedLines(
    p2,
    'Figure 1.1 Pathophysiology of systemic in\uFB02 ammatory response and septic shock. Activation of proinflammatory cytokines increases vascular permeability and leads to tissue hypoperfusion.',
    diagX + 18,
    diagY + 46,
    diagW - 36,
    italic,
    9.2,
    13,
    ink
  );

  p2.drawText('2', { x: pageW / 2 - 3, y: 32, size: 9.5, font: regular, color: muted });

  // =========================================================================
  // TRANG 3: PART III INFECTIONS (2 Cột + Ligature ﬁ/ﬂ + Bảng + References)
  // =========================================================================
  const p3 = doc.addPage([pageW, pageH]);
  p3.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: paper });

  // Banner phần III màu tối
  p3.drawRectangle({ x: margin, y: pageH - 110, width: pageW - margin * 2, height: 66, color: tealDark });
  p3.drawText('Part III Infections', {
    x: margin + 18,
    y: pageH - 86,
    size: 20,
    font: bold,
    color: rgb(1, 1, 1),
  });

  // Cột trái trang 3 (chứa nhiều ca kiểm thử ligature ﬁ/ﬂ tách khoảng trắng & gạch nối cuối dòng)
  let l3y = pageH - 140;
  p3.drawText('In\uFB02 ammatory Response and Sepsis', {
    x: leftColX,
    y: l3y,
    size: 12,
    font: bold,
    color: tealDark,
  });
  l3y -= 20;

  // Chú ý: cố ý đặt "Inﬂ ammatory", "ﬁ brosis", "ef ﬁ cacy", "ﬂ uid resuscitation", "microﬂ ora" và từ gạch nối "antimicro-\nbial"
  const col3LeftPara1Lines = [
    'The systemic in\uFB02 ammatory response to severe',
    'bacterial infection triggers rapid release of',
    'proinflammatory cytokines and endothelial',
    'dysfunction. Without prompt antimicro-',
    'bial intervention, persistent microvascular',
    'thrombosis causes tissue hypoperfusion,',
    'lactic acidosis, and organ dysfunction.',
  ];
  for (const ln of col3LeftPara1Lines) {
    p3.drawText(ln, { x: leftColX, y: l3y, size: 10, font: regular, color: ink });
    l3y -= 14.5;
  }

  l3y -= 10;
  p3.drawText('Empirical Management & Ef \uFB01 cacy', {
    x: leftColX,
    y: l3y,
    size: 11.5,
    font: bold,
    color: tealDark,
  });
  l3y -= 18;

  l3y = drawWrappedLines(
    p3,
    'Early empirical antibiotic therapy with broad-spectrum antibiotics should begin within one hour after obtaining blood cultures. Clinical ef \uFB01 cacy depends on rapid source control and adequate \uFB02 uid resuscitation using balanced crystalloid solutions.',
    leftColX,
    l3y,
    colW,
    regular,
    10,
    14.5,
    ink
  );
  l3y -= 10;
  l3y = drawWrappedLines(
    p3,
    'Disruption of normal intestinal micro\uFB02 ora promotes multidrug-resistant colonization. In chronic lung injury following acute respiratory distress syndrome, progressive pulmonary \uFB01 brosis impairs gas exchange and prolongs mechanical ventilation.',
    leftColX,
    l3y,
    colW,
    regular,
    10,
    14.5,
    ink
  );

  // Bảng lâm sàng Table 2.1 ở phần dưới cột trái
  l3y -= 14;
  p3.drawText('Table 2.1 Clinical Diagnostic Criteria', {
    x: leftColX,
    y: l3y,
    size: 10,
    font: bold,
    color: tealDark,
  });
  l3y -= 16;

  const tblX = leftColX;
  const tblW = colW;
  const rowH = 22;
  const tblRows: Array<[string, string]> = [
    ['Parameter', 'Threshold'],
    ['Mean arterial pressure', '< 65 mmHg'],
    ['Serum lactate', '> 2.0 mmol/L'],
    ['White blood cell count', '> 12,000 /uL'],
    ['Platelet count', '< 100,000 /uL'],
  ];

  tblRows.forEach((row, idx) => {
    const ryRow = l3y - idx * rowH;
    const isHdr = idx === 0;
    p3.drawRectangle({
      x: tblX,
      y: ryRow - 14,
      width: tblW,
      height: rowH,
      color: isHdr ? tealSoft : idx % 2 === 0 ? rgb(0.985, 0.985, 0.98) : paper,
      borderColor: rgb(0.82, 0.86, 0.86),
      borderWidth: 0.6,
    });
    p3.drawText(row[0], {
      x: tblX + 6,
      y: ryRow - 7,
      size: 8.8,
      font: isHdr ? bold : regular,
      color: isHdr ? tealDark : ink,
    });
    p3.drawText(row[1], {
      x: tblX + tblW * 0.62,
      y: ryRow - 7,
      size: 8.8,
      font: isHdr ? bold : regular,
      color: isHdr ? tealDark : ink,
    });
  });

  // Cột phải trang 3
  let r3y = pageH - 140;
  p3.drawText('Hemodynamic Support & Monitoring', {
    x: rightColX,
    y: r3y,
    size: 12,
    font: bold,
    color: tealDark,
  });
  r3y -= 20;
  r3y = drawWrappedLines(
    p3,
    'Patients remaining hypotensive despite initial intravenous fluids require vasopressor therapy, with norepinephrine recommended as first-line therapy to maintain mean arterial pressure above 65 mmHg.',
    rightColX,
    r3y,
    colW,
    regular,
    10,
    14.5,
    ink
  );
  r3y -= 10;
  r3y = drawWrappedLines(
    p3,
    'Close surveillance for acute kidney injury, thrombocytopenia, and disseminated intravascular coagulation is essential in the intensive care unit. Daily antimicrobial stewardship rounds facilitate safe de-escalation once susceptibility profiles are confirmed.',
    rightColX,
    r3y,
    colW,
    regular,
    10,
    14.5,
    ink
  );

  // Phần References ở dưới cột phải
  r3y -= 24;
  p3.drawLine({
    start: { x: rightColX, y: r3y + 12 },
    end: { x: rightColX + colW, y: r3y + 12 },
    thickness: 0.8,
    color: tealDark,
  });
  p3.drawText('References', {
    x: rightColX,
    y: r3y - 4,
    size: 12,
    font: bold,
    color: tealDark,
  });
  r3y -= 22;

  const refs = [
    '1. Evans L, Rhodes A, Alhazzani W, et al. Surviving Sepsis Campaign: international guidelines for management of sepsis and septic shock. Intensive Care Med. 2021;47(11):1181-1247.',
    '2. Singer M, Deutschman CS, Seymour CW, et al. The Third International Consensus Definitions for Sepsis and Septic Shock (Sepsis-3). JAMA. 2016;315(8):801-810.',
    '3. Vincent JL, Sakr Y, Singer M, et al. Prevalence and outcomes of infection among patients in intensive care units worldwide. JAMA. 2020;323(15):1478-1487.',
  ];
  for (const ref of refs) {
    r3y = drawWrappedLines(p3, ref, rightColX, r3y, colW, regular, 8.6, 12.2, muted);
    r3y -= 8;
  }

  p3.drawText('3', { x: pageW / 2 - 3, y: 32, size: 9.5, font: regular, color: muted });

  return doc.save();
}

function drawWrappedLines(
  page: PDFPage,
  text: string,
  x: number,
  startY: number,
  maxWidth: number,
  font: PDFFont,
  size: number,
  lineHeight: number,
  color: ReturnType<typeof rgb>
): number {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const w of words) {
    const test = current ? `${current} ${w}` : w;
    if (font.widthOfTextAtSize(test, size) <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);

  let y = startY;
  for (const line of lines) {
    page.drawText(line, { x, y, size, font, color });
    y -= lineHeight;
  }
  return y;
}

function drawDiagramBox(
  page: PDFPage,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: ReturnType<typeof rgb>,
  textColor: ReturnType<typeof rgb>,
  label: string,
  font: PDFFont,
  size: number,
  borderColor?: ReturnType<typeof rgb>
) {
  page.drawRectangle({
    x,
    y,
    width: w,
    height: h,
    color: fill,
    borderColor: borderColor ?? fill,
    borderWidth: borderColor ? 1.2 : 0,
  });

  const tw = font.widthOfTextAtSize(label, size);
  const tx = x + Math.max(8, (w - tw) / 2);
  const ty = y + h / 2 - size * 0.35;
  page.drawText(label, { x: tx, y: ty, size, font, color: textColor });
}

function drawArrowRight(
  page: PDFPage,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: ReturnType<typeof rgb>
) {
  page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 1.5, color });
  page.drawLine({ start: { x: x2 - 6, y: y2 + 4 }, end: { x: x2, y: y2 }, thickness: 1.5, color });
  page.drawLine({ start: { x: x2 - 6, y: y2 - 4 }, end: { x: x2, y: y2 }, thickness: 1.5, color });
}

function drawArrowDown(
  page: PDFPage,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: ReturnType<typeof rgb>
) {
  page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 1.5, color });
  page.drawLine({ start: { x: x2 - 4, y: y2 + 6 }, end: { x: x2, y: y2 }, thickness: 1.5, color });
  page.drawLine({ start: { x: x2 + 4, y: y2 + 6 }, end: { x: x2, y: y2 }, thickness: 1.5, color });
}
