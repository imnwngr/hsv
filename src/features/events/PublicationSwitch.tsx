import { Switch } from "../../components/Switch";
import { useEventMutations } from "./dashboard/EventMutations";
import type { DashboardEvent } from "./staffEvents";

export function PublicationSwitch({
  event,
  disabled,
  compact = false,
}: {
  event: DashboardEvent;
  disabled: boolean;
  compact?: boolean;
}) {
  const { published, publish, publishing, publishError, busy } =
    useEventMutations(event);
  return (
    <div
      className={
        disabled
          ? "publication-control permission-muted"
          : "publication-control"
      }
      title={
        disabled
          ? "Bạn không có quyền thay đổi trạng thái công khai"
          : undefined
      }
    >
      <Switch
        checked={published}
        disabled={disabled || busy}
        compact={compact}
        label={published ? "Đã công khai" : "Chưa công khai"}
        onChange={(value) => void publish(event, value)}
      />
      {publishing !== undefined && (
        <span role="status" className={compact ? "sr-only" : undefined}>
          Đang lưu trạng thái…
        </span>
      )}
      {publishError && !compact && (
        <p role="alert" className="field-error">
          {publishError}
        </p>
      )}
    </div>
  );
}
