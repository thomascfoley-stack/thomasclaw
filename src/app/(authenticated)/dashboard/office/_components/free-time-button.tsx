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
  spaceId,
}: {
  live: boolean;
  disabled?: boolean;
  size?: "sm" | "default";
  className?: string;
  // A space's night instead of the viewer's own.
  spaceId?: string;
}) {
  const utils = trpc.useUtils();
  const startMine = trpc.office.runSmokeBreakNow.useMutation();
  const startSpace = trpc.office.spaces.runSmokeBreakNow.useMutation();
  const start = spaceId ? startSpace : startMine;
  const handleStart = async () => {
    try {
      if (spaceId) await startSpace.mutateAsync({ spaceId });
      else await startMine.mutateAsync();
      showSuccessToast("Free time. Everyone's heading out back.");
      await (spaceId
        ? utils.office.spaces.getSmokeBreaks.invalidate({ spaceId })
        : utils.office.getSmokeBreaks.invalidate());
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };
  if (live) {
    return (
      <span
        className={cn(
          "bg-accent text-foreground inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium",
          className,
        )}
      >
        <span className="relative flex size-2">
          <span className="bg-primary absolute inline-flex size-full rounded-full opacity-60" />
          <span className="bg-primary relative inline-flex size-2 rounded-full" />
        </span>
        Free time · live
      </span>
    );
  }
  return (
    <Button
      size={size}
      variant="outline"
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
