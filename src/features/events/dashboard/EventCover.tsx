import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { db } from "../../../lib/supabase";
import { normalizeTheme } from "../../../lib/eventTheme";
import type { DashboardEvent } from "../staffEvents";

// Storage is authenticated. Cache the blob (not the URL) across layouts;
// revoke each view's URL as soon as that image leaves the page.
function CoverImage({ file }: { file: Blob }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const image = ref.current;
    if (!image) return;
    const url = URL.createObjectURL(file);
    image.hidden = true;
    image.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <img
      ref={ref}
      decoding="async"
      alt=""
      hidden
      onLoad={(e) => {
        e.currentTarget.hidden = false;
      }}
      onError={(e) => {
        e.currentTarget.hidden = true;
      }}
    />
  );
}

function VenueCover({ path }: { path: string }) {
  const marker = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    if (!marker.current || visible) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          setVisible(true);
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(marker.current);
    return () => observer.disconnect();
  }, [visible]);
  const { data } = useQuery({
    queryKey: ["dashboard-cover", path],
    enabled: visible,
    queryFn: async () => {
      const { data, error } = await db()
        .storage.from("bookclub-venues")
        .download(path);
      if (error) throw error;
      return data;
    },
    retry: false,
    refetchOnMount: false,
    staleTime: Infinity,
  });
  return data ? <CoverImage file={data} /> : <span ref={marker} />;
}

export function EventCover({
  event,
  className = "",
}: {
  event: DashboardEvent;
  className?: string;
}) {
  const invitation =
    !("staff_state" in event) && event.event_type !== "congratulation";
  const path = invitation ? event.venue_image_path : null;
  const ink =
    "theme" in event && event.theme
      ? normalizeTheme(event.theme).primary
      : "var(--brand)";
  // A stable, local river landscape also sits behind loading or broken images.
  const seed = Array.from(event.code).reduce(
    (hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0,
    0,
  );
  return (
    <div
      className={`dashboard-cover ${className}`}
      aria-hidden="true"
      style={{ "--cover-ink": ink } as CSSProperties}
    >
      <svg
        viewBox="0 0 480 200"
        preserveAspectRatio="xMidYMid slice"
        fill="currentColor"
      >
        <g transform={seed % 2 ? "translate(480 0) scale(-1 1)" : undefined}>
          <circle
            cx={142 + (seed % 112)}
            cy="83"
            r={36 + (seed % 24)}
            fill="var(--surface)"
            opacity=".85"
          />
          <path d="M0 117Q112 50 205 106T410 78L480 66V200H0Z" opacity=".18" />
          <path d="M0 74Q110 83 199 124T418 98L480 82V200H0Z" opacity=".28" />
          <path d="M0 161Q64 180 142 150T326 151T480 107V200H0Z" opacity=".5" />
          <g
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="2.5"
          >
            <path d="M289 53q10 -3 16 5q4 -10 15 -10M318 32q7 -2 11 4q4 -8 12 -8" />
            <path
              d="M24 139Q89 165 147 122T251 137M321 114Q382 124 465 70"
              opacity=".6"
            />
          </g>
          <path
            d="M0 190Q53 144 148 190T376 176Q435 150 480 140V200H0Z"
            opacity=".55"
          />
        </g>
      </svg>
      {path && <VenueCover key={path} path={path} />}
    </div>
  );
}
