"use client";

import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import dayjs from "~/lib/dayjs";
import { trpc } from "~/clients/trpc";
import type { RouterOutputs } from "~/clients/trpc";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { HandoffStatusBadge } from "../chat/assistant-message/handoff-status";

type AgentHandoff =
  RouterOutputs["trustclaw"]["getAgentWork"]["handoffs"][number];

interface AgentHandoffRowProps {
  handoff: AgentHandoff;
}

// One handoff in an agent's Work panel: work it gave another agent, or work
// it took from one, with a way into the other agent's thread.
export function AgentHandoffRow({ handoff }: AgentHandoffRowProps) {
  const utils = trpc.useUtils();
  const open = trpc.trustclaw.setActiveConversation.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => void utils.trustclaw.getConversations.invalidate(),
  });
  const given = handoff.direction === "given";
  const other = given ? handoff.to : handoff.from;
  const outcome =
    handoff.status === "done" ? handoff.resultSummary : handoff.error;

  return (
    <li className="space-y-1.5 py-2.5">
      <div className="flex items-start justify-between gap-3">
        <p className="flex min-w-0 items-start gap-1.5 text-sm font-medium">
          {given ? (
            <ArrowUpRight className="text-muted-foreground mt-0.5 size-3.5 shrink-0" />
          ) : (
            <ArrowDownLeft className="text-muted-foreground mt-0.5 size-3.5 shrink-0" />
          )}
          <span className="break-words">{handoff.title}</span>
        </p>
        <HandoffStatusBadge status={handoff.status} />
      </div>
      {outcome && (
        <p
          className={
            handoff.status === "failed"
              ? "text-destructive line-clamp-4 text-sm break-words"
              : "text-muted-foreground line-clamp-4 text-sm break-words whitespace-pre-wrap"
          }
        >
          {outcome}
        </p>
      )}
      <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
        <span>
          {given ? "Handed to" : "Taken from"}{" "}
          <button
            type="button"
            disabled={open.isPending}
            onClick={() => void open.mutateAsync({ id: other.id })}
            className="text-foreground hover:underline"
          >
            {other.title}
          </button>
        </span>
        <span>{dayjs(handoff.createdAt).fromNow()}</span>
      </p>
    </li>
  );
}
