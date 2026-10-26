import { radarProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  RADAR_TIER_RULES,
  REP_ROLE_PRIORITY,
  TRACKED_ROLE_LABELS,
} from "~/server/radar/config";
import {
  ROSTER_TRUNCATION_IMPACT,
  rosterTruncationBreakdown,
  rosterTruncationNotice,
  summarizeRosterTruncation,
} from "~/server/radar/roster-truncation";
import { getRadarSettings, monitoredRolesOf } from "~/server/radar/settings";
import {
  COUNTED_SIGNAL_WHERE,
  REP_STATUSES,
  ROSTER_PURPOSES,
  SCAN_STATUSES,
  TRACKED_ROLES,
  type TrackedRole,
} from "~/server/radar/types";
import { getRepsInput } from "./getReps.schema";
import { getAsOf, member } from "./query-helpers";

function roleRank(role: TrackedRole | null): number {
  if (!role) return REP_ROLE_PRIORITY.length;
  const i = REP_ROLE_PRIORITY.indexOf(role);
  return i === -1 ? REP_ROLE_PRIORITY.length : i;
}

// The Reps view: every competitor (active first, paused last) with its reps
// (filtered by status), the monitored roles from settings and the latest
// roster refresh.
export const getReps = radarProcedure
  .input(getRepsInput)
  .query(async ({ input }) => {
    const [settings, competitors, lastRosterRow, { asOf }] = await Promise.all([
      getRadarSettings(),
      db.radarCompetitor.findMany({
        where: {
          ...(input.competitorSlug ? { slug: input.competitorSlug } : {}),
          ...(input.categorySlug
            ? { categories: { some: { category: { slug: input.categorySlug } } } }
            : {}),
        },
        select: {
          id: true,
          slug: true,
          name: true,
          linkedinUrl: true,
          active: true,
        },
      }),
      db.radarScan.findFirst({
        where: { kind: "roster" },
        orderBy: { startedAt: "desc" },
        select: {
          completedAt: true,
          status: true,
          repsJoined: true,
          repsDeparted: true,
          repsOutOfScope: true,
          runs: {
            where: { purpose: { in: [...ROSTER_PURPOSES] } },
            select: {
              purpose: true,
              status: true,
              error: true,
              itemCount: true,
              maxItems: true,
              totalAvailable: true,
            },
          },
        },
      }),
      getAsOf(),
    ]);
    const monitoredRoles = monitoredRolesOf(settings);
    // Reps of a paused competitor stay active but are not scanned.
    const activeCompetitorIds = new Set(
      competitors.filter((c) => c.active).map((c) => c.id),
    );
    const truncation = lastRosterRow
      ? summarizeRosterTruncation(lastRosterRow.runs)
      : null;

    const competitorIds = competitors.map((c) => c.id);
    // Rosters are small (tens of reps per competitor): load every rep of the
    // listed competitors once, then count and filter in memory.
    const reps =
      competitorIds.length === 0
        ? []
        : await db.radarRep.findMany({
            where: { competitorId: { in: competitorIds } },
            select: {
              id: true,
              competitorId: true,
              name: true,
              title: true,
              role: true,
              isCeo: true,
              status: true,
              pinned: true,
              linkedinUrl: true,
              vanityUrl: true,
              lastSignalAt: true,
              lastScannedAt: true,
              firstSeenAt: true,
              statusChangedAt: true,
              departedAt: true,
              departedToCompany: true,
              recheckMisses: true,
            },
          });

    // Counted signals (ready, judged signal) per rep in the 30-day tier window, counted back from
    // asOf (or now, before the first finalized scan).
    const windowFrom = new Date(
      (asOf ?? new Date()).getTime() - RADAR_TIER_RULES.windowDays * 86_400_000,
    );
    const signalCounts =
      reps.length === 0
        ? []
        : await db.radarSignal.groupBy({
            by: ["repId"],
            where: {
              repId: { in: reps.map((r) => r.id) },
              ...COUNTED_SIGNAL_WHERE,
              actedAt: { gt: windowFrom },
            },
            _count: { _all: true },
          });
    const signals30dByRep = new Map(
      signalCounts.map((g) => [g.repId, g._count._all]),
    );

    const rows = reps.map((r) => {
      const role = member(TRACKED_ROLES, r.role);
      const status = member(REP_STATUSES, r.status) ?? "excluded";
      return {
        competitorId: r.competitorId,
        id: r.id,
        name: r.name,
        title: r.title,
        role,
        roleLabel: role ? TRACKED_ROLE_LABELS[role] : null,
        isCeo: r.isCeo,
        status,
        pinned: r.pinned,
        monitored:
          status === "active" &&
          activeCompetitorIds.has(r.competitorId) &&
          (r.pinned || (role !== null && monitoredRoles.includes(role))),
        linkedinUrl: r.linkedinUrl,
        vanityUrl: r.vanityUrl,
        lastSignalAt: r.lastSignalAt,
        signals30d: signals30dByRep.get(r.id) ?? 0,
        lastScannedAt: r.lastScannedAt,
        firstSeenAt: r.firstSeenAt,
        statusChangedAt: r.statusChangedAt,
        departedAt: r.departedAt,
        departedToCompany: r.departedToCompany,
        recheckMisses: r.recheckMisses,
      };
    });

    const sortedCompetitors = [...competitors].sort(
      (a, b) =>
        Number(b.active) - Number(a.active) || a.name.localeCompare(b.name),
    );

    return {
      competitors: sortedCompetitors.map((c) => {
        const mine = rows.filter((r) => r.competitorId === c.id);
        const listed = mine
          .filter((r) => input.status === "all" || r.status === input.status)
          .sort(
            (a, b) =>
              roleRank(a.role) - roleRank(b.role) ||
              a.name.localeCompare(b.name),
          )
          .map(({ competitorId: _competitorId, ...rep }) => rep);
        return {
          id: c.id,
          slug: c.slug,
          name: c.name,
          linkedinUrl: c.linkedinUrl,
          active: c.active,
          activeReps: mine.filter((r) => r.status === "active").length,
          monitoredReps: mine.filter((r) => r.monitored).length,
          reps: listed,
        };
      }),
      monitoredRoles,
      lastRoster: lastRosterRow
        ? {
            completedAt: lastRosterRow.completedAt,
            status: member(SCAN_STATUSES, lastRosterRow.status) ?? "failed",
            repsJoined: lastRosterRow.repsJoined,
            repsDeparted: lastRosterRow.repsDeparted,
            repsOutOfScope: lastRosterRow.repsOutOfScope,
            // "Roster incomplete: Apify returned N of M people (...)" when a
            // roster run was truncated (Apify free-plan cap); null otherwise.
            truncationNotice: truncation
              ? rosterTruncationNotice(truncation)
              : null,
            truncationDetail: truncation
              ? `${rosterTruncationBreakdown(truncation)}. ${ROSTER_TRUNCATION_IMPACT}`
              : null,
          }
        : null,
    };
  });
