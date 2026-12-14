import { fromLocalInput, toLocalInput } from "../lib/domain";
import { isCompleteTime, SegmentedTime } from "./SegmentedTime";

export function DateTime24({
  value,
  onChange,
  label,
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  error?: string;
}) {
  // Drafts intentionally have no timezone: never interpret a partial entry
  // in the browser's time zone or let Date.parse roll 24:00 into tomorrow.
  const zoned =
    /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) && Number.isFinite(Date.parse(value));
  const local = zoned ? toLocalInput(value, "seconds") : value;
  const [date = "", time = "00:00:00"] = local.split("T");
  const update = (day: string, clock: string) => {
    const draft = `${day}T${clock}`;
    onChange(
      /^\d{4}-\d{2}-\d{2}$/.test(day) && isCompleteTime(clock)
        ? fromLocalInput(draft)
        : draft,
    );
  };
  return (
    <fieldset className="datetime24">
      <legend>{label}</legend>
      <label>
        Ngày
        <input
          type="date"
          aria-label={`Ngày ${label}`}
          value={date}
          onChange={(e) => update(e.target.value, time)}
        />
      </label>
      <div>
        <p className="field-label">Giờ : phút : giây</p>
        <SegmentedTime
          value={time}
          label={label}
          onChange={(next) => update(date, next)}
        />
      </div>
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
    </fieldset>
  );
}
