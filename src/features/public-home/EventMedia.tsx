import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { db } from "../../lib/supabase";
import type { ClubEvent } from "../../types/domain";

// Keep only a cached Blob, never an object URL or a signed link. The local
// illustration also covers unavailable storage and decoding errors.
function UploadedImage({ path }: { path: string }) {
  const marker = useRef<HTMLSpanElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    if (visible || !marker.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
      },
      { rootMargin: "220px" },
    );
    observer.observe(marker.current);
    return () => observer.disconnect();
  }, [visible]);
  const { data } = useQuery({
    queryKey: ["public-venue", path],
    enabled: visible,
    queryFn: async () => {
      const { data, error } = await db()
        .storage.from("bookclub-venues")
        .download(path);
      if (error) throw error;
      return data;
    },
    retry: false,
    staleTime: Infinity,
    refetchOnMount: false,
  });
  useEffect(() => {
    const element = image.current;
    if (!element || !data) return;
    const url = URL.createObjectURL(data);
    element.src = url;
    return () => URL.revokeObjectURL(url);
  }, [data]);
  return data ? (
    <img
      className="ph-venue-image"
      ref={image}
      alt=""
      decoding="async"
      hidden
      onLoad={(e) => {
        e.currentTarget.hidden = false;
      }}
      onError={(e) => {
        e.currentTarget.hidden = true;
      }}
    />
  ) : (
    <span className="ph-venue-marker" ref={marker} />
  );
}

export function EventMedia({
  event,
  fallback,
  className = "",
}: {
  event: ClubEvent;
  fallback: ReactNode;
  className?: string;
}) {
  const path = event.event_type !== "congratulation" && event.venue_image_path;
  return (
    <div className={"ph-event-media " + className} aria-hidden="true">
      {fallback}
      {path && /^[\w-]+\/[\w-]+\.(?:jpe?g|png|webp)$/i.test(path) && (
        <UploadedImage path={path} key={path} />
      )}
    </div>
  );
}
