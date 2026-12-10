# Dịch Sách PDF Y Khoa (React + Node.js Full-Stack)

Ứng dụng dịch sách PDF tiếng Anh y khoa sang tiếng Việt giữ nguyên hình ảnh, bảng biểu, bố cục 2 cột, mục lục có dấu chấm dẫn và hỗ trợ xuất bản Song ngữ (EN trái — VI phải).

## Cài đặt & Chạy trên máy tính / máy chủ Web

1. Cài đặt Node.js (khuyến nghị Node.js >= 20).
2. Cài đặt thư viện:
   ```bash
   npm install
   ```
3. Chạy ở chế độ phát triển (cổng 3000):
   ```bash
   npm run dev
   ```
4. Build và chạy bản Production trên Web server:
   ```bash
   npm run build
   NODE_ENV=production PORT=3000 npm start
   ```

> Lưu ý: Để vẽ chữ tiếng Việt đủ dấu trên Linux server, hãy đảm bảo máy chủ đã cài đặt gói font `fonts-noto-core` hoặc `fonts-dejavu-core` (`sudo apt-get install -y fonts-noto-core fonts-dejavu-core`).
