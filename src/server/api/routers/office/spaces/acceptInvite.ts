import { protectedProcedure } from "~/server/api/trpc";
import { acceptInvite as accept } from "~/server/office/spaces/invites";
import { inviteCodeInput } from "./invite-code.schema";

export const acceptInvite = protectedProcedure
  .input(inviteCodeInput)
  .mutation(({ ctx, input }) =>
    accept({
      code: input.code,
      user: {
        id: ctx.session.user.id,
        email: ctx.session.user.email,
        emailVerified: ctx.session.user.emailVerified,
        name: ctx.session.user.name,
      },
    }),
  );
