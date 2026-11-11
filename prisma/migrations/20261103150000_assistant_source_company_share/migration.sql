-- Opt-in, per source: an employee lets one Assistant source flow into the
-- company brain as well as their own memory. Off for every existing source.
ALTER TABLE "assistant_source" ADD COLUMN "shareWithCompany" BOOLEAN NOT NULL DEFAULT false;

-- Per record: the id its copy lives under in the company brain's collection
-- (null while it isn't there) and the content hash that copy was settled
-- for. Ids and hashes only; the text stays in HydraDB.
ALTER TABLE "assistant_source_record" ADD COLUMN "companyHydraId" TEXT;
ALTER TABLE "assistant_source_record" ADD COLUMN "companyHash" TEXT;

-- Records a sync copied into the company brain.
ALTER TABLE "assistant_sync_run" ADD COLUMN "shared" INTEGER NOT NULL DEFAULT 0;
