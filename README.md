# Blog Y khoa — BS. Ngô Văn Phúc Lâm

Cổng thông tin & blog cá nhân của **BS. Ngô Văn Phúc Lâm** (*Nội khoa · Da liễu · Thẩm mỹ nội khoa*), kết hợp phong cách cổng y khoa Việt Nam (`hahoangkiem.com`) với các tính năng chuẩn trải nghiệm người bệnh Mỹ/Anh (**Mayo Clinic**, **Cleveland Clinic**, **NHS.uk**, **Harvard Health**).

## Chi phí vận hành: 0đ/tháng (Miễn phí 100%)
Hệ thống hỗ trợ sẵn **cả 2 chế độ** miễn phí:

---

### Cách 1: Đưa online ngay từ máy tính của bạn (Cloudflare Tunnel — 0đ, giữ trọn dữ liệu)
Phù hợp khi muốn chia sẻ link online ngay lập tức mà không cần tạo tài khoản cloud hay lo mất file.
1. Bấm đúp vào file `start-online-tunnel.bat` trong thư mục `d:\web app`.
2. Chờ vài giây, màn hình sẽ hiện đường link dạng `https://xxxxx.trycloudflare.com`.
3. Gửi link đó cho bạn đọc/bệnh nhân truy cập trực tiếp (trang quản trị vẫn vào tại `/admin`).
*(Lưu ý: Web sẽ online chừng nào máy tính của bạn còn bật và cửa sổ tunnel còn mở.)*

---

### Cách 2: Chạy 24/7 trên Cloud miễn phí (Render + Turso — 0đ/tháng, không mất bài viết & ảnh)
Phù hợp khi muốn web online liên tục 24/7 kể cả lúc tắt máy tính.
1. **Tạo database SQLite miễn phí trọn đời trên Turso:**
   - Vào [https://turso.tech](https://turso.tech) đăng ký tài khoản miễn phí (gói Starter miễn phí).
   - Tạo 1 database (ví dụ: `doctor-blog`), lấy **Database URL** (`libsql://...`) và **Auth Token**.
2. **Đẩy mã nguồn lên GitHub & đồng bộ dữ liệu lên Turso:**
   - Có thể bấm đúp file `deploy-cloud.bat` (hoặc tạo `.env` từ `.env.example`, điền `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`, rồi chạy `npm run sync-turso` để đẩy toàn bộ bài viết, bình luận, tệp đính kèm và mật khẩu Admin lên Turso).
   - Tạo repository mới trên GitHub và push toàn bộ thư mục `d:\web app` lên (`.gitignore` đã tự bỏ qua `node_modules/`, `tools/`, `.env` và `db/blog.db`).
3. **Deploy miễn phí lên Render:**
   - Vào [https://render.com](https://render.com) → **New** → **Blueprint** (hoặc **Web Service**) → chọn repository GitHub vừa tạo (Render sẽ tự đọc cấu hình trong `render.yaml`).
   - Thêm 2 biến môi trường:
     - `TURSO_DATABASE_URL`: dán URL từ Turso
     - `TURSO_AUTH_TOKEN`: dán Token từ Turso
   - Nhấn **Deploy**. Khi chạy, ứng dụng tự động khởi tạo bảng, lưu bài viết/bình luận/câu hỏi **và cả ảnh/tài liệu upload** bền vững trên Turso! Có thể tải bản sao lưu 1 chạm (JSON/SQLite) bất cứ lúc nào trong **Quản trị → Cài đặt**.

---

## Tài khoản quản trị & Bảo mật
- Đường dẫn quản trị: `/admin` (đã ẩn khỏi chân trang công khai để tránh dò tìm).
- Khi khởi tạo database hoàn toàn mới: đặt biến môi trường `ADMIN_INIT_PASSWORD` để chọn mật khẩu ban đầu cho tài khoản `admin`. Nếu không đặt biến này, hệ thống sẽ tự sinh một mật khẩu ngẫu nhiên và in một lần trong log khởi động — hãy đăng nhập và đổi mật khẩu tối thiểu 8 ký tự trong **Quản trị → Cài đặt**.
- Không lưu mật khẩu, `.env`, token, hay `db/blog.db` trong kho mã nguồn công khai.
- Có sẵn **Cầu dao Kiểm soát Nhanh** trong `/admin`: Tạm khóa toàn bộ website 1 chạm, Bật/Tắt nhận bình luận và Hỏi đáp, khóa tạm thời nếu nhập sai mật khẩu liên tiếp, chống đốt hạn mức Gemini API và tự động hủy phiên cũ khi đổi mật khẩu.

## Kết nối Google Drive (15GB miễn phí)
- **Cách đơn giản nhất:** Dán trực tiếp link chia sẻ Google Drive / Docs / Slides vào mục **Tài liệu** hoặc nút **☁️ Chèn Drive** khi viết bài — web tự động nhúng khung xem trực tiếp.
- **Tự động tải thẳng từ web lên Drive:** Vào **Quản trị → Cài đặt → Kết nối Google Drive** (dùng quyền hẹp `drive.file`, tuyệt đối không đọc các file cá nhân khác trên Drive của bạn).

## App Dịch sách PDF y khoa (`/dich-sach/`)
- Mã nguồn nằm trong thư mục `dich-sach/` (React + Node, chuyển từ app Google AI Studio "Dịch Sách PDF Y Khoa").
- Web chính tự khởi động app này như tiến trình con (chỉ nghe `127.0.0.1:3311`) và chuyển tiếp mọi yêu cầu `/dich-sach/*` sang nó (`services/dichSachApp.js`). Menu trên cùng có mục **Dịch sách**.
- App tự cài & build sau mỗi lần `npm install` (script `postinstall` → `scripts/build-dich-sach.js`), nên Render chỉ cần Build Command `npm install`. Tắt app: đặt `DICHSACH_DISABLED=1`.
- Font tiếng Việt Noto Serif / Noto Sans (SIL OFL) đi kèm trong `dich-sach/fonts/`, nhúng nguyên bộ để không mất chữ.
- Thao tác xoá sách, xoá thuật ngữ, nhập CSV hàng loạt, xoá cache chỉ dành cho bác sĩ đã đăng nhập `/admin`. Khách vẫn thêm/sửa được thuật ngữ.
- Lưu ý: dữ liệu của app dịch (sách đã dịch, thuật ngữ thêm mới, cache) nằm trong `dich-sach/data/` trên ổ đĩa máy chủ; trên Render gói miễn phí ổ đĩa bị xoá mỗi lần khởi động lại.


## Quy trình hỏi đáp Muse
Đặt biến môi trường `MUSE_QA_TOKEN` (chuỗi ngẫu nhiên dài) trên Render và kết nối cùng token vào Muse. Muse kiểm tra câu hỏi pending qua API bảo mật, soạn bản nháp, gửi BS. Lâm duyệt trong Muse; sau khi duyệt mới gửi email cho khách và đánh dấu đã trả lời. Không đưa token vào GitHub.
