import { sdrProcedure } from "~/server/api/trpc";
import { launchCampaign as launch } from "~/server/sdr/campaigns";
import { launchCampaignInput } from "./launchCampaign.schema";

export const launchCampaign = sdrProcedure
  .input(launchCampaignInput)
  .mutation(({ ctx, input }) => launch(input, ctx.session.user.email));
