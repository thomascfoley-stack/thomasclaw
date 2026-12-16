SET LOCAL lock_timeout = '10s';

-- The standup and the weekly review are off until somebody turns them on. An
-- account from before started with both on, and they began by themselves with
-- its first agent. Where one runs already (or was paused), its job exists and
-- nothing changes.
UPDATE "composio_claw_instance" instance SET "standupEnabled" = false
WHERE "standupEnabled" AND NOT EXISTS (
    SELECT 1 FROM "composio_claw_cron_job" job
    WHERE job."instanceId" = instance."id" AND job."kind" = 'agent_standup'
);
UPDATE "composio_claw_instance" instance SET "agentReviewEnabled" = false
WHERE "agentReviewEnabled" AND NOT EXISTS (
    SELECT 1 FROM "composio_claw_cron_job" job
    WHERE job."instanceId" = instance."id" AND job."kind" = 'agent_weekly_review'
);
