"use client";

import { trpc } from "~/clients/trpc";
import { Progress } from "~/components/ui/progress";
import { formatBytes } from "~/lib/format-bytes";
import { memoryFill } from "./memory-fill";

// How much room memories and files take. Nothing where there is no limit.
export function MemoryUsage() {
  const { data: usage } = trpc.trustclaw.getMemoryUsage.useQuery(undefined, {
    // Chats save memories too.
    refetchOnMount: "always",
  });
  if (!usage) return null;
  const { share, warning } = memoryFill(usage);
  const size = `${formatBytes(usage.bytes)} of ${formatBytes(usage.limitBytes)}`;

  return (
    <div className="space-y-2">
      <div className="text-muted-foreground flex flex-wrap justify-between gap-x-4 text-sm">
        <span>{size} used</span>
        <span>
          {usage.items.toLocaleString()} of {usage.limitItems.toLocaleString()}{" "}
          memories and files
        </span>
      </div>
      <Progress
        value={share * 100}
        aria-label={`Memory used: ${size}`}
        className="h-1"
      />
      {warning && <p className="text-destructive text-sm">{warning}</p>}
    </div>
  );
}
