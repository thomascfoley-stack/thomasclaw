import { removeSource as remove } from "~/server/assistant/sources/manage";
import { assistantProcedure } from "../assistant-procedure";
import { sourceIdInput } from "./sourceId.schema";

const REMOVE_BUDGET_MS = 60_000;

export const removeSource = assistantProcedure
  .input(sourceIdInput)
  .mutation(({ ctx, input }) =>
    remove(ctx.session.user.id, input.sourceId, Date.now() + REMOVE_BUDGET_MS),
  );
