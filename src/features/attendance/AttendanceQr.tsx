import { memo } from "react";
import { encodeQr } from "./qr";

// Render locally: no external image service, token text, link or storage.
const AttendanceQr = memo(function AttendanceQr({
  token,
  label,
}: {
  token: string;
  label: string;
}) {
  const matrix = encodeQr(token);
  return (
    <svg
      viewBox="0 0 41 41"
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <rect width="41" height="41" fill="var(--qr-paper)" />
      <path
        fill="var(--qr-ink)"
        d={matrix
          .flatMap((row, y) =>
            row.flatMap((v, x) => (v ? [`M${x + 4},${y + 4}h1v1h-1z`] : [])),
          )
          .join("")}
      />
    </svg>
  );
});
export default AttendanceQr;
