import { protectedProcedure } from "~/server/api/trpc";
import { limitInviteTries } from "~/server/office/spaces/invite-limit";
import { acceptInvite as accept } from "~/server/office/spaces/invites";
import { inviteCodeInput } from "./invite-code.schema";

export const acceptInvite = protectedProcedure
  .input(inviteCodeInput)
  .mutation(async ({ ctx, input }) => {
    const { id, email, emailVerified, name } = ctx.session.user;
    await limitInviteTries(id);
    return accept({
      code: input.code,
      user: { id, email, emailVerified, name },
    });
  });
