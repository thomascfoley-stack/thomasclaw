import { protectedProcedure } from "~/server/api/trpc";
import {
  requireSpaceMember,
  requireSpaceOwner,
} from "~/server/office/spaces/access";
import { revokeInvite as revoke } from "~/server/office/spaces/invites";
import { inviteIdInput } from "./invite-code.schema";

export const revokeInvite = protectedProcedure
  .input(inviteIdInput)
  .mutation(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    requireSpaceOwner(membership);
    await revoke({ membership, inviteId: input.inviteId });
    return { revoked: true };
  });
