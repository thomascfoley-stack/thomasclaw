import { radarProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { REP_EVENT_SOURCES, REP_EVENT_TYPES } from "~/server/radar/types";
import { getRepEventsInput } from "./getRepEvents.schema";
import { member } from "./query-helpers";

// Rep lifecycle audit trail (automatic roster changes and manual overrides),
// newest first; one rep's timeline when repId is given.
export const getRepEvents = radarProcedure
  .input(getRepEventsInput)
  .query(async ({ input }) => {
    const rows = await db.radarRepEvent.findMany({
      where: input.repId ? { repId: input.repId } : {},
      orderBy: [{ at: "desc" }, { id: "desc" }],
      take: input.limit + 1,
      ...(input.cursor ? { cursor: { id: input.cursor } } : {}),
      select: {
        id: true,
        repId: true,
        type: true,
        fromValue: true,
        toValue: true,
        at: true,
        source: true,
        actorEmail: true,
        rep: {
          select: { name: true, competitor: { select: { name: true } } },
        },
      },
    });

    let nextCursor: string | undefined;
    if (rows.length > input.limit) {
      nextCursor = rows.pop()?.id;
    }

    const items = rows.flatMap((r) => {
      const type = member(REP_EVENT_TYPES, r.type);
      if (!type) return [];
      return [
        {
          id: r.id,
          repId: r.repId,
          repName: r.rep.name,
          competitorName: r.rep.competitor.name,
          type,
          fromValue: r.fromValue,
          toValue: r.toValue,
          at: r.at,
          source: member(REP_EVENT_SOURCES, r.source) ?? "auto",
          actorEmail: r.actorEmail,
        },
      ];
    });

    return { items, nextCursor };
  });
