import { protectedProcedure } from "~/server/api/trpc";
import { getSignInWays as signInWays } from "~/server/auth";

export const getSignInWays = protectedProcedure.query(({ ctx }) =>
  signInWays(ctx.session.user.id),
);
