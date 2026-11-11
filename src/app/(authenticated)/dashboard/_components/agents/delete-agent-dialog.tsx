"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { AlertDialog } from "~/components/core/confirm-dialog";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import { Label } from "~/components/ui/label";
import { RadioGroup, RadioGroupItem } from "~/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Skeleton } from "~/components/ui/skeleton";
import { formatCronExpression } from "~/lib/cron-format";
import { agentLabel } from "~/server/api/routers/trustclaw/agent/agent-identity";
import {
  AGENT_DELETE_JOB_CHOICES,
  AGENT_RESTORE_DAYS,
  type AgentDeleteJobChoice,
} from "~/server/api/routers/trustclaw/agent/agent-lifecycle";

const CHOICE_LABELS: Record<
  AgentDeleteJobChoice,
  { label: string; hint: string }
> = {
  pause: {
    label: "Pause them with the agent",
    hint: "They come back on if you restore it.",
  },
  handoff: {
    label: "Hand them to another agent",
    hint: "They keep running in that agent's thread.",
  },
  unassign: {
    label: "Keep them running unassigned",
    hint: "They run in the shared Scheduled tasks thread.",
  },
};

interface DeleteAgentDialogProps {
  agentId: string;
  name: string;
  onDeleted?: () => void;
}

// Delete with a 30-day restore. When the agent has scheduled tasks, the
// user picks what happens to them; its heartbeat always pauses.
export function DeleteAgentDialog({
  agentId,
  name,
  onDeleted,
}: DeleteAgentDialogProps) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<AgentDeleteJobChoice>("pause");
  const [heirId, setHeirId] = useState("");
  const work = trpc.trustclaw.getAgentWork.useQuery(
    { conversationId: agentId },
    { enabled: open },
  );
  const { data: conversations } = trpc.trustclaw.getConversations.useQuery();
  const heirs = (conversations?.conversations ?? []).filter(
    (c) => c.isAgent && c.id !== agentId,
  );
  const remove = trpc.trustclaw.deleteAgent.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => {
      void utils.trustclaw.getConversations.invalidate();
      void utils.trustclaw.getInstance.invalidate();
      void utils.trustclaw.getNeedsYou.invalidate();
      void utils.trustclaw.getAgentWork.invalidate();
      void utils.trustclaw.getCronJobs.invalidate();
      void utils.trustclaw.getDeletedAgents.invalidate();
    },
  });
  const tasks = work.data?.jobs ?? [];
  const jobs = tasks.length > 0 ? choice : "pause";

  return (
    <AlertDialog
      trigger={
        <Button
          type="button"
          variant="ghost"
          className="text-destructive hover:text-destructive min-h-11 sm:min-h-9"
        >
          <Trash2 className="size-4" />
          Delete agent
        </Button>
      }
      title={`Delete ${name}?`}
      description={`${name} leaves the roster and stops working; its heartbeat pauses. You can restore it from Deleted agents for ${AGENT_RESTORE_DAYS} days. After that it is gone for good, with its thread.`}
      confirmLabel="Delete agent"
      isPending={remove.isPending}
      confirmDisabled={
        work.isLoading || (jobs === "handoff" && heirId === "")
      }
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setChoice("pause");
          setHeirId("");
        }
      }}
      onConfirm={async () => {
        await remove.mutateAsync({
          id: agentId,
          jobs,
          ...(jobs === "handoff" ? { heirId } : {}),
        });
        showSuccessToast(
          `${name} deleted. Restore it from Deleted agents within ${AGENT_RESTORE_DAYS} days.`,
        );
        onDeleted?.();
      }}
    >
      {work.isLoading ? (
        <Skeleton className="h-20 w-full" />
      ) : work.error ? (
        <p className="text-destructive text-sm">
          Couldn&apos;t load its scheduled tasks. Close this and try again.
        </p>
      ) : tasks.length > 0 ? (
        <div className="min-w-0 space-y-3 text-sm">
          <div className="space-y-1">
            <p className="font-medium">
              Its scheduled tasks ({tasks.length})
            </p>
            <ul className="border-border divide-border max-h-32 divide-y overflow-y-auto rounded-lg border">
              {tasks.map((job) => (
                <li key={job.jobId} className="space-y-0.5 px-3 py-2">
                  <p className="truncate">{job.prompt}</p>
                  <p className="text-muted-foreground text-xs">
                    {formatCronExpression(job.expression)}
                  </p>
                </li>
              ))}
            </ul>
          </div>
          <RadioGroup
            value={choice}
            onValueChange={(value) => {
              const next = AGENT_DELETE_JOB_CHOICES.find((c) => c === value);
              if (next) setChoice(next);
            }}
            className="gap-2"
          >
            {AGENT_DELETE_JOB_CHOICES.map((option) => {
              const id = `delete-agent-${option}`;
              const unavailable = option === "handoff" && heirs.length === 0;
              return (
                <div key={option} className="flex items-start gap-2.5">
                  <RadioGroupItem
                    id={id}
                    value={option}
                    disabled={unavailable}
                    className="mt-0.5"
                  />
                  <Label
                    htmlFor={id}
                    className="flex min-h-6 flex-col items-start gap-0.5 font-normal"
                  >
                    <span className="font-medium">
                      {CHOICE_LABELS[option].label}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {unavailable
                        ? "You have no other agent to take them."
                        : CHOICE_LABELS[option].hint}
                    </span>
                  </Label>
                </div>
              );
            })}
          </RadioGroup>
          {choice === "handoff" && heirs.length > 0 && (
            <Select value={heirId} onValueChange={setHeirId}>
              <SelectTrigger
                aria-label="Agent that takes the tasks over"
                className="min-h-11 w-full sm:min-h-9"
              >
                <SelectValue placeholder="Pick an agent" />
              </SelectTrigger>
              <SelectContent>
                {heirs.map((heir) => (
                  <SelectItem key={heir.id} value={heir.id}>
                    {agentLabel(heir.title, heir.agentRole)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      ) : null}
    </AlertDialog>
  );
}
