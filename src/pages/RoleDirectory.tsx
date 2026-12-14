import { useState, useRef, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { db, errorMessage } from "../lib/supabase";
import { ErrorState, Loading } from "../components/Feedback";
import { Confirm } from "../components/Confirm";
import { accountMessages, accountResultMessage } from "../lib/editorAccounts";
import { useAdminRole } from "../features/admin/Auth";
import {
  allowed,
  isRole,
  roleLabels,
  type Role,
} from "../features/admin/permissions";
import { client } from "../lib/queryClient";
interface Account {
  user_id: string;
  email: string;
  role: Role;
  status: string;
}
export default function RoleDirectory() {
  const admin = allowed(useAdminRole(), "manage");
  const [search, setSearch] = useState(""),
    [filter, setFilter] = useState(""),
    [dialog, setDialog] = useState(false),
    [email, setEmail] = useState(""),
    [busy, setBusy] = useState(false),
    [target, setTarget] = useState<Account | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [selectedRole, setSelectedRole] = useState<Account["role"]>("editor");
  const [targetRole, setTargetRole] = useState<Account["role"] | null>(null);
  const [feedback, setFeedback] = useState<{
    text: string;
    success: boolean;
    recovery?: boolean;
  } | null>(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const activeRequest = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      activeRequest.current?.abort();
      activeRequest.current = null;
    },
    [],
  );
  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = modal.current;
    if (!dialog || !element) return;
    const trigger = document.activeElement as HTMLElement | null;
    element.showModal();
    return () => {
      element.close();
      if (trigger?.isConnected) trigger.focus();
    };
  }, [dialog]);
  const directory = useQuery({
    queryKey: ["roles"],
    queryFn: async ({ signal }) => {
      const r = await db()
        .rpc("role_directory")
        .abortSignal(AbortSignal.any([signal, AbortSignal.timeout(12000)]));
      if (r.error) throw r.error;
      return r.data as Account[];
    },
  });
  const recovery = useQuery({
    queryKey: ["account-add-recovery"],
    enabled: admin,
    queryFn: async ({ signal }) => {
      const r = await db()
        .rpc("account_add_recovery")
        .abortSignal(AbortSignal.any([signal, AbortSignal.timeout(12000)]));
      if (r.error) throw r.error;
      return r.data as {
        email: string;
        state: string;
        updated_at: string;
        requested_role: Account["role"];
      }[];
    },
  });
  const capabilities = useQuery({
    queryKey: ["editor-add-capabilities"],
    enabled: admin,
    retry: false,
    queryFn: async ({ signal }) => {
      const r = await db().functions.invoke("manage-editors", {
        body: { action: "capabilities", role: "editor" },
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      });
      if (
        r.error ||
        !r.data?.ok ||
        typeof r.data.invitations_enabled !== "boolean"
      )
        throw Error("Không kiểm tra được trạng thái gửi lời mời.");
      return {
        invitationsEnabled: r.data.invitations_enabled as boolean,
        // This Edge capability checks both the account and attendance RPC versions.
        staff: r.data.account_roles === true && r.data.staff === true,
      };
    },
  });
  const staffReady = capabilities.isSuccess && capabilities.data.staff;
  function openAdd(value = "", requestedRole: Account["role"] = "editor") {
    if (!admin) return;
    setRecovering(!!value);
    setEmail(value);
    setSelectedRole(requestedRole);
    setFeedback(null);
    setRequestId(crypto.randomUUID());
    setDialog(true);
  }
  async function mutate(body: {
    action: string;
    email?: string;
    user_id?: string;
    request_id?: string;
    role: Account["role"];
    expected_role?: Account["role"];
  }) {
    if (activeRequest.current || !admin) return;
    if (
      (body.role === "staff" || body.expected_role === "staff") &&
      !staffReady
    ) {
      setFeedback({ text: accountMessages.backend_not_ready, success: false });
      return;
    }
    setBusy(true);
    setFeedback(null);
    const controller = new AbortController();
    activeRequest.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 35000);
    let failureCode = "outcome_unknown";
    try {
      const r = await db().functions.invoke("manage-editors", {
        body,
        signal: controller.signal,
      });
      if (activeRequest.current !== controller) return;
      if (r.error) {
        let message = accountMessages.outcome_unknown;
        if (r.error.context instanceof Response) {
          const detail = await r.error.context.json().catch(() => null);
          failureCode = detail?.code ?? "outcome_unknown";
          message =
            accountMessages[detail?.code] ??
            "Không thể hoàn tất. Kiểm tra trạng thái tài khoản trước khi thử lại.";
        }
        throw Error(message);
      }
      if (!r.data?.ok) {
        failureCode = r.data?.code ?? "outcome_unknown";
        throw Error(
          accountMessages[r.data?.code] ??
            "Chưa xác nhận được kết quả cập nhật quyền.",
        );
      }
      if (body.action === "add")
        setFeedback({
          text: accountResultMessage(
            r.data.state,
            r.data.account_status,
            body.role,
          ),
          success: true,
        });
      else {
        toast.success(
          body.action === "set_role"
            ? `Đã đổi vai trò thành ${roleLabels[body.role]}`
            : `Đã thu hồi quyền ${roleLabels[body.role]}`,
        );
        setDialog(false);
      }
      setTarget(null);
    } catch (e) {
      if (activeRequest.current !== controller) return;
      const text = controller.signal.aborted
        ? accountMessages.outcome_unknown
        : errorMessage(e);
      if (body.action === "add")
        setFeedback({
          text,
          success: false,
          recovery:
            controller.signal.aborted ||
            [
              "processing",
              "delivery_unknown",
              "grant_failed",
              "outcome_unknown",
              "request_failed",
            ].includes(failureCode),
        });
      else toast.error(text);
    } finally {
      window.clearTimeout(timer);
      if (activeRequest.current === controller) {
        await client.invalidateQueries({ queryKey: ["admin"] });
        await Promise.allSettled([
          client.invalidateQueries({ queryKey: ["roles"] }),
          client.invalidateQueries({ queryKey: ["account-add-recovery"] }),
        ]);
        activeRequest.current = null;
        setBusy(false);
      }
    }
  }
  if (directory.isPending) return <Loading />;
  if (directory.error)
    return (
      <ErrorState
        error={
          new Error(
            "Không tải được danh sách tài khoản. Kiểm tra phiên đăng nhập rồi thử lại.",
          )
        }
        retry={() => void directory.refetch()}
      />
    );
  const rows = (directory.data ?? []).filter(
    (r) =>
      r.email?.toLowerCase().includes(search.toLowerCase()) &&
      (!filter || r.role === filter),
  );
  return (
    <section className="admin">
      <div className="section-head">
        <div>
          <p className="section-label">Tài khoản & quyền truy cập</p>
          <h1>Quản lý vai trò</h1>
        </div>
        <button
          disabled={!admin}
          className={!admin ? "permission-muted" : undefined}
          onClick={admin ? () => openAdd() : undefined}
        >
          Thêm tài khoản
        </button>
      </div>
      <div className="role-summary">
        Admin quản lý tài khoản, nội dung và quét tại cổng. Editor quản lý sự
        kiện, thiệp, khách mời và kết quả điểm danh nhưng không quét tại cổng.
        Staff chỉ quét QR sinh viên ở các sự kiện đã bật Staff Verified.
      </div>
      {admin && !capabilities.isPending && !staffReady && (
        <p className="notice" role="status">
          Chưa xác minh được hỗ trợ Staff. Cần cập nhật dịch vụ tài khoản và
          điểm danh trước khi đổi quyền này.{" "}
          <button
            type="button"
            className="secondary"
            disabled={capabilities.isFetching}
            onClick={() => void capabilities.refetch()}
          >
            Kiểm tra lại
          </button>
        </p>
      )}
      <div className="toolbar">
        <label>
          Tìm email
          <input
            type="search"
            placeholder="Nhập email tài khoản"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label>
          Vai trò
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">Tất cả</option>
            <option value="admin">Admin</option>
            <option value="editor">Editor</option>
            <option value="staff">Staff</option>
          </select>
        </label>
      </div>
      {!admin && <p className="notice">Danh sách chỉ đọc.</p>}
      <div className="role-list">
        {rows.length ? (
          rows.map((r) => (
            <div className="panel role-row" key={r.user_id}>
              <div>
                <strong>{r.email}</strong>
                <p>
                  <span
                    className={`status ${r.role === "admin" ? "published" : ""}`}
                  >
                    {roleLabels[r.role]}
                  </span>{" "}
                  ·{" "}
                  {r.status === "invited"
                    ? "Chờ nhận lời mời"
                    : r.status === "confirmed"
                      ? "Đã xác nhận"
                      : "Chưa xác nhận"}
                </p>
              </div>
              <div className="actions role-actions">
                {(["admin", "editor", "staff"] as const)
                  .filter((next) => next !== r.role)
                  .map((next) => {
                    const disabled =
                      !admin ||
                      (!staffReady && (r.role === "staff" || next === "staff"));
                    return (
                      <button
                        key={next}
                        className={
                          disabled ? "secondary permission-muted" : "secondary"
                        }
                        disabled={busy || disabled}
                        onClick={
                          disabled
                            ? undefined
                            : () => {
                                setTargetRole(next);
                                setTarget(r);
                              }
                        }
                      >
                        {next === "admin"
                          ? "Nâng thành Admin"
                          : next === "editor" && r.role === "admin"
                            ? "Hạ thành Editor"
                            : `Chuyển thành ${roleLabels[next]}`}
                      </button>
                    );
                  })}
                <button
                  className={admin ? "secondary" : "secondary permission-muted"}
                  disabled={
                    busy || !admin || (r.role === "staff" && !staffReady)
                  }
                  onClick={
                    !admin
                      ? undefined
                      : () => {
                          setTargetRole(null);
                          setTarget(r);
                        }
                  }
                >
                  Thu hồi {roleLabels[r.role]}
                </button>
              </div>
            </div>
          ))
        ) : (
          <p>Không có tài khoản phù hợp.</p>
        )}
      </div>
      {admin && (
        <section aria-label="Yêu cầu cần kiểm tra" className="role-recovery">
          {recovery.error && (
            <p role="alert">
              Không tải được trạng thái khôi phục. Chưa thể xác nhận các yêu cầu
              trước đó.{" "}
              <button
                className="secondary"
                onClick={() => void recovery.refetch()}
              >
                Tải lại trạng thái
              </button>
            </p>
          )}
          {!!recovery.data?.length && (
            <>
              <h2>Yêu cầu cần kiểm tra</h2>
              {recovery.data.map((item) => (
                <div className="panel role-row" key={item.email}>
                  <div>
                    <strong>{item.email}</strong> ·{" "}
                    {roleLabels[item.requested_role]}
                    <p>
                      {item.state === "sending" || item.state === "granting"
                        ? "Đang xử lý hoặc chưa nhận được kết quả"
                        : "Cần khôi phục"}
                    </p>
                  </div>
                  <button
                    className="secondary"
                    disabled={
                      busy ||
                      !isRole(item.requested_role) ||
                      (item.requested_role === "staff" && !staffReady)
                    }
                    onClick={() => openAdd(item.email, item.requested_role)}
                  >
                    Kiểm tra và khôi phục
                  </button>
                </div>
              ))}
            </>
          )}
        </section>
      )}
      {dialog && admin && (
        <dialog
          ref={modal}
          onCancel={(e) => {
            e.preventDefault();
            if (!busy) setDialog(false);
          }}
          aria-label="Thêm tài khoản"
        >
          <form
            className="panel role-add-form"
            onSubmit={(e) => {
              e.preventDefault();
              void mutate({
                action: "add",
                email: email.trim(),
                request_id: requestId,
                role: selectedRole,
              });
            }}
          >
            <h2>Thêm tài khoản</h2>
            <p>
              Chọn vai trò và nhập email để thêm tài khoản. Khi khôi phục yêu
              cầu, hệ thống giữ vai trò đã chọn và không tự gửi lại email.
            </p>
            <div
              role="status"
              aria-label="Trạng thái gửi lời mời"
              aria-live="polite"
            >
              {capabilities.isFetching ? (
                <p>Đang kiểm tra trạng thái gửi lời mời…</p>
              ) : capabilities.error ? (
                <p>
                  Chưa kiểm tra được khả năng gửi lời mời. Hệ thống sẽ xác nhận
                  khi bạn thêm tài khoản.{" "}
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => void capabilities.refetch()}
                  >
                    Kiểm tra lại trạng thái
                  </button>
                </p>
              ) : capabilities.data?.invitationsEnabled ? (
                <p>Email mới sẽ được mời tham gia để hoàn tất tài khoản.</p>
              ) : (
                <p className="notice">
                  Gửi lời mời qua email đang tắt. Hiện chỉ thêm được tài khoản
                  đã tồn tại.
                </p>
              )}
            </div>
            <label>
              Email
              <input
                type="email"
                required
                maxLength={254}
                autoComplete="email"
                disabled={busy || recovering || feedback?.recovery}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setFeedback(null);
                  setRequestId(crypto.randomUUID());
                }}
              />
            </label>
            <div className="role-field">
              <label htmlFor="account-role">Vai trò</label>
              <select
                id="account-role"
                value={selectedRole}
                disabled={busy || recovering || feedback?.recovery}
                onChange={(e) => {
                  setSelectedRole(e.target.value as Account["role"]);
                  setFeedback(null);
                  setRequestId(crypto.randomUUID());
                }}
              >
                <option value="editor">Editor</option>
                <option value="admin">Admin</option>
                <option value="staff" disabled={!staffReady}>
                  Staff
                </option>
              </select>
            </div>
            {selectedRole === "staff" && (
              <p className="notice">
                Staff được xác nhận tại cổng của tất cả sự kiện bật Staff
                Verified, không được chỉnh sửa hoặc xem kết quả.
              </p>
            )}
            {selectedRole === "admin" && (
              <p className="notice">
                Admin có thể quản lý tài khoản, thay đổi vai trò và chỉnh sửa
                toàn bộ nội dung.
              </p>
            )}
            <div
              role="status"
              aria-label="Kết quả thêm tài khoản"
              aria-live="polite"
            >
              {busy && <p>Đang kiểm tra tài khoản và xử lý quyền…</p>}
              {feedback && (
                <p
                  className={`role-feedback ${feedback.success ? "" : "error"}`}
                >
                  {feedback.text}
                </p>
              )}
            </div>
            <div className="actions">
              <button
                disabled={
                  busy ||
                  feedback?.success === true ||
                  (selectedRole === "staff" && !staffReady)
                }
              >
                {busy
                  ? "Đang xử lý…"
                  : feedback?.success
                    ? `Đã có quyền ${roleLabels[selectedRole]}`
                    : feedback?.recovery
                      ? "Kiểm tra và khôi phục"
                      : feedback
                        ? "Thử lại"
                        : `Thêm ${roleLabels[selectedRole]}`}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => setDialog(false)}
              >
                {feedback?.success ? "Đóng" : "Hủy"}
              </button>
            </div>
          </form>
        </dialog>
      )}
      {target && admin && (
        <Confirm
          title={
            targetRole
              ? `Đổi vai trò thành ${roleLabels[targetRole]}?`
              : `Thu hồi quyền ${roleLabels[target.role]}?`
          }
          busy={busy}
          onClose={() => setTarget(null)}
          onConfirm={() =>
            void mutate(
              targetRole
                ? {
                    action: "set_role",
                    user_id: target.user_id,
                    role: targetRole,
                    expected_role: target.role,
                  }
                : {
                    action: "revoke",
                    user_id: target.user_id,
                    role: target.role,
                  },
            )
          }
        >
          {targetRole === "admin"
            ? `Tài khoản ${target.email} sẽ được quản lý tài khoản và nội dung.`
            : targetRole === "staff"
              ? `Tài khoản ${target.email} chỉ được quét QR và xác nhận tại mọi sự kiện bật Staff Verified, không còn quyền quản trị nội dung hay tài khoản.`
              : targetRole === "editor"
                ? `Tài khoản ${target.email} được chỉnh sửa nội dung và quản lý kết quả, không được quét tại cổng hay quản lý tài khoản.`
                : `Tài khoản ${target.email} sẽ mất quyền truy cập không gian quản trị. Tài khoản đăng nhập vẫn được giữ.`}
        </Confirm>
      )}
    </section>
  );
}
