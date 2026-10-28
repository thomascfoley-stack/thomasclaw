"use client";

import { Cigarette } from "lucide-react";
import { trpc } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";

// Sends everyone out to the dumpster now: the night's discussion starts on
// the server and the map plays it live while it runs.
export function FreeTimeButton({
  live,
  disabled = false,
  size = "sm",
  className,
}: {
  live: boolean;
  disabled?: boolean;
  size?: "sm" | "default";
  className?: string;
}) {
  const utils = trpc.useUtils();
  const start = trpc.office.runSmokeBreakNow.useMutation();
  const handleStart = async () => {
    try {
      await start.mutateAsync();
      showSuccessToast("Free time. Everyone's heading out back.");
      await utils.office.getSmokeBreaks.invalidate();
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };
  if (live) {
    return (
      <span
        className={cn(
          "bg-primary/15 text-primary inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium",
          className,
        )}
      >
        <span className="relative flex size-2">
          <span className="bg-primary absolute inline-flex size-full animate-ping rounded-full opacity-60" />
          <span className="bg-primary relative inline-flex size-2 rounded-full" />
        </span>
        Free time · live
      </span>
    );
  }
  return (
    <Button
      size={size}
      className={cn(size === "sm" ? "h-8" : "", className)}
      onClick={() => void handleStart()}
      disabled={disabled || start.isPending}
    >
      {start.isPending ? (
        <Spinner className="size-4" />
      ) : (
        <Cigarette className="size-4" />
      )}
      Free time now
    </Button>
  );
}
