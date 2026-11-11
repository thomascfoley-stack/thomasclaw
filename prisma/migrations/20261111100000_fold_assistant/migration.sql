-- The Assistant page and its restricted thread are gone (folded into the
-- main chat and Settings). Data only: no table or column changes.

-- Existing Assistant threads become ordinary chats.
UPDATE "composio_claw_conversation" SET "kind" = 'chat' WHERE "kind" = 'assistant';

-- The daily brief becomes an ordinary scheduled task. Its schedule, enabled
-- state and run history are kept; only the kind and the prompt change (the
-- old prompt named tools that no longer exist).
UPDATE "composio_claw_cron_job"
SET "kind" = 'agent',
    "prompt" = 'Daily brief. Call daily_brief, look up anything you need with sources_status (items since yesterday) and hydra_search, then write today''s brief: meetings with prep, mail that needs me with the reason, commitments and follow-ups with sources, and suggested automations as text only. Do not draft or contact anyone.'
WHERE "kind" = 'assistant_brief';
