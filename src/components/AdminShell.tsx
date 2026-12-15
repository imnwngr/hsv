import { useEffect, useId, useRef, useState } from "react";
import "../styles/admin.css";
import "../styles/controls.css";
import {
  CalendarDays,
  Users,
  Shield,
  LogOut,
  Menu,
  X,
  ArrowUpRight,
  ChevronDown,
} from "lucide-react";
import { Link, Outlet, useLocation, useMatches } from "react-router-dom";
import { toast, Toaster } from "sonner";
import { useAdminRole, useAuth } from "../features/admin/Auth";
import {
  AdminBrand,
  ThemeSwitch,
  useAdminTheme,
} from "../features/admin/AdminTheme";
import { allowed, roleLabels } from "../features/admin/permissions";
import { db, errorMessage } from "../lib/supabase";

const sections = [
  { to: "/admin/", label: "Sự kiện", Icon: CalendarDays },
  { to: "/admin/guests", label: "Danh bạ", Icon: Users },
  { to: "/admin/roles", label: "Phân quyền", Icon: Shield },
];

function Navigation({ onChoose }: { onChoose?: () => void }) {
  const canEdit = allowed(useAdminRole(), "edit");
  const { pathname } = useLocation();
  const current = pathname.toLowerCase().replace(/\/$/, "");
  const active = sections.find(({ to }) => to === current) ?? sections[0];
  return (
    <nav className="admin-navigation" aria-label="Quản trị">
      {sections.map((section) => {
        const { to, label, Icon } = section;
        const content = (
          <>
            <Icon size={18} aria-hidden="true" />
            {label}
          </>
        );
        return canEdit || section === sections[0] ? (
          <Link
            key={to}
            to={to}
            onClick={onChoose}
            aria-current={active === section ? "page" : undefined}
          >
            {content}
          </Link>
        ) : (
          <button
            type="button"
            key={to}
            disabled
            className="permission-muted"
            title="Bạn không có quyền thực hiện thao tác này"
          >
            {content}
          </button>
        );
      })}
    </nav>
  );
}

function AccountMenu() {
  const role = useAdminRole();
  const { session } = useAuth();
  const user = session?.user;
  const meta = user?.user_metadata;
  const name =
    [meta?.display_name, meta?.full_name, meta?.name]
      .find(
        (value): value is string => typeof value === "string" && !!value.trim(),
      )
      ?.trim() ||
    user?.email?.split("@")[0] ||
    "Tài khoản";
  const initials = name
    .split(/\s+/u)
    .slice(-2)
    .map((word) => Array.from(word)[0])
    .join("")
    .toLocaleUpperCase("vi");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (
        event.target instanceof Node &&
        !container.current?.contains(event.target)
      )
        setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      // The scanner also listens for Escape at document level.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);

  async function signOut() {
    if (busy) return;
    setBusy(true);
    try {
      const { error } = await db().auth.signOut();
      if (error) throw error;
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-account" ref={container}>
      <button
        type="button"
        className="admin-account-trigger"
        ref={trigger}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span className="sr-only">Tài khoản </span>
        <span className="admin-avatar" aria-hidden="true">
          {initials}
        </span>
        <span className="admin-identity">
          <strong>{name}</strong>
          {role && <small>{roleLabels[role]}</small>}
        </span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <div id={id} className="admin-account-panel" hidden={!open}>
        <div className="admin-account-summary">
          <strong>{name}</strong>
          {role && <small>{roleLabels[role]}</small>}
        </div>
        <Link to="/" onClick={() => setOpen(false)}>
          <ArrowUpRight size={18} aria-hidden="true" />
          Xem trang công khai
        </Link>
        <button type="button" onClick={signOut} disabled={busy}>
          <LogOut size={18} aria-hidden="true" />
          {busy ? "Đang đăng xuất…" : "Đăng xuất"}
        </button>
      </div>
    </div>
  );
}

export function AdminShell() {
  const projector = useMatches().some(({ handle }) => handle === "projector");
  return projector ? <Outlet /> : <AdminChrome />;
}

function AdminChrome() {
  const { theme } = useAdminTheme();
  const drawer = useRef<HTMLDialogElement>(null);
  const { pathname } = useLocation();

  return (
    <>
      <Toaster
        theme={theme}
        richColors
        position="top-right"
        closeButton
        toastOptions={{ closeButtonAriaLabel: "Đóng thông báo" }}
      />
      <a className="skip-link" href="#admin-content">
        Đến nội dung chính
      </a>
      <header className="site-header admin-topbar">
        <div className="admin-topbar-inner">
          <AdminBrand />
          <Navigation />
          <div className="admin-header-controls">
            <ThemeSwitch />
            <AccountMenu key={pathname} />
            <button
              className="admin-drawer-trigger"
              type="button"
              aria-label="Điều hướng"
              aria-haspopup="dialog"
              onClick={() => drawer.current?.showModal()}
            >
              <Menu size={22} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>
      <div className="admin-workspace" id="admin-content" tabIndex={-1}>
        <Outlet />
      </div>
      <dialog
        className="admin-drawer"
        ref={drawer}
        aria-label="Điều hướng quản trị"
      >
        <div className="navigation-dialog-head">
          <AdminBrand />
          <button
            type="button"
            className="secondary icon-button"
            aria-label="Đóng điều hướng"
            onClick={() => drawer.current?.close()}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <Navigation onChoose={() => drawer.current?.close()} />
      </dialog>
    </>
  );
}
