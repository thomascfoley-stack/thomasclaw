import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { requireSpaceMember } from "~/server/office/spaces/access";
import { HYDRA_OFF_MESSAGE } from "~/server/office/spaces/items";
import { searchSpace } from "~/server/office/spaces/search";
import { searchSpaceInput } from "./search.schema";

// In-app search over the space's memory, every hit with who it came from.
// Unlike the agent's tool this one reports a HydraDB failure.
export const search = protectedProcedure
  .input(searchSpaceInput)
  .query(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    if (!isHydraConfigured()) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: HYDRA_OFF_MESSAGE });
    }
    return { hits: await searchSpace({ membership, query: input.query }) };
  });
