import { zodSchema } from "ai";
import type { Tool } from "ai";
import {
  hydraQuery,
  hydraRadarCollection,
  type HydraSearchHit,
} from "~/server/clients/hydradb";
import { failureReason } from "../failure";
import {
  radarSearchSchema,
  type RadarSearchInput,
} from "./radar-search.schema";

// Hybrid search over the team's Radar collection in HydraDB: every account,
// person, rep, signal (with the post and comment text), CEO lead, action and
// scan Radar has stored (docs/competitor-radar.md 10). Read-only; a failure
// is returned to the model, never thrown.
export function createRadarSearchTool(): Tool<
  RadarSearchInput,
  { found: boolean; results: HydraSearchHit[]; error?: string }
> {
  return {
    description:
      "Search everything Competitor Deal Radar remembers: accounts and their tiers, the people whose posts competitor reps engaged with (with the post text), the reps, CEO leads, past notes, drafts and sends, and scans. Use it for history and context about an account, a person or a competitor that radar_account does not show, or to find accounts by topic.",
    inputSchema: zodSchema(radarSearchSchema),
    execute: async ({ query, entity, maxResults }) => {
      try {
        const { hits } = await hydraQuery({
          query,
          type: "knowledge",
          maxResults: maxResults ?? 8,
          collection: hydraRadarCollection(),
          ...(entity ? { additionalMetadataFilter: { entity } } : {}),
        });
        return { found: hits.length > 0, results: hits };
      } catch (err) {
        const message = err instanceof Error ? err.message : "unknown error";
        console.error(`[radar_search] failed:`, message);
        return {
          found: false,
          results: [],
          error: failureReason(err, "Radar couldn't be searched just now."),
        };
      }
    },
  };
}
