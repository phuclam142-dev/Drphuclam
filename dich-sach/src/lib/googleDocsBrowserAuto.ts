import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';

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

export async function autoTranslatePartsViaGoogleDocs(
  partPaths: string[],
  outTranslatedDir: string,
  onProgress: (partIdx: number, totalParts: number, msg: string) => void
): Promise<string[]> {
  fs.mkdirSync(outTranslatedDir, { recursive: true });
  const browser = await launchLocalBrowser();
  const translatedPaths: string[] = [];

  try {
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();

    for (let i = 0; i < partPaths.length; i++) {
      const partPath = partPaths[i];
      const idxLabel = `${i + 1}/${partPaths.length}`;
      onProgress(i + 1, partPaths.length, `Đang mở Google Dịch Tài liệu cho phần ${idxLabel}...`);

      await page.goto('https://translate.google.com/?sl=en&tl=vi&op=docs', {
        waitUntil: 'domcontentloaded',
        timeout: 60000,
      });
      await handleConsentOrVerifyIfNeeded(page, (msg) => onProgress(i + 1, partPaths.length, msg));

      const fileInput = page.locator('input[type="file"]').first();
      await fileInput.waitFor({ state: 'attached', timeout: 30000 });
      await fileInput.setInputFiles(partPath);
      await page.waitForTimeout(800);

      // Bấm nút Dịch
      let translateBtn = page.locator('button[jsname="vSSGHe"]:visible').first();
      if (!(await translateBtn.count())) {
        translateBtn = page.locator('button:visible').filter({ hasText: /^(Dịch|Translate)$/i }).first();
      }
      await translateBtn.waitFor({ state: 'visible', timeout: 30000 });
      onProgress(i + 1, partPaths.length, `Google Dịch đang xử lý phần ${idxLabel}...`);
      await translateBtn.click();

      // Đợi nút Tải bản dịch
      let downloadBtn = page.locator('button[jsname="hRZeKc"]:visible, a[jsname="hRZeKc"]:visible').first();
      try {
        await downloadBtn.waitFor({ state: 'visible', timeout: 180000 });
      } catch {
        downloadBtn = page
          .locator('button:visible, a:visible')
          .filter({ hasText: /Tải bản dịch|Download translation/i })
          .first();
        await downloadBtn.waitFor({ state: 'visible', timeout: 30000 });
      }

      onProgress(i + 1, partPaths.length, `Đang tải bản dịch phần ${idxLabel} về máy...`);
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 120000 }),
        downloadBtn.click(),
      ]);

      const destPath = path.join(outTranslatedDir, `tr_${String(i + 1).padStart(3, '0')}.pdf`);
      await download.saveAs(destPath);

      if (!isPdfFile(destPath)) {
        throw new Error(`Tệp tải về từ Google Dịch cho phần ${idxLabel} không đúng chuẩn PDF.`);
      }
      translatedPaths.push(destPath);
      await page.waitForTimeout(1000);
    }

    return translatedPaths;
  } finally {
    await browser.close().catch(() => {});
  }
}
