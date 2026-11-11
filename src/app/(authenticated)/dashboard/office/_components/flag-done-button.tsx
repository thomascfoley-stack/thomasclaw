"use client";

import { Check } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { showTrpcErrorToast } from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";

// Marks something an agent flagged as dealt with. The flag leaves the
// agent's desk, the inbox here and the roster's Needs you list.
export function FlagDoneButton({
  flagId,
  compact = false,
}: {
  flagId: string;
  // A small button for an inbox row.
  compact?: boolean;
}) {
  const utils = trpc.useUtils();
  const resolve = trpc.trustclaw.resolveAgentFlag.useMutation();
  const handleDone = async () => {
    try {
      await resolve.mutateAsync({ id: flagId });
      await Promise.all([
        utils.office.getOffice.invalidate(),
        utils.trustclaw.getNeedsYou.invalidate(),
        utils.trustclaw.getConversations.invalidate(),
        utils.trustclaw.getAgentWork.invalidate(),
      ]);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };
  return (
    <Button
      size="sm"
      variant="outline"
      className={cn(compact ? "h-7 px-2 text-xs" : "h-10 md:h-8")}
      onClick={() => void handleDone()}
      disabled={resolve.isPending}
    >
      {resolve.isPending ? (
        <Spinner className="size-4" />
      ) : (
        <Check className="size-4" />
      )}
      Done
    </Button>
  );
}
