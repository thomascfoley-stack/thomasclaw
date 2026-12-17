import {
  Bot,
  Brain,
  CalendarClock,
  Cpu,
  UserRound,
  type LucideIcon,
} from "lucide-react";

export const SETTINGS_TABS = [
  {
    id: "models",
    label: "Models and keys",
    short: "Models",
    description: "Which model answers, and whose key pays for it.",
    icon: Cpu,
  },
  {
    id: "agent",
    label: "Agent",
    short: "Agent",
    description: "How your agent talks, what it can do, and your timezone.",
    icon: Bot,
  },
  {
    id: "schedules",
    label: "Schedules and channels",
    short: "Schedules",
    description:
      "Tasks that run on their own, and where your agent reaches you.",
    icon: CalendarClock,
  },
  {
    id: "memory",
    label: "Memory and knowledge",
    short: "Memory",
    description:
      "What your agent remembers and the files and links it can search.",
    icon: Brain,
  },
  {
    id: "account",
    label: "Account",
    short: "Account",
    description:
      "How you sign in, the Mac app, setup, and deleting your agent.",
    icon: UserRound,
  },
] as const satisfies readonly {
  id: string;
  label: string;
  short: string;
  description: string;
  icon: LucideIcon;
}[];

export type SettingsTabId = (typeof SETTINGS_TABS)[number]["id"];

export const DEFAULT_SETTINGS_TAB: SettingsTabId = SETTINGS_TABS[0].id;

export function parseSettingsTab(value: string | null): SettingsTabId {
  return (
    SETTINGS_TABS.find((tab) => tab.id === value)?.id ?? DEFAULT_SETTINGS_TAB
  );
}

export function settingsHref(tab: SettingsTabId, anchor?: string): string {
  return `/dashboard/settings?tab=${tab}${anchor ? `#${anchor}` : ""}`;
}
