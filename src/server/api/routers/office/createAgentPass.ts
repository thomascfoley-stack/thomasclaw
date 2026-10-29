import { protectedProcedure } from "~/server/api/trpc";
import { createAgentPass as issuePass } from "~/server/office/agent-pass";
import { createAgentPassInput } from "./createAgentPass.schema";

// "Bring an agent": one pass per agent, shown once. An older pass for the
// same name keeps working until it is revoked, so a rotation is: create the
// new one, hand it over, revoke the old one.
export const createAgentPass = protectedProcedure
  .input(createAgentPassInput)
  .mutation(async ({ ctx, input }) => {
    const { token, tokenHint, id } = await issuePass({
      userId: ctx.session.user.id,
      name: input.name,
    });
    return { id, token, tokenHint };
  });
