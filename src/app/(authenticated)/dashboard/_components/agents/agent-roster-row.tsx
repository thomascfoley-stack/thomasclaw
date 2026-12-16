"use client";

import { Reorder, useDragControls } from "framer-motion";
import { GripVertical } from "lucide-react";
import { useRef, useState } from "react";
import type { RouterOutputs } from "~/clients/trpc";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { AgentAvatar } from "./agent-avatar";
import { ROSTER_ROW } from "./roster-row-class";

type Conversation =
  RouterOutputs["trustclaw"]["getConversations"]["conversations"][number];

interface AgentRosterRowProps {
  agent: Conversation;
  active: boolean;
  running: boolean;
  onOpen: (conversationId: string) => void;
  onMove: (conversationId: string, step: -1 | 1) => void;
  onDrop: () => void;
}

// One agent in the roster. A mouse drags the whole row; touch drags the grip,
// so the list still scrolls under a finger; Alt+Up/Down moves it by keyboard.
export function AgentRosterRow({
  agent,
  active,
  running,
  onOpen,
  onMove,
  onDrop,
}: AgentRosterRowProps) {
  const controls = useDragControls();
  const dragged = useRef(false);
  const [dragging, setDragging] = useState(false);

  return (
    <Reorder.Item
      value={agent.id}
      dragListener={false}
      dragControls={controls}
      onDragStart={() => {
        dragged.current = true;
        setDragging(true);
      }}
      onDragEnd={() => {
        setDragging(false);
        window.setTimeout(() => {
          dragged.current = false;
        }, 0);
        onDrop();
      }}
      className={cn(
        "relative flex items-center rounded-xl",
        dragging && "bg-card z-10 shadow-lg",
      )}
    >
      <button
        type="button"
        onPointerDown={(event) => {
          if (event.pointerType === "mouse" && event.button === 0) {
            controls.start(event);
          }
        }}
        onClick={() => {
          if (!dragged.current) onOpen(agent.id);
        }}
        onKeyDown={(event) => {
          if (!event.altKey) return;
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            onMove(agent.id, event.key === "ArrowUp" ? -1 : 1);
          }
        }}
        aria-current={active ? "page" : undefined}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        className={cn(
          ROSTER_ROW,
          "min-w-0 flex-1 select-none",
          dragging
            ? "cursor-grabbing"
            : active
              ? "bg-accent"
              : "hover:bg-accent/60",
        )}
      >
        <AgentAvatar
          color={agent.agentColor}
          look={agent.agentShape}
          seed={agent.id}
          mood={running ? "working" : agent.openFlags > 0 ? "alert" : "idle"}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-1.5">
            {/* Next to a long role the name stays and the role is cut. */}
            <span
              className={cn(
                "truncate text-sm font-medium",
                agent.agentRole && "max-w-[60%] shrink-0",
              )}
            >
              {agent.title}
            </span>
            {agent.agentRole && (
              <span className="text-muted-foreground min-w-0 truncate text-xs">
                {agent.agentRole}
              </span>
            )}
          </span>
          <span className="text-muted-foreground block truncate text-xs">
            {running
              ? "Working..."
              : agent.preview ||
                (agent.heartbeat
                  ? "On the clock, nothing to report"
                  : "Say hello to get started")}
          </span>
        </span>
        {running ? (
          <Spinner className="text-primary shrink-0" />
        ) : agent.openFlags > 0 ? (
          <span
            className="bg-primary size-2 shrink-0 rounded-full"
            aria-label={`${agent.openFlags} waiting on you`}
          />
        ) : null}
      </button>
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Drag to move ${agent.title}`}
        onPointerDown={(event) => controls.start(event)}
        className="text-muted-foreground hidden min-h-11 w-8 shrink-0 touch-none items-center justify-center [@media(pointer:coarse)]:flex"
      >
        <GripVertical className="size-4" />
      </button>
    </Reorder.Item>
  );
}
