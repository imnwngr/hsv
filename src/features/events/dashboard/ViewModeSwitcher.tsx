import { Columns2, LayoutGrid, List } from "lucide-react";
import type { ViewMode } from "./contract";

const modes = [
  { value: "grid", label: "Dạng lưới", Icon: LayoutGrid },
  { value: "split", label: "Danh sách và chi tiết", Icon: Columns2 },
  { value: "list", label: "Dạng danh sách", Icon: List },
] as const;

export function ViewModeSwitcher({
  mode,
  onChange,
}: {
  mode: ViewMode;
  onChange: (mode: ViewMode) => void;
}) {
  return (
    <div
      className="dashboard-view-switcher"
      role="group"
      aria-label="Cách hiển thị sự kiện"
    >
      {modes.map(({ value, Icon, label }, index) => (
        <button
          key={value}
          type="button"
          aria-label={label}
          aria-pressed={mode === value}
          title={label}
          tabIndex={mode === value ? 0 : -1}
          onClick={() => onChange(value)}
          onKeyDown={(event) => {
            const last = modes.length - 1;
            const target = {
              ArrowRight: (index + 1) % modes.length,
              ArrowLeft: (index + last) % modes.length,
              Home: 0,
              End: last,
            }[event.key];
            if (typeof target !== "number") return;
            event.preventDefault();
            onChange(modes[target].value);
            const buttons =
              event.currentTarget.parentElement?.querySelectorAll("button");
            buttons?.[target]?.focus();
          }}
        >
          <Icon size={19} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
