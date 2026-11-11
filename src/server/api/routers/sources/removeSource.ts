import { removeSource as remove } from "~/server/knowledge/sources/manage";
import { sourcesProcedure } from "./sources-procedure";
import { sourceIdInput } from "./sourceId.schema";

const REMOVE_BUDGET_MS = 60_000;

export const removeSource = sourcesProcedure
  .input(sourceIdInput)
  .mutation(({ ctx, input }) =>
    remove(ctx.session.user.id, input.sourceId, Date.now() + REMOVE_BUDGET_MS),
  );
