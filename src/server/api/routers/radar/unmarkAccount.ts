import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import { scheduleRadarHydraSync } from "~/server/radar/hydra-sync";
import { unmarkAccount as unmarkAccountRow } from "~/server/radar/marks";
import { unmarkAccountInput } from "./unmarkAccount.schema";

// Clear an account's mark: it returns to the queue with its full history.
export const unmarkAccount = radarProcedure
  .input(unmarkAccountInput)
  .mutation(async ({ ctx, input }) => {
    const res = await unmarkAccountRow({
      companyId: input.companyId,
      actor: { userId: ctx.session.user.id, email: ctx.session.user.email },
    });
    if (!res.ok) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Account not found" });
    }
    if (res.was) scheduleRadarHydraSync();
    return { companyId: input.companyId, was: res.was };
  });
