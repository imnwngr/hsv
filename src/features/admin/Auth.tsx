import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Session } from "@supabase/supabase-js";
import { Link, Navigate, Outlet, useLocation } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { allowed, isRole, type Permission, type Role } from "./permissions";
import { db, supabase } from "../../lib/supabase";
import { ErrorState, Loading } from "../../components/Feedback";
const AdminShell = lazy(() =>
  import("../../components/AdminShell").then((module) => ({
    default: module.AdminShell,
  })),
);
const AuthContext = createContext<{
  session: Session | null;
  pending: boolean;
}>({ session: null, pending: true });
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [pending, setPending] = useState(true);
  const cache = useQueryClient();
  const previousUser = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!supabase) {
      setPending(false);
      return;
    }
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, next) => {
      const nextUser = next?.user.id ?? null;
      const changed =
        previousUser.current !== undefined && previousUser.current !== nextUser;
      previousUser.current = nextUser;
      setSession(next);
      setPending(false);
      // Never reset (and refetch) privileged queries under a different identity.
      if (changed) cache.clear();
    });
    // The subscription includes INITIAL_SESSION. A separate getSession() could
    // resolve after sign-out and restore a stale user in this provider.
    return () => subscription.unsubscribe();
  }, [cache]);
  useEffect(() => {
    if (!session?.expires_at) return;
    // A suspended/offline tab can miss a token refresh. Do not leave private
    // pages mounted indefinitely waiting for the next successful RPC.
    const expires = session.expires_at * 1000;
    let timer: number;
    function checkExpiry() {
      window.clearTimeout(timer);
      const remaining = expires - Date.now();
      if (remaining <= 0)
        setSession((current) => (current === session ? null : current));
      else
        timer = window.setTimeout(
          checkExpiry,
          Math.min(remaining, 2_147_483_647),
        );
    }
    checkExpiry();
    document.addEventListener("visibilitychange", checkExpiry);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", checkExpiry);
    };
  }, [session]);
  return <AuthContext value={{ session, pending }}>{children}</AuthContext>;
}
export const useAuth = () => useContext(AuthContext);
const RoleContext = createContext<Role | null>(null);
export function useAdminRole() {
  return useContext(RoleContext);
}

// Async button actions are not React Query observers. Ignore late responses
// after the route, role or identity that initiated the work is gone.
export function useAdminLifetime() {
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  return active;
}

export function PermissionGuard({ action }: { action: Permission }) {
  const role = useAdminRole();
  if (!allowed(role, action))
    return (
      <div className="state">
        <h1>Bạn không có quyền thực hiện thao tác này</h1>
        <Link to="/admin/">Về danh sách sự kiện</Link>
      </div>
    );
  return <Outlet />;
}

function AdminScope({ role }: { role: Role }) {
  const cache = useQueryClient();
  useLayoutEffect(
    () => () => {
      // Drop privileged data and detach in-flight responses at the boundary,
      // including on role change, sign-out or a failed role refresh.
      cache.removeQueries({
        predicate: (query) => query.queryKey[0] !== "admin",
      });
    },
    [cache],
  );
  return (
    <RoleContext value={role}>
      <Suspense fallback={<Loading />}>
        <AdminShell />
      </Suspense>
    </RoleContext>
  );
}

export function AdminGuard() {
  const { session, pending } = useAuth();
  const location = useLocation();
  const cache = useQueryClient();
  const check = useQuery<Role | null>({
    queryKey: ["admin", session?.user.id, location.pathname],
    enabled: !!session,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: (query) => (isRole(query.state.data) ? 15_000 : false),
    queryFn: async ({ signal, queryKey }) => {
      const { data, error, status } = await db()
        .rpc("effective_role")
        .abortSignal(AbortSignal.any([signal, AbortSignal.timeout(12_000)]));
      // A network dropout is not revocation. Keep an in-progress scanner
      // reconciliation mounted only for this same, unexpired session and URL.
      if (
        error &&
        status === 0 &&
        /\/attendance\/[^/]+\/scan\/?$/.test(location.pathname) &&
        !signal.aborted &&
        (session?.expires_at ?? 0) * 1000 > Date.now()
      ) {
        const prior = cache.getQueryData(queryKey);
        if (isRole(prior)) return prior;
      }
      if (error)
        throw new Error(
          "Chưa xác minh được quyền. Kiểm tra kết nối và phiên đăng nhập, rồi thử lại.",
        );
      return isRole(data) ? data : null;
    },
  });
  if (pending || (session && check.isPending)) return <Loading />;
  if (!session)
    return (
      <Navigate to="/admin/login" replace state={{ from: location.pathname }} />
    );
  if (check.error)
    return (
      <ErrorState error={check.error} retry={() => void check.refetch()} />
    );
  if (!check.data)
    return (
      <div className="state">
        <h1>Tài khoản chưa có quyền quản trị</h1>
        <p>Liên hệ người quản lý để được cấp quyền.</p>
        <button
          className="secondary"
          disabled={check.isFetching}
          onClick={() => void check.refetch()}
        >
          Kiểm tra lại quyền
        </button>{" "}
        <button onClick={() => void db().auth.signOut()}>Đăng xuất</button>
      </div>
    );
  return (
    <AdminScope key={`${session.user.id}:${check.data}`} role={check.data} />
  );
}
