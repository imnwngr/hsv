export const roleLabels = {
  admin: "Admin",
  editor: "Editor",
  staff: "Staff",
} as const;
export type Role = keyof typeof roleLabels;
export type Permission = "edit" | "scan" | "manage";

export function isRole(value: unknown): value is Role {
  return value === "admin" || value === "editor" || value === "staff";
}

export function allowed(role: Role | null, action: Permission) {
  return (
    role === "admin" ||
    (role === "editor" && action === "edit") ||
    (role === "staff" && action === "scan")
  );
}

// Keep only known in-app destinations. Never forward a query, hash or credential.
export function adminReturnPath(path: unknown) {
  return typeof path === "string" &&
    /^\/admin(?:\/(?:new|roles|guests|edit\/[a-z0-9-]{1,80}|attendance\/[a-z0-9-]{1,80}(?:\/(?:display|scan))?))?\/?$/.test(
      path,
    )
    ? path
    : "/admin/";
}
