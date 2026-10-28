import { revokeSortingConsent as revoke } from "~/server/assistant/brief/sorting-consent";
import { sortingConsentView } from "~/server/assistant/brief/sorting-consent.schema";
import { assistantProcedure } from "../assistant-procedure";

export const revokeSortingConsent = assistantProcedure
  .output(sortingConsentView)
  .mutation(({ ctx }) => revoke(ctx.session.user.id));
