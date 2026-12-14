import {
  completedAttendance,
  type AttendanceRecord,
  type AttendanceStatus,
} from "./model";
import { displayTime, roundDone, roundProgress } from "./attendanceProgress";

export function LockedStudentHint() {
  return (
    <p className="field-hint" id="student-lock-note">
      Mã số sinh viên đã được khóa sau khi điểm danh. Nếu thông tin chưa chính
      xác, vui lòng liên hệ Ban Tổ chức để được hỗ trợ.
    </p>
  );
}

export function StudentResult({
  record,
  status,
  recordedRound,
}: {
  record: AttendanceRecord;
  status: AttendanceStatus | null;
  recordedRound: 1 | 2 | null;
}) {
  // Legacy results have two Self rounds and no frozen-methods object.
  const required = record.required_methods ?? {
    self_checkin: true,
    staff_verified: false,
  };
  const rounds = required.self_checkin
    ? (record.required_rounds ?? [1, 2])
    : [];
  return (
    <>
      <dl className="attendance-result">
        <dt>Họ tên</dt>
        <dd>{record.full_name}</dd>
        <dt>MSSV</dt>
        <dd>{record.student_id}</dd>
      </dl>
      <LockedStudentHint />
      <p className="student-overall" role="status">
        <strong>
          {completedAttendance(record)
            ? "Hoàn thành điểm danh"
            : "Chưa hoàn thành điểm danh"}
        </strong>
      </p>
      <ul className="student-progress" aria-label="Tiến độ điểm danh">
        {required.staff_verified && (
          <li data-done={!!record.staff_verified}>
            <span aria-hidden="true">{record.staff_verified ? "✓" : "○"}</span>
            <div>
              {record.staff_verified
                ? "Đã xác nhận tại cổng"
                : "Chưa được xác nhận tại cổng"}
              {record.staff_verified_at && (
                <small>{displayTime(record.staff_verified_at)}</small>
              )}
            </div>
          </li>
        )}
        {rounds.map((round) => {
          const done = roundDone(record, round);
          const at = round === 1 ? record.round_one_at : record.round_two_at;
          const starts = round === 1 ? status?.round_one : status?.round_two;
          return (
            <li key={round} data-done={done}>
              <span aria-hidden="true">{done ? "✓" : "○"}</span>
              <div>
                {done
                  ? recordedRound === round
                    ? `Đợt ${round} vừa ghi nhận`
                    : `Đã hoàn thành đợt ${round}`
                  : roundProgress(status, round)}
                {done && at ? (
                  <small>{displayTime(at)}</small>
                ) : !done && starts ? (
                  <small>Mở lúc {displayTime(starts)}</small>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
