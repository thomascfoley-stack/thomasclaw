import { radarProcedure } from "~/server/api/trpc";
import { getQualityStatus } from "~/server/radar/quality-maintenance";

// Settings → Signal quality: judge configuration and spend, verdict counts,
// held baseline signals and the re-check's progress.
export const getSignalQuality = radarProcedure.query(async () =>
  getQualityStatus(new Date()),
);
