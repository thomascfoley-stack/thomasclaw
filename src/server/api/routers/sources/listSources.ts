import { listSources as list } from "~/server/knowledge/sources/manage";
import { listSourcesOutput } from "~/server/knowledge/sources/sources.schema";
import { sourcesProcedure } from "./sources-procedure";

export const listSources = sourcesProcedure
  .output(listSourcesOutput)
  .query(({ ctx }) => list(ctx.session.user.id));
