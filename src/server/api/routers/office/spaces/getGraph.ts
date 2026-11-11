import { protectedProcedure } from "~/server/api/trpc";
import { hydraRelations, isHydraConfigured } from "~/server/clients/hydradb";
import {
  requireSpaceMember,
  spaceCollection,
} from "~/server/office/spaces/access";
import { reduceRelationsToGraph } from "~/server/office/spaces/entity-graph";
import { getGraphInput, type GetGraphOutput } from "./getGraph.schema";

const EMPTY = {
  nodes: [],
  edges: [],
  totalEntities: 0,
  totalRelations: 0,
  truncated: false,
};

// The space's entity graph: what HydraDB extracted from everything the
// members and their bots shared. Reports a HydraDB failure rather than
// hiding it, like the personal graph does.
export const getGraph = protectedProcedure
  .input(getGraphInput)
  .query(async ({ ctx, input }): Promise<GetGraphOutput> => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    if (!isHydraConfigured()) {
      return { status: "disabled", ...EMPTY };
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
        ...EMPTY,
      };
    }
  });
