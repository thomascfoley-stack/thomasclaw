import { after } from "next/server";
import { setSourceCompanyShare } from "~/server/assistant/sources/manage";
import { syncSourceChained } from "~/server/assistant/sources/continue";
import { assistantProcedure } from "../assistant-procedure";
import { FIRST_SYNC_BUDGET_MS } from "./enableSource";
import {
  setCompanyShareInput,
  setCompanyShareOutput,
} from "./setCompanyShare.schema";

const UNSHARE_BUDGET_MS = 60_000;

// Turning sharing on starts the sync that copies the source in; turning it
// off deletes the copies before answering, as far as the budget allows.
export const setCompanyShare = assistantProcedure
  .input(setCompanyShareInput)
  .output(setCompanyShareOutput)
  .mutation(async ({ ctx, input }) => {
    const result = await setSourceCompanyShare(
      ctx.session.user,
      input,
      Date.now() + UNSHARE_BUDGET_MS,
    );
    if (result.syncNow) {
      after(() =>
        syncSourceChained({
          sourceId: input.sourceId,
          trigger: "manual",
          deadlineAt: Date.now() + FIRST_SYNC_BUDGET_MS,
        }).catch((error: unknown) => {
          console.error(
            `[assistant-sources] company share sync failed source=${input.sourceId}`,
            error instanceof Error ? error.message : error,
          );
        }),
      );
    }
    return { shared: result.shared, remaining: result.remaining };
  });
