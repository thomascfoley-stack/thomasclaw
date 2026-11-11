"use client";

import { Check, X } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import {
  AGENT_COLOR_KEYS,
  type AgentColor,
} from "~/server/api/routers/trustclaw/agent/agent-identity";
import {
  DEFAULT_HEARTBEAT_SCHEDULE,
  parseHeartbeatSchedule,
} from "~/server/api/routers/trustclaw/agent/heartbeat-schedule";
import { InstructionDiff } from "./instruction-diff";

type Proposal = RouterOutputs["trustclaw"]["getAgentReview"]["proposals"][number];
type Chat = RouterOutputs["trustclaw"]["getConversations"]["conversations"][number];

function colorKey(value: string | null): AgentColor {
  return AGENT_COLOR_KEYS.find((key) => key === value) ?? "pink";
}

function browserTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

interface InstructionProposalCardProps {
  proposal: Proposal;
  agent: Chat;
}

// One suggested edit: why, the evidence, the change as a diff, and the
// user's call. Accepting saves the edited instructions through updateAgent.
export function InstructionProposalCard({ proposal, agent }: InstructionProposalCardProps) {
  const utils = trpc.useUtils();
  const refresh = () => {
    void utils.trustclaw.getAgentReview.invalidate();
    void utils.trustclaw.getConversations.invalidate();
    void utils.trustclaw.getAgentWork.invalidate();
    void utils.trustclaw.getNeedsYou.invalidate();
  };
  const accept = trpc.trustclaw.updateAgent.useMutation({
    onError: trpcToastOnError,
    onSuccess: refresh,
  });
  const reject = trpc.trustclaw.rejectInstructionProposal.useMutation({
    onError: trpcToastOnError,
    onSuccess: refresh,
  });
  const pending = accept.isPending || reject.isPending;
  // The heartbeat is sent back as it is: accepting an edit changes only
  // the instructions.
  const schedule =
    parseHeartbeatSchedule(agent.heartbeatExpression) ??
    DEFAULT_HEARTBEAT_SCHEDULE;
  const proposed = proposal.proposed;

  return (
    <li className="space-y-2 py-3">
      <p className="text-sm font-medium break-words">{proposal.reason}</p>
      <p className="text-muted-foreground text-xs break-words">
        Evidence: {proposal.evidence}
      </p>
      {proposed === null ? (
        <p className="text-muted-foreground text-xs">
          This no longer fits the current instructions, which changed since{" "}
          {proposal.weekKey}.
        </p>
      ) : (
        <InstructionDiff lines={proposal.diff} />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {proposed !== null && (
          <Button
            size="sm"
            disabled={pending}
            onClick={async () => {
              await accept.mutateAsync({
                id: agent.id,
                name: agent.title,
                role: agent.agentRole ?? "",
                color: colorKey(agent.agentColor),
                look: agent.agentShape ?? "",
                instructions: proposed,
                heartbeat: agent.heartbeat,
                heartbeatEveryHours: schedule.everyHours,
                heartbeatWorkHours: schedule.workHours,
                timezone: browserTimezone(),
                proposalId: proposal.id,
              });
              showSuccessToast(`${agent.title}'s instructions updated`);
            }}
          >
            {accept.isPending ? <Spinner /> : <Check className="size-3.5" />}
            Accept
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          disabled={pending}
          onClick={async () => {
            await reject.mutateAsync({ id: proposal.id });
            showSuccessToast("Rejected. It won't be suggested again.");
          }}
        >
          {reject.isPending ? <Spinner /> : <X className="size-3.5" />}
          {proposed === null ? "Dismiss" : "Reject"}
        </Button>
      </div>
    </li>
  );
}
