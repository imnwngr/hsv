# Vận hành HSV CTUT

Tài liệu cho người quản trị bản 4.2. Xem [cài đặt frontend](../README.md), [quy trình SQL](../supabase/releases/README.md) và [lịch sử phát hành](https://github.com/imnwngr/hsv/releases).

<a id="cau-hinh"></a>

## Cấu hình frontend và Auth

| Biến | Bắt buộc | Nơi dùng |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Có | `.env.local` / GitHub repository variable |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Có | Khóa công khai của đúng môi trường, không phải service-role |
| `VITE_GOOGLE_MAPS_API_KEY` | Không | Giới hạn HTTP referrer, API và quota; dù lưu bằng GitHub secret, khóa vẫn vào client bundle |
| `VITE_GOOGLE_MAPS_MAP_ID` | Không | Map ID nếu cấu hình Maps yêu cầu |

URL Google Maps/Place ID nhập thủ công vẫn là phương án sẵn có. `.env.local` không được commit. Chạy `npm run check:backend` khi hai biến Supabase đã có trong process environment; script này không tự nạp `.env.local`. Nó chỉ xác nhận đúng project và capability schema, không kiểm SMTP, backup, RLS hoặc toàn bộ Edge behavior.

Callback production cần phục vụ và có trong Auth allowlist:

```text
https://imnwngr.github.io/hsv/auth/accept
https://imnwngr.github.io/hsv/auth/callback
```

Đối chiếu Site URL, redirect allowlist, SMTP và origin của Edge `manage-editors` với môi trường thực tế. Giữ base path `/hsv/` khi kiểm tra callback. Dùng sandbox và hộp thư thử cho luồng mời từ localhost. Không đưa service role hoặc mật khẩu vào `VITE_*`.

## Tài khoản và vai trò

Admin chọn Admin, Editor hoặc Staff khi thêm email. Với người đã có tài khoản, kiểm tra vai trò hiện tại trước khi cấp hoặc đổi. Với người mới, kiểm tra khả năng gửi thư và địa chỉ callback trước khi mời. Không tự động gửi lại email khi mất phản hồi.

- `effective_role()` trả vai trò của tài khoản đang hoạt động. `can_edit_content()` dành cho Admin và Editor. `can_staff_verify()` dành cho Admin và Staff. Giữ ít nhất một Admin hoạt động. Không chỉ dựa vào trạng thái nút trên giao diện.
- Khi đổi vai trò, tải lại danh sách nếu phiên bản cũ không còn khớp. Kiểm tra quyền bằng phiên của đúng vai trò trên môi trường thử. Thu hồi Staff ảnh hưởng đến mọi cổng.
- Nếu Auth đã tạo người dùng nhưng cấp quyền thất bại, dùng chức năng khôi phục với đúng vai trò đã chọn. Nếu kết quả chưa rõ, đối chiếu mã yêu cầu và log trước khi gửi lại. Không sửa trực tiếp sổ thao tác hoặc ghi token vào báo cáo.

## Sự kiện, thiệp và tệp phương tiện

`save_event` lưu qua transaction và kiểm tra `p_expected_updated_at` để từ chối ghi đè dữ liệu đã thay đổi. Frontend đọc sự kiện qua `get_event_v110`, thiệp qua `resolve_invitation`; tên `v110` còn được giữ để tương thích, không có nghĩa payload chỉ hỗ trợ v1.1. Danh bạ dùng `reorder_guests` để kiểm tra thứ tự dự kiến trước khi ghi.

`event_type` chỉ nhận `invitation` hoặc `congratulation`, mặc định `invitation`. `starts_at`/`ends_at` nullable ở schema; CHECK vẫn yêu cầu Thiệp mời có thời gian hữu hạn, kết thúc sau bắt đầu và liên kết địa điểm hợp lệ. Thiệp chúc có thể không có thời gian/địa điểm; dữ liệu trước đó không bị xóa khi đổi loại. Giờ hiển thị 24h theo Việt Nam, lưu bằng `timestamptz`.

`theme` có đúng dạng `{ "version": 1, "primary": "#174b78" }`. SQL và frontend từ chối key thừa/raw CSS. Theme đọc trực tiếp từ sự kiện; salutation, tên, mô tả, cá nhân/nhóm của thiệp đọc từ snapshot. Chỉnh danh bạ không tự cập nhật snapshot cũ.

Draft không được resolver công khai trả về. URL sai loại chỉ được chuyển canonical sau khi resolver có quyền trả dữ liệu; chuyển URL không được dùng để bỏ qua kiểm tra draft. Các slug `admin`, `auth`, `thiep-moi`, `thiep-chuc` được dành riêng.

### Storage

| Bucket | Quyền | Giới hạn một file |
| --- | --- | --- |
| `bookclub-venues` | Private | 5 MiB |
| `bookclub-music` | Private | 20 MiB |

Tên kỹ thuật cũ được giữ nguyên để bảo toàn media. Không đổi bucket, object path hoặc dữ liệu sự kiện thật để xóa nhận diện cũ.

<a id="diem-danh"></a>

## Vận hành điểm danh

Chọn phương thức trong mục Điểm danh của Thiệp mời. Kiểm tra sự kiện đã công khai, thiệp thuộc nhóm, múi giờ Việt Nam và lịch mở trước khi hướng dẫn sinh viên. Không nhập thông tin cá nhân thật để thử luồng ghi.

| Màn hình | Đường dẫn | Người sử dụng |
| --- | --- | --- |
| Quét mã cá nhân | `/hsv/admin/attendance/:eventCode/scan` | Admin, Staff |
| Trình chiếu QR động | `/hsv/admin/attendance/:eventCode/display` | Admin, Editor |
| Kết quả và lịch sử | `/hsv/admin/attendance/:eventCode` | Admin, Editor |

1. **Staff Verified.** Đặt giờ mở và đóng cổng. Sinh viên mở mã cá nhân trên thiệp. Nhân sự quét, đối chiếu thẻ và bấm xác nhận. Mã đang chờ chưa tính là đã tham dự. Nếu chỉ bật Staff, xác nhận này hoàn thành điểm danh.
2. **Self Check-in.** Xác nhận ghim, bán kính và hai đợt không chồng nhau. Mỗi đợt lấy vị trí mới. QR trình chiếu dùng chung cho nhiều sinh viên. Không dùng ảnh chụp mã cũ.
3. **Khi bật cả hai.** Mở cổng trước đợt tự điểm danh đầu tiên. Người đã được xác nhận tiếp tục dùng cùng trình duyệt cho hai đợt Self. Đối chiếu cột hoàn thành thay vì lấy số người đã qua cổng làm tổng hoàn thành.
4. **Khi cần chỉnh sửa.** Sinh viên có thể sửa tên. Admin hoặc Editor đối chiếu hồ sơ, nhập lý do khi sửa MSSV, rồi kiểm tra lịch sử và mốc giờ. Khi mở CSV, nhập cột MSSV dưới dạng văn bản để giữ số 0 đầu. Giờ UTC trong file cần được quy đổi khi đối chiếu với giao diện UTC+7.

### Xử lý tại cổng

- Mã cá nhân hết hạn hoặc vừa được làm mới thì quét mã mới và đối chiếu lại. Nếu mất mạng sau khi nhấn xác nhận, kiểm tra kết quả của lần gửi trước rồi mới tiếp tục.
- Trên điện thoại, kiểm tra quyền camera hoặc vị trí của cả hệ điều hành và website. Đóng ứng dụng khác đang dùng camera, mở lại màn hình quét. Với GPS, bật vị trí chính xác, chờ tín hiệu ổn định và lấy lại vị trí. Không xóa dữ liệu trình duyệt vì có thể mất khóa hồ sơ.
- Không dùng MSSV để cấp lại quyền sở hữu. QR cá nhân và GPS không thay thế việc đối chiếu danh tính. Khi xử lý khiếu nại, dùng lịch sử theo hồ sơ, thời điểm và đợt. IP của lần xác nhận đến từ máy nhân sự.
- Giới hạn mặc định trong [SQL lõi](../supabase/releases/attendance-v2/02-core.sql) là 30 giây cho QR cá nhân, 15 phút cho yêu cầu chờ và 90 ngày cho lịch sử gửi. Kiểm tra `attendance_private.retention` cùng lịch chạy dọn dữ liệu thực tế trước khi kết luận dữ liệu đã bị xóa. Không sao chép tọa độ, IP, thông tin xác thực hoặc dữ liệu người tham dự vào issue công khai.

<a id="moi-truong-moi"></a>

## Chuẩn bị môi trường mới

Repository hiện **chưa cung cấp một lệnh duy nhất để dựng toàn bộ ứng dụng từ database trống**. Không dùng manual v1 hoặc seed chứa danh bạ cũ làm hướng dẫn tạo project mới.

1. Tạo project tách biệt, xác nhận không có dữ liệu thật.
2. Chuẩn bị baseline hiện tại không destructive dựa trên schema/constraints/RPC đã audit; review Auth, RLS, Storage và grant riêng. Schema v1.1 trong kho chỉ là tài liệu đầu vào, thiếu các thay đổi sau đó.
3. Dùng fixture synthetic, thử cả Thiệp mời và Thiệp chúc, null thời gian, theme, resolver/draft, snapshot và alias. Không sao chép người nhận thật vào seed.
4. Tạo tài khoản qua Auth, bootstrap Admin bằng quy trình operator đã review; không đưa UUID thật hoặc credentials vào repository.
5. Cấu hình Edge/Auth/redirect/SMTP riêng cho môi trường, kiểm tra trước khi nối frontend.

Harness `scripts/test-hsv-native.mjs` dựng sandbox **tài khoản** để kiểm JWT, Auth, Edge, SQL và Mailpit. Baseline synthetic đó không phải bản sao đầy đủ của schema sự kiện production và không thay cho bước dựng môi trường ứng dụng mới.

## Phát hành và phục hồi

1. Xác định SHA nguồn, kiểm tra bản sao lưu, ledger, [các bước SQL](../supabase/releases/README.md) và Edge. Tạo GitHub Release không tự chạy SQL. Không dùng `supabase/rebuild-v110` trên production.
2. Xem [workflow Pages](../.github/workflows/deploy.yml). Trên `main`, cần cả verify và native-accounts thành công cùng biến `HSV_V3_PRODUCTION_READY=true`. PR chỉ kiểm thử. Kiểm tra riêng trạng thái job deploy cho đúng SHA.
3. `npm run check:backend` chỉ đọc capability của project production được ghim trong script, cần hai biến Supabase được nạp vào môi trường. Không bỏ kiểm tra project để ép chạy trên sandbox.
4. Sau deploy, mở trang chủ và thử cả ba giao diện, kiểm tra bộ lọc, tải lại liên kết thiệp, đăng nhập, ba bố cục quản trị và chế độ tối. Kiểm tra deep link dưới `/hsv/` trong trình duyệt. Xác minh camera, GPS và thao tác ghi trong môi trường thử được phép.
5. Nếu gặp lỗi, dừng các lần triển khai tiếp theo. Xác định thành phần lỗi rồi khôi phục frontend hoặc Edge tương thích Attendance 2.0. Với lỗi cấp quyền, tạm ngừng gửi lời mời và giữ sổ thao tác. Với SQL, đối chiếu bước đã commit và dùng bản sửa có kiểm soát. Không reset, xóa ledger hoặc ghi đè schema cũ lên dữ liệu mới.

[Hồ sơ vận hành trước 4.2](https://github.com/imnwngr/hsv/blob/a074bccc11da8239e191260d8d13a31427fc8918/docs/OPERATIONS.md) lưu các lần kiểm thử, mốc nâng cấp và hướng dẫn lịch sử.
