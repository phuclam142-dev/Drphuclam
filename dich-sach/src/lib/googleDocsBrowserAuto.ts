import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';

async function pdfHasTranslatableText(filePath: string): Promise<boolean> {
  try {
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const bytes = new Uint8Array(fs.readFileSync(filePath));
    const loadingTask = pdfjsLib.getDocument({ data: bytes, disableWorker: true } as Parameters<
      typeof pdfjsLib.getDocument
    >[0]);
    const doc = await loadingTask.promise;
    try {
      let latinCount = 0;
      for (let p = 1; p <= doc.numPages; p++) {
        const page = await doc.getPage(p);
        const tc = await page.getTextContent();
        for (const it of tc.items as Array<{ str?: string }>) {
          const m = (it.str || '').match(/[A-Za-z]/g);
          if (m) latinCount += m.length;
          if (latinCount >= 10) return true;
        }
      }
      return false;
    } finally {
      await loadingTask.destroy();
    }
  } catch {
    return true;
  }
}

function isPdfFile(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(5);
      const n = fs.readSync(fd, buf, 0, 5, 0);
      return n === 5 && buf.toString('ascii') === '%PDF-';
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

async function launchLocalBrowser(): Promise<Browser> {
  const errors: string[] = [];
  for (const channel of ['chrome', 'msedge'] as const) {
    try {
      return await chromium.launch({
        channel,
        headless: false,
        args: ['--disable-blink-features=AutomationControlled'],
      });
    } catch (err) {
      errors.push(`${channel}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  try {
    return await chromium.launch({ headless: false });
  } catch (err) {
    errors.push(`default: ${err instanceof Error ? err.message : String(err)}`);
  }
  throw new Error(
    `Không tìm thấy trình duyệt Chrome hoặc Microsoft Edge trên máy tính để tự mở Google Dịch. (${errors[0] || ''})`
  );
}

async function handleConsentOrVerifyIfNeeded(
  page: Page,
  onProgress: (msg: string) => void
): Promise<void> {
  const url = page.url();
  if (url.includes('consent.google.com')) {
    const acceptBtn = page
      .locator('button:visible')
      .filter({ hasText: /Accept all|Chấp nhận tất cả|I agree|Tôi đồng ý/i })
      .first();
    if (await acceptBtn.count()) {
      await acceptBtn.click().catch(() => {});
      await page.waitForTimeout(1000);
    }
  }
  if (page.url().includes('/sorry/')) {
    onProgress(
      'Google đang yêu cầu bạn tự xác minh trên cửa sổ trình duyệt đang mở. Vui lòng hoàn tất xác minh để tiếp tục...'
    );
    await page.waitForURL((u) => u.href.includes('translate.google.com'), { timeout: 180000 });
  }
}

async function gotoWithRetry(page: Page, url: string): Promise<void> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 60000 });
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < 3) {
        await page.waitForTimeout(2000);
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function ensureDocumentsTabActive(page: Page): Promise<void> {
  const pdfInput = page
    .locator('input[type="file"][accept*="pdf"], input[type="file"][accept*=".pdf"]')
    .first();
  const docsTab = page
    .locator('button[jsname="qDeCrf"]:visible')
    .or(page.locator('button:visible').filter({ hasText: /^\s*(Tài liệu|Documents)\s*$/i }))
    .first();

  if (await docsTab.count()) {
    const selected = await docsTab.getAttribute('aria-selected').catch(() => null);
    if (selected === 'false' || !(await pdfInput.count())) {
      await docsTab.click().catch(() => {});
      await page.waitForTimeout(800);
    }
  }
}

async function uploadPdfAndAwaitTranslateButton(
  page: Page,
  partPath: string,
  idxLabel: string,
  onProgress: (msg: string) => void
) {
  const translateBtn = page
    .locator('button[jsname="vSSGHe"]:visible')
    .or(page.locator('button:visible').filter({ hasText: /^\s*(Dịch|Translate)\s*$/i }))
    .first();

  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt === 3) {
      onProgress(`Đang tải lại trang Google Dịch Tài liệu cho phần ${idxLabel} (lần ${attempt}/3)...`);
      await gotoWithRetry(page, 'https://translate.google.com/?sl=en&tl=vi&op=docs');
      await handleConsentOrVerifyIfNeeded(page, onProgress);
      await page.waitForTimeout(2000);
    }

    await ensureDocumentsTabActive(page);
    await handleConsentOrVerifyIfNeeded(page, onProgress);

    const pdfInput = page
      .locator('input[type="file"][accept*="pdf"], input[type="file"][accept*=".pdf"]')
      .first();
    const fallbackInput = page.locator('input[type="file"]').first();
    const targetInput = (await pdfInput.count()) ? pdfInput : fallbackInput;

    await targetInput.waitFor({ state: 'attached', timeout: 30000 });

    if (attempt === 1) {
      // Đợi JS của Google Translate (Wiz) gắn xong sự kiện change vào input[type=file]
      await page.waitForTimeout(1200);
      await targetInput.setInputFiles(partPath);
    } else if (attempt === 2) {
      const browseBtn = page
        .locator('label:visible, button:visible')
        .filter({ hasText: /Tìm tệp trên máy tính|Browse your files/i })
        .first();
      if (await browseBtn.count()) {
        try {
          const [chooser] = await Promise.all([
            page.waitForEvent('filechooser', { timeout: 6000 }),
            browseBtn.click(),
          ]);
          await chooser.setFiles(partPath);
        } catch {
          await targetInput.setInputFiles(partPath);
        }
      } else {
        await targetInput.setInputFiles(partPath);
      }
    } else {
      await targetInput.setInputFiles(partPath);
    }

    try {
      await translateBtn.waitFor({ state: 'visible', timeout: 10000 });
      return translateBtn;
    } catch {
      await handleConsentOrVerifyIfNeeded(page, onProgress);
      if (await translateBtn.isVisible().catch(() => false)) {
        return translateBtn;
      }
    }
  }

  throw new Error(
    `Google Dịch Tài liệu chưa nhận tệp phần ${idxLabel} để hiện nút "Dịch" (có thể do mạng chậm hoặc Google đang giới hạn phiên). Vui lòng thử lại.`
  );
}

export async function autoTranslatePartsViaGoogleDocs(
  partPaths: string[],
  outTranslatedDir: string,
  onProgress: (partIdx: number, totalParts: number, msg: string) => void
): Promise<string[]> {
  fs.mkdirSync(outTranslatedDir, { recursive: true });
  const translatedPaths: string[] = [];

  const needsTranslate: boolean[] = [];
  for (const p of partPaths) {
    needsTranslate.push(await pdfHasTranslatableText(p));
  }

  let browser: Browser | null = null;
  try {
    let page: Page | null = null;
    if (needsTranslate.some(Boolean)) {
      browser = await launchLocalBrowser();
      const context = await browser.newContext({ acceptDownloads: true });
      page = await context.newPage();
    }

    for (let i = 0; i < partPaths.length; i++) {
      const partPath = partPaths[i];
      const idxLabel = `${i + 1}/${partPaths.length}`;
      const destPath = path.join(outTranslatedDir, `tr_${String(i + 1).padStart(3, '0')}.pdf`);

      if (!needsTranslate[i] || !page) {
        onProgress(
          i + 1,
          partPaths.length,
          `Phần ${idxLabel} không có chữ tiếng Anh (chỉ có ảnh/trang trống), bỏ qua Google Dịch...`
        );
        fs.copyFileSync(partPath, destPath);
        translatedPaths.push(destPath);
        continue;
      }

      onProgress(i + 1, partPaths.length, `Đang mở Google Dịch Tài liệu cho phần ${idxLabel}...`);

      await gotoWithRetry(page, 'https://translate.google.com/?sl=en&tl=vi&op=docs');
      await handleConsentOrVerifyIfNeeded(page, (msg) => onProgress(i + 1, partPaths.length, msg));

      const translateBtn = await uploadPdfAndAwaitTranslateButton(page, partPath, idxLabel, (msg) =>
        onProgress(i + 1, partPaths.length, msg)
      );
      onProgress(i + 1, partPaths.length, `Google Dịch đang xử lý phần ${idxLabel}...`);
      await translateBtn.click();
      await handleConsentOrVerifyIfNeeded(page, (msg) => onProgress(i + 1, partPaths.length, msg));

      // Đợi nút Tải bản dịch
      const downloadBtn = page
        .locator('button[jsname="hRZeKc"]:visible, a[jsname="hRZeKc"]:visible')
        .or(
          page
            .locator('button:visible, a:visible')
            .filter({ hasText: /Tải bản dịch|Download translation/i })
        )
        .first();
      await downloadBtn.waitFor({ state: 'visible', timeout: 180000 });

      onProgress(i + 1, partPaths.length, `Đang tải bản dịch phần ${idxLabel} về máy...`);
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 120000 }),
        downloadBtn.click(),
      ]);

      await download.saveAs(destPath);

      if (!isPdfFile(destPath)) {
        throw new Error(`Tệp tải về từ Google Dịch cho phần ${idxLabel} không đúng chuẩn PDF.`);
      }
      translatedPaths.push(destPath);
      await page.waitForTimeout(1000);
    }

    return translatedPaths;
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
