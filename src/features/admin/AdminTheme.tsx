import { createContext, useContext, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Moon, Sun } from "lucide-react";
import { HsvLogo } from "../../components/HsvLogo";
import { useAuth } from "./Auth";
import "../../styles/admin-theme.css";

type Theme = "light" | "dark";
const storageKey = "hsv.admin.theme";
const ThemeContext = createContext<{
  theme: Theme;
  toggle: () => void;
} | null>(null);

function initialTheme(key: string): { key: string; theme: Theme } {
  try {
    return {
      key,
      theme: localStorage.getItem(key) === "dark" ? "dark" : "light",
    };
  } catch {
    return { key, theme: "light" };
  }
}

export function AdminSurface({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const key = session ? storageKey + ":" + session.user.id : storageKey;
  // Resolve before painting, including account changes. Don't key/remount forms.
  const [choice, setChoice] = useState(() => initialTheme(key));
  if (choice.key !== key) setChoice(initialTheme(key));
  function toggle() {
    const theme = choice.theme === "light" ? "dark" : "light";
    setChoice({ key, theme });
    try {
      localStorage.setItem(key, theme);
      // On login and while auth initializes only reuse the last color, never
      // account details. A new signed-in account has its own light default.
      if (key !== storageKey) localStorage.setItem(storageKey, theme);
    } catch {
      // The session remains usable with storage denied or full.
    }
  }
  return (
    <ThemeContext value={{ theme: choice.theme, toggle }}>
      <div className="site site-admin" data-admin-theme={choice.theme}>
        {children}
      </div>
    </ThemeContext>
  );
}

export function useAdminTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("Missing admin theme scope");
  return context;
}

export function AdminBrand() {
  return (
    <Link to="/" className="admin-brand" aria-label="HSV CTUT, trang chủ">
      <HsvLogo decorative />
      <span>HSV CTUT</span>
    </Link>
  );
}

export function ThemeSwitch() {
  const { theme, toggle } = useAdminTheme();
  const dark = theme === "dark";
  const Icon = dark ? Sun : Moon;
  return (
    <button
      type="button"
      className="admin-theme-switch"
      role="switch"
      aria-label="Chế độ tối"
      aria-checked={dark}
      title={dark ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối"}
      onClick={toggle}
    >
      <Icon size={20} aria-hidden="true" />
    </button>
  );
}
