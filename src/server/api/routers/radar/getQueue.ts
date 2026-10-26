import { radarProcedure } from "~/server/api/trpc";
import { buildBrief } from "~/server/radar/brief";
import { competitorSlugsInCategory } from "~/server/radar/categories";
import type { TriageBand } from "~/server/radar/types";
import { getQueueInput } from "./getQueue.schema";
import { formatPtLabel, getAsOf } from "./query-helpers";
import { loadQueue, type QueueRow } from "./queue-loader";

const NO_COUNTS: Record<TriageBand, number> = { act: 0, look: 0, watch: 0 };

// The ranked queue for the window (docs/radar-redesign-plan.md 5.5), with the
// band counts and the brief sentence computed over the whole window before
// the competitor and band filters narrow the list.
export const getQueue = radarProcedure
  .input(getQueueInput)
  .query(async ({ input }) => {
    const asOf = await getAsOf();
    if (asOf.asOf === null) {
      return {
        asOf: null,
        asOfLabel: null,
        scanId: null,
        items: [] as QueueRow[],
        truncated: false,
        counts: NO_COUNTS,
        newThisScan: 0,
        brief: buildBrief({ window: input.window, counts: NO_COUNTS, top: [] }),
      };
    }

    const { rows, counts, newThisScan, brief } = await loadQueue({
      asOf,
      window: input.window,
      icpOnly: input.icpOnly,
      now: new Date(),
    });

    let items = rows;
    if (input.competitorSlug) {
      const slug = input.competitorSlug;
      items = items.filter((r) => r.competitorSlugs.includes(slug));
    }
    if (input.categorySlug) {
      // An unknown category matches nothing rather than everything.
      const slugs = new Set(
        (await competitorSlugsInCategory(input.categorySlug)) ?? [],
      );
      items = items.filter((r) => r.competitorSlugs.some((s) => slugs.has(s)));
    }
    if (input.band) {
      const band = input.band;
      items = items.filter((r) => r.band === band);
    }
    const truncated = items.length > input.limit;

    return {
      asOf: asOf.asOf,
      asOfLabel: formatPtLabel(asOf.asOf),
      scanId: asOf.scanId,
      items: items.slice(0, input.limit),
      truncated,
      counts,
      newThisScan,
      brief,
    };
  });
