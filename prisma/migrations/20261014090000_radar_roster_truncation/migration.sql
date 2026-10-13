-- Roster truncation (Apify free plan caps harvestapi/linkedin-company-employees
-- at 25 items per run): the search total the actor reported, so a short roster
-- run can be told apart from a complete one. Additive and nullable.
--
-- Scan days: scheduled activity scans run once a day (07:00 PT) on these PT
-- weekdays only (Apify cost control). Additive, with a default, so the
-- existing RadarSettings row gets Mon/Wed/Fri.

-- AlterTable
ALTER TABLE "radar_settings" ADD COLUMN     "scanDays" TEXT[] DEFAULT ARRAY['mon', 'wed', 'fri']::TEXT[];

-- AlterTable
ALTER TABLE "radar_apify_run" ADD COLUMN     "totalAvailable" INTEGER;
