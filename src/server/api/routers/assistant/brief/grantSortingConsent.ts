import { grantSortingConsent as grant } from "~/server/assistant/brief/sorting-consent";
import {
  grantSortingConsentInput,
  sortingConsentView,
} from "~/server/assistant/brief/sorting-consent.schema";
import { assistantProcedure } from "../assistant-procedure";

export const grantSortingConsent = assistantProcedure
  .input(grantSortingConsentInput)
  .output(sortingConsentView)
  .mutation(({ ctx, input }) => grant(ctx.session.user.id, input.model));
