import { env } from "~/env";

// Base URL for server-to-server calls back into this app (segment handoffs).
// It has to be the address that serves the app itself: these calls carry a
// bearer token, and fetch drops it when a redirect leads to another host. So
// not VERCEL_PROJECT_PRODUCTION_URL, which is the project's shortest custom
// domain even when that domain only forwards here. NEXT_PUBLIC_APP_URL
// already falls back to it when unset (~/env).
export function selfUrl(path: string): string {
  return `${env.NEXT_PUBLIC_APP_URL}${path}`;
}
