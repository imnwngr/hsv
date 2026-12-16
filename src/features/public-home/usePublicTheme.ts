import { useState } from "react";
import type { PublicTheme } from "./types";

const preference = "hsv.public.theme";

function readTheme(): PublicTheme {
  try {
    const stored = localStorage.getItem(preference);
    if (stored === "scrapbook" || stored === "clay") return stored;
  } catch {
    // Some in-app browsers deny even read access to Storage.
  }
  return "calendar";
}

export function usePublicTheme() {
  const [theme, setTheme] = useState(readTheme);
  function selectTheme(next: PublicTheme) {
    setTheme(next);
    try {
      localStorage.setItem(preference, next);
    } catch {
      // Keep live switching available when persistence is denied.
    }
  }
  return { theme, selectTheme };
}
