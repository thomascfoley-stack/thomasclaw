import { listSlackChannels as list } from "~/server/knowledge/sources/slack-channels";
import { listSlackChannelsOutput } from "~/server/knowledge/sources/sources.schema";
import { sourcesProcedure } from "./sources-procedure";
import { listSlackChannelsInput } from "./listSlackChannels.schema";

export const listSlackChannels = sourcesProcedure
  .input(listSlackChannelsInput)
  .output(listSlackChannelsOutput)
  .query(({ ctx, input }) =>
    list(ctx.session.user.id, input.connectedAccountId),
  );
