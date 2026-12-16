"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { leavePage } from "~/lib/leave-page";
import { loginPathWithNext } from "~/lib/login-redirect";

// Client-side "no session" redirect that preserves the deep link. The server
// layout can't build /login?next=<path> itself - App Router layouts have no
// access to the request pathname without middleware - so it renders this
// instead of a bare redirect("/login").
//
// A real page load, not router.replace: the router would keep this signed-out
// layout and show it again after sign-in, which sent people back and forth
// between /login and the dashboard forever.
export function RedirectToLogin() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    const query = searchParams.toString();
    const current = query ? `${pathname}?${query}` : pathname;
    leavePage(loginPathWithNext(current));
  }, [pathname, searchParams]);

  return null;
}
