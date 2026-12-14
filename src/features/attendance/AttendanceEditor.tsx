import { lazy, Suspense, useState } from "react";
import { QrCode, ScanLine } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { DateTime24 } from "../../components/DateTime24";
import { ScannerLink } from "./ScannerLink";
import {
  needsV2,
  readAttendanceSupport,
  readRequirements,
  toggleMethod,
} from "./configPolicy";
import { SegmentedTime } from "../../components/SegmentedTime";
import type { ClubEvent, EventInput } from "../../types/domain";
import {
  attendanceIssues,
  attendanceMethods,
  attendanceWarning,
  attendanceDate,
  attendanceTime,
  attendanceTimeOnEvent,
  defaultAttendance,
  locationSource,
  roundDurationMs,
  type AttendanceConfig,
} from "./model";
import "../../styles/attendance.css";
import "../../styles/attendance-admin.css";
const PinPicker = lazy(() => import("./PinPicker"));
const show = (date: string) =>
  Number.isFinite(Date.parse(date))
    ? new Intl.DateTimeFormat("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        dateStyle: "short",
        timeStyle: "medium",
        hourCycle: "h23",
      }).format(new Date(date))
    : "Chưa chọn giờ";
export function AttendanceEditor({
  value,
  event,
  saved,
  onChange,
  error,
}: {
  value?: AttendanceConfig | null;
  event: EventInput;
  saved?: ClubEvent;
  onChange: (value: AttendanceConfig) => void;
  error?: string;
}) {
  const defaults = defaultAttendance(event.starts_at, event.ends_at);
  const config = value
    ? {
        ...defaults,
        ...value,
        duration_minutes:
          value.duration_minutes ??
          (value.methods && !value.round_one
            ? defaults.duration_minutes
            : undefined),
      }
    : defaults;
  const methods = attendanceMethods(config);
  const savedMethods = attendanceMethods(saved?.attendance_config);
  const support = useQuery({
    queryKey: ["attendance-support"],
    queryFn: ({ signal }) => readAttendanceSupport(signal),
    retry: false,
  });
  const version = support.data?.version;
  const requirements = useQuery({
    queryKey: ["attendance-requirements", saved?.code],
    enabled: !!saved && version === 2,
    queryFn: ({ signal }) => readRequirements(saved!.code, signal),
    retry: false,
  });
  const frozen = requirements.data ?? null;
  const ready =
    support.isSuccess &&
    !(version === 1 && needsV2(config)) &&
    (version === 1 || !saved || requirements.isSuccess);
  const gate = config.staff_verification ?? { starts_at: "", ends_at: "" };
  const warning = attendanceWarning(config);
  const [pinOpen, setPinOpen] = useState(false);
  const issues = attendanceIssues(config, event);
  const durationMinutes = config.duration_minutes ?? 15;
  const durationValid =
    Number.isInteger(durationMinutes) &&
    durationMinutes >= 1 &&
    durationMinutes <= 60;
  const link = saved
    ? `${window.location.origin}${import.meta.env.BASE_URL}admin/attendance/${encodeURIComponent(saved.code)}/display`
    : "";
  return (
    <fieldset id="editor-attendance">
      <legend>Điểm danh</legend>
      <p className="field-hint">
        Chỉ áp dụng cho thiệp nhóm đã công khai. Giờ Việt Nam (UTC+7). Tắt cả
        hai để tạm dừng mà vẫn giữ kết quả.
      </p>
      <div
        className="method-options"
        role="group"
        aria-label="Phương thức điểm danh"
      >
        {(
          [
            [
              "staff_verified",
              "Staff Verified",
              "Staff hoặc Admin quét QR cá nhân tại cổng.",
              ScanLine,
            ],
            [
              "self_checkin",
              "Self Check-in",
              "Sinh viên tự quét QR động và chia sẻ vị trí.",
              QrCode,
            ],
          ] as const
        ).map(([field, title, hint, Icon]) => (
          <label key={field}>
            <Icon size={22} aria-hidden="true" />
            <span>
              <strong>{title}</strong>
              <small className="field-hint" id={`method-${field}`}>
                {hint}
              </small>
            </span>
            <input
              type="checkbox"
              aria-label={title}
              aria-describedby={`method-${field}`}
              checked={methods[field]}
              disabled={
                !ready ||
                (field === "staff_verified" && version !== 2) ||
                (!!frozen && !frozen[field])
              }
              onChange={(e) => {
                if (!ready || !version) return;
                const next = toggleMethod(
                  config,
                  field,
                  e.target.checked,
                  event.starts_at,
                  frozen,
                  version,
                );
                if (!attendanceMethods(next).self_checkin) setPinOpen(false);
                onChange(next);
              }}
            />
          </label>
        ))}
      </div>
      {support.error || requirements.error ? (
        <p className="field-error" role="alert">
          {(support.error || requirements.error)?.message}{" "}
          <button
            type="button"
            className="secondary"
            onClick={() =>
              void (support.error ? support.refetch() : requirements.refetch())
            }
          >
            Kiểm tra lại
          </button>
        </p>
      ) : version === 1 ? (
        <p className="notice">
          Máy chủ chưa hỗ trợ Attendance 2.0. Cần nâng cấp trước khi bật Staff
          Verified hoặc thay đổi cấu hình mới.
        </p>
      ) : (
        !ready && (
          <p className="field-hint" role="status">
            Đang kiểm tra tiêu chí điểm danh…
          </p>
        )
      )}
      {frozen && (
        <p className="notice">
          Đã chốt tiêu chí:{" "}
          {[
            frozen.staff_verified && "Staff Verified",
            frozen.self_checkin && "Self Check-in",
          ]
            .filter(Boolean)
            .join(" + ")}
          .
          {frozen.self_checkin && frozen.staff_verified
            ? " Hai phương thức sẽ cùng tắt hoặc cùng mở lại."
            : " Chỉ được tạm dừng hoặc mở lại đúng phương thức này."}{" "}
          Bạn vẫn có thể điều chỉnh lịch.
        </p>
      )}
      {methods.staff_verified && (
        <section
          className="attendance-method-settings"
          aria-labelledby="gate-settings-title"
        >
          <div className="attendance-group-heading">
            <div>
              <h3 id="gate-settings-title">Thời gian xác nhận tại cổng</h3>
              <p className="field-hint">
                {methods.self_checkin
                  ? "Sinh viên cần được xác nhận tại cổng trước khi tự điểm danh đủ hai đợt."
                  : "Sinh viên hoàn thành điểm danh ngay khi được xác nhận tại cổng."}
              </p>
            </div>
          </div>
          <div className="gate-window">
            <DateTime24
              value={gate.starts_at}
              label="mở cổng"
              onChange={(starts_at) =>
                onChange({
                  ...config,
                  staff_verification: { ...gate, starts_at },
                })
              }
            />
            <DateTime24
              value={gate.ends_at}
              label="đóng cổng"
              onChange={(ends_at) =>
                onChange({
                  ...config,
                  staff_verification: { ...gate, ends_at },
                })
              }
            />
          </div>
          {warning && (
            <p className="notice" role="status">
              {warning}
            </p>
          )}
        </section>
      )}
      {methods.self_checkin && (
        <section
          className="attendance-method-settings"
          aria-labelledby="self-settings-title"
        >
          <div className="attendance-group-heading">
            <h3 id="self-settings-title">Thiết lập tự điểm danh</h3>
          </div>
          <div className="attendance-settings">
            <label>
              Bán kính (m)
              <input
                type="number"
                min={10}
                max={1000}
                step={1}
                value={Number.isFinite(config.radius_m) ? config.radius_m : ""}
                onChange={(e) =>
                  onChange({ ...config, radius_m: e.target.valueAsNumber })
                }
              />
              <small className="field-hint">Từ 10 đến 1.000 m.</small>
            </label>
            <label>
              Chu kỳ thay QR (giây)
              <input
                type="number"
                min={3}
                max={60}
                step={1}
                value={
                  Number.isFinite(config.qr_seconds) ? config.qr_seconds : ""
                }
                onChange={(e) =>
                  onChange({ ...config, qr_seconds: e.target.valueAsNumber })
                }
              />
              <small className="field-hint">Từ 3 đến 60 giây.</small>
            </label>
            <label>
              Thời lượng mỗi đợt (phút)
              <input
                type="number"
                min={1}
                max={60}
                step={1}
                value={Number.isFinite(durationMinutes) ? durationMinutes : ""}
                onChange={(e) =>
                  onChange({
                    ...config,
                    duration_minutes: e.target.valueAsNumber,
                  })
                }
              />
              <small className="field-hint">
                1–60 phút, áp dụng cho cả hai đợt.
              </small>
            </label>
          </div>
          <p className="field-hint">
            Mã QR cũ chỉ được chấp nhận thêm tối đa 1 giây, không vượt giờ đóng
            đợt.
          </p>
          <div className="attendance-group-heading">
            <div>
              <h4>Vị trí điểm danh</h4>
              <p className="field-hint">
                {config.pin_confirmed &&
                config.pin_source === locationSource(event)
                  ? `Đã xác nhận: ${config.latitude}, ${config.longitude}`
                  : "Cần kiểm tra và xác nhận ghim trước khi bật."}
              </p>
            </div>
            <button
              type="button"
              className="secondary"
              aria-expanded={pinOpen}
              onClick={() => setPinOpen(!pinOpen)}
            >
              {pinOpen ? "Đóng bản đồ" : "Chọn ghim điểm danh"}
            </button>
          </div>
          {pinOpen && (
            <Suspense fallback={<p role="status">Đang tải phần chọn ghim…</p>}>
              <PinPicker value={config} source={event} onChange={onChange} />
            </Suspense>
          )}
          <div className="attendance-group-heading">
            <div>
              <h4>Hai đợt điểm danh</h4>
              <p className="field-hint">
                Đổi thời lượng vẫn giữ giờ mở đã nhập.
              </p>
            </div>
            <button
              type="button"
              className="secondary"
              disabled={!durationValid}
              onClick={() => {
                const defaults = defaultAttendance(
                  event.starts_at,
                  event.ends_at,
                  durationMinutes,
                );
                onChange({
                  ...config,
                  round_one: defaults.round_one,
                  round_two: defaults.round_two,
                });
              }}
            >
              Tính lại lịch mặc định
            </button>
          </div>
          <div className="attendance-fields">
            {(["round_one", "round_two"] as const).map((key, index) => (
              <div key={key}>
                <p className="field-label">Mở đợt {index + 1}</p>
                <SegmentedTime
                  label={`mở đợt ${index + 1}`}
                  value={attendanceTime(config[key])}
                  disabled={
                    !durationValid ||
                    !attendanceDate(
                      key,
                      event.starts_at,
                      event.ends_at,
                      durationMinutes,
                    )
                  }
                  onChange={(time) =>
                    onChange({
                      ...config,
                      [key]: attendanceTimeOnEvent(
                        time,
                        key,
                        event.starts_at,
                        event.ends_at,
                        durationMinutes,
                      ),
                    })
                  }
                />
                <p className="field-hint">
                  Đóng:{" "}
                  {durationValid && Number.isFinite(Date.parse(config[key]))
                    ? show(
                        new Date(
                          Date.parse(config[key]) + roundDurationMs(config),
                        ).toISOString(),
                      )
                    : "Chưa chọn giờ"}
                </p>
              </div>
            ))}
          </div>
          <p className="field-hint">
            Nhập giờ:phút:giây. Ngày lấy theo lịch sự kiện; giờ đóng tự tính
            theo thời lượng mỗi đợt. Đợt 1 mặc định quanh trung điểm, đợt 2 kết
            thúc cùng sự kiện.
          </p>
        </section>
      )}
      {(error || issues.length > 0) && (
        <p className="field-error" role="alert">
          {methods.self_checkin && !durationValid
            ? "Nhập thời lượng mỗi đợt từ 1 đến 60 phút."
            : issues.join(" ") || error}
        </p>
      )}
      {saved ? (
        <div className="actions">
          {savedMethods.self_checkin && (
            <>
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  void navigator.clipboard.writeText(link).then(
                    () => toast.success("Đã sao chép link trình chiếu QR"),
                    () => toast.error("Không thể sao chép liên kết."),
                  )
                }
              >
                Sao chép link trình chiếu QR
              </button>
              <a
                className="button secondary"
                href={link}
                target="_blank"
                rel="noreferrer"
              >
                Mở trình chiếu QR
              </a>
            </>
          )}
          <ScannerLink
            standalone
            code={saved.code}
            published={saved.status === "published"}
            enabled={savedMethods.staff_verified}
          />
          <Link to={`/admin/attendance/${saved.code}`}>
            Xem kết quả điểm danh
          </Link>
        </div>
      ) : (
        <p className="field-hint">
          Lưu sự kiện để mở công cụ điểm danh và xem kết quả.
        </p>
      )}
      {saved && (
        <p className="field-hint">
          Công cụ sử dụng cấu hình đã lưu. Chỉ Admin và Staff được quét QR sinh
          viên ở sự kiện đã công khai và bật Staff Verified.
        </p>
      )}
    </fieldset>
  );
}
