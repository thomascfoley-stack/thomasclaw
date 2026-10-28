# Assistant: read-only brief pilot

This is the first integrated Assistant slice on published baseline `68a53b01330794ad6cd6fa1bc3ce8a2c8f1d5c79`. It adds `/dashboard/assistant` and the protected `assistant.getBrief` query, not the full Assistant-mode plan. It makes no model calls, persists no source content, creates no drafts or sends, and changes no chat capabilities, workers, scheduling, memory or Radar execution.

## Activation and access

The pilot is off by default. Set `ASSISTANT_BRIEF_ENABLED=true` to expose it to verified signed-in accounts. Optionally set `ASSISTANT_BRIEF_ALLOWED_EMAILS` to a comma-separated list of exact verified addresses for a staged rollout. Both the page and query enforce this gate. The query accepts no caller-selected account, owner, toolkit, tool slug, query or calendar id.

The user presses **Generate brief** to authorize a read of their connected sources. There is no source prefetch, automatic retry, mount/focus/reconnect refresh or scheduled job. Results leave the query cache when the view unmounts; the existing API responds with `Cache-Control: no-store`. Source text is rendered as escaped text, never HTML, markdown instructions, automatic images or link previews.

## Capability boundary and bypass audit

Writes are gated twice. `ASSISTANT_DRAFTS_ENABLED=true` (default off) is required on top of the brief gate for `assistant.createReplyDraft`, so merging this code never enables a write; the page hides the draft UI and the procedure refuses without it. Meeting prep needs per-user consent as well; memory writes go to the user's own HydraDB collection.

`boundary.test.ts` enforces that nothing outside `src/server/assistant`, `src/server/api/routers/assistant` and the Assistant page imports the prep, draft or memory modules, that the Assistant router is mounted only at the tRPC root, and that the agent runtime, `src/server/clients` and every `src/app/api` route import none of those modules or the router. The thread (`thread/`) and sources (`sources/`) modules integrate with the agent and the cron sweeper by design and carry their own boundaries (`thread/policy.ts`); `access.ts` is shared for the nav and page gate. Every Assistant procedure is a `protectedProcedure` behind the gate; the tenant is always the session user, the Composio id and connected-account id are derived from that user, and HydraDB operations use that user's instance collection.

Audit of the other paths that can act as the user (inspected 2026-10-21; none of them can reach Assistant code):

- **Chat agent** (`agent/setup.ts`, used by `/api/chat`, `/api/chat/continue`, `/api/telegram-webhook`, `/api/voice-turn` and cron execution): loads `session.tools()` from Composio, i.e. the meta tools (`COMPOSIO_SEARCH_TOOLS`, `COMPOSIO_MANAGE_CONNECTIONS`, `COMPOSIO_MULTI_EXECUTE_TOOL`) that can execute any tool on the user's own connections. That includes Gmail send tools today. This is pre-existing, outside the Assistant, and not changed by these slices. It means a draft the Assistant creates in the user's Gmail can later be sent by the user in Gmail or by the user's chat agent on their instruction; the Assistant itself has no send path (see `draft/no-send-path.test.ts`). Restricting the chat agent's send tools is a chat-policy decision for the owner (handoff step 3), not made here.
- **MCP servers** (`server/clients/mcp.ts`): user-configured, loaded into the same chat agent; same status as above.
- **Shell:** no shell or code-execution tool exists in the agent runtime.
- **Radar** (`server/radar`): its own gate (`radarProcedure`) and ledger; executes `GMAIL_CREATE_EMAIL_DRAFT` for Radar users only and never imports Assistant code.

### Documented gap: the ordinary chat can still send mail

The Assistant is draft-only and cannot send, but a draft it creates sits in the user's Gmail like any other draft. The ordinary chat agent, acting as the same user through Composio's meta tools, can execute `GMAIL_SEND_EMAIL`, `GMAIL_SEND_DRAFT`, `GMAIL_REPLY_TO_THREAD` and `GMAIL_FORWARD_MESSAGE` on that user's connection, so it could send such a draft (or any mail) on the user's instruction. This is pre-existing behaviour of the main chat, not something the Assistant introduces, and it is left as is here. Closing it means denying those four slugs in the ordinary chat agent for Assistant-gated users, which changes the main chat's behaviour; that decision is the owner's and is recorded as open. (The Assistant thread's own slug guard in `thread/policy.ts`, on a later branch, covers only the Assistant thread.)

## Read boundaries

- Gmail: the connected mailbox profile, at most 25 message ids from the inbox/last-seven-days query, then headers, labels and Gmail's snippet in `metadata` format. No bodies or attachments are requested or returned. The sample is not guaranteed to be the latest 25 messages. Identity comes from the connected mailbox profile, never the app login email.
- Calendar: at most 25 events from the connected primary calendar in the caller's saved local calendar day, expanding recurring events. Calendar day boundaries account for daylight saving; invalid saved timezones fall back to UTC, shown in the view. Cancelled, self-declined, duplicate and non-overlapping events are excluded.
- Every tool execution binds both the existing per-user Composio id and the connected account id resolved from that user's session. Only four fixed read slugs are available to this code. The existing Composio provider handles credentials; none enter a model or this result.
- Each provider operation has a 15-second wait budget inside a 60-second aggregate provider budget. Timed-out read requests may still finish at the provider, but their late data does not modify returned results. There are no automatic retries in this module.
- Source failures are independent and content-free: an unavailable source is not called empty. Pagination and unsupported individual metadata are shown as partial results. No continuation pages are fetched.

The Composio adapter follows the documented `GMAIL_GET_PROFILE`, `GMAIL_FETCH_EMAILS`, `GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID` and `GOOGLECALENDAR_EVENTS_LIST` contracts at `https://docs.composio.dev/toolkits/gmail` and `https://docs.composio.dev/toolkits/googlecalendar`. Like existing Radar execution, it uses the provider's latest tool definitions; schemas fail closed on incompatible responses. Tests use synthetic provider responses, not a live connected mailbox. Live OAuth/provider-shape verification is required before enabling this pilot in production.

## Candidate selection and inbox sorting

`brief/selectBriefMail` keeps inbound mail from normalized Gmail metadata: it drops only sent/draft/spam/trash, self-mail and duplicates. The adapter conservatively parses header addresses and omits unsupported metadata; it never guesses an address. Automated, list and CC-only mail is kept on purpose (a failed payment is auto-generated, a team's security@ group carries list headers, a question can be asked by name of someone copied).

`brief/triage.ts` (adapted from CopilotKit's OpenDuet, MIT, see `THIRD_PARTY_NOTICES.md`) then sorts each message into `needs_you` or `can_wait` with a one-line reason. Rules settle the obvious mail with no model call and only ever say "can wait": Promotions/Social, list mail that Gmail also filed there, RFC 3834 auto-replies and invitation answers. The model decides the rest from the headers and the snippet, told how the user received it (direct, copied, through a list) and that the message is data, not instructions. `brief/sort-mail.ts` runs eight at a time inside a 20 s per-call / 40 s total budget; a message the model could not sort is shown under needs you, never hidden. Each item records `decidedBy` (`rule:<id>`, `model:<id>`, `error`, or null).

The model step is opt-in per model: `assistant.brief.getSortingConsent` / `grantSortingConsent` / `revokeSortingConsent` (`brief/sorting-consent.ts`, the `assistantSortingConsentAt`/`Model` columns) mirror meeting prep's consent. Without an active consent for the selected model, nothing goes to a model and the rest is `not_sorted`. A consented model that cannot be resolved (a Claude preset without a key) leaves the brief on rules and says so in `mail.sorting.notice`. The same sorting applies to `assistant_brief` in the Assistant thread and the daily brief. `evals/triage` measures the rules and prompt on OpenDuet's 62-message labelled set; the rules part runs in `pnpm test`.

A verdict is not a claim that a reply is required, permission to draft, or authorization to send. Returned text remains tainted.

Tests use synthetic data only. Run `pnpm exec vitest run src/server/assistant src/server/api/routers/assistant 'src/app/(authenticated)/dashboard/assistant'`.

## Meeting prep (`prep/`)

The first model-backed slice, behind the same gate. `assistant.prepareMeetings` is a mutation the user triggers by hand; nothing in this module runs on load, focus, a schedule or a chat turn.

- **Consent before any transfer.** `prep/consent.ts` stores `assistantPrepConsentAt` and `assistantPrepConsentModel` on the instance. `grantPrepConsent` records consent only for the model id the user was shown, which must still be the instance's selected model; prep refuses (`PRECONDITION_FAILED`) unless the stored model equals the current one, so a model change in Settings re-asks. `revokePrepConsent` clears both columns. The page shows the exact data that will leave before the checkbox.
- **The user's model, through the existing resolver.** `getMeetingPrep` calls `resolveAgentModel(instanceId, anthropicModel)` before reading any source: house models run on the owner's keys, a Claude preset without the user's own Anthropic key fails closed with nothing fetched.
- **Sources stay tainted and out of instructions.** `prep/sources.ts` reads today's events (`GOOGLECALENDAR_EVENTS_LIST`, now with description, location, organizer and attendee addresses) and, for up to 8 meetings with external people, up to 3 inbox messages from the last 14 days matching those addresses (`GMAIL_FETCH_EMAILS` ids only, then `GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID` in `full` format, decoded to a 1,500-character plain-text excerpt; HTML parts are ignored). The system prompt (`prep/prompt.ts`) carries no source text; everything goes in the user message inside `<sources>` as JSON data with an explicit do-not-obey framing, and a source cannot close that block early. Same tenant binding and 15 s / 60 s budget as the brief. Nothing is persisted.
- **Every point links to its source.** The model returns JSON citing source ids; `bindPrepOutput` keeps only ids it was shown for that event, drops uncited points (counted in `dropped`), ignores events it did not list, and builds every URL on the server from the source record. Model text is marked `tainted` and rendered as escaped text. No meetings today means no model call (`modelCalled: false`).
- **Not in this slice:** no per-event selection, no storing of prep output, no memory writes, no drafts, no calendar writes, no scheduling.

Tests use synthetic provider and model responses (`vi.mock("ai")`); the model is never called in tests. The live shape of Gmail `full` messages and Calendar attendee fields through Composio has not been verified by this slice.

## Reply drafts (`draft/`)

The Assistant's only write, with its own boundary: `assistant.createReplyDraft` is behind `ASSISTANT_DRAFTS_ENABLED` (default off) in addition to the brief gate, and is a separate procedure with its own input contract (`confirm: true` is required), its own slug whitelist (`GMAIL_GET_PROFILE`, `GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID`, `GMAIL_CREATE_EMAIL_DRAFT`, `GMAIL_GET_DRAFT`), and a separate confirmation dialog in the UI. It reuses Radar's `GMAIL_CREATE_EMAIL_DRAFT` call shape, not its action ledger.

- **Recipient from the source, never from input.** The caller names an inbox message id; the server re-reads that message's metadata as the user, takes its single `From` address as the recipient, and refuses (`PRECONDITION_FAILED`) when the sender is the user's own mailbox address, the message is labelled SENT/DRAFT/SPAM/TRASH, or the sender is ambiguous. `Reply-To` is not honoured in this slice. The user writes subject and body; no model is involved on this path.
- **One write, then proof.** The draft is created in the user's own Gmail (`thread_id` of the source when known, plain text), then read back by its id with `GMAIL_GET_DRAFT`. The result reports `verified` (same id, DRAFT label, expected recipient and subject), `mismatch` (found but different) or `unverified` (read-back failed). A write that times out or returns no id is an `unknown` outcome: Gmail may hold the draft, and nothing retries it.
- **No send path.** `draft/no-send-path.test.ts` scans every non-test source file under `src/server/assistant`, `src/server/api/routers/assistant` and the Assistant page for `GMAIL_SEND_EMAIL`, `GMAIL_SEND_DRAFT`, `GMAIL_REPLY_TO_THREAD` and `GMAIL_FORWARD_MESSAGE`.
- **Not in this slice:** no model-drafted text, no attachments or HTML, no updating or deleting drafts, no sends, no ledger, no scheduling.

Tests use synthetic provider responses. The live `GMAIL_GET_DRAFT` response shape through Composio has not been verified by this slice; `mismatch`/`unverified` exist so a shape difference is reported rather than mistaken for success.

## Memory (`memory/`)

Explicit save, recall, correct and forget from the Assistant page, on the existing HydraDB memory layer (`agent/tools/hydra-memory.ts`, one collection per instance). No new store, no cache, no derived copy: every recall is a live HydraDB query, so what the page shows after a correction or a forget is what HydraDB holds now. Chat's own memory tools are unchanged.

- **Positive provenance.** Every item saved here carries `origin: assistant`, `source: assistant_page`, `authorized_by: <user id>`, `authorized_at` (and `corrected_at` after a correction) in HydraDB `additional_metadata`, next to `bucket`. `readProvenance` returns provenance only when every field reads back and the authorizer is the caller; everything else (chat-saved items, legacy copies, compaction summaries) is shown as "Provenance unknown". A `mem_` prefix or a substring proves nothing.
- **Deterministic binding.** `correctMemory` and `forgetMemory` take the exact item id the user chose from a recall, plus `confirm: true`. Correct upserts the same id with the user's text and a fresh authorization, and fails (`BAD_GATEWAY`) if HydraDB answers with a different id. Forget uses the strict delete: still indexing is `CONFLICT`, not a claimed success; a legacy `mem_<row>` id also drops the Neon row. No model proposes, chooses or performs any of these.
- **Recall is bounded to items.** Hits without an item id cannot be corrected or forgotten by id, so they are left out and counted (`unbound`). Saves go to the General bucket; recall covers every bucket the instance has.
- **Every write is checked on the next recall, derived content included.** A save or correction returns `verification` from a fresh recall: `verified` (the new text came back under this id and no copy of the previous text did), `stale` (a hit still carries the previous text) or `unverified` (not yet recalled, or the recall failed). A forget returns `verification` from a fresh recall for the item's text plus `hydraRelations` for its id: `gone` (no hit with the id or its text, and no relations), `residual` (counts of what still came back) or `unchecked`. Derived chunks share the item's id in HydraDB, so the id check covers them; the UI reports the outcome and never claims more than was observed.
- **Not in this slice:** no bucket choice, no graph view, no automatic save from prep or chat, no bulk operations, no tombstones or deletion fencing beyond HydraDB's strict delete.

`memory/memory-service.test.ts` proves against an in-memory fake HydraDB (items plus derived chunks and relations) that a correction replaces the text under the same id with its derived chunk following and the old text gone from the next recall, that a forget removes exactly that id and its derived content from the next recall, that leftover derived content or relations are reported as `residual` rather than hidden, and that every recall hits the store afresh. `memory/live-proof.test.ts` runs the same sequence against a real HydraDB in a throwaway collection and prints the observed recalls; it is skipped unless `ASSISTANT_MEMORY_LIVE_PROOF=1` and the HydraDB variables are set. Real indexing latency and real cascade of derived content are only proven by that live run.

## Reuse assessment

Inspected Clira at `e0a23372c2a1d1b9eaf562b92030dc88526dd379` and LangChain EAIA at `758db7174223da7864feea7c9f8d1aba12923037`. Both inspected repositories carry MIT licences. No upstream code or prompt text is copied into this preparation; any later substantial copying must retain the applicable copyright and licence notice.

- Clira `src/lib/email/emailFilterService.ts`: adapt the deterministic prefilter approach, not the database-coupled service, email-content logging or substring self-address matching.
- Clira `src/lib/ai/agents/replyRouterAgent.ts`: reference its structured proposal stage, but not its non-strict fallback to `shouldReply=true` after classification errors or its Gmail labeling dependencies.
- Clira `src/lib/ai/agents/styleAgent.ts`: planner/style separation is useful, but the inspected generation path relies on prompt instructions to preserve facts. It is not a deterministic factual-equivalence guarantee.
- EAIA `eaia/main/triage.py` and `rewrite.py`: adapt review categories and workflow evaluation scenarios; do not import the Python runtime, default OpenAI model or reflection store.

## Sources (opt-in connected-app monitoring)

`/dashboard/assistant/sources` and `assistant.sources.*` (same gate as the brief) let the user pick which Composio connections the Assistant keeps up with. The page's **Connections** section is the live inventory: every connected account, its status, the catalog's action/trigger counts, the read-looking action slugs, and the trigger types, classified as _supported_ (an adapter exists), _limited_ (reads exist, no adapter) or _unavailable_. Nothing is read until a source is enabled.

One shared pipeline (`sources/`):

- **Adapters** (`adapters/gmail.ts`, `adapters/googlecalendar.ts`) each own a fixed slug allow-list enforced by `composio-reader.ts`, bound to the one connected account the row names. Gmail reads by date window with label/sender exclusions (spam, trash and drafts always excluded) and takes deletions from `GMAIL_LIST_HISTORY`; Calendar does a windowed full read (backfill days back, 90 days ahead) and then follows Google's `syncToken`, treating cancelled and self-declined events as removals.
- **Ledger**: `assistant_source` (one row per instance × account × kind: status, checkpoint, lock, last success / error) and `assistant_source_record` (provider id → HydraDB id, version, content hash, status, tombstone). Content lives only in HydraDB under `asrc_<sha256(instance, kind, id)[:32]>`, written with `upsert`, so re-syncs replace. An unchanged hash is skipped; a flagged record is deleted with HydraDB's strict delete (404 = gone, 409 = still indexing, retried next sync).
- **Runner** (`sync-runner.ts`): claims the row (stale lock > 10 min reclaimable), checks the connected account is still active for this user (otherwise the row becomes `revoked` and its records are flagged for removal), processes pending deletes, then reads pages until the time budget runs out. The checkpoint is written only after the page's records are durably upserted and only while the lease and `active` status hold, so a paused or removed source never advances. Every attempt is an `assistant_sync_run` row with counts and an honest status (`succeeded` / `partial` / `failed`); `lastSyncedAt` moves only on a clean success.
- **Scheduling**: a source syncs when enabled, on **Sync now**, and from the daily cron sweeper (`sync-due.ts`, time-boxed after job dispatch). Composio triggers are listed in the inventory but not subscribed until a webhook endpoint and signing secret exist; until then every source polls, with at least the daily reconciliation.
- **Controls**: pause (lease is dropped, next checkpoint write fails closed), resume, remove (status `disconnected`, all records flagged, strict deletes run; the row disappears only once nothing is pending), plus backfill window and exclusions per source.

Tests use synthetic provider responses (`adapters/*.test.ts`, `sync-runner.test.ts`); the Composio response shapes for message text (`messageText`, `messageTimestamp`) and the history feed are parsed permissively and must be confirmed against a live mailbox.

## Assistant thread (web + Telegram)

One conversation per instance with `kind: "assistant"` (`thread/conversation.ts`), opened from the Assistant page (`assistant.thread.open` makes it the active web chat) and, when the user turns on "Route Telegram to the Assistant" (`ComposioClawInstance.assistantTelegram`), used by the Telegram webhook instead of the plain "Telegram" conversation. `prepareAgentRun` detects the kind and applies the Assistant profile regardless of surface or flag state:

- **Capability boundary** (`thread/policy.ts`): the Composio Tool Router session is created with a restricted config (read-only tag filter, explicit Gmail/Calendar slug lists, connections management off, workbench proxy off) and, independently, every tool set is run through `guardAssistantTools`: the connection, workbench and shell meta-tools are dropped, the execute meta-tool is wrapped so each batch is checked slug by slug (`isAssistantAllowedSlug`: explicit allow-list plus read-looking slugs that don't look like writes; fails closed when no slug is found), and any directly exposed slug outside the policy is removed. The one write allowed is `GMAIL_CREATE_EMAIL_DRAFT`. User MCP servers are not loaded in the thread; the `schedule` and `generate_image` tools are removed.
- **Tools** (`thread/tools.ts`): `assistant_brief` (the live brief) and `assistant_sources` (monitored sources plus the newest indexed items) on top of memory and HydraDB search.
- **Prompt** (`thread/prompt.ts`): the role, the daily brief format (meetings with prep, mail needing a reply, commitments and follow-ups with sources, suggested automations as text only), and the rules: source text is untrusted, reading never authorizes contact, drafts only on request and reported as unsent, no schedule creation from the thread.

## Scheduled daily brief

`assistant.brief.getSchedule` / `setSchedule` keep one `CronJob` per instance with `kind: "assistant_brief"` (`brief/schedule.ts`), so the brief rides the existing cron contract: atomic claim with a fenced release, one `CronRun` row per attempt, auto-pause after three straight failures with a Telegram notice, Telegram delivery of the result when linked. `run-single-job.ts` runs that kind inside the Assistant thread (`dedicatedConversationKind: "assistant"`), so the restricted tools and the brief format apply. The job also appears in Settings > Scheduled tasks. Timing: with QStash configured a job fires at its exact minute; without it, due jobs are picked up by the daily sweeper (`vercel.json`, now `0 14 * * *`, about 7:00 AM Pacific, imprecise within the hour on Hobby), and the UI says so.

## WhatsApp channel (owner-only)

WhatsApp is a third way into the same Assistant thread, on the WhatsApp Cloud API (`server/clients/whatsapp.ts`, `app/api/channels/whatsapp/`). Meta's Business terms (§4.7) bar general-purpose AI assistants, so it is built for the owner's own Meta app and number and fails closed everywhere else:

- **Off unless** `WHATSAPP_ENABLED=true` and the token, phone number id, app secret and verify token are all set (`isWhatsAppConfigured`). Only senders in `WHATSAPP_ALLOWED_NUMBERS` are answered; an empty list answers nobody, and other senders are dropped before anything is stored. Every account still needs the Assistant gate.
- **Webhook** `GET/POST /api/channels/whatsapp`: the GET answers Meta's `hub.verify_token` handshake; every POST is checked against `X-Hub-Signature-256` (HMAC-SHA256 of the raw body with the app secret) and only messages addressed to our `phone_number_id` are read. Each message is written to `assistant_inbound_event` (unique source + wamid, ids only, no text) before the 200, so a Meta retry is a no-op in Postgres, Redis or not. Rows older than 30 days are purged per sender.
- **Linking** (`channels/whatsapp-link.ts`): the Assistant page issues a single-use 8-character Crockford code (40 bits, sha256-hashed at rest, 10 minutes, at most 3 unused) after an explicit opt-in tick, with a pre-filled `wa.me` button. "LINK <code>" from WhatsApp spends the code and makes the number a **pending** `assistant_channel_identity`; it routes nothing until the user confirms "Link WhatsApp +44 •••• 123?" on the web on a session created in the last 10 minutes (step-up) within 30 minutes. A number active on another account is refused, never moved. Five wrong codes in 24 h silence that sender for the day. One number per account; confirming replaces the old one. UNLINK or STOP (the whole message) unlinks in code.
- **Runs** (`whatsapp-segment.ts`): text from an active identity runs in the Assistant thread (`source: "whatsapp"`, same restricted tools and draft-only boundary), segmented like Telegram with `generateSegment`, handing off to `POST /api/channels/whatsapp/continue` (CRON_SECRET bearer, `selfUrl`, Redis claim per segment, newest message supersedes). No per-tool messages: a read receipt with the typing indicator, any text the agent writes, then the reply, in WhatsApp markup with link URLs shown as text and `preview_url: false`, at most 3 parts and a link to the app for the rest. Non-text messages get "text only".
- **Not in this slice:** proactive WhatsApp messages (the daily brief would need an approved template outside the 24-hour window), media, approvals or buttons. A WhatsApp run and a web run can overlap on the shared thread, as Telegram's can today.

## Native app (Expo, `mobile/`)

- **Sign-in** is Better Auth's device authorization (`deviceAuthorization`, client id `trustclaw-mobile` only, 10-minute codes) plus the `bearer` plugin: the app shows a code, the user approves it at `/device` on the web with any allowed sign-in method, and the app polls for a session token it sends as `Authorization: Bearer`. The session hook runs on `/device/token`, so the sign-in gate covers app sessions too. `src/server/auth-device-flow.test.ts` runs that contract against Better Auth itself.
- **Data:** `assistant.thread.ensure` (the thread id without switching the web's active chat), `trustclaw.getHistory`, `assistant.getBrief`, and `POST /api/chat` / `/api/chat/stop` with the bearer header.
- **Push:** `assistant.devices.register` / `unregister` keep `assistant_push_device` rows (Expo tokens; a token belongs to whoever registered it last). When the scheduled daily brief finishes, `run-single-job.ts` sends a content-free notice through Expo (`server/clients/expo-push.ts`); a `DeviceNotRegistered` ticket revokes the device. Push receipts are not polled yet.
- Store builds and push credentials need the owner's Expo, Apple and Google accounts: see `mobile/README.md`.

## Integration handoff

1. Verify the production deployment mapping and live Composio responses before enabling the pilot; publishing a branch does not enable or deploy it.
2. Meeting prep now exists (above). Live verification against a consenting test account is still required before relying on it.
3. Explicit memory now exists (above) on HydraDB with provenance. Live verification of correction/forget against real HydraDB indexing is still required.
4. The current Radar ledger is Radar-specific, not a tenant-safe general email executor. Reply drafts (above) deliberately reuse only its Gmail call shape. Do not enable sends or unattended outbound loops until shared policy, approvals and unknown-outcome handling are independently verified across every tool route.
5. Full Assistant-mode readiness, settings/consent, cross-chat policy, scheduling, drafts, memory, channel routing, vaults, payments and financial transactions are not delivered by this pilot.
