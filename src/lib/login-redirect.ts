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

// The answer from Google didn't fit anything this browser started: it took too
// long, or another tab started over. Better Auth can't tell where that was, so
// it comes to /login with one of these.
export function isLostSignIn(error: string | null | undefined): boolean {
  return error === "state_mismatch" || error === "please_restart_the_process";
}

// An invite to a shared space. Whoever follows one mostly has no account yet.
export function isSpaceInvitePath(next: string | null | undefined): boolean {
  return safeNextPath(next).startsWith("/dashboard/office/join/");
}

// Settings, opened to connect one of these. Whoever comes for that left the
// empty account it made, or was signed out on the way, and has a password.
export function connectingProvider(
  next: string | null | undefined,
): "google" | "vercel" | null {
  const [, provider] =
    /^\/dashboard\/settings\?.*\bconnect=(google|vercel)\b/.exec(
      safeNextPath(next),
    ) ?? [];
  return provider === "google" || provider === "vercel" ? provider : null;
}

export function loginPathWithNext(currentPath: string): string {
  if (!currentPath || currentPath === "/dashboard") return "/login";
  return `/login?next=${encodeURIComponent(currentPath)}`;
}
