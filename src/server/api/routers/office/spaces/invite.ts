import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { selfUrl } from "~/server/clients/self-url";
import {
  requireSpaceMember,
  requireSpaceOwner,
} from "~/server/office/spaces/access";
import { companyOnlyRule } from "~/server/office/spaces/company";
import { createInviteLink } from "~/server/office/spaces/invites";
import { inviteToSpaceInput } from "./invite.schema";

// The owner makes an invite link. The answer is the only place it ever shows:
// the database has its hash.
export const invite = protectedProcedure
  .input(inviteToSpaceInput)
  .mutation(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    if (membership.space.company) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: companyOnlyRule("invite"),
      });
    }
    requireSpaceOwner(membership);
    const { code, expiresAt } = await createInviteLink({
      membership,
      maxUses: input.maxUses,
    });
    return {
      url: selfUrl(`/dashboard/office/join/${code}`),
      expiresAt: expiresAt.toISOString(),
    };
  });
