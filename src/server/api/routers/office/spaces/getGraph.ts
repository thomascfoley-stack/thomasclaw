import { protectedProcedure } from "~/server/api/trpc";
import { hydraRelations, isHydraConfigured } from "~/server/clients/hydradb";
import {
  requireSpaceMember,
  spaceCollection,
} from "~/server/office/spaces/access";
import {
  getHydraGraphInput,
  type GetHydraGraphOutput,
} from "~/server/api/routers/trustclaw/getHydraGraph.schema";
import { reduceRelationsToGraph } from "~/server/api/routers/trustclaw/getHydraGraph";
import { z } from "zod";

// The space's entity graph: what HydraDB extracted from everything the
// members and their bots shared. Reports a HydraDB failure rather than
// hiding it, like the personal graph does.
export const getGraph = protectedProcedure
  .input(getHydraGraphInput.extend({ spaceId: z.string().min(1) }))
  .query(async ({ ctx, input }): Promise<GetHydraGraphOutput> => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    if (!isHydraConfigured()) {
      return {
        status: "disabled",
        nodes: [],
        edges: [],
        totalEntities: 0,
        totalRelations: 0,
        truncated: false,
      };
    }
    try {
      const { relations, truncated } = await hydraRelations({
        collection: spaceCollection(membership),
        type: "knowledge",
        limit: input.limit,
      });
      return { status: "ok", ...reduceRelationsToGraph(relations), truncated };
    } catch (err) {
      return {
        status: "error",
        message:
          err instanceof Error
            ? err.message
            : "HydraDB did not answer. Check the API key and database name.",
        nodes: [],
        edges: [],
        totalEntities: 0,
        totalRelations: 0,
        truncated: false,
      };
    }
  });
