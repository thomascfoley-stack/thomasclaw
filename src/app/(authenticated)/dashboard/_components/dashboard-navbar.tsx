"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Building2,
  LogOut,
  Megaphone,
  Menu,
  MessageCircle,
  PanelRight,
  Puzzle,
  Radar,
  Settings,
  NotebookTabs,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import Link from "next/link";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import { ThemeToggle } from "~/components/core/theme-toggle";
import { TrustClawBrand } from "~/app/_components/trustclaw-brand";
import { trpc } from "~/clients/trpc";
import { authClient } from "~/clients/auth/react";
import { useIsMobile } from "~/lib/use-is-mobile";
import { useTerminalStore } from "./terminal-store";
import { useChatDrawerStore } from "./chat-drawer-store";
import { MemoryBucketControl } from "./memory-bucket-control";
import { PersonalityControl } from "./personality-control";

export function DashboardNavbar({
  canSeeRadar,
  canSeeAssistant = false,
  canSeeSdr = false,
}: {
  canSeeRadar: boolean;
  canSeeAssistant?: boolean;
  canSeeSdr?: boolean;
}) {
  const pathname = usePathname();
  const isChat = pathname === "/dashboard";
  const isSettings = pathname.startsWith("/dashboard/settings");
  const isToolkits = pathname.startsWith("/dashboard/toolkits");
  const isRadar = pathname.startsWith("/dashboard/radar");
  const isAssistant = pathname.startsWith("/dashboard/assistant");
  const isOffice = pathname.startsWith("/dashboard/office");
  const isSdr = pathname.startsWith("/dashboard/sdr");
  const terminalOpen = useTerminalStore((s) => s.terminalOpen);
  const setTerminalOpen = useTerminalStore((s) => s.setTerminalOpen);
  const mobileTerminalOpen = useTerminalStore((s) => s.mobileTerminalOpen);
  const setMobileTerminalOpen = useTerminalStore(
    (s) => s.setMobileTerminalOpen,
  );
  const setDrawerOpen = useChatDrawerStore((s) => s.setDrawerOpen);
  // On phones the desktop pane is display:none, so the toggle drives the
  // bottom Sheet instead (same split as chat-view's handleOpenTerminal).
  const isMobile = useIsMobile();
  // Restore the persisted desktop open/closed flag AFTER hydration (the store
  // uses skipHydration - see terminal-store.ts). The navbar is mounted on
  // every dashboard page, so this runs exactly once per load.
  useEffect(() => {
    void useTerminalStore.persist.rehydrate();
  }, []);
  // The mobile drawer only exists on the full chat page. During onboarding
  // and the Composio activation gate the hamburger would be a dead button
  // whose stale open state pops the drawer once the gates clear. Both queries
  // are already warm from the layout banners.
  const { data: status } = trpc.trustclaw.getStatus.useQuery();
  const { data: composioKey } = trpc.trustclaw.getComposioKeyStatus.useQuery();
  const drawerExists = !!status?.hasInstance && !!composioKey?.hasKey;
  const router = useRouter();
  const activityOpen = isMobile ? mobileTerminalOpen : terminalOpen;
  const handleToggleTerminal = () => {
    if (isMobile) setMobileTerminalOpen(!mobileTerminalOpen);
    else setTerminalOpen(!terminalOpen);
  };

  const handleLogout = async () => {
    await authClient.signOut();
    router.push("/login");
  };

  return (
    <header className="border-sidebar-border bg-background/70 supports-[backdrop-filter]:bg-background/60 flex h-14 shrink-0 items-center justify-between border-b px-4 backdrop-blur-xl">
      <div className="flex min-w-0 items-center gap-1">
        {isChat && drawerExists && (
          <Button
            variant="ghost"
            size="icon"
            className="h-10 w-10 shrink-0 md:hidden"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open chats and controls"
          >
            <Menu className="h-5 w-5" />
          </Button>
        )}
        {/* The nav tabs need the room on phones, so the brand is hidden
            below sm (Chat still links home). The theme toggle always stays
            visible. */}
        <div className="hidden sm:flex">
          <TrustClawBrand size="sm" logoLink="/dashboard" />
        </div>
      </div>

      <nav aria-label="Primary" className="flex items-center gap-0.5 sm:gap-1">
        {isChat && (
          <div className="hidden items-center gap-1 md:flex">
            <PersonalityControl />
            <MemoryBucketControl />
          </div>
        )}

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              asChild
              variant="ghost"
              size="icon"
              aria-label="Chat"
              className={`h-10 w-10 ${isChat ? "bg-primary/15 text-primary" : ""}`}
            >
              <Link href="/dashboard">
                <MessageCircle className="h-4 w-4" />
              </Link>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Chat</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              asChild
              variant="ghost"
              size="icon"
              aria-label="Toolkits"
              className={`h-10 w-10 ${isToolkits ? "bg-primary/15 text-primary" : ""}`}
            >
              <Link href="/dashboard/toolkits">
                <Puzzle className="h-4 w-4" />
              </Link>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Toolkits</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              asChild
              variant="ghost"
              size="icon"
              aria-label="Bot Office"
              className={`h-10 w-10 ${isOffice ? "bg-primary/15 text-primary" : ""}`}
            >
              <Link
                href="/dashboard/office"
                aria-current={isOffice ? "page" : undefined}
              >
                <Building2 className="h-4 w-4" />
              </Link>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Bot Office</TooltipContent>
        </Tooltip>

        {canSeeAssistant && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                asChild
                variant="ghost"
                size="icon"
                aria-label="Assistant"
                className={`h-10 w-10 ${isAssistant ? "bg-primary/15 text-primary" : ""}`}
              >
                <Link
                  href="/dashboard/assistant"
                  prefetch={false}
                  aria-current={isAssistant ? "page" : undefined}
                >
                  <NotebookTabs className="h-4 w-4" />
                </Link>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Assistant</TooltipContent>
          </Tooltip>
        )}

        {canSeeRadar && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                asChild
                variant="ghost"
                size="icon"
                aria-label="Radar"
                className={`h-10 w-10 ${isRadar ? "bg-primary/15 text-primary" : ""}`}
              >
                <Link href="/dashboard/radar">
                  <Radar className="h-4 w-4" />
                </Link>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Radar</TooltipContent>
          </Tooltip>
        )}

        {canSeeSdr && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                asChild
                variant="ghost"
                size="icon"
                aria-label="SDR"
                className={`h-10 w-10 ${isSdr ? "bg-primary/15 text-primary" : ""}`}
              >
                <Link href="/dashboard/sdr">
                  <Megaphone className="h-4 w-4" />
                </Link>
              </Button>
            </TooltipTrigger>
            <TooltipContent>SDR</TooltipContent>
          </Tooltip>
        )}

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              asChild
              variant="ghost"
              size="icon"
              aria-label="Settings"
              className={`h-10 w-10 ${isSettings ? "bg-primary/15 text-primary" : ""}`}
            >
              <Link href="/dashboard/settings">
                <Settings className="h-4 w-4" />
              </Link>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Settings</TooltipContent>
        </Tooltip>

        {isChat && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={
                  activityOpen ? "Hide activity panel" : "Show activity panel"
                }
                className={`h-10 w-10 ${activityOpen ? "bg-primary/15 text-primary" : ""}`}
                onClick={handleToggleTerminal}
              >
                <PanelRight className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {activityOpen ? "Hide" : "Show"} Terminal
            </TooltipContent>
          </Tooltip>
        )}

        <Tooltip>
          <TooltipTrigger asChild>
            <ThemeToggle />
          </TooltipTrigger>
          <TooltipContent>Toggle theme</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Log out"
              className="h-10 w-10"
              onClick={() => handleLogout()}
            >
              <LogOut className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Logout</TooltipContent>
        </Tooltip>
      </nav>
    </header>
  );
}
