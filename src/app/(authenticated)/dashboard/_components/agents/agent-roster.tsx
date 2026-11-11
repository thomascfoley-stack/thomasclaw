"use client";

import { Plus, Users, Zap } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import { Spinner } from "~/components/ui/spinner";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { cn } from "~/lib/utils";
import { NewGroupDialog } from "../new-group-dialog";
import { AgentAvatar } from "./agent-avatar";
import { AgentFormDialog } from "./agent-form-dialog";
import { DeletedAgentsSheet } from "./deleted-agents-sheet";
import { NeedsYouSheet } from "./needs-you-sheet";

type Conversation =
  RouterOutputs["trustclaw"]["getConversations"]["conversations"][number];

const ROW =
  "focus-visible:ring-ring/50 flex min-h-12 w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors outline-none focus-visible:ring-2";

interface AgentRosterProps {
  conversations: Conversation[];
  activeId: string | null | undefined;
  // Deleted agents still inside their restore window.
  deletedAgents: number;
  isRunning: (conversation: Conversation) => boolean;
  onOpen: (conversationId: string) => void;
  onNavigate?: () => void;
}

// The roster: who works for you, what needs you, the rooms they share, and
// one quick chat. History (every other chat) sits below it in the sidebar.
export function AgentRoster({
  conversations,
  activeId,
  deletedAgents,
  isRunning,
  onOpen,
  onNavigate,
}: AgentRosterProps) {
  const utils = trpc.useUtils();
  const agents = conversations
    .filter((c) => c.isAgent)
    .sort((a, b) => a.title.localeCompare(b.title));
  const rooms = conversations.filter((c) => c.memberIds.length > 0);
  const quick = conversations.find((c) => c.isQuick);
  const needsYou = agents.reduce((sum, agent) => sum + agent.openFlags, 0);
  const byId = new Map(conversations.map((c) => [c.id, c]));

  const openQuick = trpc.trustclaw.openQuickChat.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => {
      void utils.trustclaw.getConversations.invalidate();
      void utils.trustclaw.getInstance.invalidate();
    },
  });

  return (
    <div className="space-y-1">
      <NeedsYouSheet count={needsYou} onOpenAgent={onOpen} />

      <p className="text-muted-foreground/70 px-2.5 pt-3 pb-1 text-[11px] font-medium tracking-wide uppercase">
        Agents
      </p>
      {agents.length === 0 && (
        <p className="text-muted-foreground px-2.5 pb-1 text-xs">
          No agents yet. Create one for each job you want handled: an EA, an
          SDR, a researcher.
        </p>
      )}
      <ul className="space-y-0.5">
        {agents.map((agent) => {
          const active = agent.id === activeId;
          return (
            <li key={agent.id}>
              <button
                type="button"
                onClick={() => onOpen(agent.id)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  ROW,
                  active ? "bg-primary/15" : "hover:bg-accent/60",
                )}
              >
                <AgentAvatar
                  color={agent.agentColor}
                  look={agent.agentShape}
                  seed={agent.id}
                  mood={
                    isRunning(agent)
                      ? "working"
                      : agent.openFlags > 0
                        ? "alert"
                        : "idle"
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-1.5">
                    <span className="truncate text-sm font-medium">
                      {agent.title}
                    </span>
                    {agent.agentRole && (
                      <span className="text-muted-foreground shrink-0 truncate text-xs">
                        {agent.agentRole}
                      </span>
                    )}
                  </span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {isRunning(agent)
                      ? "Working..."
                      : agent.preview ||
                        (agent.heartbeat
                          ? "On the clock, nothing to report"
                          : "Say hello to get started")}
                  </span>
                </span>
                {isRunning(agent) ? (
                  <Spinner className="text-primary shrink-0" />
                ) : agent.openFlags > 0 ? (
                  <span
                    className="bg-primary size-2 shrink-0 rounded-full"
                    aria-label={`${agent.openFlags} waiting on you`}
                  />
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      <AgentFormDialog
        onSaved={onNavigate}
        trigger={
          <button
            type="button"
            className={cn(ROW, "text-muted-foreground hover:bg-accent/60")}
          >
            <span className="border-border flex size-[34px] shrink-0 items-center justify-center rounded-xl border border-dashed">
              <Plus className="size-4" />
            </span>
            <span className="text-sm">New agent</span>
          </button>
        }
      />
      {deletedAgents > 0 && (
        <DeletedAgentsSheet count={deletedAgents} onRestored={onNavigate} />
      )}

      {(rooms.length > 0 || agents.length >= 2) && (
        <>
          <div className="flex items-center justify-between px-2.5 pt-3 pb-1">
            <p className="text-muted-foreground/70 text-[11px] font-medium tracking-wide uppercase">
              Rooms
            </p>
            <NewGroupDialog
              agents={agents.map((c) => ({ id: c.id, title: c.title }))}
              onCreated={onNavigate}
            />
          </div>
          <ul className="space-y-0.5">
            {rooms.map((room) => {
              const active = room.id === activeId;
              const members = room.memberIds
                .map((id) => byId.get(id))
                .filter((member): member is Conversation => !!member);
              return (
                <li key={room.id}>
                  <button
                    type="button"
                    onClick={() => onOpen(room.id)}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      ROW,
                      active ? "bg-primary/15" : "hover:bg-accent/60",
                    )}
                  >
                    <span className="relative size-[34px] shrink-0">
                      {members.length === 0 ? (
                        <Users className="text-muted-foreground m-2 size-4" />
                      ) : (
                        members
                          .slice(0, 3)
                          .map((member, index) => (
                            <AgentAvatar
                              key={member.id}
                              color={member.agentColor}
                              look={member.agentShape}
                              seed={member.id}
                              size={20}
                              className={cn(
                                "absolute",
                                index === 0 && "top-0 left-0",
                                index === 1 && "top-1 right-0",
                                index === 2 && "bottom-0 left-1.5",
                              )}
                            />
                          ))
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {room.title}
                      </span>
                      <span className="text-muted-foreground block truncate text-xs">
                        {members.map((member) => member.title).join(", ") ||
                          "Group chat"}
                      </span>
                    </span>
                    {isRunning(room) && (
                      <Spinner className="text-primary shrink-0" />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <div className="border-border mt-2 border-t pt-2">
        <button
          type="button"
          disabled={openQuick.isPending}
          onClick={() => {
            if (quick) onOpen(quick.id);
            else {
              void openQuick
                .mutateAsync()
                .then(() => onNavigate?.())
                .catch(() => undefined);
            }
          }}
          aria-current={quick && quick.id === activeId ? "page" : undefined}
          className={cn(
            ROW,
            "min-h-11",
            quick && quick.id === activeId
              ? "bg-primary/15"
              : "text-muted-foreground hover:bg-accent/60",
          )}
        >
          <span className="flex size-[34px] shrink-0 items-center justify-center">
            {openQuick.isPending ? <Spinner /> : <Zap className="size-4" />}
          </span>
          <span className="text-sm">Quick chat</span>
        </button>
      </div>
    </div>
  );
}
