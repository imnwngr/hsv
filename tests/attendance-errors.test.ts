import { expect, it } from "vitest";
import {
  attendanceErrorMessage,
  attendanceFailureCode,
} from "../src/features/attendance/attendanceErrors";

// Public copy is part of the contract. Never assert against raw database errors.
const expected = {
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
};

it("D08 renders all 27 public business codes in Vietnamese and does not interpolate raw details", () => {
  for (const [code, copy] of Object.entries(expected)) {
    const normalized = attendanceFailureCode({
      code,
      message: "fixture-only debug detail",
    });
    expect(normalized, code).toBe(code);
    expect(attendanceErrorMessage(normalized), code).toBe(copy);
  }
  for (const value of [
    null,
    undefined,
    { code: "unknown", message: "fixture-only debug detail" },
  ]) {
    expect(attendanceErrorMessage(attendanceFailureCode(value))).toBe(
      expected.internal_error,
    );
  }
});

it("D08 distinguishes denied, expired, timed-out and offline operations with a recovery action", () => {
  const cases = [
    [{ code: "42501" }, "permission_denied", "không có quyền"],
    [{ code: "PGRST301" }, "session_expired", "đăng nhập lại"],
    [{ name: "TimeoutError" }, "timeout", "kiểm tra kết quả"],
    [{ name: "AbortError" }, "timeout", "kiểm tra kết quả"],
    [
      { message: "TypeError: Failed to fetch" },
      "network_error",
      "Kiểm tra mạng",
    ],
  ] as const;
  for (const [cause, code, hint] of cases) {
    expect(attendanceFailureCode(cause)).toBe(code);
    expect(attendanceErrorMessage(code)).toContain(hint);
  }
});
