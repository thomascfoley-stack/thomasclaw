"use client";

import { HeartPulse, Settings2, Sparkles } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import {
  AGENT_COLOR_KEYS,
  type AgentColor,
} from "~/server/api/routers/trustclaw/agent/agent-identity";
import {
  DEFAULT_HEARTBEAT_SCHEDULE,
  parseHeartbeatSchedule,
} from "~/server/api/routers/trustclaw/agent/heartbeat-schedule";
import { AgentAvatar } from "./agent-avatar";
import { AgentFormDialog } from "./agent-form-dialog";
import { AgentWorkSheet } from "./agent-work-sheet";

function colorKey(value: string | null): AgentColor {
  return AGENT_COLOR_KEYS.find((key) => key === value) ?? "pink";
}

interface AgentHeaderProps {
  conversationId: string;
}

// The bar above an agent's thread: who it is, whether it is on the clock,
// its work, and its setup. A History chat gets an offer to become an agent.
export function AgentHeader({ conversationId }: AgentHeaderProps) {
  const { data } = trpc.trustclaw.getConversations.useQuery();
  const chat = data?.conversations.find((c) => c.id === conversationId);
  if (!chat || chat.isQuick || chat.memberIds.length > 0) return null;
  if (chat.kind !== "chat") return null;

  const schedule =
    parseHeartbeatSchedule(chat.heartbeatExpression) ??
    DEFAULT_HEARTBEAT_SCHEDULE;
  const form = {
    id: chat.id,
    name: chat.title,
    role: chat.agentRole ?? "",
    color: colorKey(chat.agentColor),
    look: chat.agentShape ?? "",
    instructions: chat.agentInstructions ?? "",
    heartbeat: chat.isAgent ? chat.heartbeat : true,
    heartbeatEveryHours: schedule.everyHours,
    heartbeatWorkHours: schedule.workHours,
  };

  if (!chat.isAgent) {
    return (
      <div className="border-border flex items-center justify-between gap-3 border-b px-4 py-2 md:px-6">
        <p className="text-muted-foreground min-w-0 truncate text-xs">
          This chat is in History.
        </p>
        <AgentFormDialog
          agent={form}
          trigger={
            <Button variant="ghost" size="sm" className="h-8 shrink-0 gap-1.5">
              <Sparkles className="size-3.5" />
              Make it an agent
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="border-border flex items-center gap-3 border-b px-4 py-2.5 md:px-6">
      <AgentAvatar
        color={chat.agentColor}
        look={chat.agentShape}
        seed={chat.id}
        size={40}
      />
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-2">
          {/* Next to a long role the name stays and the role is cut. */}
          <span
            className={cn(
              "truncate text-sm font-semibold",
              chat.agentRole && "max-w-[60%] shrink-0",
            )}
          >
            {chat.title}
          </span>
          {chat.agentRole && (
            <span className="text-muted-foreground truncate text-xs">
              {chat.agentRole}
            </span>
          )}
        </p>
        <p
          className={cn(
            "flex items-center gap-1 text-xs",
            chat.heartbeat ? "text-chart-2" : "text-muted-foreground",
          )}
        >
          <HeartPulse className="size-3" />
          {chat.heartbeat ? "On the clock" : "Heartbeat off"}
        </p>
      </div>
      <AgentWorkSheet
        conversationId={chat.id}
        name={chat.title}
        openFlags={chat.openFlags}
      />
      <AgentFormDialog
        agent={form}
        deletable
        trigger={
          <Button
            variant="ghost"
            size="icon"
            className="size-9 shrink-0"
            aria-label="Agent setup"
            title="Agent setup"
          >
            <Settings2 className="size-4" />
          </Button>
        }
      />
    </div>
  );
}
