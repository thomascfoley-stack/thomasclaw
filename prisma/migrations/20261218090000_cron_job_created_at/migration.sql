SET LOCAL lock_timeout = '10s';

-- Null says that a task is from before a task could run just once, so a date in
-- its schedule may have been meant for one day and not for every year. That is
-- why the default comes second: it would fill in the tasks there are.
-- AlterTable
ALTER TABLE "composio_claw_cron_job" ADD COLUMN "createdAt" TIMESTAMP(3);
ALTER TABLE "composio_claw_cron_job" ALTER COLUMN "createdAt" SET DEFAULT CURRENT_TIMESTAMP;
