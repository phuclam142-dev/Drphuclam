# Hướng dẫn cho Antigravity: điền danh sách "Các app thú vị"

Dành cho Antigravity hoặc công cụ khác. Đọc trước `HUONG-DAN.md` cùng thư mục (ý nghĩa từng ô).

## Đã có sẵn (không cần sửa)
- Trang `/app-thu-vi`, menu **Công cụ bổ trợ → Các app thú vị**: route trong `routes/blog.js`, giao diện `views/blog/app-thu-vi.ejs`, CSS `.app-*` trong `public/css/style.css`.
- Bộ đọc dữ liệu `services/appThuVi.js`: tự đổi link file Drive thành link tải thẳng (`uc?export=download`) + nút "Xem trên Drive"; link thư mục Drive thì nút "Tải về" mở thư mục; link không phải http(s) bị bỏ.
- Test: `node tests/test-app-thu-vi.js` (đã nằm trong `npm test`).
- Dữ liệu: `data/app-thu-vi.json` hiện chỉ có **1 mục MẪU** (`"mau": true`, link trống).

## Việc cần làm
1. Lấy danh sách app từ BS Lâm: tên, mô tả ngắn, nền tảng, phiên bản, link Google Drive, ảnh (nếu có).
   **Chỉ dùng link BS Lâm đưa. Không bịa link, không đoán mô tả tính năng.** Thiếu thông tin thì để `""`.
2. Mở `data/app-thu-vi.json`: xoá mục MẪU, thêm mỗi app một khối (giữ đúng JSON, có dấu phẩy giữa các khối, không có dấu phẩy sau khối cuối). Không thêm ô `mau` cho app thật.
3. Ảnh: nén ≤ 200 KB, đặt vào `public/images/apps/<ten-khong-dau>.png|jpg|webp`, ghi `"anh": "/images/apps/<ten-file>"`. Hoặc dùng link ảnh Drive đã chia sẻ công khai.
4. Nhắc BS Lâm: mỗi file Drive phải đặt **Chia sẻ → "Bất kỳ ai có đường liên kết" (Người xem)**. Có thể kiểm tra bằng cách mở link trong cửa sổ ẩn danh: không bị đòi đăng nhập là đạt.
5. `npm test` → phải qua hết. Chạy `npm start`, mở `http://localhost:3000/app-thu-vi` xem thẻ hiển thị và bấm thử nút tải.
6. `git pull --rebase origin main` (repo có nhiều luồng cùng sửa), commit `App thu vi: them <ten app>`, push lên `main` (Render tự deploy). Hỏi BS Lâm trước khi push.

## Không được làm
- Không sửa route, view, `services/appThuVi.js` hay test chỉ để thêm app: thêm app chỉ cần sửa `data/app-thu-vi.json` (và ảnh).
- Không đưa file cài đặt app (.exe, .apk, .zip…) vào repo: file app để trên Google Drive.
- Không dùng link rút gọn hoặc link trang chia sẻ khác ngoài Drive nếu BS Lâm không yêu cầu.
