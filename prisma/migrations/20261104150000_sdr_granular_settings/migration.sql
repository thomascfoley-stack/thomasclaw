-- Per-lane settings: schedule, caps, screening knobs and title filters, all
-- null (code default) until the command center sets them.
ALTER TABLE "sdr_lane" ADD COLUMN "cron" TEXT;
ALTER TABLE "sdr_lane" ADD COLUMN "catchUpMinutes" INTEGER;
ALTER TABLE "sdr_lane" ADD COLUMN "perRun" INTEGER;
ALTER TABLE "sdr_lane" ADD COLUMN "perDay" INTEGER;
ALTER TABLE "sdr_lane" ADD COLUMN "cooldownDays" INTEGER;
ALTER TABLE "sdr_lane" ADD COLUMN "maxScreened" INTEGER;
ALTER TABLE "sdr_lane" ADD COLUMN "lookbackDays" INTEGER;
ALTER TABLE "sdr_lane" ADD COLUMN "autoPauseAfter" INTEGER;
ALTER TABLE "sdr_lane" ADD COLUMN "titlesPrimary" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "sdr_lane" ADD COLUMN "titlesSecondary" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Campaign names for display, the email ramp, and the competitor list.
ALTER TABLE "sdr_settings" ADD COLUMN "emailCampaignName" TEXT;
ALTER TABLE "sdr_settings" ADD COLUMN "linkedinCampaignName" TEXT;
ALTER TABLE "sdr_settings" ADD COLUMN "emailRamp" JSONB;
ALTER TABLE "sdr_settings" ADD COLUMN "competitorCompanies" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "sdr_settings" ADD COLUMN "competitorSeededAt" TIMESTAMP(3);

-- The seeded reserved-company list misspelled one name.
UPDATE "sdr_settings"
SET "reservedCompanies" = array_replace("reservedCompanies", 'Dicovery Loop', 'Discovery Loop');
