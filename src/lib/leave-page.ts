import { loginPathWithNext } from "~/lib/login-redirect";

// Set while this page is on its way out, so that one departure isn't replaced
// by another however many requests are refused at once.
let leaving = false;

export function isLeaving(): boolean {
  return leaving;
}

export function setLeaving(value: boolean): void {
  leaving = value;
}

// A real page load: what this tab shows belongs to somebody who is no longer
// signed in here, and the data cache, the router and the stores all keep it.
export function leavePage(path: string): void {
  leaving = true;
  // A browser may bring this very page back, as it was left, on Back.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) window.location.reload();
  });
  window.location.replace(path);
}

// To the login page, which comes back here after sign-in.
export function leaveForLogin(): void {
  if (typeof window === "undefined" || leaving) return;
  const { pathname, search } = window.location;
  if (pathname.startsWith("/login")) return;
  leavePage(loginPathWithNext(pathname + search));
}
