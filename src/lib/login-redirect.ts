// Shared handling for the /login?next=<path> deep-link param.

// Only same-origin absolute paths are honored: "/x" yes, "//evil.com" and
// "https://evil.com" no (open-redirect guard). Browsers read a backslash as a
// slash and skip tabs and line breaks, so those are refused too.
export function safeNextPath(
  next: string | null | undefined,
  fallback = "/dashboard",
): string {
  if (next && /^\/(?!\/)[^\\\t\r\n]*$/.test(next)) return next;
  return fallback;
}

// An invite to a shared space. Whoever follows one mostly has no account yet.
export function isSpaceInvitePath(next: string | null | undefined): boolean {
  return safeNextPath(next).startsWith("/dashboard/office/join/");
}

export function loginPathWithNext(currentPath: string): string {
  if (!currentPath || currentPath === "/dashboard") return "/login";
  return `/login?next=${encodeURIComponent(currentPath)}`;
}
