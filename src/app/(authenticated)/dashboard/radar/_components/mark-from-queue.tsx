"use client";

import { useState } from "react";
import { BookmarkCheck } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { TIER_LABELS } from "~/server/radar/config";
import { radarQueueInput, type RadarParams } from "./radar-format";
import { MarkCandidateList } from "./mark-candidate-list";

// Pick accounts straight from the current queue (same window and filters).
export function MarkFromQueue({
  params,
  pending,
  onMark,
}: {
  params: RadarParams;
  pending: boolean;
  onMark: (companyIds: string[]) => Promise<boolean>;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { data, isLoading, error } = trpc.radar.getQueue.useQuery(
    radarQueueInput(params),
  );

  if (isLoading) {
    return (
      <div className="flex justify-center py-6">
        <Spinner />
      </div>
    );
  }
  if (error || !data) {
    return (
      <p className="text-destructive text-sm">
        {error?.message ?? "Couldn't load the queue."}
      </p>
    );
  }
  if (data.items.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        The queue is empty for this window and these filters.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <MarkCandidateList
        idPrefix="mark-queue"
        candidates={data.items.map((r) => ({
          companyId: r.company.id,
          name: r.company.name,
          detail: [
            r.company.tier ? TIER_LABELS[r.company.tier] : null,
            r.counts.competitors30d.join(", ") || null,
          ]
            .filter((p): p is string => p !== null)
            .join(" · "),
        }))}
        selected={selected}
        onChange={setSelected}
      />
      <Button
        className="w-full"
        disabled={pending || selected.size === 0}
        onClick={() =>
          void onMark([...selected]).then((ok) => {
            if (ok) setSelected(new Set());
          })
        }
      >
        {pending ? <Spinner /> : <BookmarkCheck />}
        {`Mark ${selected.size} account${selected.size === 1 ? "" : "s"}`}
      </Button>
    </div>
  );
}
