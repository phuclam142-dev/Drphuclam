# Backup và khôi phục web BS Lâm

## Nguyên tắc an toàn

- Backup JSON chứa bài viết, bình luận, câu hỏi/email khách, hash mật khẩu admin, cài đặt không bí mật và `media_files`. Chỉ lưu ở nơi riêng tư; không commit vào GitHub công khai, không gửi qua chat, không chia sẻ công khai trên Drive.
- Script backup chỉ đọc Turso (`SELECT`/`PRAGMA`), không gọi `initDb()`, không chạy migration/seed và không ghi production.
- Không dùng `MUSE_QA_TOKEN` để tải backup. Token đó chỉ dành cho hỏi đáp; nếu lộ, phạm vi thiệt hại phải dừng ở hỏi đáp.
- `sessions` không được backup. Secret trong `settings` có khóa dạng `gdrive_*`, `*secret*`, `*token*`, `*password*`, `*api_key*`, `*refresh*` bị loại khỏi file backup và phải cấu hình lại khi khôi phục.

## Dữ liệu cần giữ

1. **Turso DB**: `users`, `categories`, `posts`, `comments`, `documents`, `questions` (gồm nháp/trạng thái gửi), `settings` không bí mật, `media_files`, `dermaspec_feedback` và mọi bảng ứng dụng khác trừ `sessions`.
2. **Media**: file upload tối đa 4 MB nằm trong `media_files`; file lớn hơn hoặc tài liệu Drive nằm ngoài DB, cần giữ quyền truy cập Google Drive và kiểm tra `documents.external_url`. Ảnh/tài liệu chỉ còn trên ổ tạm Render không phải backup.
3. **Code**: commit `main` của `phuclam142-dev/Drphuclam`.
4. **Asset**: commit `main` của `phuclam142-dev/drphuclam-assets` (nhạc, sách tự học, guideline PDF).
5. **Cấu hình Render**: chỉ ghi tên biến, giá trị giữ trong Render/secure vault: `NODE_ENV`, `NODE_VERSION`, `PORT`, `SESSION_SECRET`, `COOKIE_SECURE`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `MUSE_QA_TOKEN`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `GOOGLE_DRIVE_FOLDER_ID`, `ASSETS_BASE`, `RAW_ASSETS_BASE`, `DICHSACH_DISABLED`, `UPLOAD_DIR`, `DB_PATH`, `FORCE_LOCAL_DB`, `ADMIN_INIT_PASSWORD`, `ENV_FILE`, `SKIP_DOTENV`. App dịch sách còn có thể dùng `MAX_UPLOAD_MB`, `MAX_CONCURRENT_MERGES`, `SESSION_TTL_MINUTES`, `ALLOW_IFRAME_ORIGIN`, `BLOG_HOME_URL`.
6. **Dữ liệu dịch sách** trên ổ tạm Render (`dich-sach/data/`) không nằm trong Turso và mất khi deploy/khởi động lại; muốn giữ phải có cơ chế lưu trữ riêng.

## Tạo backup

Trên máy có `.env` chứa `TURSO_DATABASE_URL` và `TURSO_AUTH_TOKEN` (không dán token vào chat):

```bash
npm run backup
```

Kết quả trong `backups/` (đã có trong `.gitignore`):

- `bs-lam-backup-<thời-gian>.json`
- `bs-lam-backup-<thời-gian>.json.sha256`

Manifest trong JSON ghi thời gian, nguồn, số bảng/bản ghi, số/dung lượng media, bảng/setting bị loại và `payloadSha256`.

Backup DB local:

```bash
node scripts/pull-backup-from-turso.js --local-db db/blog.db
```

## Kiểm tra và thử khôi phục staging

```bash
node scripts/restore-backup.js backups/bs-lam-backup-<thời-gian>.json --verify-only
node scripts/restore-backup.js backups/bs-lam-backup-<thời-gian>.json --out backups/restore-test.db
```

Script khôi phục chỉ tạo file SQLite local riêng, từ chối ghi đè nếu không có `--force`, từ chối `db/blog.db` nếu không có cờ xác nhận riêng, và kiểm tra checksum, số bản ghi, `integrity_check`, `foreign_key_check`.

Chạy app với DB staging (PowerShell):

```powershell
$env:DB_PATH = (Resolve-Path backups/restore-test.db)
$env:FORCE_LOCAL_DB = "1"
$env:PORT = "3100"
npm start
```

Kiểm tra `/health` phải là `local-sqlite`, trang chủ/bài viết/tài liệu/hỏi đáp/admin đăng nhập và một file `/uploads/...` trong `media_files`. Không trỏ staging vào Turso production.

## Lịch và số bản giữ

- Tối thiểu: backup hằng tuần, trước mỗi đợt sửa lớn/migration, và sau khi đăng nhiều nội dung quan trọng.
- Giữ ít nhất 4 bản tuần gần nhất + 3 bản tháng, ở hai nơi riêng tư khác nhau (ví dụ máy cá nhân mã hóa + Google Drive riêng không chia sẻ).
- Mỗi tháng thử khôi phục một bản vào staging. Backup chưa restore-test chưa được coi là đáng tin.
- Kiểm tra file `.sha256` trước khi lưu dài hạn và trước khi khôi phục.

## Khôi phục production khi sự cố

1. Dừng ghi dữ liệu mới nếu có thể (bảo trì web), chụp trạng thái hiện tại và tạo backup hiện trạng nếu DB còn đọc được.
2. Chọn bản backup gần nhất đã verify/restore-test; không ghi đè Turso ngay.
3. Khôi phục vào DB staging/Turso database mới, chạy app staging, kiểm tra nội dung/media/admin/hỏi đáp.
4. Tạo Turso database mới hoặc dùng quy trình import chính thức của Turso; cấp token mới, cập nhật `TURSO_DATABASE_URL`/`TURSO_AUTH_TOKEN` trên Render, deploy và kiểm tra `/health`, trang chủ, `/hoi-dap`, pending-count.
5. Cấu hình lại secret bị loại khỏi backup: Google Drive OAuth, `SESSION_SECRET`, `MUSE_QA_TOKEN`, Gemini và các biến Render.
6. Giữ DB cũ ít nhất tới khi production mới ổn định; chỉ xóa sau khi đã có backup mới của trạng thái khôi phục.

## Rollback code

- Ưu tiên revert commit gây lỗi trên `main` hoặc deploy lại commit tốt đã biết trên Render; không force-push `main`.
- Ghi commit code + commit asset đi kèm mỗi bản backup quan trọng.
- Sau rollback kiểm tra `/health`, trang chủ, sitemap, `/hoi-dap` và `/api/muse/questions/pending-count`.

## Giới hạn hiện tại

- Nút backup trong Admin là đường dự phòng tiện lợi; bản chuẩn để khôi phục là JSON từ `npm run backup` vì có schema, manifest và checksum.
- Backup DB không tự sao lưu file Google Drive bên ngoài, dữ liệu dịch sách trên ổ tạm, hay giá trị secret trên Render.
