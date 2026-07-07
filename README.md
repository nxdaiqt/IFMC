# Quản lý hộ trồng rừng FSC

Web app tĩnh (HTML/CSS/JS thuần, không cần build) để quản lý các hộ trồng rừng FSC:
nhập thông tin lô rừng, hiển thị trên bản đồ vệ tinh Google, và thêm các lớp ranh giới
KML/KMZ/GeoJSON.

## Cách deploy lên Netlify (không cần dòng lệnh)

1. Vào https://app.netlify.com → đăng nhập.
2. Ở màn hình "Sites", kéo thả **cả thư mục này** (hoặc file zip chứa nó) vào ô
   "Drag and drop your site output folder here".
3. Netlify sẽ tự động deploy — không cần build command vì đây là site tĩnh
   (đã có sẵn `netlify.toml` với `publish = "."`).
4. Xong! Bạn sẽ nhận được một đường link dạng `https://ten-ngau-nhien.netlify.app`,
   có thể đổi tên miền phụ trong Site settings → Change site name.

## Cách deploy qua Git (khuyên dùng nếu muốn cập nhật thường xuyên)

1. Đưa các file này vào một repo GitHub/GitLab/Bitbucket.
2. Trong Netlify: **Add new site → Import an existing project** → chọn repo.
3. Build command: để trống. Publish directory: `.`
4. Deploy.

## Cấu trúc file

- `index.html` — cấu trúc trang, form nhập liệu, bản đồ.
- `style.css` — toàn bộ giao diện.
- `app.js` — toàn bộ logic: lưu/đọc dữ liệu, vẽ bản đồ, đọc KML/KMZ/GeoJSON.
- `netlify.toml` — cấu hình deploy Netlify (không có build step).

## Quan trọng: dữ liệu được lưu ở đâu?

Đây là site **tĩnh**, không có máy chủ/database phía sau. Toàn bộ dữ liệu lô rừng
và lớp ranh giới được lưu trong **localStorage của trình duyệt** đang mở trang.
Nghĩa là:

- Dữ liệu **chỉ có trên máy/trình duyệt** đã nhập, không tự động chia sẻ cho người khác.
- Nếu xóa lịch sử trình duyệt / dùng chế độ ẩn danh / đổi máy khác, dữ liệu sẽ **không còn**.
- Dùng nút **"Xuất JSON"** để tải file sao lưu, và **"Nhập JSON"** để khôi phục hoặc
  chuyển dữ liệu sang máy/trình duyệt khác.

### Nếu cần nhiều người cùng nhập liệu và xem chung một dữ liệu

Bản này phù hợp cho 1 người dùng trên 1 máy. Nếu cần nhiều cán bộ / hộ dân cùng
truy cập và cập nhật chung một cơ sở dữ liệu, cần bổ sung backend, ví dụ:

- **Netlify Functions** (serverless) + **Supabase** hoặc **FaunaDB** (database có
  free tier, dễ tích hợp với Netlify).
- Hoặc một VPS chạy Node.js/PostgreSQL riêng (mình có thể viết bản này nếu bạn cần).

Cứ cho mình biết nếu bạn muốn nâng cấp lên bản có backend dùng chung.

## Định dạng lớp ranh giới hỗ trợ

- `.geojson` / `.json`
- `.kml`
- `.kmz`
- `.gpkg` (GeoPackage) **chưa được hỗ trợ** vì là định dạng SQLite nhị phân, khó đọc
  trực tiếp trên trình duyệt. Hãy dùng QGIS: **Export → Save Features As → GeoJSON**
  (hoặc KML) rồi tải lên.
