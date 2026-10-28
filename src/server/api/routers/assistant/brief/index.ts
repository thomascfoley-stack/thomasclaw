import { router } from "~/server/api/trpc";
import { getSchedule } from "./getSchedule";
import { getSortingConsent } from "./getSortingConsent";
import { grantSortingConsent } from "./grantSortingConsent";
import { revokeSortingConsent } from "./revokeSortingConsent";
import { setSchedule } from "./setSchedule";

export const briefRouter = router({
  getSchedule,
  setSchedule,
  getSortingConsent,
  grantSortingConsent,
  revokeSortingConsent,
});
