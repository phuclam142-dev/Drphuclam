# Giả lập lâm sàng Da liễu — Quy tắc biên soạn và định dạng ca (schema 1.0)

Áp dụng cho mọi ca trong `public/apps/tu-hoc/gia-lap-lam-sang/cases/`.
Ca mẫu chuẩn: `ca-003.json` (có nhánh rẽ, hệ quả, kết thúc theo điểm) và `ca-002.json` (có bảng cận lâm sàng).
Kiểm định: `node scripts/validate-gia-lap.js` phải in `GIA_LAP_VALID` (0 lỗi) trước khi push.

## 1. Nguyên tắc nội dung (bắt buộc)

1. **Trung thực, không bịa.** Mọi dữ kiện lâm sàng (bệnh sử, khám, xét nghiệm, chẩn đoán, điều trị, liều) phải có trong nguồn được ghi ở `nguon`. Không thêm số liệu, liều thuốc, tỷ lệ hay hướng dẫn mà nguồn không có.
2. **Phần giả lập phải khai báo.** Diễn biến theo lựa chọn sai (bệnh nặng lên, kết thúc xấu, biến chứng ngày 2…) là tình huống do người biên soạn dựng. Mỗi ca phải ghi điều này vào `tham_dinh.can_kiem_tra` để người thẩm định xác nhận tính hợp lý.
3. **Bản quyền.** Sách *100 Cases in Dermatology* có bản quyền, web là công khai:
   - Chữ: **biên soạn lại theo ý** bằng tiếng Việt (`cach_dung: "bien-soan-lai"`), không dịch sát từng câu, không chép nguyên đoạn. Trích nguyên văn chỉ khi có văn bản cho phép (`nguyen-van-co-phep` + `giay_phep`).
   - Ảnh: ảnh lấy từ sách ghi `ban_quyen: "sach-goc-chua-xin-phep"` (validator cảnh báo). Muốn công khai rộng lâu dài nên xin phép nhà xuất bản, hoặc thay bằng ảnh tự chụp có đồng ý của bệnh nhân (`tu-chup-co-dong-y` + `ghi_chu_dong_y`, đã che mặt/định danh) hoặc ảnh giấy phép mở (`giay-phep-mo`, ghi rõ giấy phép trong `mo_ta`).
   - Luôn ghi nguồn: tác giả, tên sách, ấn bản, năm, nhà xuất bản, **số ca, số trang**.
4. **Không lộ đáp án.** `tieu_de` mô tả tình huống (“Trẻ chàm cơ địa sốt, đau da dữ dội”), không chứa chẩn đoán. Mô tả ảnh dễ lộ chẩn đoán thì đặt `hien_mo_ta_tu_buoc` để chỉ hiện sau bước đó.
5. **AI chỉ được biên soạn, không được thẩm định.** Người thẩm định phải là bác sĩ thật, ghi họ tên và chức danh.
6. Thuật ngữ: tiếng Việt chuẩn y khoa, tên thuốc theo INN, giữ tên vi sinh vật bằng tiếng Latinh. Thuốc theo nguồn nước ngoài mà ở Việt Nam dùng khác thì ghi chú “đối chiếu hướng dẫn tại cơ sở”, không tự đặt phác đồ mới.

## 2. Thiết kế một ca

- 3–6 bước quyết định (tối đa 12). Thứ tự thường gặp: `chan-doan` → `can-lam-sang` → `xu-tri` → `theo-doi` / `tu-van`.
- Mỗi bước 3–5 lựa chọn, **đúng 1 lựa chọn `toi-uu`**. Mức và điểm:

| `muc` | Ý nghĩa | `diem` cho phép |
|---|---|---|
| `toi-uu` | Xử trí đúng theo nguồn | 1 đến 3 (thường 2) |
| `chap-nhan` | Hợp lý nhưng chưa tốt nhất | 0 đến 2 |
| `duoi-chuan` | Không hại ngay nhưng sai/thiếu | −1 đến 0 |
| `nguy-hiem` | Có thể gây hại | −3 đến −1 |

- Lựa chọn nhiễu phải **hợp lý về mặt lâm sàng** (chẩn đoán phân biệt thật, sai lầm thường gặp), độ dài tương đương lựa chọn đúng (validator cảnh báo nếu đáp án đúng dài gấp ~2 lần).
- Mỗi lựa chọn có `phan_hoi` giải thích vì sao đúng/sai cho chính lựa chọn đó. Mỗi bước có `giai_thich` chung và `nguon_ref`.
- **Trạng thái bệnh nhân** thay đổi qua `tac_dong` của lựa chọn: `tinh_trang` (`on-dinh`, `cai-thien`, `nang-len`, `nguy-kich`, `khoi`), `ghi_chu`, `chi_so` (gộp đè từng khóa). Lựa chọn `nguy-hiem` nên làm `tinh_trang` xấu đi.
- **Rẽ nhánh** bằng `tiep`: id bước kế, id kết thúc, hoặc `"@theo-diem"` (chọn kết thúc có `diem_toi_thieu` cao nhất mà tổng điểm đạt). Có thể thêm bước hệ quả (ví dụ `b1x` trong ca-003) để người học thấy hậu quả và còn cơ hội sửa sai.
- Bước hệ quả (vd. `b1x`): chỉ các lựa chọn sai trỏ tới nó; lựa chọn đúng đi thẳng bước kế. Điểm của bước hệ quả không tính vào điểm tối đa.
- Không có vòng lặp; mọi bước đều tới được; đi toàn bộ lựa chọn tối ưu phải tới kết thúc `tot`.
- Kết thúc: ít nhất 1 `tot`, nên có 1 `xau`. `diem_hoc_tap`: 2–5 ý.

## 2b. Dữ kiện cận lâm sàng (bắt buộc, validator kiểm)

Người học phải có đủ dữ kiện để ra quyết định. Hai chỗ chứa dữ kiện:

1. **`can_lam_sang`**: các xét nghiệm đã có khi bệnh nhân tới khám (công thức máu, sinh hóa, vi sinh đã làm…). **Hiện ngay từ đầu**, không đặt `hien_tu_buoc`, trừ khi người học phải tự chỉ định xét nghiệm đó (khi ấy dùng cách 2).
2. **`ket_qua_cls`** trên lựa chọn: kết quả hiện ra khi người học chọn chỉ định xét nghiệm (máu, sinh hóa, mô bệnh học, miễn dịch huỳnh quang, vi sinh, chẩn đoán hình ảnh). Mỗi dòng `[tên xét nghiệm, kết quả, nguồn]`, nguồn là:
   - `sach`: số liệu hoặc kết quả có trong sách cho chính ca này;
   - `suy-luan`: suy ra từ chẩn đoán/giải thích của sách, không có số liệu (ghi định tính: "tăng", "dương tính");
   - `gia-lap`: người biên soạn dựng thêm. Có dòng `gia-lap` thì **bắt buộc** ghi một mục chứa chữ "giả lập" trong `tham_dinh.can_kiem_tra`.
   Kết quả được cộng dồn vào hồ sơ bệnh nhân, có nhãn nguồn.

Validator báo **lỗi** khi:
- bước `loai: "can-lam-sang"` mà lựa chọn tối ưu không có `ket_qua_cls`;
- ca không có `can_lam_sang`, không có `ket_qua_cls` nào và không ghi `ly_do_khong_cls` (vì sao ca không có xét nghiệm, ví dụ "Chẩn đoán lâm sàng; sách không nêu xét nghiệm");
- một bước nhắc "xem bảng" khi bảng chưa hiện hoặc không tồn tại;
- `ket_qua_cls` sai định dạng; có `gia-lap` mà `can_kiem_tra` không nhắc phần giả lập.

Validator **cảnh báo** khi phản hồi nhắc tới kết quả (dương tính, âm tính, PCR, cấy…) mà không có `ket_qua_cls`: hãy đưa kết quả vào bảng thay vì chỉ để trong lời phản hồi.

Khoảng tham chiếu: chỉ ghi khi đúng tuổi, giới. Sách hoặc bản dữ liệu cũ đôi khi dùng khoảng của nam trưởng thành cho trẻ em/phụ nữ: bỏ cột tham chiếu, ghi "(tăng)/(giảm)" khi chắc chắn, và nhắc người thẩm định bổ sung.

## 3. Quy trình thẩm định

`tham_dinh.trang_thai`: `nhap` → `cho-tham-dinh` → (`can-sua` ↔ `cho-tham-dinh`) → `da-tham-dinh`; `ngung` khi gỡ.

- `nhap`/`ngung`: không hiển thị cho người học, không được để `cong_khai: true` trong `index.json`.
- `cho-tham-dinh`/`can-sua`: hiển thị kèm cảnh báo “chưa thẩm định”.
- `da-tham-dinh`: cần ít nhất 1 người trong `nguoi_tham_dinh` có `ket_luan: "dat"`, và `can_kiem_tra` phải rỗng.
- Mỗi lần sửa thêm một dòng vào `lich_su` (`ngay`, `nguoi`, `hanh_dong`, `ghi_chu`).

## 4. Định dạng file (schema 1.0)

File `cases/ca-NNN.json` (NNN = số ca trong sách, 3 chữ số). Ảnh `images/ca-NNN-k.jpg`, ≤ 400 KB.

```jsonc
{
  "schema_version": "1.0",
  "id": "ca-003",                       // trùng tên file
  "tieu_de": "…",                       // không lộ chẩn đoán
  "chuyen_de": "G1",                    // id trong index.json
  "do_kho": 2,                          // 1–3
  "thoi_gian_phut": 8,
  "tu_khoa": ["…"],
  "chan_doan_cuoi": "…",                // chỉ hiện ở màn kết thúc
  "nguon": [{ "id": "src1", "loai": "sach|bai-bao|huong-dan|khac", "tac_gia": "…", "ten": "…",
              "lan_xuat_ban": "2", "nam": 2020, "nha_xuat_ban": "…", "ca_so": 3, "trang": "7–8",
              "url": "(tùy chọn)", "cach_dung": "bien-soan-lai|trich-dan-ngan|nguyen-van-co-phep",
              "giay_phep": "(bắt buộc nếu nguyen-van-co-phep)" }],
  "benh_nhan": { "tuoi": "6 tuổi", "gioi": "nam|nữ", "ly_do_kham": "…" },
  "trang_thai_ban_dau": { "tinh_trang": "nang-len", "ghi_chu": "…", "chi_so": { "Nhiệt độ": "38,5 °C" } },
  "benh_su": "…", "kham": "…",
  "can_lam_sang": null | { "ghi_chu": "…", "cot": ["Xét nghiệm","Kết quả"], "dong": [["…","…"]], "hien_tu_buoc": "b2" },
  "ly_do_khong_cls": "(chỉ khi ca không có xét nghiệm nào)",
  "hinh_anh": [{ "id": "img1", "file": "images/ca-003-1.jpg", "mo_ta": "…", "hien_mo_ta_tu_buoc": "b2",
                 "nguon_ref": "src1", "ban_quyen": "sach-goc-chua-xin-phep|co-phep-nxb|giay-phep-mo|tu-chup-co-dong-y" }],
  "buoc_dau": "b1",
  "buoc": [{ "id": "b1", "loai": "chan-doan|can-lam-sang|xu-tri|theo-doi|tu-van",
             "tinh_huong": "…", "hinh_anh": ["img1"], "cau_hoi": "…",
             "lua_chon": [{ "id": "a", "noi_dung": "…", "muc": "toi-uu", "diem": 2, "phan_hoi": "…",
                            "tac_dong": { "tinh_trang": "…", "ghi_chu": "…", "chi_so": {} }, "tiep": "b2",
                            "ket_qua_cls": [["PCR HSV", "Dương tính", "sach|suy-luan|gia-lap"]] }],
             "giai_thich": "…", "nguon_ref": ["src1"] }],
  "ket_thuc": [{ "id": "kt-tot", "loai": "tot|trung-binh|xau", "diem_toi_thieu": 6, "mo_ta": "…",
                 "trang_thai": { "tinh_trang": "khoi" } }],
  "diem_hoc_tap": ["…"],
  "tham_dinh": { "trang_thai": "cho-tham-dinh",
                 "nguoi_bien_soan": { "ten": "…", "vai_tro": "bien-soan", "ngay": "YYYY-MM-DD" },
                 "nguoi_tham_dinh": [{ "ten": "BS …", "chuc_danh": "BSCKII Da liễu", "ngay": "YYYY-MM-DD",
                                       "ket_luan": "dat|can-sua|khong-dat", "nhan_xet": "…" }],
                 "can_kiem_tra": ["…"], "lich_su": [{ "ngay": "…", "nguoi": "…", "hanh_dong": "tao-moi", "ghi_chu": "…" }] }
}
```

Khai báo ca trong `cases/index.json`: `{ "id": "ca-003", "file": "ca-003.json", "cong_khai": true }`.
Người học mở thẳng một ca bằng `/apps/tu-hoc/gia-lap-lam-sang/index.html?ca=ca-003`.
