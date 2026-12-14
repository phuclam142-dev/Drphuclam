# MedBook Translate — Gói D (Web Google Dịch · 1 Chạm) · BS. Ngô Văn Phúc Lâm

Phiên bản **Gói D độc lập** thiết kế đồng bộ với giao diện blog **BS. Ngô Văn Phúc Lâm** (`https://bs-ngo-van-phuc-lam-blog-0crb.onrender.com/`):
- Giao diện **1 chạm**: chọn/kéo thả PDF → tự cắt nhỏ ≤ 6 MB → 1 chạm tải phần & mở Google Dịch → thả file đã dịch vào là tự động ghép, dựng lại font sách (chống chồng chữ), gỡ watermark Google và xuất đồng thời **PDF + Word (.docx)**.
- Không cần AI cục bộ hay OCR (nhẹ RAM, chạy tốt trên cả gói Render Free).
- Đóng gói Docker chỉ-đọc: mã nguồn `.ts`, `.tsx`, `.py` được biên dịch thành `dist/`, `dist-server/server.mjs` và `scripts/pymupdf_worker.pyc` (chặn truy cập HTTP tới file nguồn).
- Hỗ trợ cả **chạy domain riêng** lẫn **nhúng iframe** vào `https://bs-ngo-van-phuc-lam-blog-0crb.onrender.com/`.

---

## 1. Đưa lên web Render.com chỉ với 3 bước (Miễn phí)

1. Giải nén file **`MedBook-PackD-Web.zip`** và đẩy thư mục `MedBook-PackD-Web` lên GitHub (**khuyên chọn Private Repository** để giữ kín mã nguồn).
2. Vào **Render.com** → **New +** → **Blueprint** (hoặc **Web Service**) → chọn repository vừa đẩy:
   - Render tự động đọc sẵn file **`render.yaml`** (`runtime: docker`, `plan: free`, tự sinh `SESSION_SECRET`, cấu hình sẵn `ALLOW_IFRAME_ORIGIN` cho blog của bạn).
3. Bấm **Apply / Deploy** và đợi Render build xong (`https://<ten-service-cua-ban>.onrender.com`). Mở link là dùng ngay!

> **Lưu ý hiệu năng Render:** Gói `free` phù hợp sách vừa và nhỏ (~10–200 trang). Nếu thường xuyên ghép sách dày 1.000–2.000 trang trên web, bạn có thể nâng cấp mục `plan: free` lên `plan: starter` trong Render Dashboard.

---

## 2. Gắn vào website `https://bs-ngo-van-phuc-lam-blog-0crb.onrender.com/`

### Cách 1: Thêm mục **"Dịch sách PDF"** trên menu hoặc trang Công cụ bổ trợ
Trỏ link thẳng sang URL service mới deploy:
```html
<a href="https://dich-sach-pdf.onrender.com/" target="_blank" rel="noopener">
  Dịch sách PDF (1 chạm)
</a>
```

### Cách 2: Nhúng trực tiếp vào 1 trang trên blog bằng `<iframe>` (khuyên dùng `?embed=1`)
Thêm `?embed=1` vào cuối URL để tự ẩn header/footer, hòa liền mạch vào bố cục trang blog của bạn:
```html
<iframe
  src="https://dich-sach-pdf.onrender.com/?embed=1"
  style="width: 100%; min-height: 820px; border: none; border-radius: 8px;"
  loading="lazy"
  allow="clipboard-write"
></iframe>
```

---

## 3. Chạy thử bản Production ngay trên máy tính cá nhân
```powershell
npm install
npm run build
npm start
```
Sau đó mở `http://localhost:3000` (hoặc `http://localhost:3000/?embed=1` để xem giao diện nhúng).
