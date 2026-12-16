import { protectedProcedure } from "~/server/api/trpc";
import {
  inviteNeedsVerifiedEmail,
  previewInvite as preview,
} from "~/server/office/spaces/invites";
import { limitInviteTries } from "~/server/office/spaces/invite-limit";
import { inviteCodeInput } from "./invite-code.schema";

// The join screen: who's in the space, how many bots are seated, where the
// memory lives, and whether this account can accept.
export const previewInvite = protectedProcedure
  .input(inviteCodeInput)
  .query(async ({ ctx, input }) => {
    await limitInviteTries(ctx.session.user.id);
    const result = await preview({
      code: input.code,
      user: { id: ctx.session.user.id, email: ctx.session.user.email },
    });
    return {
      ...result,
      needsVerifiedEmail:
        result.ok &&
        result.email !== null &&
        inviteNeedsVerifiedEmail() &&
        !ctx.session.user.emailVerified,
    };
  });
