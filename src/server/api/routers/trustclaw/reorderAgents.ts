import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { reorderAgentsInput } from "./reorderAgents.schema";

// Saves the order the user dragged their agents into. Agents missing from
// the list (made in another tab meanwhile) keep their place after it, and
// deleted agents go last, so a restored one comes back at the end.
export const reorderAgents = protectedProcedure
  .input(reorderAgentsInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }

    const agents = await db.conversation.findMany({
      where: { instanceId: instance.id, isAgent: true },
      select: { id: true, title: true, agentOrder: true, deletedAt: true },
    });
    // Only live agents can be placed; a deleted one is not on the roster.
    const known = new Set(
      agents.filter((agent) => !agent.deletedAt).map((agent) => agent.id),
    );
    const listed = new Set(input.ids);
    if (
      listed.size !== input.ids.length ||
      input.ids.some((id) => !known.has(id))
    ) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "That list of agents is out of date. Reload and try again.",
      });
    }

    const rest = agents
      .filter((agent) => !listed.has(agent.id))
      .sort(
        (a, b) =>
          Number(!!a.deletedAt) - Number(!!b.deletedAt) ||
          (a.agentOrder ?? Number.MAX_SAFE_INTEGER) -
            (b.agentOrder ?? Number.MAX_SAFE_INTEGER) ||
          a.title.localeCompare(b.title),
      )
      .map((agent) => agent.id);
    const order = [...input.ids, ...rest];

    await db.$transaction(
      order.map((id, index) =>
        db.conversation.updateMany({
          where: { id, instanceId: instance.id, isAgent: true },
          data: { agentOrder: index },
        }),
      ),
    );

    return { order: order.filter((id) => known.has(id)) };
  });
