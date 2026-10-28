import { getSortingConsent as readSortingConsent } from "~/server/assistant/brief/sorting-consent";
import { sortingConsentView } from "~/server/assistant/brief/sorting-consent.schema";
import { assistantProcedure } from "../assistant-procedure";

export const getSortingConsent = assistantProcedure
  .output(sortingConsentView)
  .query(async ({ ctx }) => {
    const { currentModel, granted, active } = await readSortingConsent(
      ctx.session.user.id,
    );
    return { currentModel, granted, active };
  });
