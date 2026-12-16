import { Suspense, useEffect, useRef, useState } from "react";
import {
  EventThemeContext,
  type RouteEventTheme,
} from "../hooks/useEventTheme";
import { themeStyle } from "../lib/eventTheme";
import { ArrowUpRight, Menu, X } from "lucide-react";
import {
  Link,
  NavLink,
  Outlet,
  useLocation,
  useMatches,
} from "react-router-dom";
import { Loading } from "./Feedback";
import { HsvLogo } from "./HsvLogo";
import {
  AdminSurface,
  AdminBrand,
  ThemeSwitch,
} from "../features/admin/AdminTheme";

export function SiteLayout() {
  const [eventTheme, setEventTheme] = useState<RouteEventTheme | null>(null);
  const location = useLocation();
  const menu = useRef<HTMLDialogElement>(null);
  const main = useRef<HTMLElement>(null);
  const previous = useRef(location.pathname);
  // A public event code may also start with "admin" or "auth".
  const matches = useMatches();
  const isAuth = matches.some(({ handle }) => handle === "admin-auth");
  const isAdmin = isAuth || matches.some(({ handle }) => handle === "admin");
  const projector = matches.some(({ handle }) => handle === "projector");
  const isInvitation =
    !isAdmin &&
    (location.pathname.split("/").filter(Boolean).length === 3 ||
      (location.pathname.split("/").filter(Boolean).length === 2 &&
        !/^\/(thiep-moi|thiep-chuc)\//.test(location.pathname)));
  useEffect(() => {
    document.title = "Sự kiện Hội Sinh viên CTUT";
    menu.current?.close();
    if (previous.current !== location.pathname) {
      if (!location.hash) window.scrollTo({ top: 0, behavior: "instant" });
      main.current?.focus({ preventScroll: true });
      previous.current = location.pathname;
    }
  }, [location.pathname, location.hash]);
  if (matches.some(({ handle }) => handle === "public-home"))
    return (
      <Suspense fallback={<Loading />}>
        <Outlet context={main} />
      </Suspense>
    );
  if (projector)
    return (
      <div className="site">
        <main ref={main} id="main" tabIndex={-1}>
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    );
  if (isAdmin) {
    return (
      <AdminSurface>
        {isAuth && (
          <>
            <a className="skip-link" href="#main">
              Đến nội dung chính
            </a>
            <header className="site-header admin-topbar">
              <div className="admin-topbar-inner">
                <AdminBrand />
                <ThemeSwitch />
              </div>
            </header>
          </>
        )}
        <main
          ref={main}
          id="main"
          tabIndex={-1}
          className={isAuth ? "admin-auth" : undefined}
        >
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </main>
      </AdminSurface>
    );
  }
  return (
    <EventThemeContext value={setEventTheme}>
      <div
        className={`site ${isInvitation ? "site-invitation" : ""}`}
        style={
          eventTheme?.locationKey === location.key
            ? themeStyle(eventTheme.theme)
            : undefined
        }
      >
        <a className="skip-link" href="#main">
          Đến nội dung chính
        </a>
        <header className="site-header">
          <Link
            className="wordmark"
            to="/"
            aria-label="Sự kiện Hội Sinh viên CTUT, trang chủ"
          >
            <HsvLogo className="brand-glyph" decorative />
            <span>
              Sự kiện<small>Hội Sinh viên CTUT</small>
            </span>
          </Link>
          <nav className="desktop-navigation" aria-label="Điều hướng chính">
            <NavLink to="/" end>
              Sự kiện
            </NavLink>
            <NavLink className="admin-link" to="/admin/">
              Quản lý sự kiện <ArrowUpRight size={16} aria-hidden="true" />
            </NavLink>
          </nav>
          <button
            className="mobile-menu secondary icon-button"
            aria-label="Mở menu điều hướng"
            aria-haspopup="dialog"
            onClick={() => menu.current?.showModal()}
          >
            <Menu size={22} />
          </button>
        </header>
        <dialog
          ref={menu}
          className="navigation-dialog"
          aria-label="Điều hướng chính"
        >
          <div className="navigation-dialog-head">
            <strong>Sự kiện Hội Sinh viên CTUT</strong>
            <button
              className="secondary icon-button"
              aria-label="Đóng menu"
              onClick={() => menu.current?.close()}
            >
              <X size={22} />
            </button>
          </div>
          <nav>
            <NavLink to="/" end onClick={() => menu.current?.close()}>
              Sự kiện
            </NavLink>
            <NavLink to="/admin/" onClick={() => menu.current?.close()}>
              Quản lý sự kiện
            </NavLink>
          </nav>
          <p>Trường Đại học Kỹ thuật – Công nghệ Cần Thơ</p>
        </dialog>
        <main ref={main} id="main" tabIndex={-1}>
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </main>
        <footer className="site-footer">
          <div className="footer-signature" aria-hidden="true">
            Hội Sinh viên<span>CTUT</span>
          </div>
          <div className="footer-bottom">
            <p>
              Hội Sinh viên
              <br />
              Trường Đại học Kỹ thuật – Công nghệ Cần Thơ
            </p>
            <Link to="/">Cùng nhau tạo nên dấu ấn.</Link>
          </div>
        </footer>
      </div>
    </EventThemeContext>
  );
}
