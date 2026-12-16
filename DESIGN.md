# Thiết kế HSV CTUT

Giữ tên **Sự kiện Hội Sinh viên CTUT**, màu sắc, tỷ lệ và độ trong suốt của logo gốc. Dải logo thiệp theo thứ tự Đoàn → Hội → CTUT. Tên đơn vị tổ chức và nội dung thiệp do người tạo sự kiện cung cấp. Xem [tài nguyên và giấy phép](docs/ASSETS.md).

## Ba phạm vi giao diện

| Phạm vi | Tùy chọn | Cách lưu |
| --- | --- | --- |
| Trang chủ công khai | Lịch hoạt động, Sổ lưu bút, Không gian 3D | `hsv.public.theme` trong trình duyệt. Mặc định Lịch hoạt động. |
| Quản trị | Sáng/tối và ba bố cục danh sách sự kiện | Theo tài khoản trên thiết bị. Đổi giao diện không làm mất nội dung form. |
| Thiệp và bản xem trước | Màu do người tổ chức chọn | Cấu hình từng sự kiện. Không phụ thuộc lựa chọn trên trang chủ. |

## Trang chủ

`src/pages/Home.tsx` giữ trạng thái tìm kiếm, bộ lọc và các sự kiện khi người dùng đổi giao diện. Tải từng giao diện theo nhu cầu trong `src/features/public-home/themes/`. Dùng chung điều hướng, bộ chọn có ảnh xem trước, nguồn dữ liệu và quy tắc giờ Việt Nam.

- **Lịch hoạt động** dùng lịch tuần, minh họa Cần Thơ và các sự kiện nổi bật.
- **Sổ lưu bút** dùng khung ảnh, vé sự kiện, bề mặt giấy và chữ Bitter/Sriracha.
- **Không gian 3D** dùng chữ Nunito và minh họa nổi. Giữ tên, thời gian và địa điểm dễ đọc khi ảnh thiếu hoặc tiêu đề dài.

Khi đổi giao diện, giữ nguyên dữ liệu lọc và đánh dấu lựa chọn hiện tại cho trình đọc màn hình. Không để font, nền hay khoảng cách của trang chủ lan sang thiệp hoặc khu vực quản trị.

## Quản trị và điểm danh

- Dạng lưới ưu tiên ảnh bìa. Dạng danh sách giúp so sánh nhiều sự kiện. Dạng danh sách và chi tiết giữ lựa chọn khi có thể, hỗ trợ quay lại danh sách trên màn hình nhỏ.
- Ba dạng dùng chung thao tác và quyền. Giữ nút thiếu quyền ở đúng vị trí, chữ và biểu tượng rõ nét với màu nhạt nhẹ. Chặn thao tác cả bằng bàn phím và cảm ứng. Không hiển thị dữ liệu riêng trong khung chi tiết của Staff.
- Trên màn hình sửa sự kiện, đặt Staff Verified trước Self Check-in. Nhập giờ theo định dạng 24 giờ. Tách thao tác cấu hình, trình chiếu mã và quét mã cá nhân.
- Màn hình quét phải cho người vận hành xem thông tin, đối chiếu rồi chủ động xác nhận. Duy trì tương phản của QR ngay cả trong chế độ tối. Giữ dữ liệu đã nhập khi gặp lỗi quyền camera hoặc vị trí.

## Hai loại thiệp

Editor dùng radio có tên và giải thích rõ: Thiệp mời để mời tham dự, có thời gian/địa điểm; Thiệp chúc để gửi lời chúc, không cần các trường đó. Khi đổi sang Thiệp chúc, giữ dữ liệu thời gian/địa điểm trong form và database, ẩn các nhóm không áp dụng và hiển thị thông báo. Đổi lại Thiệp mời phải vượt validation hiện hành, giờ 24h theo UTC+7.

Thiệp mời dùng “Trân trọng kính mời”; Thiệp chúc dùng “Trân trọng chúc mừng”, CTA “Mở thiệp chúc”. Cả hai giữ người nhận, tiêu đề, mô tả, quote, chương trình nếu có và phần kết. Thiệp chúc không tạo section lịch, countdown, địa điểm, ảnh địa điểm hay bản đồ. Không thay lời văn người dùng bằng replace toàn văn.

## Màu của từng sự kiện

Nhóm **Giao diện** gồm năm presets Xanh Hội, Lá xanh, Đỏ son, Tím mực, Hổ phách; input màu tùy chỉnh; nút khôi phục mặc định; preview vật liệu. Preview không ghi dữ liệu. Schema duy nhất: `{version:1, primary:'#RRGGBB'}`, validation ở frontend và SQL, không nhận CSS hoặc key khác.

Mặc định `#174b78`. `themeStyle` suy ra chữ/nền/đường nhấn và nút; màu rất sáng được điều chỉnh để nền nút vẫn tương phản với chữ trắng. Vẫn giữ SVG linen, thớ giấy, ánh sáng có hướng, foil và chiều sâu. Theme scope trong route sự kiện và preview; cleanup khi chuyển về home/dashboard. Các màu báo lỗi/thành công giữ ý nghĩa chung.

Theme đọc trực tiếp từ sự kiện: đổi màu đã lưu sẽ áp dụng cho mọi thiệp của sự kiện. Theme **không** thay cơ chế snapshot người nhận. Dữ liệu theme thiếu/lỗi khi đọc fallback về Xanh Hội; payload sai khi ghi bị từ chối.

## Chuyển động và nhạc

Giữ tokens 120/180/300/550/900ms, easing `cubic-bezier(.2,.7,.2,1)`. Mở thiệp chuyển focus về tên người nhận, hai lớp giấy chỉ trang trí; cleanup timer khi unmount. Không scroll hijacking.

`InvitationChapter` nằm trong normal flow: không sticky, margin âm hoặc transform toàn section. Reveal chỉ gắn vào thành phần bên trong qua `useChapterScroll`; hoàn tất trong tối đa 180px cuộn, biên độ 28px desktop/16px mobile. Cuộn ngược đảo tiến trình tự nhiên. Fallback dùng passive scroll listener/rAF theo nhu cầu; cleanup listener/ResizeObserver/styles. Thiếu API, print và reduced motion giữ nội dung đọc được. Keyboard focus làm hiện thành phần ngay.

Nhạc khởi tạo 25%, thử autoplay theo chính sách trình duyệt, tiếp tục từ gesture mở thiệp hoặc nút Play. Không phát lại nếu người dùng chủ động pause. Giữ signed URL refresh và giải phóng nguồn khi unmount. Liquid Glass chỉ ở điều khiển nhạc: blur, viền và phản chiếu với opaque fallback; orb 52px desktop/48px mobile. Tab qua Play → Mute → Volume, Escape trả focus; hỗ trợ reduced transparency/motion.

## Kiểm tra trước khi giao

Kiểm tra màn hình điện thoại và desktop, phóng chữ 200%, focus bàn phím, Escape và việc trả focus khi đóng hộp thoại. Nhắm vùng chạm tối thiểu 44 × 44 px. Tôn trọng reduced motion, dùng nhãn bên cạnh màu trạng thái và giữ thông báo lỗi đọc được khi xuống dòng. Thử ảnh hỏng, danh sách rỗng, tên dài, mất mạng và chuyển tài khoản. Chỉ dùng dữ liệu giả khi chụp minh chứng.
