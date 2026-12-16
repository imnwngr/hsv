import { useId, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Check, Menu, Palette, X } from "lucide-react";
import { HsvLogo } from "../../components/HsvLogo";
import type { PublicTheme } from "./types";

import calendar from "./assets/previews/calendar.webp?no-inline";
import scrapbook from "./assets/previews/scrapbook.webp?no-inline";
import clay from "./assets/previews/clay.webp?no-inline";

const choices = [
  { id: "calendar", name: "Lịch hoạt động", preview: calendar },
  { id: "scrapbook", name: "Sổ lưu bút", preview: scrapbook },
  { id: "clay", name: "Không gian 3D", preview: clay },
] as const;

interface ThemeSelection {
  theme: PublicTheme;
  selectTheme: (theme: PublicTheme) => void;
}

function ThemeSwitcher({ theme, selectTheme }: ThemeSelection) {
  const id = useId();
  const panel = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  function show() {
    const dialog = panel.current;
    if (!dialog) return;
    dialog.showModal();
    setOpen(true);
    dialog.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  }

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const buttons = event.currentTarget.querySelectorAll("button");
    const current = Array.from(buttons).findIndex(
      (button) => button === document.activeElement,
    );
    const index = {
      ArrowDown: current + 1,
      ArrowRight: current + 1,
      ArrowUp: current - 1,
      ArrowLeft: current - 1,
      Home: 0,
      End: buttons.length - 1,
    }[event.key];
    if (index === undefined) return;
    event.preventDefault();
    buttons[(index + buttons.length) % buttons.length].focus();
  }

  return (
    <>
      <button
        type="button"
        className="ph-icon ph-switch"
        ref={trigger}
        aria-label="Chọn giao diện"
        title="Chọn giao diện"
        aria-haspopup="dialog"
        aria-controls={id}
        aria-expanded={open}
        onClick={show}
      >
        <Palette aria-hidden="true" />
      </button>
      <dialog
        id={id}
        aria-label="Chọn giao diện"
        ref={panel}
        className="ph-picker"
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
        onClose={() => {
          setOpen(false);
          trigger.current?.focus({ preventScroll: true });
        }}
      >
        <div className="ph-picker-panel">
          <div className="ph-picker-title">
            <h2>Chọn giao diện</h2>
            <button
              type="button"
              className="ph-icon"
              aria-label="Đóng bảng chọn giao diện"
              onClick={() => panel.current?.close()}
            >
              <X aria-hidden="true" />
            </button>
          </div>
          <div className="ph-options" onKeyDown={move}>
            {choices.map(({ id, name, preview }) => (
              <button
                key={id}
                type="button"
                aria-pressed={theme === id}
                onClick={() => {
                  panel.current?.close();
                  selectTheme(id);
                }}
              >
                <span className="ph-preview">
                  {open && (
                    <img width="264" height="176" src={preview} alt="" />
                  )}
                </span>
                <span>{name}</span>
                {theme === id && <Check size={20} aria-hidden="true" />}
              </button>
            ))}
          </div>
        </div>
      </dialog>
    </>
  );
}

export function PublicHeader(props: ThemeSelection) {
  const menu = useRef<HTMLDialogElement>(null);
  const close = () => menu.current?.close();
  return (
    <header className="ph-header" id="home-top">
      <div className="ph-header-inner">
        <Link
          className="wordmark"
          to="/"
          aria-label="Sự kiện Hội Sinh viên CTUT, trang chủ"
        >
          <HsvLogo className="brand-glyph" decorative />
          <span>Hội Sinh viên CTUT</span>
        </Link>
        <nav className="ph-nav" aria-label="Điều hướng chính">
          <a href="#events-title" aria-current="page">
            Sự kiện
          </a>
        </nav>
        <ThemeSwitcher {...props} />
        <Link className="ph-manage" to="/admin/">
          Quản lý sự kiện <ArrowUpRight size={20} aria-hidden="true" />
        </Link>
        <button
          type="button"
          className="ph-icon ph-menu"
          aria-label="Mở menu điều hướng"
          aria-haspopup="dialog"
          onClick={() => menu.current?.showModal()}
        >
          <Menu aria-hidden="true" />
        </button>
        <dialog
          ref={menu}
          className="ph-mobile-panel"
          aria-label="Điều hướng chính"
          onClick={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <div className="ph-picker-panel">
            <div className="ph-picker-title">
              <h2>Hội Sinh viên CTUT</h2>
              <button
                type="button"
                className="ph-icon"
                aria-label="Đóng menu"
                onClick={close}
              >
                <X aria-hidden="true" />
              </button>
            </div>
            <nav>
              <a href="#events-title" onClick={close}>
                Sự kiện
              </a>
              <Link to="/admin/" onClick={close}>
                Quản lý sự kiện <ArrowUpRight aria-hidden="true" />
              </Link>
            </nav>
          </div>
        </dialog>
      </div>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="ph-footer">
      <div>
        <p>
          <strong>Hội Sinh viên CTUT</strong>
          <br />
          Trường Đại học Kỹ thuật – Công nghệ Cần Thơ
        </p>
        <a href="#home-top">Về đầu trang ↑</a>
      </div>
    </footer>
  );
}
