import { CopyPlus } from "lucide-react";
import { useEventMutations } from "./dashboard/EventMutations";
import type { DashboardEvent } from "./staffEvents";

export function DuplicateEventButton({
  event,
  disabled,
  onSuccess,
}: {
  event: DashboardEvent;
  disabled: boolean;
  onSuccess: () => void;
}) {
  const { duplicate, duplicating, duplicateError, busy } =
    useEventMutations(event);
  return (
    <div className="duplicate-event">
      <button
        type="button"
        className={disabled ? "permission-muted" : undefined}
        disabled={disabled || busy}
        aria-busy={!!duplicating}
        onClick={async () => {
          if (await duplicate(event)) onSuccess();
        }}
      >
        <CopyPlus size={17} aria-hidden="true" />
        {duplicating
          ? "Đang nhân bản…"
          : duplicateError
            ? "Thử lại nhân bản"
            : "Nhân bản"}
      </button>
      {duplicateError && (
        <p className="field-error" role="alert">
          {duplicateError}
        </p>
      )}
    </div>
  );
}
