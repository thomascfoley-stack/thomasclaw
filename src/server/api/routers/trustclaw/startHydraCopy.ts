import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { startOwnCopy } from "~/server/memory";
import { recordActivity } from "./activity-memory";

// "Copy my memory there too", for a key that was saved before that was possible.
export const startHydraCopy = protectedProcedure.mutation(async ({ ctx }) => {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: ctx.session.user.id },
    select: { id: true },
  });
  if (!instance) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Agent instance not found.",
    });
  }
  if (!(await startOwnCopy(instance.id))) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "This key can't be read any more. Replace it to go on.",
    });
  }
  recordActivity(instance.id, {
    kind: "integration",
    title: "Asked for a copy of memory in their own HydraDB",
  });
  return { ok: true as const };
});
