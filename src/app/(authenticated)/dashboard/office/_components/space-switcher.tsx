"use client";

import { useState } from "react";
import Link from "next/link";
import { Brain, Building2, Plus, Users } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { cn } from "~/lib/utils";
import { NewSpaceDialog } from "./new-space-dialog";

// Which building you're in: your own office, or one of your spaces. Each
// space is its own building with its own floor, memory and smoke break.
export function SpaceSwitcher({ current }: { current: string | null }) {
  const { data: spaces } = trpc.office.spaces.list.useQuery(undefined, {
    staleTime: 30_000,
  });
  const [newOpen, setNewOpen] = useState(false);
  const chip = (
    key: string,
    href: string,
    label: string,
    on: boolean,
    icon: React.ReactNode,
    count?: number,
  ) => (
    <Link
      key={key}
      href={href}
      aria-current={on ? "page" : undefined}
      className={cn(
        "flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors",
        on
          ? "bg-foreground text-background border-foreground"
          : "bg-card hover:bg-accent text-foreground",
      )}
    >
      {icon}
      <span className="whitespace-nowrap">{label}</span>
      {count !== undefined && (
        <span
          className={cn(
            "rounded-full px-1.5 text-[10px] tabular-nums",
            on ? "bg-background/20" : "bg-muted text-muted-foreground",
          )}
        >
          {count}
        </span>
      )}
    </Link>
  );

  return (
    <nav
      aria-label="Buildings"
      className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none]"
    >
      {chip(
        "mine",
        "/dashboard/office",
        "My office",
        current === null,
        <Building2 className="size-4" />,
      )}
      {(spaces ?? []).map((s) =>
        chip(
          s.id,
          `/dashboard/office?space=${s.id}`,
          s.name,
          current === s.id,
          s.company ? (
            <Brain className="size-4" />
          ) : (
            <Users className="size-4" />
          ),
          s.memberCount,
        ),
      )}
      <button
        type="button"
        onClick={() => setNewOpen(true)}
        className="bg-card hover:bg-accent text-muted-foreground flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-dashed px-3 text-sm"
      >
        <Plus className="size-4" />
        New space
      </button>
      <NewSpaceDialog open={newOpen} onOpenChange={setNewOpen} />
    </nav>
  );
}
