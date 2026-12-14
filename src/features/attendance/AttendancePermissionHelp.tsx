export default function AttendancePermissionHelp({
  permission,
}: {
  permission: "camera" | "location";
}) {
  return (
    <>
      {permission === "location" && (
        <details
          className="attendance-permission-help attendance-location-help"
          open
        >
          <summary>Đã cho phép vị trí nhưng vẫn bị chặn?</summary>
          <ol>
            <li>
              Trên iPhone: mở{" "}
              <strong>
                Cài đặt → Quyền riêng tư &amp; Bảo mật → Dịch vụ định vị
              </strong>{" "}
              và bật dịch vụ. Chọn{" "}
              <strong>Trang web Safari → Khi dùng ứng dụng</strong>, bật{" "}
              <strong>Vị trí chính xác</strong>.
            </li>
            <li>
              Trong Safari: mở menu trang →{" "}
              <strong>Cài đặt trang web → Vị trí → Cho phép</strong>. Nếu đang
              mở thiệp trong ứng dụng khác, mở đường dẫn trực tiếp bằng Safari.
            </li>
            <li>
              Quay lại thiệp và bấm <strong>Lấy vị trí và quét QR</strong>. Với
              điện thoại khác, kiểm tra cả quyền vị trí của trình duyệt trong
              cài đặt thiết bị.
            </li>
          </ol>
          <p className="field-hint">
            Quyền camera không thay thế quyền vị trí. Không cần xóa dữ liệu
            trình duyệt; dữ liệu này giữ liên kết điểm danh của bạn.
          </p>
        </details>
      )}
      {permission === "camera" && (
        <details
          className="attendance-permission-help attendance-camera-help"
          open
        >
          <summary>Đã cho phép camera nhưng vẫn bị chặn?</summary>
          <ol>
            <li>
              Trong Safari: mở menu trang →{" "}
              <strong>Cài đặt trang web → Camera → Cho phép</strong>. Nếu mở
              thiệp trong ứng dụng khác, mở đường dẫn trực tiếp bằng Safari.
            </li>
            <li>
              Trên iPhone: kiểm tra{" "}
              <strong>Cài đặt → Ứng dụng → Safari → Camera</strong> (iOS cũ:{" "}
              <strong>Cài đặt → Safari</strong>). Kiểm tra cả giới hạn Camera
              trong <strong>Thời gian sử dụng</strong> nếu đang bật.
            </li>
            <li>
              Quay lại thiệp và bấm <strong>Lấy vị trí và quét QR</strong>. Với
              trình duyệt khác, kiểm tra cả quyền camera trong cài đặt thiết bị.
            </li>
          </ol>
          <p className="field-hint">
            Không cần cấp quyền micro hoặc xóa dữ liệu trình duyệt. Họ tên, MSSV
            và liên kết điểm danh được giữ để thử lại.
          </p>
        </details>
      )}
    </>
  );
}
