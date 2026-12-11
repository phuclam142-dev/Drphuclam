// Cảnh báo giới hạn của bản web + nút tải bản chạy trên máy tính.
import { Download, TriangleAlert } from 'lucide-react';

export const DESKTOP_DOWNLOAD_URL =
  'https://phuclam142-dev.github.io/drphuclam-assets/downloads/DichSachPDF-may-tinh.zip';

/** Đang chạy bản trên máy tính (localhost) thì không cần cảnh báo */
export const isDesktopBuild = () => ['localhost', '127.0.0.1'].includes(window.location.hostname);

export function DesktopDownloadButton({ label = 'Tải bản cho máy tính (Windows / macOS)' }: { label?: string }) {
  return (
    <a
      href={DESKTOP_DOWNLOAD_URL}
      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D5C5C] dark:bg-[#2FA3A3] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
      download
    >
      <Download className="w-3.5 h-3.5" />
      {label}
    </a>
  );
}

/** Thông báo cố định ở đầu trang (chỉ bản web) */
export function WebLimitNotice() {
  if (isDesktopBuild()) return null;
  return (
    <div
      role="note"
      className="mb-6 flex gap-3 rounded-xl border border-[#E7B4A8] dark:border-[#5A332A] bg-[#FFF3EF] dark:bg-[#24160F] px-4 py-3.5 text-sm leading-relaxed text-[#5A2A1A] dark:text-[#F0D6CB]"
    >
      <TriangleAlert className="w-5 h-5 shrink-0 mt-0.5 text-[#C0502A] dark:text-[#F08A5D]" />
      <div className="space-y-2">
        <p>
          <strong className="font-semibold">Bản web có giới hạn:</strong> trang này chạy trên máy chủ miễn phí (bộ nhớ
          512 MB) và Google Dịch thường chặn các máy chủ dùng chung, nên sách dày (300+ trang, nhiều hình) có thể dịch
          chậm hoặc dừng giữa chừng; thư viện sách cũng có thể bị xóa khi máy chủ khởi động lại. Mong bạn thông cảm.
          Nếu không dịch được, hãy tải <strong>bản chạy trên máy tính</strong> — miễn phí, dùng mạng và sức mạnh của
          máy bạn nên dịch được sách dày và sách được lưu lại.
        </p>
        <DesktopDownloadButton />
      </div>
    </div>
  );
}

/** Thông báo khi một lần dịch không thành công hoặc còn nhiều đoạn chưa dịch được */
export function TranslateTroubleNotice({ reason }: { reason: string }) {
  if (isDesktopBuild()) return null;
  return (
    <div className="rounded-lg border border-[#E7B4A8] dark:border-[#5A332A] bg-[#FFF3EF] dark:bg-[#24160F] px-3.5 py-3 text-sm text-[#5A2A1A] dark:text-[#F0D6CB] space-y-2">
      <p>
        <strong className="font-semibold">Rất tiếc, bản web chưa dịch trọn vẹn được sách này.</strong> {reason} Nguyên
        nhân thường là máy chủ miễn phí có bộ nhớ nhỏ, Google Dịch tạm giới hạn, hoặc tab bị đóng giữa chừng. Mong bạn
        thông cảm — bạn có thể thử lại, hoặc dùng bản chạy trên máy tính để dịch ổn định hơn.
      </p>
      <DesktopDownloadButton />
    </div>
  );
}
