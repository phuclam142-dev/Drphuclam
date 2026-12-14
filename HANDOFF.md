# HANDOFF — Tài liệu bàn giao dự án cho Antigravity khác

## 1. Tổng quan dự án
- **Tên dự án:** Blog Y khoa & Cổng thông tin cá nhân **BS. Ngô Văn Phúc Lâm** (*Chuyên khoa Nội khoa · Da liễu · Thẩm mỹ nội khoa*).
- **Thư mục gốc:** `d:\web app`
- **Ngân sách vận hành:** `0đ/tháng` (100% miễn phí).
- **Phong cách UI:** Lấy cảm hứng từ cổng y khoa Việt Nam `https://hahoangkiem.com/` (tông `#23818b` + `#61bb95`, banner phong cảnh có ảnh bác sĩ lồng xuống navbar, layout 2 cột sidebar trái + chuyên mục phải, dải ruy-băng *Tài liệu & Chia sẻ*) kết hợp chuẩn trải nghiệm người bệnh Mỹ/Anh (Mayo Clinic, Cleveland Clinic, NHS.uk, Harvard Health).

---

## 2. Cấu trúc thư mục
```text
d:\web app\
├── server.js                  # Entry point Express, session store, fallback /uploads/* từ Turso, /health
├── package.json               # Dependencies (pure JS, không dùng native addon) & scripts (start, test)
├── render.yaml                # Render Blueprint miễn phí cho Cách 2 (24/7)
├── .env.example               # Mẫu biến môi trường (PORT, SESSION_SECRET, TURSO_*)
├── .gitignore                 # Bỏ qua node_modules/, db/blog.db, tools/, .env, uploads tạm
├── start-local.bat            # Chạy web nội bộ trên Windows (http://localhost:3000)
├── start-online-tunnel.bat    # Chạy Cách 1: server + tools\cloudflared.exe mở link trycloudflare.com
├── db\
│   ├── database.js            # Dual-mode adapter: Local sql.js (db/blog.db) hoặc Turso Cloud HTTP v2 (fetch)
│   ├── sessionStore.js        # SqliteSessionStore lưu session vào bảng sessions
│   └── blog.db                # Dữ liệu hiện tại trên máy (CHÚ Ý: bác sĩ đã đổi mật khẩu admin!)
├── middleware\
│   └── auth.js                # requireAuth cho toàn bộ /admin
├── routes\
│   ├── blog.js                # Public: /, /category/:slug, /post/:slug (TOC, care cards, readingTime), /gioi-thieu, /hoi-dap, /documents, /search
│   ├── admin.js               # Admin (/admin): CRUD bài viết, duyệt bình luận, trả lời hỏi đáp, upload tài liệu/link, danh mục, cài đặt
│   ├── api.js                 # Public POST: /api/comments (trạng thái pending), /api/questions
│   └── auth.js                # /auth/login, /auth/logout
├── public\
│   ├── css\style.css          # Stylesheet giao diện công khai + print CSS + responsive
│   ├── css\admin.css          # Stylesheet trang quản trị
│   ├── images\                # Bộ ảnh đã tạo sẵn (banner.jpg, doctor-avatar.jpg, cover-*.jpg)
│   └── uploads\               # Ảnh upload & tài liệu (có 2 file .txt mẫu sẵn trong documents\)
├── views\                     # EJS templates (partials/, blog/, admin/, auth/, error.ejs)
├── tools\
│   └── cloudflared.exe        # Binary chính thức Cloudflare Tunnel (bị .gitignore loại khỏi Git)
└── tests\
    ├── verify.js              # Kiểm thử E2E cô lập trên PORT=3199 + temp DB (không đụng db/blog.db)
    └── test-turso.js          # Kiểm thử TursoHttpWrapper với mock Hrana v2 HTTP server
```

---

## 3. Lưu ý quan trọng cho Agent tiếp nhận
1. **KHÔNG xóa hoặc ghi đè `d:\web app\db\blog.db`:** Chủ sở hữu (**BS. Ngô Văn Phúc Lâm**) đã đổi mật khẩu admin trong database thật. Nếu cần chạy test, hãy luôn dùng `npm test` (tự tạo temp DB trong `os.tmpdir()` qua biến `DB_PATH`).
2. **Không dùng thư viện cần biên dịch native (như `better-sqlite3`, `libsql` native):** Dự án cố tình dùng `sql.js` (WASM/JS) và `TursoHttpWrapper` (gọi `/v2/pipeline` bằng `fetch()` thuần) để cài đặt và chạy ổn định trên mọi máy Windows lẫn container cloud miễn phí.
3. **Trên Windows PowerShell:** Nếu cần chạy `npm` hoặc chuỗi lệnh `&&`, hãy dùng `cmd /c "..."` vì `npm.ps1` bị chặn ExecutionPolicy trên máy người dùng.

---

## 4. Trạng thái hiện tại & Việc có thể làm tiếp
- **Cách 1 (Local + Cloudflare Tunnel):** Đã hoàn chỉnh 100%, dùng `start-online-tunnel.bat`.
- **Cách 2 (Cloud 24/7 trên Render + Turso, `0đ/tháng`):**
  - Mã nguồn đã sẵn sàng hoàn toàn (`TursoHttpWrapper`, bảng `media_files` lưu dự phòng ảnh/tài liệu upload, `SqliteSessionStore`, `render.yaml`).
  - **Bước còn lại nếu bác sĩ yêu cầu làm tiếp Cách 2:** Hướng dẫn hoặc hỗ trợ bác sĩ đẩy repo lên GitHub cá nhân, tạo database miễn phí trên `turso.tech`, rồi gắn `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN` vào Render Blueprint (`render.yaml`).
- **Lệnh kiểm tra sau khi sửa code:**
  - `cmd /c "npm test"` (chạy `tests/verify.js`, `tests/test-turso.js`, và `tests/test-gdrive-security.js`).
- **Tính năng bảo mật, Google Drive & Cloud mới bổ sung:**
  - `db/loadEnv.js`: Tự động nạp `.env` (zero-dependency) khi chạy `server.js` hoặc `scripts/sync-to-turso.js`.
  - `services/markdownRenderer.js`: Bộ render Markdown dùng chung cho cả bài viết công khai và Xem trước trong Admin (Care Cards, Mục lục, Google Drive embed, chống XSS).
  - `scripts/sync-to-turso.js`: Đồng bộ đầy đủ `users`, `categories`, `posts`, `comments`, `documents`, `questions`, `settings`, và `media_files` (kể cả file trong `public/uploads/*`) lên Turso Cloud.
  - `middleware/security.js`: CSRF token, khóa IP đăng nhập sai 5 lần/15 phút, rate-limit + honeypot chống spam, sanitize Markdown/HTML & lọc đuôi file upload.
  - `services/googleDrive.js`: Hỗ trợ kép (nhúng/xem trực tiếp link Google Drive/Docs/Slides và OAuth2 upload trực tiếp quyền hẹp `drive.file`).
  - Cầu dao kiểm soát nhanh (`site_maintenance_mode`, `allow_comments`, `allow_questions`, `allow_social_sharing`), sao lưu 1 chạm `/admin/backup/json` & `/admin/backup/sqlite`, `deploy-cloud.bat`, Open Graph đầy đủ + `/sitemap.xml` & `/robots.txt`.

## Cập nhật 10/12/2026
- **Nhạc (`public/music/*.mp3`) và sách Tự học (`public/apps/tu-hoc/`) đã chuyển sang kho riêng `phuclam142-dev/drphuclam-assets`** (GitHub Pages: https://phuclam142-dev.github.io/drphuclam-assets). `services/assetProxy.js` phục vụ chúng dưới địa chỉ cũ (`/music/...`, `/apps/tu-hoc/...`): file nào còn trong `public/` thì dùng tại chỗ, thiếu thì lấy từ kho assets. Thêm sách/nhạc mới: đẩy vào kho assets (nhạc thì thêm dòng vào `music/tracks.json`).
- **Đánh giá toa thuốc & Tra tương tác**: đã gộp vào **ToaMẫu Lâm Sàng** (`/apps/xu-tri-noi-tong-quat/index.html`, thay thế trang `/toa-thuoc/` trước đây); giữ backend API `/api/toa-thuoc` (`routes/toaThuoc.js`, Gemini với `GEMINI_API_KEY` trên Render + DDInter 2.0 + openFDA).
- Tối ưu: nén gzip, cache file tĩnh, ảnh WebP + lazy load, HSTS/COOP/Permissions-Policy, cookie Secure ở production, file tải lên > 4MB đi Google Drive khi đã kết nối.
- Render tự deploy khi có commit mới trên main (Auto-Deploy, GitHub App Render đã cài).

## Dịch sách — cập nhật 11/12/2026
- Chế độ mặc định "Dịch & dựng sách trên máy của tôi": trình duyệt tách chữ (src/lib/browserExtract.ts), gọi Google Dịch (src/lib/browserTranslate.ts), dựng PDF (src/lib/browserRender.ts). Máy chủ chỉ lo thuật ngữ/bộ đệm và ghi từng trang ra đĩa (jobManager.runClientPagesPipeline) — vì Render free 512 MB từng bị OOM (mã 137) và Google chặn IP máy chủ.
- **Bản cho máy tính:** `bash dich-sach/desktop/build-desktop.sh` → 2 zip (Windows kèm Node.js + macOS/Linux), chép vào kho `drphuclam-assets/downloads/`; web tải qua link github.com/.../raw/main/downloads/ (không qua Pages vì Pages hay quá thời gian xuất bản). Build lại mỗi khi sửa app dịch. Cần Node.js 22+ trên máy người dùng (SQLite dùng node:sqlite khi không có better-sqlite3).
- Thư viện sách của app dịch nằm trên ổ tạm của Render: mất khi deploy/khởi động lại.

---

## Giả lập lâm sàng Da liễu (tab Tự học, slug `gia-lap-lam-sang`)
- App: `public/apps/tu-hoc/gia-lap-lam-sang/` (index.html + `cases/*.json` + `images/`), phục vụ tại chỗ, không nằm ở kho assets.
- Quy tắc & schema: `docs/gia-lap-lam-sang/QUY-TAC-BIEN-SOAN.md`; hướng dẫn chạy lặp 100 ca: `docs/gia-lap-lam-sang/HUONG-DAN-ANTIGRAVITY.md`.
- Kiểm định: `node scripts/validate-gia-lap.js` (đã nằm trong `npm test`). Lấy tư liệu/ảnh ca N: `node scripts/gia-lap-tach-anh.js N`.
- Đã có 22 ca (chờ thẩm định): 1–12, 17, 23, 24, 31, 38, 72, 82, 92, 98, 99. Ca khó có bước rẽ nhánh hệ quả ("branch", id dạng b1x).
