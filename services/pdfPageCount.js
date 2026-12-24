'use strict';
const fs = require('fs');

function hasValidPdfHeader(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(5);
    const read = fs.readSync(fd, buf, 0, 5, 0);
    return read === 5 && buf.toString('ascii') === '%PDF-';
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }
}

function extractMaxPagesCount(raw) {
  let maxCount = 0;
  const re1 = /\/Type\s*\/Pages\b[\s\S]{0,600}?\/Count\s+(\d+)/g;
  const re2 = /\/Count\s+(\d+)[\s\S]{0,600}?\/Type\s*\/Pages\b/g;
  let m;
  while ((m = re1.exec(raw)) !== null) {
    const n = parseInt(m[1], 10);
    if (Number.isFinite(n) && n > maxCount && n <= 20000) maxCount = n;
  }
  while ((m = re2.exec(raw)) !== null) {
    const n = parseInt(m[1], 10);
    if (Number.isFinite(n) && n > maxCount && n <= 20000) maxCount = n;
  }
  if (maxCount > 0) return maxCount;

  const pageMatches = raw.match(/\/Type\s*\/Page(?![A-Za-z])/g);
  return pageMatches ? pageMatches.length : 0;
}

function countPdfPages(filePath, clientPageCount) {
  let size = 0;
  try {
    size = fs.statSync(filePath).size;
  } catch {
    return Math.max(1, Number(clientPageCount) || 1);
  }

  let detected = 0;
  const MAX_FULL_READ = 64 * 1024 * 1024;
  if (size <= MAX_FULL_READ) {
    try {
      const raw = fs.readFileSync(filePath).toString('latin1');
      detected = extractMaxPagesCount(raw);
    } catch {
      detected = 0;
    }
  } else {
    // Đọc 8 MB đầu và 8 MB cuối để tránh ngốn RAM với PDF cực lớn
    let fd;
    try {
      fd = fs.openSync(filePath, 'r');
      const chunkLen = Math.min(8 * 1024 * 1024, size);
      const head = Buffer.alloc(chunkLen);
      const tail = Buffer.alloc(chunkLen);
      fs.readSync(fd, head, 0, chunkLen, 0);
      fs.readSync(fd, tail, 0, chunkLen, Math.max(0, size - chunkLen));
      detected = Math.max(
        extractMaxPagesCount(head.toString('latin1')),
        extractMaxPagesCount(tail.toString('latin1'))
      );
    } catch {
      detected = 0;
    } finally {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch { /* ignore */ }
      }
    }
  }

  const clientNum = parseInt(clientPageCount, 10);
  if (detected <= 1 && size > 100 * 1024 && Number.isFinite(clientNum) && clientNum > 1 && clientNum <= 20000) {
    return clientNum;
  }
  return Math.max(1, detected || (Number.isFinite(clientNum) && clientNum > 0 ? Math.min(clientNum, 20000) : 1));
}

function calculateBookPriceVnd(pageCount, pricePer500 = 10000) {
  const unit = Math.max(1000, Number(pricePer500) || 10000);
  const pages = Math.max(1, Math.ceil(Number(pageCount) || 1));
  return Math.max(1, Math.ceil(pages / 500)) * unit;
}

module.exports = {
  hasValidPdfHeader,
  countPdfPages,
  calculateBookPriceVnd
};
