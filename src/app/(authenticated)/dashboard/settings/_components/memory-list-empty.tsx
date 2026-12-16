import { Brain, SearchX } from "lucide-react";
import { EmptyState } from "~/components/core/empty-state";
import { Button } from "~/components/ui/button";
import { useHydraOn } from "../../_components/use-hydra-on";

export function MemoryListEmpty({
  query,
  bucketLabel,
  onClearSearch,
  onAllBuckets,
}: {
  query: string;
  // Null for all buckets.
  bucketLabel: string | null;
  onClearSearch: () => void;
  onAllBuckets: () => void;
}) {
  const hydraOn = useHydraOn();
  const place = bucketLabel ? ` in ${bucketLabel}` : "";

  if (!query) {
    return (
      <EmptyState
        icon={Brain}
        title={bucketLabel ? `No memories${place}` : "No memories yet"}
        description="Your agent saves things as you chat, and when you ask it to remember something."
      />
    );
  }
  return (
    <EmptyState
      icon={SearchX}
      title={`Nothing found for "${query}"${place}`}
      description={
        hydraOn
          ? "Try other words."
          : "Try other words. A word you haven't finished is only found from its fourth letter on."
      }
      action={
        <Button
          variant="outline"
          size="sm"
          onClick={bucketLabel ? onAllBuckets : onClearSearch}
        >
          {bucketLabel ? "Search all buckets" : "Clear search"}
        </Button>
      }
    />
  );
}
