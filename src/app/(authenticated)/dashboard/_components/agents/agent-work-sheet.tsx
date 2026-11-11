"use client";

import { Briefcase } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "~/components/ui/sheet";
import { useIsMobile } from "~/lib/use-is-mobile";
import { cn } from "~/lib/utils";
import { useTerminalStore } from "../terminal-store";
import { useThreadStore } from "../chat/threads/thread-store";
import { AgentWorkBody } from "./agent-work-body";

interface AgentWorkSheetProps {
  conversationId: string;
  name: string;
  openFlags: number;
}

// The Work button above an agent's thread. On desktop it shows the agent's
// panel beside the chat; on a phone it opens the same content in a sheet.
export function AgentWorkSheet({
  conversationId,
  name,
  openFlags,
}: AgentWorkSheetProps) {
  const isMobile = useIsMobile();
  const agentPanelFor = useTerminalStore((s) => s.agentPanelFor);
  const setAgentPanelFor = useTerminalStore((s) => s.setAgentPanelFor);
  const closeThread = useThreadStore((s) => s.closeThread);
  const openThread = useThreadStore((s) => s.open);
  const docked = agentPanelFor === conversationId && !openThread;

  const label = (
    <>
      <Briefcase className="size-3.5" />
      <span className="hidden sm:inline">Work</span>
      {openFlags > 0 && (
        <span className="bg-primary text-primary-foreground rounded-md px-1.5 text-xs tabular-nums">
          {openFlags}
        </span>
      )}
    </>
  );

  if (!isMobile) {
    return (
      <Button
        variant="outline"
        size="sm"
        aria-pressed={docked}
        className={cn("h-9 gap-1.5", docked && "bg-accent")}
        onClick={() => {
          // The side panel shows one thing: Work takes it from a thread.
          if (!docked) closeThread();
          setAgentPanelFor(docked ? null : conversationId);
        }}
      >
        {label}
      </Button>
    );
  }

  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline" size="sm" className="h-9 gap-1.5">
          {label}
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{name}&apos;s work</SheetTitle>
          <SheetDescription>
            What it is for, its heartbeat, what it needs from you, its weekly
            review, the jobs it runs, the work it shares with your other
            agents, and what it did lately.
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
          <AgentWorkBody conversationId={conversationId} name={name} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
