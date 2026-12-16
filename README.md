<p align="center">
  <img src="public/logos/logo-hoi-192.webp" width="72" height="72" alt="Hội Sinh viên Việt Nam">
</p>

<h1 align="center">Sự kiện Hội Sinh viên CTUT</h1>

<p align="center">
  Quản lý sự kiện, gửi thiệp riêng cho từng người nhận<br>
  và điểm danh ngay trong thiệp nhóm.
</p>

<p align="center">
  <a href="https://imnwngr.github.io/hsv/">Mở ứng dụng</a> ·
  <a href="https://imnwngr.github.io/hsv/admin/">Trang quản trị</a> ·
  <a href="https://github.com/imnwngr/hsv/releases/tag/v4.2">Phiên bản 4.2</a> ·
  <a href="docs/OPERATIONS.md">Vận hành</a>
</p>

<p align="center">
  <a href="https://github.com/imnwngr/hsv/actions/workflows/deploy.yml?query=branch%3Amain"><img src="https://github.com/imnwngr/hsv/actions/workflows/deploy.yml/badge.svg?branch=main" alt="Kết quả CI trên main"></a>
</p>

<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/cover-mobile.svg">
  <img src="docs/assets/cover.svg" width="1200" alt="Thiệp mời và thiệp chúc với chất liệu giấy và màu riêng của sự kiện.">
</picture>

## Điểm mới trong 4.2

Trang chủ có ba giao diện dùng chung dữ liệu sự kiện. **Lịch hoạt động** mặc định hiển thị theo tuần. Chọn **Sổ lưu bút** để xem các thẻ ảnh hoặc **Không gian 3D** để xem minh họa nổi. Đổi giao diện vẫn giữ tìm kiếm và bộ lọc.

Trong quản trị, chọn dạng lưới để xem ảnh bìa, dạng danh sách để rà nhiều sự kiện hoặc danh sách kèm chi tiết để xem từng sự kiện. Bố cục và chế độ sáng/tối được nhớ theo tài khoản trên trình duyệt.

## Thiệp và sự kiện

| Chức năng | Cách sử dụng |
| --- | --- |
| Thiệp mời | Có thời gian, địa điểm, lời mời cá nhân hóa và điểm danh tùy chọn cho thiệp nhóm. |
| Thiệp chúc | Gửi lời chúc đến cá nhân hoặc đơn vị; không yêu cầu lịch, địa điểm hoặc điểm danh. |
| Danh bạ khách mời | Quản lý cá nhân/nhóm, thứ tự và primary alias. Thiệp giữ bản chụp thông tin người nhận tại lúc lưu. |
| Giao diện riêng | Chọn màu có sẵn hoặc tùy chỉnh; giữ nền giấy, font K2D, hiệu ứng mở thiệp và nhạc nền. |
| Thiệp mở từ trang chủ | Chọn một người hoặc đơn vị trong editor để sự kiện công khai mở thẳng thiệp của họ. Chưa chọn hoặc thiệp không còn hợp lệ thì hiện giới thiệu sự kiện. |

Liên kết thiệp dùng `/hsv/thiep-moi/:eventCode/:guestAlias` hoặc `/hsv/thiep-chuc/:eventCode/:guestAlias`. Resolver kiểm tra loại thiệp, primary alias và trạng thái công khai trước khi trả nội dung.

Khi nhân bản, sự kiện mới ở trạng thái chưa công khai, giữ nội dung và thiệp nhưng không sao chép lượt điểm danh.

## Điểm danh 2.0

Trong màn hình sửa sự kiện, chọn phương thức cho **Thiệp mời nhóm đã công khai**. Sinh viên dùng cùng trình duyệt trong suốt sự kiện để giữ khóa hồ sơ.

| Lựa chọn | Cách hoàn thành |
| --- | --- |
| Tắt cả hai | Không tiếp nhận lượt mới. |
| Staff Verified | Sinh viên đưa QR cá nhân cho nhân sự đối chiếu và bấm xác nhận tại cổng. |
| Self Check-in | Sinh viên lấy vị trí và quét QR động của Ban Tổ chức ở hai đợt. |
| Bật cả hai | Qua cổng trước, sau đó tự điểm danh đủ hai đợt. |

MSSV bị khóa sau lần ghi chính thức đầu tiên. Sinh viên có thể sửa họ tên. Nếu sai MSSV, liên hệ Ban Tổ chức để được điều chỉnh có lưu lịch sử.

| Vai trò | Công việc |
| --- | --- |
| Admin | Quản lý tài khoản, nội dung, kết quả và xác nhận tại cổng. |
| Editor | Quản lý sự kiện, thiệp, cấu hình, trình chiếu QR Self và kết quả. Không xác nhận tại cổng. |
| Staff | Quét và xác nhận QR cá nhân tại mọi sự kiện bật Staff Verified trong giờ mở cổng. Không chỉnh sửa sự kiện. |

## Chạy local

Cần **Node.js 24**, npm và môi trường Supabase đã cấu hình schema phù hợp. Dùng project test riêng khi thử thao tác ghi.

```sh
git clone https://github.com/imnwngr/hsv.git
cd hsv
npm ci
```

Sao chép `.env.example` thành `.env.local`, điền cấu hình môi trường được phép dùng:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
```

`VITE_*` được đưa vào frontend; không đặt service-role key, mật khẩu hoặc token quản trị ở đây. `.env.local` được Git ignore. Hai biến Google Maps trong `.env.example` là tùy chọn; xem [cấu hình và giới hạn khóa](docs/OPERATIONS.md#cau-hinh).

```sh
npm run dev
```

Mở **http://localhost:5173/hsv/**, đăng nhập tại **http://localhost:5173/hsv/admin/login**. Nếu cổng bận, dùng URL Vite in ra và giữ `/hsv/`.

Thiếu hai biến Supabase, trang đăng nhập sẽ báo chưa cấu hình dịch vụ. Với project mới, làm theo [hướng dẫn chuẩn bị môi trường](docs/OPERATIONS.md#moi-truong-moi); chạy Vite không tự tạo schema hay seed dữ liệu. Luồng quản lý tài khoản production giới hạn origin Pages, nên kiểm thử luồng này từ localhost cần sandbox tương ứng.

## Kiểm thử và build

```sh
npm run typecheck
npm run lint
npm test
npx playwright install chromium
npm run test:e2e
npm run build
```

`npm run test:e2e` chạy bộ browser đầy đủ với backend mock. `npm run test:e2e:visual` chạy cùng bộ test và bật thêm ảnh ma trận giao diện. Log, screenshot và trace nằm trong các thư mục ignored như `.local/`, `test-results/` và `playwright-report/`.

Playwright dùng dữ liệu mô phỏng. Kiểm tra camera, GPS và quyền thiết bị riêng trước khi vận hành tại cổng.

## Tài liệu

- [Vận hành, tài khoản và triển khai Pages](docs/OPERATIONS.md)
- [Phiên bản SQL và phục hồi](supabase/releases/README.md)
- [Hệ thiết kế](DESIGN.md) và [nguồn tài nguyên](docs/ASSETS.md)
- [Tất cả bản phát hành](https://github.com/imnwngr/hsv/releases) · [4.1](https://github.com/imnwngr/hsv/releases/tag/v4.1) · [4.0.0](https://github.com/imnwngr/hsv/releases/tag/v4.0.0) · [3.0.0](https://github.com/imnwngr/hsv/releases/tag/v3.0.0)
