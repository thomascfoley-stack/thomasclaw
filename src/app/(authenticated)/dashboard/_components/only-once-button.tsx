"use client";

import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { isYearly, runsOnceText } from "~/lib/cron-format";

interface OnlyOnceButtonProps {
  jobId: string;
  expression: string;
  disabled: boolean;
}

// For a task that comes back every year, beside its schedule. Reminders for
// one date were stored that way before a task could run just once.
export function OnlyOnceButton({
  jobId,
  expression,
  disabled,
}: OnlyOnceButtonProps) {
  const utils = trpc.useUtils();
  const runOnce = trpc.trustclaw.runCronJobOnce.useMutation({
    onError: trpcToastOnError,
    onSuccess: (job) => {
      showSuccessToast(runsOnceText(job));
      void utils.trustclaw.getCronJobs.invalidate();
      void utils.trustclaw.getAgentWork.invalidate();
      void utils.trustclaw.getAutoRuns.invalidate();
    },
  });

  if (!isYearly(expression)) return null;
  return (
    <Button
      variant="link"
      size="sm"
      className="h-auto px-0"
      disabled={disabled || runOnce.isPending}
      onClick={() =>
        void runOnce.mutateAsync({ jobId }).catch(() => undefined)
      }
    >
      Only once
    </Button>
  );
}
