import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { env } from "~/env";
import { getAuthLinkInput } from "./getAuthLink.schema";
import { openSession } from "./open-session";

export const getAuthLink = protectedProcedure
  .input(getAuthLinkInput)
  .mutation(async ({ ctx, input }) => {
    const session = await openSession(ctx.session.user.id);

    try {
      const connectionRequest = await session.authorize(input.toolkit, {
        callbackUrl: `${env.NEXT_PUBLIC_APP_URL}/dashboard/toolkits`,
      });
      const redirectUrl = connectionRequest.redirectUrl;

      if (!redirectUrl) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to generate OAuth URL for this toolkit",
        });
      }

      return { redirectUrl };
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: `Failed to authorize ${input.toolkit}`,
      });
    }
  });
