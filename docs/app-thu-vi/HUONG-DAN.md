# Hướng dẫn thêm app vào mục "Các app thú vị"

Trang: `/app-thu-vi` (menu **Công cụ bổ trợ → Các app thú vị**).
Hướng dẫn cho Antigravity: `HUONG-DAN-ANTIGRAVITY.md`.
Dữ liệu nằm trong **một file duy nhất**: `data/app-thu-vi.json`.

## Thêm 1 app (3 bước)

1. **Đưa file app lên Google Drive**, bấm chuột phải → *Chia sẻ* → mục *Quyền truy cập chung*
   chọn **"Bất kỳ ai có đường liên kết"** (quyền *Người xem*). Không đặt quyền này thì người dùng
   sẽ bị đòi đăng nhập/xin quyền. Bấm *Sao chép đường liên kết*.
2. Mở `data/app-thu-vi.json`, chép thêm một khối như dưới (nhớ dấu phẩy giữa các khối):

```json
  {
    "ten": "Tên app",
    "mo_ta": "Mô tả ngắn 1–2 câu: app làm gì, dành cho ai.",
    "nen_tang": "Windows",
    "phien_ban": "1.0",
    "anh": "/images/apps/ten-app.png",
    "link_drive": "https://drive.google.com/file/d/XXXXXXXX/view?usp=sharing"
  }
```

3. Lưu, commit và push lên `main`. Render tự deploy, vài phút sau trang hiện app mới.

## Ý nghĩa các ô

| Ô | Bắt buộc | Ghi chú |
|---|---|---|
| `ten` | Có | Tên hiển thị trên thẻ. |
| `mo_ta` | Không | Mô tả ngắn. |
| `nen_tang` | Không | Ví dụ: Windows, Android, macOS, Web. |
| `phien_ban` | Không | Ví dụ: 1.0. |
| `anh` | Không | Ảnh minh hoạ: đặt file ảnh vào `public/images/apps/` rồi ghi `/images/apps/ten-file.png`, hoặc dán link ảnh Google Drive (cũng phải chia sẻ công khai). Để `""` thì thẻ hiện chữ cái đầu của tên app. |
| `link_drive` | Có (để có nút tải) | Link file trên Drive. Link **file** → nút "Tải về" tải thẳng + nút "Xem trên Drive". Link **thư mục** Drive → nút "Tải về" mở thư mục. Để `""` thì thẻ hiện "Chưa có link tải". |
| `mau` | Không | `true` = hiện nhãn MẪU. Xoá ô này với app thật. |

## Lưu ý

- Xoá khối **"App mẫu"** khi đã có app thật.
- File lớn (trên ~100 MB) Google sẽ hiện trang "không quét được virus", người dùng bấm *Vẫn tải xuống* là được.
- Kiểm tra file JSON trước khi push: `npm test` (có bước kiểm tra `data/app-thu-vi.json`).
