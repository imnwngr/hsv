import { Link } from "react-router-dom";
import { ScanLine } from "lucide-react";
import { useAdminRole } from "../admin/Auth";
import { allowed } from "../admin/permissions";

export function ScannerLink({
  code,
  published,
  enabled,
  standalone,
}: {
  code: string;
  published: boolean;
  enabled: boolean;
  standalone?: boolean;
}) {
  const role = useAdminRole();
  const reason = !allowed(role, "scan")
    ? "Bạn không có quyền thực hiện thao tác này"
    : !enabled
      ? "Sự kiện chưa bật Staff Verified"
      : !published
        ? "Sự kiện chưa được công khai"
        : "";
  const content = (
    <>
      <ScanLine size={17} aria-hidden="true" /> Quét QR sinh viên
    </>
  );
  return reason ? (
    <button
      type="button"
      className={standalone ? "permission-muted secondary" : "permission-muted"}
      disabled
      title={reason}
      aria-description={reason}
    >
      {content}
    </button>
  ) : (
    <Link
      className={standalone ? "button secondary" : undefined}
      to={`/admin/attendance/${encodeURIComponent(code)}/scan`}
    >
      {content}
    </Link>
  );
}
