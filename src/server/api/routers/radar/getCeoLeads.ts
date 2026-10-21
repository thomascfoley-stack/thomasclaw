import { radarProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { TRACKED_ROLE_LABELS, actionLabel } from "~/server/radar/config";
import { getRadarSettings } from "~/server/radar/settings";
import {
  CEO_LEAD_STATUSES,
  DIG_SKIP_REASONS,
  REACTION_TARGETS,
  REACTION_TYPES,
  TIERS,
  trackedRoleSchema,
  type CeoLeadStatus,
} from "~/server/radar/types";
import { getCeoLeadsInput } from "./getCeoLeads.schema";
import { ceoLeadWhere, getAsOf, member } from "./query-helpers";

// Active first: digging, confirmed, queued, then the watched "none found".
const STATUS_ORDER: Record<CeoLeadStatus, number> = {
  digging: 0,
  corroborated: 1,
  queued: 2,
  none_found: 3,
  expired: 4,
};

function engagementLabel(s: {
  kind: string;
  reactionType: string | null;
  reactionTarget: string | null;
}): string {
  return actionLabel(
    s.kind === "comment" ? "comment" : "reaction",
    member(REACTION_TYPES, s.reactionType),
    member(REACTION_TARGETS, s.reactionTarget),
  );
}

// CEO leads (docs/competitor-radar.md 4.8) for the Signals tab: who the
// competitor's CEO engaged with, the lead's dig status, and the rep
// engagements that confirmed it. Windowed like every other read: a lead is
// listed when its CEO engagement, its confirmation or its latest status
// change falls inside the window counted back from asOf.
export const getCeoLeads = radarProcedure
  .input(getCeoLeadsInput)
  .query(async ({ input }) => {
    const [{ asOf }, settings] = await Promise.all([
      getAsOf(),
      getRadarSettings(),
    ]);
    if (!asOf) {
      return {
        asOf: null,
        items: [],
        corroborationWindowDays: settings.corroborationWindowDays,
      };
    }

    const rows = await db.radarCeoLead.findMany({
      where: ceoLeadWhere({
        asOf,
        window: input.window,
        icpOnly: input.icpOnly,
        includeExpired: input.includeExpired,
      }),
      orderBy: [{ firstSeenAt: "desc" }, { id: "asc" }],
      take: input.limit,
      select: {
        id: true,
        status: true,
        firstSeenAt: true,
        expiresAt: true,
        lastEvaluatedAt: true,
        ceoActedAt: true,
        repsChecked: true,
        digSkipReason: true,
        digStartedAt: true,
        digCompletedAt: true,
        corroboratedAt: true,
        tierReason: true,
        corroboratingSignalIds: true,
        competitor: { select: { id: true, name: true } },
        company: {
          select: { id: true, name: true, linkedinUrl: true, tier: true },
        },
        ceoRep: { select: { name: true, linkedinUrl: true, vanityUrl: true } },
        triggeringSignal: {
          select: {
            kind: true,
            reactionType: true,
            reactionTarget: true,
            actionUrl: true,
            postUrl: true,
            authorName: true,
            authorHeadline: true,
            authorLinkedinUrl: true,
            author: { select: { name: true, title: true, linkedinUrl: true } },
          },
        },
      },
    });

    const signalIds = [
      ...new Set(rows.flatMap((r) => r.corroboratingSignalIds)),
    ];
    const signals = signalIds.length
      ? await db.radarSignal.findMany({
          where: { id: { in: signalIds } },
          select: {
            id: true,
            kind: true,
            reactionType: true,
            reactionTarget: true,
            actionUrl: true,
            postUrl: true,
            actedAt: true,
            authorName: true,
            authorLinkedinUrl: true,
            rep: {
              select: {
                name: true,
                role: true,
                linkedinUrl: true,
                vanityUrl: true,
              },
            },
          },
        })
      : [];
    const signalById = new Map(signals.map((s) => [s.id, s]));

    const items = rows.flatMap((r) => {
      const status = member(CEO_LEAD_STATUSES, r.status);
      if (!status) return [];
      const t = r.triggeringSignal;
      return [
        {
          id: r.id,
          status,
          competitorName: r.competitor.name,
          ceo: {
            name: r.ceoRep.name,
            linkedinUrl: r.ceoRep.vanityUrl ?? r.ceoRep.linkedinUrl,
          },
          ceoAction: t
            ? {
                label: engagementLabel(t),
                url: t.actionUrl,
                postUrl: t.postUrl,
              }
            : null,
          author: t
            ? {
                name: t.author?.name ?? t.authorName,
                title: t.author?.title ?? t.authorHeadline,
                linkedinUrl: t.author?.linkedinUrl ?? t.authorLinkedinUrl,
              }
            : null,
          company: {
            id: r.company.id,
            name: r.company.name,
            linkedinUrl: r.company.linkedinUrl,
            tier: member(TIERS, r.company.tier),
          },
          repsChecked: r.repsChecked,
          skipReason: member(DIG_SKIP_REASONS, r.digSkipReason),
          firstSeenAt: r.firstSeenAt,
          ceoActedAt: r.ceoActedAt,
          expiresAt: r.expiresAt,
          lastEvaluatedAt: r.lastEvaluatedAt,
          digStartedAt: r.digStartedAt,
          digCompletedAt: r.digCompletedAt,
          corroboratedAt: r.corroboratedAt,
          tierReason: r.tierReason,
          engagements: r.corroboratingSignalIds.flatMap((id) => {
            const s = signalById.get(id);
            if (!s) return [];
            const role = trackedRoleSchema.safeParse(s.rep.role);
            return [
              {
                id: s.id,
                label: engagementLabel(s),
                url: s.actionUrl,
                postUrl: s.postUrl,
                actedAt: s.actedAt,
                rep: {
                  name: s.rep.name,
                  roleLabel: role.success
                    ? TRACKED_ROLE_LABELS[role.data]
                    : null,
                  linkedinUrl: s.rep.vanityUrl ?? s.rep.linkedinUrl,
                },
                personName: s.authorName,
                personLinkedinUrl: s.authorLinkedinUrl,
              },
            ];
          }),
        },
      ];
    });
    items.sort(
      (a, b) =>
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        b.firstSeenAt.getTime() - a.firstSeenAt.getTime(),
    );

    return {
      asOf,
      items,
      corroborationWindowDays: settings.corroborationWindowDays,
    };
  });
