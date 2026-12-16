import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { instanceOwner, memoryUsage } from "~/server/memory";

// How much of their room in the app's own database somebody has used. Null with
// a site-wide HydraDB, which holds the memories then and has no such limit.
export const getMemoryUsage = protectedProcedure.query(async ({ ctx }) => {
  if (isHydraConfigured()) return null;
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: ctx.session.user.id },
    select: { id: true },
  });
  if (!instance) return null;
  const { items, bytes, limitItems, limitBytes } = await memoryUsage(
    instanceOwner(instance.id),
  );
  return { items, bytes, limitItems, limitBytes };
});
