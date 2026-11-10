"use client";

import Link from "next/link";
import { AlertCircle, CheckCircle2, CircleDashed } from "lucide-react";
import { Skeleton } from "~/components/ui/skeleton";
import { settingsHref, type SettingsTabId } from "./settings-tabs";

export type OverviewTone = "good" | "attention" | "neutral";

const TONE_ICON = {
  good: { icon: CheckCircle2, className: "text-chart-2" },
  attention: { icon: AlertCircle, className: "text-destructive" },
  neutral: { icon: CircleDashed, className: "text-muted-foreground" },
} as const;

export function SettingsOverviewItem({
  label,
  value,
  tone,
  tab,
  anchor,
  loading,
  onNavigate,
}: {
  label: string;
  value: string;
  tone: OverviewTone;
  tab: SettingsTabId;
  anchor: string;
  loading: boolean;
  onNavigate: (tab: SettingsTabId, anchor: string) => void;
}) {
  const { icon: Icon, className } = TONE_ICON[tone];
  return (
    <li>
      <Link
        href={settingsHref(tab, anchor)}
        scroll={false}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          onNavigate(tab, anchor);
        }}
        className="border-border bg-card hover:bg-muted/50 focus-visible:ring-ring flex min-h-11 items-center gap-2 rounded-md border px-3 py-2 transition-colors outline-none focus-visible:ring-2"
      >
        {loading ? (
          <Skeleton className="h-4 w-4 shrink-0 rounded-full" />
        ) : (
          <Icon
            className={`h-4 w-4 shrink-0 ${className}`}
            aria-hidden="true"
          />
        )}
        <span className="min-w-0 flex-1">
          <span className="text-muted-foreground block truncate text-xs">
            {label}
          </span>
          {loading ? (
            <Skeleton className="mt-1 h-4 w-20" />
          ) : (
            <span className="text-foreground block truncate text-sm font-medium">
              {value}
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}
