import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { selfUrl } from "~/server/clients/self-url";
import { requireSpaceMember } from "~/server/office/spaces/access";
import { companyOnlyRule } from "~/server/office/spaces/company";
import { createInvite } from "~/server/office/spaces/invites";
import { inviteToSpaceInput } from "./invite.schema";

// Any member can invite. The link is shown once and pasted into Slack; only
// a signed-in account with that email can accept it, for 7 days.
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
    const result = await createInvite({ membership, email: input.email });
    return {
      email: result.email,
      url: selfUrl(`/dashboard/office/join/${result.code}`),
      expiresAt: result.expiresAt.toISOString(),
    };
  });
