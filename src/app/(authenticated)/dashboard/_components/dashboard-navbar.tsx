"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import {
  Building2,
  FlaskConical,
  LogOut,
  Megaphone,
  Network,
  Menu,
  MessageCircle,
  PanelRight,
  Puzzle,
  Radar,
  Settings,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import Link from "next/link";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import { ThemeToggle } from "~/components/core/theme-toggle";
import { OpenClawLogo } from "~/app/_components/openclaw-logo";
import { cn } from "~/lib/utils";
import { trpc } from "~/clients/trpc";
import { authClient } from "~/clients/auth/react";
import { useIsMobile } from "~/lib/use-is-mobile";
import { useTerminalStore } from "./terminal-store";
import { useChatDrawerStore } from "./chat-drawer-store";
import { AddKnowledgeDialog } from "./add-knowledge-dialog";
import { NotificationsButton } from "./notifications-button";
import { useThreadStore } from "./chat/threads/thread-store";

export function DashboardNavbar({
  canSeeRadar,
  canSeeSdr = false,
}: {
  canSeeRadar: boolean;
  canSeeSdr?: boolean;
}) {
  const pathname = usePathname();
  const isChat = pathname === "/dashboard";
  const isSettings = pathname.startsWith("/dashboard/settings");
  const isToolkits = pathname.startsWith("/dashboard/toolkits");
  const isRadar = pathname.startsWith("/dashboard/radar");
  const isOffice = pathname.startsWith("/dashboard/office");
  const isSdr = pathname.startsWith("/dashboard/sdr");
  const isGraph = pathname.startsWith("/dashboard/graph");
  const isLab = pathname.startsWith("/dashboard/lab");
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
  // The chat's side panel shows one thing at a time. When a thread or an
  // agent's Work panel holds it, the toggle brings the activity pane back.
  const agentPanelFor = useTerminalStore((s) => s.agentPanelFor);
  const setAgentPanelFor = useTerminalStore((s) => s.setAgentPanelFor);
  const threadOpen = useThreadStore((s) => s.open);
  const closeThread = useThreadStore((s) => s.closeThread);
  const covered = !!agentPanelFor || !!threadOpen;
  const activityOpen = isMobile ? mobileTerminalOpen : terminalOpen && !covered;
  const handleToggleTerminal = () => {
    if (isMobile) setMobileTerminalOpen(!mobileTerminalOpen);
    else if (covered) {
      setAgentPanelFor(null);
      closeThread();
      setTerminalOpen(true);
    } else setTerminalOpen(!terminalOpen);
  };

  const handleLogout = async () => {
    await authClient.signOut();
    // A full page load drops everything this person had open, so that the next
    // one to sign in on this tab never sees it.
    window.location.assign("/login");
  };

  const navItems = [
    { href: "/dashboard", label: "Chat", icon: MessageCircle, active: isChat },
    {
      href: "/dashboard/toolkits",
      label: "Toolkits",
      icon: Puzzle,
      active: isToolkits,
    },
    {
      href: "/dashboard/office",
      label: "Office",
      icon: Building2,
      active: isOffice,
    },
    {
      href: "/dashboard/graph",
      label: "Context graph",
      icon: Network,
      active: isGraph,
    },
    {
      href: "/dashboard/lab",
      label: "Lab",
      icon: FlaskConical,
      active: isLab,
    },
    ...(canSeeRadar
      ? [
          {
            href: "/dashboard/radar",
            label: "Radar",
            icon: Radar,
            active: isRadar,
          },
        ]
      : []),
    ...(canSeeSdr
      ? [
          {
            href: "/dashboard/sdr",
            label: "SDR",
            icon: Megaphone,
            active: isSdr,
          },
        ]
      : []),
    {
      href: "/dashboard/settings",
      label: "Settings",
      icon: Settings,
      active: isSettings,
    },
  ];

  // A rail down the left edge on desktop, a bar across the top on phones.
  const tipSide = isMobile ? "bottom" : "right";
  // On a phone nine controls share one row: keep each 44px tall for touch
  // but 36px wide, so the bar fits a 360px screen with the drawer button.
  const touch =
    "[@media(pointer:coarse)]:h-11! [@media(pointer:coarse)]:w-9! md:[@media(pointer:coarse)]:w-11!";
  const item = `text-muted-foreground size-9 shrink-0 ${touch}`;
  const on = "bg-accent text-foreground";

  return (
    <header className="border-sidebar-border bg-sidebar flex h-12 shrink-0 items-center justify-between gap-1 border-b px-2 md:h-full md:w-[52px] md:flex-col md:justify-start md:gap-2 md:border-r md:border-b-0 md:px-0 md:py-3">
      {isChat && drawerExists && (
        <Button
          variant="ghost"
          size="icon"
          className={`size-9 shrink-0 md:hidden ${touch}`}
          onClick={() => setDrawerOpen(true)}
          aria-label="Open chats and controls"
        >
          <Menu className="size-5" />
        </Button>
      )}
      <Link
        href="/dashboard"
        aria-label="Claw home"
        className="duration-fast ease-out-quad hidden shrink-0 transition-opacity hover:opacity-80 md:block"
      >
        <OpenClawLogo size={26} />
      </Link>

      <nav
        aria-label="Primary"
        className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] md:mt-1 md:flex-1 md:flex-col md:gap-1 md:overflow-visible"
      >
        <AddKnowledgeDialog
          tooltipSide={tipSide}
          className={`text-foreground size-9 shrink-0 md:mb-1 ${touch}`}
        />
        {navItems.map(({ href, label, icon: Icon, active }) => (
          <Tooltip key={href}>
            <TooltipTrigger asChild>
              <Button
                asChild
                variant="ghost"
                size="icon"
                aria-label={label}
                className={cn(item, active && on)}
              >
                <Link href={href} aria-current={active ? "page" : undefined}>
                  <Icon className="size-4" />
                </Link>
              </Button>
            </TooltipTrigger>
            <TooltipContent side={tipSide}>{label}</TooltipContent>
          </Tooltip>
        ))}
      </nav>

      <div className="flex items-center gap-0.5 md:flex-col md:gap-1">
        {isChat && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={
                  activityOpen ? "Hide activity panel" : "Show activity panel"
                }
                className={cn(item, activityOpen && on)}
                onClick={handleToggleTerminal}
              >
                <PanelRight className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side={tipSide}>
              {activityOpen ? "Hide" : "Show"} activity
            </TooltipContent>
          </Tooltip>
        )}

        <NotificationsButton side={tipSide} className={item} />

        <Tooltip>
          <TooltipTrigger asChild>
            <ThemeToggle className={item} />
          </TooltipTrigger>
          <TooltipContent side={tipSide}>Toggle theme</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Log out"
              className={item}
              onClick={() => handleLogout()}
            >
              <LogOut className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side={tipSide}>Logout</TooltipContent>
        </Tooltip>
      </div>
    </header>
  );
}
