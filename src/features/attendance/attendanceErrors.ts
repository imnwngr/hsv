// Only known codes reach the UI. Never render PostgREST messages, input or QR values.
const messages = {
  student_locked: "MSSV đã được khóa. Vui lòng liên hệ Ban Tổ chức.",
  conflict_mssv: "Không thể sử dụng MSSV này. Vui lòng liên hệ Ban Tổ chức.",
  duplicate_round: "Bạn đã hoàn thành đợt điểm danh này.",
  outside_radius: "Bạn đang ở ngoài phạm vi điểm danh.",
  token_expired: "Mã QR đã hết hạn. Vui lòng lấy mã mới và quét lại.",
  invalid_token: "Mã QR không hợp lệ. Vui lòng kiểm tra và quét lại.",
  wrong_qr_type: "Mã này không dùng cho màn hình quét hiện tại.",
  wrong_event: "Mã QR không thuộc sự kiện đang mở.",
  location_inaccurate: "Vị trí chưa đủ chính xác. Vui lòng thử lại.",
  location_stale: "Dữ liệu vị trí đã cũ. Vui lòng lấy lại vị trí hiện tại.",
  location_required: "Cần cung cấp vị trí để tự điểm danh.",
  round_closed: "Đợt điểm danh chưa mở hoặc đã kết thúc.",
  invalid_credential:
    "Không xác minh được hồ sơ. Hãy mở lại trên trình duyệt đã dùng.",
  event_unavailable: "Sự kiện hiện không khả dụng.",
  attendance_disabled: "Sự kiện hiện không tiếp nhận điểm danh.",
  method_disabled: "Phương thức điểm danh này chưa được bật.",
  staff_verification_required:
    "Bạn cần được Ban Tổ chức xác nhận tại cổng trước khi tự điểm danh.",
  staff_verification_not_open:
    "Cổng xác nhận chưa mở. Xem giờ bắt đầu trên thiệp.",
  staff_verification_closed:
    "Thời gian xác nhận tại cổng đã kết thúc. Vui lòng liên hệ Ban Tổ chức.",
  already_staff_verified: "Hồ sơ đã được xác nhận tại cổng.",
  permission_denied: "Bạn không có quyền thực hiện thao tác này.",
  invalid_student_id: "MSSV không đúng định dạng. Vui lòng kiểm tra lại.",
  correction_reason_required: "Vui lòng nhập lý do sửa MSSV.",
  stale_record: "Hồ sơ vừa được cập nhật. Hãy tải lại trước khi sửa.",
  stale_preview: "Mã hoặc thông tin sinh viên đã thay đổi. Vui lòng quét lại.",
  attendance_requirements_locked:
    "Sự kiện đã có kết quả. Không thể thay đổi tiêu chí hoàn thành.",
  internal_error:
    "Hệ thống gặp sự cố. Vui lòng thử lại hoặc liên hệ Ban Tổ chức.",
  invalid_name: "Họ tên không hợp lệ. Vui lòng kiểm tra lại.",
  invalid_operation:
    "Thông tin xác nhận không khớp. Vui lòng kiểm tra kết quả rồi quét lại.",
  pending_expired: "Yêu cầu đã hết hạn. Vui lòng tạo lại nếu cổng còn mở.",
  token_used: "Mã QR đã được sử dụng. Vui lòng kiểm tra kết quả.",
  stale_pending:
    "Thông tin hoặc mã QR đã thay đổi ở tab khác. Hãy kiểm tra lại.",
  invalid_pending: "Yêu cầu không còn hiệu lực. Vui lòng kiểm tra lại.",
  session_expired: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
  timeout:
    "Máy chủ phản hồi quá lâu. Vui lòng kiểm tra kết quả trước khi thử lại.",
  network_error: "Mất kết nối. Kiểm tra mạng rồi thử lại.",
  unsupported_backend:
    "Máy chủ chưa hỗ trợ chức năng điểm danh này. Vui lòng liên hệ Ban Tổ chức.",
  storage_unavailable:
    "Không sử dụng được bộ nhớ trình duyệt. Hãy cho phép lưu dữ liệu rồi thử lại. Nếu đã điểm danh, hãy quay lại trình duyệt ban đầu hoặc liên hệ Ban Tổ chức.",
  invalid_invitation:
    "Thiệp này không hỗ trợ điểm danh. Vui lòng kiểm tra lại liên kết.",
  duplicate_student:
    "Không thể sử dụng MSSV này. Vui lòng liên hệ Ban Tổ chức.",
  attendance_config_reload_required:
    "Cấu hình điểm danh đã thay đổi. Hãy tải lại trước khi lưu.",
  invalid_attendance_config:
    "Kiểm tra lại cấu hình điểm danh và phương thức đã chọn.",
  invalid_attendance_pin: "Kiểm tra lại ghim điểm danh và bán kính.",
  invalid_attendance_schedule:
    "Kiểm tra thời gian, thứ tự và thời lượng các đợt tự điểm danh.",
  invalid_staff_window: "Kiểm tra giờ mở và đóng cổng xác nhận.",
  no_change: "Thông tin chưa thay đổi. Vui lòng kiểm tra lại.",
} as const;
type AttendanceErrorCode = keyof typeof messages;

export function attendanceErrorMessage(code?: string): string {
  return code && Object.hasOwn(messages, code)
    ? messages[code as AttendanceErrorCode]
    : messages.internal_error;
}

export class AttendanceFailure extends Error {
  readonly code: AttendanceErrorCode;
  constructor(code: AttendanceErrorCode) {
    super(attendanceErrorMessage(code));
    this.code = code;
  }
}

export function attendanceFailureCode(error: unknown): AttendanceErrorCode {
  if (error instanceof AttendanceFailure) return error.code;
  if (!error || typeof error !== "object") return "internal_error";
  const code = "code" in error ? String(error.code) : "";
  if (Object.hasOwn(messages, code)) return code as AttendanceErrorCode;
  if (code === "PGRST301" || code === "PGRST302" || code === "PGRST303")
    return "session_expired";
  if (code === "42501") return "permission_denied";
  if (code === "P0002") return "event_unavailable";
  if (code === "PGRST202" || code === "42883") return "unsupported_backend";
  const name = "name" in error ? String(error.name) : "";
  const details = "message" in error ? String(error.message) : "";
  if (Object.hasOwn(messages, details)) return details as AttendanceErrorCode;
  if (
    name === "TimeoutError" ||
    name === "AbortError" ||
    /timeout|timed out|aborterror/i.test(details)
  )
    return "timeout";
  if (
    /failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(
      details,
    )
  )
    return "network_error";
  return "internal_error";
}
