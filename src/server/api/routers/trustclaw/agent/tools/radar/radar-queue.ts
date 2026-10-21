import { zodSchema } from "ai";
import type { Tool } from "ai";
import { formatPtLabel, getAsOf } from "~/server/api/routers/radar/query-helpers";
import { loadQueue, type QueueRow } from "~/server/api/routers/radar/queue-loader";
import { TIER_LABELS, TRIAGE_BAND_LABELS } from "~/server/radar/config";
import { radarQueueSchema, type RadarQueueInput } from "./radar-queue.schema";

function compactRow(r: QueueRow) {
  return {
    companyId: r.company.id,
    name: r.company.name,
    tier: r.company.tier ? TIER_LABELS[r.company.tier] : null,
    band: TRIAGE_BAND_LABELS[r.band],
    why: r.reasons.map((c) => c.text),
    newInWindow: r.counts.newInWindow,
    peopleReached30d: r.counts.people30d,
    competitors30d: r.counts.competitors30d,
    lastSignalAt: r.lastSignalAt?.toISOString() ?? null,
    latest: r.latest
      ? `${r.latest.rep.name} (${r.latest.rep.competitorName}) ${r.latest.actionLabel.toLowerCase()} a post by ${r.latest.person.name ?? "someone"}${r.latest.person.title ? `, ${r.latest.person.title}` : ""}`
      : null,
    ceoLead: r.lead
      ? {
          competitor: r.lead.competitorName,
          status: r.lead.status,
          ceo: r.lead.ceo.name,
          expiresAt: r.lead.expiresAt.toISOString(),
        }
      : null,
    triage: {
      status: r.triage.status,
      ownerEmail: r.triage.ownerEmail,
      lastAction: r.lastAction?.summary ?? null,
    },
  };
}

export function createRadarQueueTool(): Tool<
  RadarQueueInput,
  Record<string, unknown>
> {
  return {
    description:
      "Competitor Deal Radar: the accounts to look at, ranked (Act now, Worth a look, Watch) with why each one is there. Read this before answering questions about accounts, competitors' reps or leads.",
    inputSchema: zodSchema(radarQueueSchema),
    execute: async ({ window = "7d", icpOnly = false, limit = 20 }) => {
      const asOf = await getAsOf();
      if (asOf.asOf === null) return { error: "No completed Radar scan yet" };
      const { rows, counts, brief } = await loadQueue({
        asOf,
        window,
        icpOnly,
        now: new Date(),
      });
      return {
        asOf: formatPtLabel(asOf.asOf),
        window,
        brief,
        counts,
        accounts: rows.slice(0, limit).map(compactRow),
        total: rows.length,
      };
    },
  };
}
