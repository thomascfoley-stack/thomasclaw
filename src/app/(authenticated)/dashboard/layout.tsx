import { headers } from "next/headers";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { TooltipProvider } from "~/components/ui/tooltip";
import { FitSavedAvatars } from "./_components/agents/fit-saved-avatars";
import { DashboardNavbar } from "./_components/dashboard-navbar";
import { auth } from "~/server/auth";
import { isRadarUser } from "~/server/radar/access";
import { isSdrUser } from "~/server/sdr/access";

const SDR_IN_NAV = false;

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The Radar tab is shown only to Radar users (D12). Decided on the server so
  // the gate's env lists never reach the client; a failed lookup hides the tab
  // (the parent layout already handles a missing session).
  const session = await auth.api
    .getSession({ headers: await headers() })
    .catch(() => null);
  const canSeeRadar = isRadarUser(session?.user ?? null);
  // The SDR isn't live yet, so the top bar doesn't show it. The page is
  // still reachable at /dashboard/sdr for the accounts allowed to use it.
  const canSeeSdr = SDR_IN_NAV && isSdrUser(session?.user ?? null);

  return (
    <TooltipProvider>
      {/* h-dvh (not h-screen/100vh): iOS Safari's 100vh includes the browser
          chrome and, with the on-screen keyboard up, keeps the composer
          hidden below the fold. dvh tracks the actual visible viewport. */}
      <div className="flex h-dvh flex-col md:flex-row">
        <a
          href="#main-content"
          className="focus:bg-primary focus:text-primary-foreground sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:px-4 focus:py-2 focus:text-sm focus:font-medium"
        >
          Skip to content
        </a>
        <ErrorBoundary>
          <DashboardNavbar canSeeRadar={canSeeRadar} canSeeSdr={canSeeSdr} />
          <FitSavedAvatars />
        </ErrorBoundary>
        {/* relative: hidden (absolutely placed) inputs scroll with the page
            instead of making the whole document taller than the screen. */}
        <main
          id="main-content"
          className="relative min-h-0 min-w-0 flex-1 overflow-y-auto"
        >
          {children}
        </main>
      </div>
    </TooltipProvider>
  );
}
