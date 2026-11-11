"use client";

import { Reorder } from "framer-motion";
import { Plus, Users, Zap } from "lucide-react";
import { useRef, useState } from "react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import { Spinner } from "~/components/ui/spinner";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { cn } from "~/lib/utils";
import { NewGroupDialog } from "../new-group-dialog";
import { AgentAvatar } from "./agent-avatar";
import { AgentFormDialog } from "./agent-form-dialog";
import { applyOrder, moveAgent, sortAgents } from "./agent-order";
import { AgentRosterRow } from "./agent-roster-row";
import { DeletedAgentsSheet } from "./deleted-agents-sheet";
import { NeedsYouSheet } from "./needs-you-sheet";
import { ROSTER_ROW as ROW } from "./roster-row-class";
import { TeamSheet } from "./team-sheet";

type Conversation =
  RouterOutputs["trustclaw"]["getConversations"]["conversations"][number];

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
  // The order being dragged or saved; null follows the server's order.
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const dropped = useRef<string[] | null>(null);
  const orderVersion = useRef(0);
  const sorted = sortAgents(conversations.filter((c) => c.isAgent));
  const agents = dragOrder ? applyOrder(sorted, dragOrder) : sorted;
  const agentIds = agents.map((agent) => agent.id);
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

  const reorder = trpc.trustclaw.reorderAgents.useMutation({
    onError: trpcToastOnError,
  });

  const saveOrder = (ids: string[]) => {
    const version = ++orderVersion.current;
    setDragOrder(ids);
    void reorder
      .mutateAsync({ ids })
      .then(({ order }) => {
        utils.trustclaw.getConversations.setData(undefined, (prev) =>
          prev
            ? {
                ...prev,
                conversations: prev.conversations.map((c) => {
                  const at = order.indexOf(c.id);
                  return at < 0 ? c : { ...c, agentOrder: at };
                }),
              }
            : prev,
        );
        return utils.trustclaw.getConversations.invalidate();
      })
      .catch(() => undefined)
      .finally(() => {
        if (orderVersion.current === version) setDragOrder(null);
      });
  };

  return (
    <div className="space-y-1">
      <NeedsYouSheet count={needsYou} onOpenAgent={onOpen} />

      <div className="flex items-center justify-between px-2.5 pt-3 pb-1">
        <p className="text-muted-foreground/70 text-[11px] font-medium tracking-wide uppercase">
          Agents
        </p>
        {agents.length > 0 && <TeamSheet onOpen={onOpen} />}
      </div>
      {agents.length === 0 && (
        <p className="text-muted-foreground px-2.5 pb-1 text-xs">
          No agents yet. Create one for each job you want handled: an EA, an
          SDR, a researcher.
        </p>
      )}
      <Reorder.Group
        axis="y"
        values={agentIds}
        onReorder={(ids: string[]) => {
          orderVersion.current += 1;
          dropped.current = ids;
          setDragOrder(ids);
        }}
        className="space-y-0.5"
      >
        {agents.map((agent) => (
          <AgentRosterRow
            key={agent.id}
            agent={agent}
            active={agent.id === activeId}
            running={isRunning(agent)}
            onOpen={onOpen}
            onMove={(id, step) => {
              const next = moveAgent(agentIds, id, step);
              if (next) saveOrder(next);
            }}
            onDrop={() => {
              const ids = dropped.current;
              dropped.current = null;
              if (ids) saveOrder(ids);
            }}
          />
        ))}
      </Reorder.Group>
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
