import { sdrProcedure } from "~/server/api/trpc";
import { assignCampaign as assign } from "~/server/sdr/campaigns";
import { assignCampaignInput } from "./assignCampaign.schema";

export const assignCampaign = sdrProcedure
  .input(assignCampaignInput)
  .mutation(({ ctx, input }) =>
    assign(input.lane, input.campaignId, ctx.session.user.email),
  );
