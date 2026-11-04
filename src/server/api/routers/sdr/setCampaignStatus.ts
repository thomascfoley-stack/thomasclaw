import { sdrProcedure } from "~/server/api/trpc";
import { setCampaignStatus as set } from "~/server/sdr/campaigns";
import { setCampaignStatusInput } from "./setCampaignStatus.schema";

export const setCampaignStatus = sdrProcedure
  .input(setCampaignStatusInput)
  .mutation(({ ctx, input }) =>
    set(input.campaignId, input.status, ctx.session.user.email),
  );
