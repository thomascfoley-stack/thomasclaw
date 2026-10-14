"use client";

import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { FEED_FILTER_LABELS } from "~/server/radar/config";
import { FEED_FILTERS, type FeedFilter } from "~/server/radar/types";
import { parseFeedFilter } from "./radar-format";

// Signal feed filter: judged signals (default), unjudged, noise (audit the
// quality stage) and every other exclusion.
export function FeedFilterTabs({
  value,
  onChange,
}: {
  value: FeedFilter;
  onChange: (filter: FeedFilter) => void;
}) {
  return (
    <Tabs
      value={value}
      onValueChange={(v) => onChange(parseFeedFilter(v))}
      aria-label="Feed filter"
    >
      <TabsList className="w-full sm:w-fit">
        {FEED_FILTERS.map((f) => (
          <TabsTrigger
            key={f}
            value={f}
            className="px-2 text-xs sm:px-3 sm:text-sm"
          >
            {FEED_FILTER_LABELS[f].button}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
