import { listSlackChannels as list } from "~/server/assistant/sources/slack-channels";
import { listSlackChannelsOutput } from "~/server/assistant/sources/sources.schema";
import { assistantProcedure } from "../assistant-procedure";
import { listSlackChannelsInput } from "./listSlackChannels.schema";

export const listSlackChannels = assistantProcedure
  .input(listSlackChannelsInput)
  .output(listSlackChannelsOutput)
  .query(({ ctx, input }) =>
    list(ctx.session.user.id, input.connectedAccountId),
  );
