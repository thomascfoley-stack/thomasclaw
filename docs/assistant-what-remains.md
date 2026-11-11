# What remains of the Assistant

The Assistant page (`/dashboard/assistant`) was a second chat with a restricted tool set, plus screens for things the main chat does from a prompt. It was folded into the main chat and Settings. `docs/assistant-mode-plan.md` and `docs/assistant-mode-plan-review.md` are the history of how it was built; this page is what exists now.

## Kept

| Part | Where | Gate |
| --- | --- | --- |
| **Sources**: continuous ingestion of Gmail, Calendar, Slack, Fireflies and HubSpot into HydraDB, with per-source company-brain sharing | Server `src/server/knowledge/sources/`, router `trpc.sources.*`, UI Settings → Memory and knowledge → Connected sources, continue route `POST /api/knowledge/sources/continue` | `isCompanyMember` |
| **Approved send**: preview a Gmail draft, tap Send, sent at most once | Server `src/server/gmail-send/`, router `trpc.send.*`, button under a draft in any of your chats | `ASSISTANT_SENDS_ENABLED` + `isCompanyMember` |
| **Triage rules** and the brief read | `src/server/brief/`, agent tool `daily_brief`, `evals/triage` | every user |

Tables keep their names (`assistant_source`, `assistant_source_record`, `assistant_sync_run`, `assistant_send`).

## How to do what the page did

- **Brief now**: type `/brief` in the chat, or ask for today's brief. The agent calls `daily_brief` (calendar plus an inbox sample; the rules mark the obvious mail as can wait, the agent judges the rest).
- **Daily brief**: ask the chat to schedule it ("every weekday at 7, give me today's brief"). It is an ordinary scheduled task in Settings → Schedules, delivered like any other (chat, and Telegram when linked).
- **Meeting prep**: `/prep`, then the meeting or person.
- **Reply drafts**: ask the chat to draft a reply; it creates a Gmail draft and, with sends enabled, a Send button appears under it.
- **Memory**: Settings → Memory, and the memory cards in the chat.
- **Telegram**: always the ordinary Telegram thread.

## Removed

- The page, its nav item, the brief and meeting-prep screens, the brief schedule card, the memory card, the reply-draft dialog, and the inbox-sorting and meeting-prep consent cards.
- The restricted thread (`Conversation.kind = "assistant"`, `thread/policy.ts`). Nothing now guarantees that a conversation's agent cannot send: the main chat can send through Composio. The approved Send button is still the only path with a preview hash and a one-send ledger.
- The WhatsApp channel (`/api/channels/whatsapp`) and the Expo app (`mobile/`), with their env vars.
- `ASSISTANT_BRIEF_ENABLED`, `ASSISTANT_BRIEF_ALLOWED_EMAILS`, `ASSISTANT_DRAFTS_ENABLED`.

## Data

Migration `20261111100000_fold_assistant` only updates rows: Assistant conversations become ordinary chats (`kind = 'chat'`), and `assistant_brief` jobs become ordinary scheduled tasks with a prompt that calls `daily_brief`.

Left in the database, unused: `ComposioClawInstance.assistantTelegram`, and the tables `assistant_channel_identity`, `assistant_channel_link_code`, `assistant_inbound_event`, `assistant_push_device`. The device-authorization sign-in (`/device`, Better Auth `deviceAuthorization` + `bearer`) that the phone app used is also still there. Dropping them is a separate change.
