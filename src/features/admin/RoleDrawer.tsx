import { useEffect, useRef, useState } from "react";
import {
  ChevronRight,
  PencilLine,
  ScanLine,
  ShieldCheck,
  UserRoundMinus,
  X,
} from "lucide-react";
import { roleLabels, type Role } from "./permissions";

export interface Account {
  user_id: string;
  email: string;
  role: Role;
  status: string;
}

const roles = {
  admin: {
    icon: ShieldCheck,
    description: "Quản lý tài khoản, nội dung và quét QR.",
  },
  editor: {
    icon: PencilLine,
    description: "Quản lý nội dung và kết quả, không quét QR.",
  },
  staff: {
    icon: ScanLine,
    description: "Chỉ quét QR ở sự kiện bật Staff Verified.",
  },
};

export function AccountRow({
  account,
  onOpen,
}: {
  account: Account;
  onOpen: () => void;
}) {
  const Icon = roles[account.role].icon;
  return (
    <button
      type="button"
      className="role-row role-account"
      aria-haspopup="dialog"
      onClick={(event) => {
        // Touch and mouse activation don't focus buttons in every browser.
        event.currentTarget.focus({ preventScroll: true });
        onOpen();
      }}
    >
      <strong>{account.email}</strong>
      <span className="role-badge" data-role={account.role}>
        <Icon aria-hidden="true" size={15} />
        {roleLabels[account.role]}
      </span>
      <span className="role-state" data-status={account.status}>
        {account.status === "invited"
          ? "Chờ nhận lời mời"
          : account.status === "confirmed"
            ? "Đã xác nhận"
            : "Chưa xác nhận"}
      </span>
      <ChevronRight className="role-chevron" aria-hidden="true" size={18} />
    </button>
  );
}

type Step = "choose" | "change" | "revoke";

export function RoleDrawer({
  account,
  admin,
  staffReady,
  busy,
  stale,
  onClose,
  onConfirm,
}: {
  account: Account;
  admin: boolean;
  staffReady: boolean;
  busy: boolean;
  stale: boolean;
  onClose: () => void;
  onConfirm: (role: Role | null) => Promise<string | void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [choice, setChoice] = useState(account.role);
  const [step, setStep] = useState<Step>("choose");
  const [failure, setFailure] = useState("");
  const locked =
    busy || stale || !admin || (account.role === "staff" && !staffReady);
  const cannotSave =
    locked || choice === account.role || (choice === "staff" && !staffReady);
  const revoking = step === "revoke";
  const confirming = step !== "choose";
  const blocked = revoking ? locked : cannotSave;

  useEffect(() => {
    const panel = dialog.current!;
    const opener = document.activeElement;
    panel.showModal();
    return () => {
      panel.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
      else document.getElementById("role-directory-search")?.focus();
    };
  }, []);

  // Both steps share one native modal and a single focus trap.
  useEffect(() => {
    if (step !== "choose") cancel.current?.focus();
    else
      dialog.current
        ?.querySelector<HTMLInputElement>("input:checked:enabled")
        ?.focus();
  }, [step]);

  useEffect(() => {
    if (failure)
      dialog.current?.querySelector<HTMLElement>('[role="alert"]')?.focus();
  }, [failure]);

  function dismiss() {
    if (busy) return;
    if (!confirming) return onClose();
    setFailure("");
    setStep("choose");
  }

  async function submit() {
    if (!confirming || blocked) return;
    setFailure("");
    const error = await onConfirm(revoking ? null : choice);
    if (error) setFailure(error);
  }

  return (
    <dialog
      className="role-drawer"
      aria-labelledby="role-drawer-title"
      aria-describedby="role-drawer-email"
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <header>
        <h2 id="role-drawer-title" aria-live="polite">
          {revoking
            ? `Thu hồi quyền ${roleLabels[account.role]}?`
            : confirming
              ? `Đổi vai trò thành ${roleLabels[choice]}?`
              : "Quyền tài khoản"}
        </h2>
        <button
          type="button"
          className="secondary"
          aria-label={confirming ? "Quay lại" : "Đóng"}
          disabled={busy}
          onClick={dismiss}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <div
        className="role-drawer-body"
        key={step}
        tabIndex={locked && !busy ? 0 : undefined}
      >
        <strong id="role-drawer-email">{account.email}</strong>
        {stale && !busy ? (
          <p role="alert" tabIndex={-1}>
            Quyền đã thay đổi. Đóng và mở lại tài khoản để kiểm tra.
          </p>
        ) : !admin ? (
          <p role="note">Chỉ Admin mới có thể đổi hoặc thu hồi quyền.</p>
        ) : !staffReady ? (
          <p role="note">
            Chưa xác minh được hỗ trợ Staff. Các thao tác liên quan đang tạm
            khóa.
          </p>
        ) : null}
        {confirming ? (
          <>
            <p>
              {revoking
                ? "Tài khoản sẽ mất quyền truy cập không gian quản trị. Tài khoản đăng nhập vẫn được giữ."
                : choice === "admin"
                  ? "Tài khoản sẽ được quản lý tài khoản, chỉnh sửa toàn bộ nội dung và quét QR."
                  : choice === "staff"
                    ? "Tài khoản chỉ được quét QR và xác nhận tại mọi sự kiện bật Staff Verified, không còn quyền quản trị nội dung hay tài khoản."
                    : "Tài khoản được chỉnh sửa nội dung và quản lý kết quả, không được quét tại cổng hay quản lý tài khoản."}
            </p>
            {failure && !stale && (
              <p className="role-feedback error" role="alert" tabIndex={-1}>
                {failure}
              </p>
            )}
          </>
        ) : (
          <>
            <fieldset>
              <legend>Chọn vai trò</legend>
              {(["admin", "editor", "staff"] as const).map((role) => {
                const Icon = roles[role].icon;
                return (
                  <label key={role} className="role-choice">
                    <Icon aria-hidden="true" size={20} />
                    <span>
                      <strong>
                        {roleLabels[role]}
                        {role === account.role && (
                          <small id="role-current">Hiện tại</small>
                        )}
                      </strong>
                      <span id={`role-info-${role}`}>
                        {roles[role].description}
                      </span>
                    </span>
                    <input
                      type="radio"
                      name="account-role"
                      aria-label={roleLabels[role]}
                      aria-describedby={
                        role === account.role
                          ? `role-current role-info-${role}`
                          : `role-info-${role}`
                      }
                      value={role}
                      disabled={locked || (role === "staff" && !staffReady)}
                      checked={choice === role}
                      onChange={() => setChoice(role)}
                    />
                  </label>
                );
              })}
            </fieldset>
            <div className="role-revoke">
              <button
                type="button"
                className="danger-text permission-muted"
                disabled={locked}
                onClick={() => setStep("revoke")}
              >
                <UserRoundMinus size={18} aria-hidden="true" />
                Thu hồi quyền
              </button>
            </div>
          </>
        )}
      </div>
      <footer>
        <button
          ref={cancel}
          type="button"
          className="secondary"
          disabled={busy}
          onClick={dismiss}
        >
          Hủy
        </button>
        <button
          type="button"
          className={revoking ? "danger" : undefined}
          disabled={blocked}
          onClick={confirming ? submit : () => setStep("change")}
        >
          {busy ? "Đang xử lý…" : confirming ? "Xác nhận" : "Lưu"}
        </button>
      </footer>
    </dialog>
  );
}
