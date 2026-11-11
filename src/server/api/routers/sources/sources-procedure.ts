import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import {
  canUseSources,
  SOURCES_NOT_ENABLED_MESSAGE,
} from "~/server/knowledge/sources/access";

export const sourcesProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!canUseSources(ctx.session.user)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: SOURCES_NOT_ENABLED_MESSAGE,
    });
  }
  return next();
});
