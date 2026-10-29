import { protectedProcedure } from "~/server/api/trpc";
import {
  inviteNeedsVerifiedEmail,
  previewInvite as preview,
} from "~/server/office/spaces/invites";
import { inviteCodeInput } from "./invite-code.schema";

// The join screen: who's in the space, how many bots are seated, where the
// memory lives, and whether this account can accept.
export const previewInvite = protectedProcedure
  .input(inviteCodeInput)
  .query(async ({ ctx, input }) => {
    const result = await preview({
      code: input.code,
      user: { id: ctx.session.user.id, email: ctx.session.user.email },
    });
    return {
      ...result,
      needsVerifiedEmail:
        inviteNeedsVerifiedEmail() && !ctx.session.user.emailVerified,
    };
  });
