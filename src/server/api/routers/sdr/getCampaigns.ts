import { sdrProcedure } from "~/server/api/trpc";
import { listCampaignsView } from "~/server/sdr/campaigns";

// Monaco's live campaigns, templates and senders, with which lane uses
// which campaign. Read-only; needs the Monaco key.
export const getCampaigns = sdrProcedure.query(() => listCampaignsView());
