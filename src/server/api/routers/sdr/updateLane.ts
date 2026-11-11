import { after } from "next/server";
import { sdrProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { ensureSdrSchedules } from "~/server/sdr/schedule";
import { getSdrLanes } from "~/server/sdr/settings";
import { updateLaneInput } from "./updateLane.schema";

// Per-lane settings. A changed schedule re-arms the lane's QStash schedule
// after the response, so the next fire follows it.
export const updateLane = sdrProcedure
  .input(updateLaneInput)
  .mutation(async ({ ctx, input }) => {
    await getSdrLanes();
    const { lane, ...fields } = input;
    const data = Object.fromEntries(
      Object.entries(fields).filter(([, v]) => v !== undefined),
    );
    await db.sdrLane.update({
      where: { lane },
      data: { ...data, updatedByEmail: ctx.session.user.email },
    });
    if (input.cron !== undefined) {
      after(() =>
        ensureSdrSchedules().catch((error: unknown) => {
          console.error(
            `[sdr] schedule re-arm after lane update failed: ${error instanceof Error ? error.message : "error"}`,
          );
        }),
      );
    }
    return { ok: true };
  });
