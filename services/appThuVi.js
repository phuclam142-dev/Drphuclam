const fs = require('fs');
const path = require('path');
const { extractDriveInfo, toDriveImageUrl } = require('./googleDrive');
const { isSafeResourceUrl } = require('../middleware/security');

const DATA_FILE = path.join(__dirname, '..', 'data', 'app-thu-vi.json');

// Đọc danh sách app từ data/app-thu-vi.json. Đọc lại mỗi lần để sửa file là thấy ngay.
function loadApps(file = DATA_FILE) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    console.error('[app-thu-vi] Không đọc được', file, e.message);
    return [];
  }
  if (!Array.isArray(raw)) return [];

  return raw
    .filter(a => a && typeof a === 'object' && String(a.ten || '').trim())
    .map(a => {
      const link = String(a.link_drive || '').trim();
      const safeLink = link && isSafeResourceUrl(link) ? link : '';
      const drive = safeLink ? extractDriveInfo(safeLink) : { isDrive: false };
      const mo = String(a.link_mo || '').trim();
      const android = String(a.link_android || '').trim();
      const ios = String(a.link_ios || '').trim();
      let anh = String(a.anh || '').trim();
      anh = anh && isSafeResourceUrl(anh) ? toDriveImageUrl(anh) : '';
      return {
        ten: String(a.ten).trim(),
        moTa: String(a.mo_ta || '').trim(),
        nenTang: String(a.nen_tang || '').trim(),
        phienBan: String(a.phien_ban || '').trim(),
        anh,
        mau: a.mau === true,
        luuY: String(a.luu_y || '').trim(),
        doiTuong: String(a.doi_tuong || '').trim(),
        chuyenKhoa: Array.isArray(a.chuyen_khoa) ? a.chuyen_khoa.map(s => String(s || '').trim()).filter(Boolean) : [],
        mucDo: String(a.muc_do || '').trim(),
        tuKhoa: String(a.tu_khoa || '').trim(),
        // Link mở app chạy ngay trên web (vd /apps/dermaspec/index.html)
        openUrl: mo && isSafeResourceUrl(mo) ? mo : '',
        // Link hướng dẫn cài PWA trên Android (Chrome) / iOS (Safari)
        androidUrl: android && isSafeResourceUrl(android) ? android : '',
        iosUrl: ios && isSafeResourceUrl(ios) ? ios : '',
        // File Drive: tải thẳng; thư mục Drive hoặc link khác: mở link gốc.
        downloadUrl: drive.isDrive && !drive.docKind ? drive.downloadUrl : safeLink,
        viewUrl: drive.isDrive ? drive.viewUrl : ''
      };
    });
}

module.exports = { loadApps, DATA_FILE };
