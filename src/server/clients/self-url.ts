import { env } from "~/env";

// Base URL for server-to-server calls back into this app (segment handoffs).
// The call has to land on THIS project: on Vercel the auto-injected
// production domain always does, while NEXT_PUBLIC_APP_URL can name another
// host (a legacy or custom domain serving other code), so it is only the
// self-host fallback.
export function selfUrl(path: string): string {
  const base = env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`
    : env.NEXT_PUBLIC_APP_URL;
  return `${base}${path}`;
}
