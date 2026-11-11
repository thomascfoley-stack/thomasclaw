"use client";

import { useEffect, useRef } from "react";
import { ArrowRightLeft } from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { trpc } from "~/clients/trpc";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { isOpenHandoff } from "~/server/api/routers/trustclaw/agent/handoff/handoff-status";
import type { HandoffCardData } from "../../tool-results/handoff/schema";
import { HandoffStatusBadge } from "./handoff-status";
import { PROSE_CLASSES } from "./prose-classes";

const POLL_MS = 4000;

interface HandoffCardProps {
  data: HandoffCardData;
  onOpenDetails: () => void;
}

// Work this agent handed to another one: who has it, where it stands (live
// while it runs) and what came back, with a way into the other agent's
// thread.
export function HandoffCard({ data, onOpenDetails }: HandoffCardProps) {
  const utils = trpc.useUtils();
  const { data: handoff, error } = trpc.trustclaw.getHandoff.useQuery(
    { id: data.handoffId },
    {
      retry: false,
      refetchInterval: (query) =>
        query.state.error ||
        (query.state.data && !isOpenHandoff(query.state.data.status))
          ? false
          : POLL_MS,
    },
  );
  const open = trpc.trustclaw.setActiveConversation.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => void utils.trustclaw.getConversations.invalidate(),
  });

  // The result is posted into this thread as its own message when the
  // handoff closes: fetch it the moment the card sees that happen.
  const status = handoff?.status;
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!status) return;
    if (isOpenHandoff(status)) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    void utils.trustclaw.getHistory.invalidate();
    void utils.trustclaw.getConversations.invalidate();
    void utils.trustclaw.getAgentWork.invalidate();
  }, [status, utils]);

  const agent = handoff?.to.title ?? data.agent;
  return (
    <div className="border-border bg-card w-full max-w-xl overflow-hidden rounded-xl border">
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <ArrowRightLeft className="text-primary size-4 shrink-0" />
          <span className="truncate text-sm font-medium">
            Handed to {agent}
          </span>
        </div>
        <div className="text-muted-foreground flex shrink-0 items-center gap-3 text-xs">
          <button
            type="button"
            disabled={open.isPending}
            onClick={() => void open.mutateAsync({ id: data.agentId })}
            className="hover:text-foreground transition-colors"
          >
            Open chat
          </button>
          <button
            type="button"
            onClick={onOpenDetails}
            className="hover:text-foreground transition-colors"
          >
            Details
          </button>
        </div>
      </div>
      <div className="border-border space-y-2 border-t px-3 py-2.5">
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 text-sm break-words">
            {handoff?.title ?? data.title}
          </p>
          {handoff && <HandoffStatusBadge status={handoff.status} />}
        </div>
        {error ? (
          <p className="text-muted-foreground text-xs">
            This handoff is no longer on record.
          </p>
        ) : handoff?.status === "done" && handoff.resultSummary ? (
          <div className={PROSE_CLASSES}>
            <Markdown remarkPlugins={[remarkGfm]}>
              {handoff.resultSummary}
            </Markdown>
          </div>
        ) : handoff?.status === "failed" && handoff.error ? (
          <p className="text-destructive text-xs break-words">
            {handoff.error}
          </p>
        ) : handoff && isOpenHandoff(handoff.status) ? (
          <p className="text-muted-foreground text-xs">
            {agent} is working on this in its own thread. The result will be
            posted here.
          </p>
        ) : null}
      </div>
    </div>
  );
}
