import { listSources as list } from "~/server/assistant/sources/manage";
import { listSourcesOutput } from "~/server/assistant/sources/sources.schema";
import { assistantProcedure } from "../assistant-procedure";

export const listSources = assistantProcedure
  .output(listSourcesOutput)
  .query(({ ctx }) => list(ctx.session.user.id));
