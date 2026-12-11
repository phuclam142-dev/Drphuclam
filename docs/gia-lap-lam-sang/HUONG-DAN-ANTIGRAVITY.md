# Hướng dẫn chạy lặp: biên soạn đủ 100 ca Giả lập lâm sàng

Dành cho Antigravity hoặc công cụ khác. Đọc trước `QUY-TAC-BIEN-SOAN.md` cùng thư mục và hai ca mẫu `ca-002.json`, `ca-003.json`.

## Đã có sẵn
- Giao diện người chơi: `public/apps/tu-hoc/gia-lap-lam-sang/index.html` (tự đọc `cases/index.json`, không cần sửa khi thêm ca).
- Mục trong tab Tự học: `routes/blog.js` (slug `gia-lap-lam-sang`).
- Validator: `node scripts/validate-gia-lap.js [ca-NNN] [--strict]`. Test: `npm test` (đã gồm validator).
- Công cụ lấy tư liệu: `node scripts/gia-lap-tach-anh.js N` tách ảnh ca N ra `images/ca-NNN-k.jpg` và in bệnh sử, khám, cận lâm sàng, đáp án, giải thích từ app “100 Ca Da liễu” cũ (tiếng Việt). Đặt `SRC_100CA=<đường dẫn index.html>` nếu dùng file trên máy.
- Xong 22 ca (đang `cho-tham-dinh`): 1–12, 17, 23, 24, 31, 38, 72, 82, 92, 98, 99. Bỏ qua các số này. Ca khó tham khảo ca-017, ca-024 (có bước hệ quả b1x).

## Vòng lặp cho mỗi ca N còn lại (13 → 100)
1. `node scripts/gia-lap-tach-anh.js N` để có ảnh và tư liệu. Tư liệu này là bản tiếng Việt của sách; khi có thể, đối chiếu với sách gốc (PDF) để lấy **số trang, ấn bản, năm** và kiểm tra lại dữ kiện.
2. Tạo `public/apps/tu-hoc/gia-lap-lam-sang/cases/ca-NNN.json` theo schema, `chuyen_de` lấy theo nhóm G1–G9 in ra ở bước 1.
   - Biên soạn lại bằng lời mới, không chép nguyên câu của bản cũ hay của sách.
   - Chỉ dùng dữ kiện có trong tư liệu. Thiếu dữ kiện cho một bước thì bỏ bước đó, **không bịa**.
   - Dựng 3–6 bước: chẩn đoán → cận lâm sàng (nếu nguồn có) → xử trí → theo dõi/tư vấn/biến chứng (nếu nguồn có).
   - Nhánh hệ quả và kết thúc xấu được phép dựng thêm, nhưng phải ghi vào `tham_dinh.can_kiem_tra`.
   - **Dữ kiện cận lâm sàng** (mục 2b của quy tắc): xét nghiệm có sẵn lúc khám đưa vào `can_lam_sang` (hiện ngay); xét nghiệm người học chỉ định thì kết quả đưa vào `ket_qua_cls` của lựa chọn, ghi nguồn `sach`/`suy-luan`/`gia-lap`. Ưu tiên số liệu của sách; không có thì ghi định tính (`suy-luan`); chỉ dựng (`gia-lap`) khi bước cần mà sách không có, và ghi vào `can_kiem_tra`. Ca không có xét nghiệm nào phải ghi `ly_do_khong_cls`.
   - `tham_dinh.trang_thai = "cho-tham-dinh"`, `nguoi_bien_soan.ten = "Antigravity (AI)"`, `nguoi_tham_dinh = []`, thêm 1 dòng `lich_su`.
3. Thêm `{ "id": "ca-NNN", "file": "ca-NNN.json", "cong_khai": true }` vào `cases/index.json` (giữ thứ tự số ca).
4. `node scripts/validate-gia-lap.js ca-NNN` → sửa đến khi **0 lỗi**. Cảnh báo về số trang và bản quyền ảnh được phép còn lại; cảnh báo “đáp án dài gấp 2 lần” phải sửa.
5. Sau mỗi lô ~10 ca: `npm test`, commit `Gia lap lam sang: them ca X–Y`, push lên `main` (Render tự deploy).

## Không được làm
- Không đặt `da-tham-dinh` và không điền `nguoi_tham_dinh`: việc này chỉ bác sĩ làm.
- Không sửa `index.html`, validator hay schema để “cho qua” lỗi. Cần đổi schema thì nâng `schema_version`, cập nhật validator, tài liệu và ca mẫu cùng lúc.
- Không đưa ảnh > 400 KB, không dùng ảnh có thể nhận diện bệnh nhân mà không có đồng ý.

## Thẩm định (bác sĩ)
Mở ca trên web, chơi thử các nhánh, sửa JSON nếu cần, rồi thêm vào `nguoi_tham_dinh` (họ tên, chức danh, ngày, `ket_luan`, `nhan_xet`), xử lý hết `can_kiem_tra`, chuyển `trang_thai` sang `da-tham-dinh`, chạy validator.
