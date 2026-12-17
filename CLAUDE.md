# CLAUDE.md

## Product overview

Claw (formerly TrustClaw / ThomasClaw; internal identifiers such as the `trustclaw` router, `composio_claw_*` tables and `trustclaw-*` storage keys keep the old name) - a self-hostable personal AI agent with built-in memory, Composio tools, and a Telegram bot.

## Tech Stack

- **Framework:** [Next.js 15](https://nextjs.org/docs/15/) (App Router)
- **Styling:** [Tailwind CSS](https://tailwindcss.com/docs) + [shadcn/ui](https://ui.shadcn.com/docs/)
- **Auth:** [Better Auth](https://www.better-auth.com/) with username/password login, plus optional Google social sign-in (enabled when `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` are set).
- **Server:** [tRPC](https://trpc.io/docs/) for all backend logic
- **Date/Time:** [dayjs](https://day.js.org/docs/en/installation/installation) on the client (via `~/lib/dayjs`), [moment-timezone](https://momentjs.com/timezone/docs/) on the server

When you need to look up documentation for any of these libraries, use the **Context7 MCP** (`mcp__plugin_context7_context7__resolve-library-id` → `mcp__plugin_context7_context7__query-docs`) to get up-to-date docs. For **shadcn/ui** specifically, use the **shadcn MCP** tools instead.

## Architecture

**Storage split:** Neon (Postgres) holds everything the app needs to work - users, sessions, conversations, messages, jobs, skills, settings - **and memory, which is built in** (`src/server/memory`): what a user's agent or a shared space remembers, and the text of the files, pages and app content they add. HydraDB is optional on top, as a graph over the same content: saving, finding and forgetting must work without it. **Three modes:** (1) built-in only, the default; (2) built-in plus the user's own HydraDB key, where everything is saved here first and copied there afterwards; (3) the site's own HydraDB (`HYDRADB_API_KEY` in env, what `isHydraConfigured()` means), where HydraDB is the store, as described under Memory below.

**Built-in memory:** import from `~/server/memory` only (the barrel lists the whole API), and never touch `composio_claw_memory_item`, `_passage` or `_index_removal` from anywhere else. Every function takes an owner made by `instanceOwner(instanceId)` or `spaceOwner(spaceId)`; never build an `ownerId`, and check access to a space before making its owner. An item is a `memory` (a short fact with a bucket) or a `document` (any longer text, cut into passages); ids are the caller's and saving an id again replaces it. Search is Postgres full text with no AI key and no embeddings: words are folded by `fold.ts` (accents, punctuation, the Arabic article, two-character pairs for scripts without spaces) and looked up in one GIN index, whose expression in the migration `20261216090300_builtin_memory_words` must equal `INDEXED_WORDS` in `search-sql.ts`; a passage is also found by its document's name and by "email" for "e-mail" (`extraWords`). Pass `passages: 3` when a model has to answer from a document. Room is limited per owner, counting the text and what is stored to search it, and for the whole site (`limits.ts`, `MEMORY_SITE_LIMIT_MB`: files stop there, memories `SITE_MARGIN_MB` later): machine feeds pass `auto: true`, so their oldest items make room instead of taking the user's; show `MemoryLimitError.message` as it is. Pass your transaction as the last argument when the save belongs to one; it locks the owner until it ends, so touch memory before any other row in it, and two owners always in the same order, or two requests can wait for each other. Open such a transaction with `withOwnerTransaction(owner, write)`, not `db.$transaction`: saves for one owner then wait in line inside the process instead of each holding a database connection. The tests in `memory.db.test.ts` run against a real Postgres in the test process (`tests/db/postgres.ts`, no setup); test changes to this module there, not with mocks.

**Memory screens** work in every mode. `getStatus.hydraConfigured` (in the client `useHydraOn()`, `dashboard/_components/use-hydra-on.ts`) only says whether the site has a HydraDB of its own, which the Lab, connected sources, Radar's shared-memory card and the graphs of shared spaces need. Without one, `getMemories` lists and searches the built-in store, `getMemoryUsage` fills the bar in Settings (null with a site-wide HydraDB, which has no such limit), and the context graph is drawn from what is saved: `memory-graph-load.ts` reads it, `memory-graph-built-in.ts` builds it (pure), `memory-graph-words.ts` finds the words and names that at least two items share, only by how they are written, and `memory-graph-node.ts` answers what a dot stands for. That graph is marked `builtIn: true`, which picks the words on the page; it can't tell what a word is, so never call its dots people or companies. A node's id says what it is (`memory:<id>`, `bucket:<slug>`, `word:<key>`, see `nodeId`), so two things with one name stay two nodes.

**A person's own HydraDB (mode 2):** `src/server/memory/own-index`. Only for somebody who asked for a copy of their memory there (`ComposioClawInstance.memoryCopySince`, set by saving the key through a card that says so, `copyMemory`, or by `startHydraCopy`): a key from before that was given for Ultra Agent, and then nothing is copied, searched or sent. Copying runs after a save and again in the scheduled run; `indexedAt` next to `updatedAt` says what is copied (`ledger.ts`), and forgotten items wait in `_index_removal`. Searches only take ids from it and read everything shown from Postgres, for at most 2.5 s. Everything there must keep working, in Postgres alone, when HydraDB is slow, down or refuses the key; nothing of a space is ever copied; the key never goes into a log, an error or an answer. Tests use the stand-in service in `tests/hydra` and never the real one.

This dashboard uses a **single tRPC backend** running within Next.js. Auth is handled by Better Auth with username/password. Composio is **multi-tenant on the owner's platform key** (`COMPOSIO_API_KEY` env): each user is an isolated Composio tenant via a namespaced user id (`trustclaw_<appUserId>`), so OAuth connections (Gmail/Calendar) are private per user. A per-user BYO key (`ComposioClawInstance.composioApiKey`) overrides the shared key and uses the raw app user id in the user's own workspace. **Everyone brings their own AI key.** Nothing a user does may run on a key the deployment pays for: `resolveAgentModel` (`agent/resolve-model.ts`) returns a model on the user's Claude key, on one of their custom models' keys, or throws `PRECONDITION_FAILED` saying which key to add. New instances start on `DEFAULT_MODEL` (Claude); onboarding and Settings also take one key for ChatGPT, Gemini, Kimi or DeepSeek (`connectProvider`: checks the key, picks the newest model in that provider's line, saves it as a custom model and makes it the main model). A model name typed by hand, in setup or under Custom models, is checked against the provider's own list (`provider-model-names.ts`); Settings asks for a key when there is none to check with, and can add one that isn't listed or checked anyway. The same rule covers everything else that costs money: the nightly smoke break, agent profiles and the avatar face finder use the user's model, `generate_image` their OpenAI key (`resolveImageModel`), reading aloud their Smallest.ai key. The old free `house/...` ids are retired; an instance still on one is asked for a key. `resolveJudgeModel` is the one deployment-paid path, only for the Radar and SDR judges, which are closed to everyone but the deployment's own team. Own-key rules are tested in `own-keys.test.ts`. **Company keys:** employees (`isCompanyMember`, `src/server/company/access.ts`) run on company-paid keys. The Claude presets use the user's own Anthropic key (`ComposioClawInstance.anthropicApiKey`, encrypted) when one is set; otherwise a company member gets the company `ANTHROPIC_API_KEY` (`chooseClaudeKey` in `agent/company-models.ts`, `instanceClaudeKey`/`claudeKeyFor` in `agent/resolve-model.ts`). A personal key always wins, and non-members fail closed (`PRECONDITION_FAILED`) with no shared-gateway fallback. The **company slots** (`company/gpt`, `company/gpt-mini`, `company/gemini-flash`, `company/gemini-flash-lite`; the last two are the small models) follow provider lines (`agent/house-model-line.ts`, never below the pinned model), on `OPENAI_API_KEY` / `GOOGLE_GENERATIVE_AI_API_KEY` else `OPENROUTER_API_KEY`. They are members-only: `resolveAgentModel` throws `PRECONDITION_FAILED` for anyone else, `updateSettings`/`createInstance` refuse them (`assertCompanyModelSelectable`), and `getCompanyModels` lists them only for members and only when a key is set. The smoke break's Claude voice uses the same key rule (`claudeKeySourceFor`). The Claude list is **not hardcoded**: `getClaudeModels` lists it live from Anthropic's Models API with whichever key applies (reporting `keySource`/`keyLabel`, never the key) (`server/clients/anthropic-models.ts`, cached per key for 1h in memory + Redis), so new releases appear without a deploy; with no key or on an API failure it serves a static fallback list in that file. `updateSettings`/`createInstance` accept a bare `claude-*` id only if it's in that catalog, and `resolveAgentModel` applies the catalog's `max_tokens` and native structured output to Claude models (otherwise `@ai-sdk/anthropic` caps ids it doesn't know at 4,096 output tokens and forces a JSON tool call that newer models reject). Custom OpenAI/Google models use their own BYO key (`CustomModel.providerApiKey`). **Per-user HydraDB key:** Settings → Models and keys (`#hydradb-key`, `hydra-api-key-settings.tsx`) stores a user's own HydraDB key (`ComposioClawInstance.hydraApiKey`, encrypted with `encryptSecret` like the Anthropic key) and database (`hydraDatabase`) through `getHydraKeyStatus` / `setHydraApiKey` / `clearHydraApiKey`; the key is checked against HydraDB's `GET /databases` first (`server/clients/hydradb-user-key.ts`) and the database must be one it can reach. Where the site has no HydraDB of its own it gets a copy of the person's memory once they asked for that (see A person's own HydraDB, above), and Ultra Agent's graph reads it in any case. **Coding subscriptions** (`#coding-subscriptions`, `coding-subscriptions-settings.tsx`, `src/server/harness/`): a user connects the Claude Code and Codex plans they already pay for, for Ultra Agent sessions. Claude Code is a pasted token from `claude setup-token` (`connectClaudeCode`, cleaned and shape-checked by `parseClaudeCodeToken`, `ComposioClawInstance.claudeCodeToken`, employees only via `isCompanyMember` because Anthropic doesn't let a product offer Claude plan sign-in to its users without approval). Codex is a pairing command: `startCodexPairing` mints a single-use `hsc_` code (sha256 in `codexPairHash`, 10 minutes) and returns one shell line that runs `codex login` into a throwaway `CODEX_HOME` on the user's machine and POSTs the resulting `auth.json` to `POST /api/harness/codex/connect` with the code as bearer (`connect-codex.ts`: ChatGPT sign-ins only, the code is spent in the same conditional write, stored in `codexAuth`); the server never starts a device login itself, since Codex tells users to cancel a code a website gave them. Both are encrypted with `encryptSecret`, `getHarnessConnections` returns only a hint or the account, `disconnectHarness` deletes our copy (it does not revoke at the provider), and they only work inside their own harness, never against the model APIs. Nothing reads them yet. **Memory on a site with its own HydraDB** (mode 3) lives there (`agent/tools/hydra-memory.ts`), one collection per user (`hydraCollectionFor(instanceId)`). Each memory is a HydraDB memory item with a stable id, its text as the title (the list endpoint returns titles), and `additional_metadata.bucket`. Recall for a single named bucket uses HydraDB's exact metadata filter; General (which also absorbs untagged items and deleted buckets, see `effectiveBucket`) is filtered in code after oversampling. Compaction summaries are ingested with `infer: true` and tagged General. The old `composio_claw_memory` pgvector table is no longer read (its rows were copied into built-in memory as `mem_<rowId>`); `migrateLegacyMemories` copies an instance's built-in memories into HydraDB once, and after HydraDB was off what was saved meanwhile: resumable (progress in `hydraMemoryMigrationCursor`, done flag `hydraMemoryMigratedAt`), time-budgeted per call (3s on the chat path), single-flight per process, idempotent because ids are kept; items HydraDB didn't confirm are retried, items it explicitly rejected are logged and skipped. HydraDB deletes use strict mode (`X-HydraDB-Delete-Status: strict`), so a delete that removed nothing (e.g. still indexing, 409) is an error, not a silent success. Account deletion drops the instance's whole HydraDB collections (`DELETE /databases/collections`), which also removes items still indexing. Writes and explicit searches throw so failures reach the user; per-turn recall swallows errors so a turn still answers. **Every agent run uses HydraDB memory unless the user explicitly says otherwise**: `prepareAgentRun` recalls on every run (web, Telegram, WhatsApp, cron, voice, continuation segments) and the prompt makes memory the default source; the only opt-outs are incognito and a request that explicitly says not to (`agent/memory-opt-out.ts`, narrow patterns like "answer without memory" or "don't save this"), which skips recall, the memory tools and the turn record for that request only. A recall HydraDB didn't answer (retried once when it failed fast) returns `failed: true`, and the prompt then tells the model to call `memory_search` itself instead of answering as if nothing was remembered. Settings → Memory holds the memory summary, and the **context graph** has its own page in the navigation rail (`/dashboard/graph`, the old `/dashboard/settings/memory` redirects there) with the memory list (search by meaning, bucket filter, date sections: `memory-list.tsx`, `getMemories` with `query`/`bucket`) and the **memory explorer**: a sigma.js WebGL graph of HydraDB's extracted entities (`getHydraGraph`: up to 4000 relation groups per corpus via `hydraRelationDetails`, folded by `memory-graph-build.ts` into one node per entity with type, weight and source kinds, capped at 1200 nodes / 3000 edges; sources come from our id prefixes and, for `asrc_` records and `ksapp_` app content, the Neon Sources ledger and `KnowledgeSource.appType`, in `memory-graph-sources.ts`; chunk ids it can't place are logged as shapes only), drawn top-N first with label-grid LOD, ForceAtlas2 run in animation-frame slices (the prod CSP has no `worker-src`, so no blob workers), filters by kind and source, entity search, and a side panel whose "Mentioned in" list is `getMemoryEntity` (HydraDB search for the entity). The graph opens in **3D** (`memory-graph-space.tsx`, the default; `GraphViewModeSwitch` flips to the flat sigma view and `use-graph-view-mode.ts` remembers the choice in `localStorage`, falling back to flat without WebGL): plain WebGL with no library (`space-gl.ts`: a field of stars at infinity behind everything (`space-stars.ts`, fixed directions that only turn with the camera, the one piece of backdrop), entities as matte spheres shaded in the fragment shader with no highlight and drawn farthest first, links as hairlines, the last two receding into the page colour with distance; no glow, no additive blending). The look is deliberately quiet: a selected entity gets a brand-colour ring and its name on a capsule, a hovered one a hairline ring, everything outside the focus eases back toward the page (`Scene.presence`), and a drag or scroll leaves momentum that dies away (none under reduced motion), each legend kind a cloud of its own on a sphere of centres with a force layout inside and between them (`space-layout.ts`, pure, run in frame slices, entities keep their place across filter changes; every point inside the graph is an entity), names on a 2D canvas thinned by text overlap and kept clear of the kinds' names (`space-labels.ts`), and a first-person camera (`space-math.ts`): drag orbits the point ahead, right-drag or Shift-drag looks around, wheel flies toward the cursor, W A S D / arrows and Q E move while the canvas has focus, pinch flies on touch, and a click selects an entity and flies to it. It takes the same props and `GraphCanvasHandle` as the flat canvas, so filters, search, the side panel and the zoom buttons work in both, and it only draws frames while something moves. The 3D view is the same for every scope (My graph, Company graph, a shared space, Ultra Agent). **Add knowledge** is the first button in the navigation rail (`dashboard/_components/add-knowledge-dialog.tsx`, a plus above Chat, on every page) and adds to a graph from anywhere: files or a link into the user's own knowledge (the Settings upload zone and link form, General bucket), or, for employees (`office.spaces.company`), files into the company graph through `office.spaces.uploadFile` (`uploadFileToSpace` in `spaces/items.ts`: `requireSpaceMember`, the personal upload's size and type rules from `knowledge-limits.ts`, the raw file to the space's collection under `space_file_<uuid>` with the space provenance as `additional_metadata` since a parsed file can carry no header, an `office_space_item` of kind `file`, a log line and an activity). `KnowledgeFileDrop` is the shared drop area; opened while the company graph is on screen the dialog starts on it, otherwise on My graph. The page's scope picker (`graph-scope.ts`, `?scope=me | space:<id> | ultra`) also draws a shared space or the **Ultra Agent** scope: `getHydraGraph` / `getMemoryEntity` with `ultra: true` (never with `spaceId`) read the fixed `ultra_agent` collection (`src/server/ultra-agent/collections.ts`, the same names `scripts/swarm` writes) in the caller's own database with the caller's own key (`loadUltraAgentAuth` decrypts `ComposioClawInstance.hydraApiKey` and passes it as the HydraDB client's optional `auth`, the only per-user credentials path; no key is `status: "no_key"` for the graph and `PRECONDITION_FAILED` for the entity search). In that scope only, the builder tags every node and edge with `runs`, `sessions` (`<run>:<worker>`, parsed from the evidence's `f_<run>_<worker>_p<pass>` chunk id by `finding-id.ts`), `firstAt` and `lastAt`, and returns the `runs` list enriched from the `ultra_agent_ops` run records; the explorer's Runs filter (`ultra-run-filters.tsx`, pure `ultra-run-filter.ts`) narrows the fetched graph by run, session and an inclusive local date range before the kind, source and limit filters apply. Unlike the agent path, these procedures **report** HydraDB failures rather than swallowing them, so a misconfigured context layer is visible instead of silently degrading. A space's graph in the Bot Office still uses the small SVG `EntityGraph` (`office/spaces/getGraph`, `server/office/spaces/entity-graph.ts`). **Knowledge sources** (Settings → Knowledge sources, `knowledge-service.ts`): uploaded files (≤4 MB, the Vercel body cap, sent to HydraDB as `documents`), web links (fetched server-side through the SSRF-guarded `server/clients/web-fetch.ts`, sent as a text document), and connected-app content (the agent reads it with Composio tools and calls `knowledge_ingest`, also a text document). **Two knowledge write paths** (`server/clients/hydradb.ts`, both `POST /context/ingest` with `type=knowledge` and `upsert=true`): everything the app writes itself (chat turns, activity, agent exchanges and profiles, standups and reviews, office, space and smoke break records, the Radar mirror, links and agent-ingested text) is a **plain knowledge document** via `hydraIngestTextDocument` / `hydraIngestTextDocumentBatch`: the text uploaded as a `text/plain` `.txt` file with one positional `document_metadata` entry `{ id, additional_metadata }`. HydraDB allows no other keys there and takes the title from the file name, so the title rides in the sanitised file name (`hydraDocumentFileName`, id as fallback), `doc_type` / `timestamp` / `title` / `url` are added to `additional_metadata` while it stays under the 1 KiB cap (`hydraDocumentMetadata`, the caller's tags always kept), and a `Title / Type / Date / URL` header opens the text (`hydraDocumentText`). `hydraQuery` strips that header and reads a hit's `sourceType` and `title` from `doc_type` / `title`, so readers see what they saw before. Only the connector **Sources** use `app_knowledge` (`hydraIngestAppKnowledgeBatch`, items built by `sources/app-item.ts`): `kind` (email, message, meeting, comment, custom), `provider` (the toolkit), `external_id` and `fields` whose `kind` matches, never an item-level `type`. Batch results are positional, an id with a comma is refused before sending, and an item that comes back `status: "failed"` is a failure even on a 2xx. Every source gets a stable HydraDB id and is ingested with `upsert`, so re-syncs replace instead of duplicating; links marked "keep in sync" are re-fetched by the daily cron sweeper, app sources via agent schedules. File uploads are tRPC mutations taking `FormData` - the client `splitLink` routes non-JSON inputs through `httpLink`. **App activity** also lands in HydraDB (`routers/trustclaw/activity-memory.ts`): every non-incognito assistant reply is stored as one `conversation_turn` knowledge document (`turn_<assistantMessageId>`, upserted: the user's words, the reply, and each tool call with bounded input/output) from `prepareAgentRun`'s `onFinish`, and every change the user makes (settings, skills, schedules, buckets, keys, MCP servers, custom models, personalities, knowledge sources, Telegram, Radar actions) is an `app_activity` document via `recordActivity` / `recordActivityForUser` (fire-and-forget, never throws, a stable `key` makes an update replace the earlier record). They live in the knowledge corpus, so `hydra_search` and knowledge recall find them; the memory corpus stays distilled facts only. Turns from before live recording are copied once per instance by `turn-backfill.ts` (same `turn_<id>` ids, cursor `hydraTurnBackfillCursor`, done flag `hydraTurnBackfillDoneAt`), from the daily cron, the Chat history card under Connected sources in Settings, and QStash continuations (`POST /api/knowledge/turns/continue`). **Skills** live in Postgres but are selected per turn through HydraDB once an instance has more than `SKILL_SELECTION_THRESHOLD` of them (`skill-retrieval.ts`, fails open to "send them all"). Only **image generation** still routes through the **Vercel AI Gateway** via plain string model IDs; that gateway auth uses `VERCEL_OIDC_TOKEN` on Vercel or `AI_GATEWAY_API_KEY` for local dev.

**Files, links and app text** (`knowledge-service.ts`): a `KnowledgeSource` row plus its text as a document in the built-in memory, with the row's `hydraId` as its id, saved in one transaction (`saveInMemory`), so a source is ready at once or not there; `error` on a completed row is a note, e.g. that only the first part was kept. `server/knowledge/extract-text.ts` takes the text out of every accepted type and throws `UnreadableFileError` with a sentence for the person. A PDF is read on a thread (`extract/pdf-text.mjs`, plain JavaScript because Node starts it from the source folder: `next.config.js` ships it and `unpdf` unbundled) that is stopped when it takes too long or too much memory, because a small PDF can unpack to gigabytes, and one PDF at a time per process; a DOCX is unpacked in small steps up to a limit. Keep both limits when you change this. Where the site has its own HydraDB (`isHydraConfigured()`), files go there instead and it reads them.

### Sources, approved send and the brief

What is left of the former Assistant page (`docs/assistant-what-remains.md`); the page, its restricted thread (`Conversation.kind = "assistant"`), the WhatsApp channel and the Expo app were removed, and migration `20261111100000_fold_assistant` turns old Assistant threads into ordinary chats and `assistant_brief` jobs into ordinary scheduled tasks. Table names keep their `assistant_` prefix. **Sources** (`src/server/knowledge/sources/`, router `trpc.sources.*` in `routers/sources/`, UI in Settings → Memory and knowledge under `#connected-sources`, `settings/_components/sources/`) is the opt-in ingestion pipeline for connected apps, for employees only (`canUseSources` in `sources/access.ts` is `isCompanyMember`; `sourcesProcedure`, and re-checked on every sweep and chained run, so someone who leaves stops syncing while deletions still run): one adapter per source kind with a fixed Composio read-slug allow-list, a Neon ledger (`assistant_source`, `assistant_source_record`, `assistant_sync_run`) holding checkpoints, locks, hashes and tombstones but never content, and HydraDB holding the text under stable `asrc_` ids with `upsert`. Checkpoints advance only after a page is durably recorded; the history window is `backfillDays` (7/14/30/90, or `ALL_TIME_BACKFILL` = 0 for everything since the epoch, `backfillSinceMs`), and widening it or turning on Slack's all conversations restarts the pass (`updateSource`, "Import all history" on the card); a run that stops at its time budget with more to read hands on to the next through QStash (`sources/continue.ts` `syncSourceChained`, `POST /api/knowledge/sources/continue`, CRON*SECRET bearer, at most `MAX_CHAIN_HOPS` per chain and only after a saved page), so an all-time import finishes in hours instead of a slice per daily sweep; deletions and revoked connections use HydraDB's strict delete; an employee can **share a source with the company brain** (`AssistantSource.shareWithCompany`, `sources.setCompanyShare`, `sources/company-share.ts`; Slack, Fireflies and HubSpot kinds only, never Gmail or Calendar): each record is then also upserted into the company space's collection as a `source_record` document under `space_source*<sha256(asrc\_ id)>`with provenance, tracked by`companyHydraId`/`companyHash`on the record, the checkpoint advancing only once both copies are durable (an unconfirmed company write holds it, a refused one is settled), and its copies are strictly deleted whenever the record is tombstoned or revoked, the switch goes off, the source is removed, the account is deleted, or the owner stops passing`isCompanyMember`(the switch then turns itself off;`sweepCompanyCopies`runs every sweep); a source syncs on enable, on demand and from every sweep that finds it due by its kind's`syncEveryMin` (`sources/kinds.ts`, `isSourceDue`): the daily Vercel cron (Hobby allows nothing more frequent), the standalone worker's timer (`SOURCES_SWEEP_MINUTES`, default 60, `src/workers/agent/index.ts`), or any caller of `/api/cron/trustclaw`with`CRON_SECRET`. Every document names people email-first (`src/server/knowledge/people.ts`: `parseAddressList`, `formatPeople`, `peopleTag`) and carries a `people` metadata tag, the same anchors chat turns and activity records carry, so HydraDB's graph joins one person across mail, calendar and chat. Kinds (`sources/kinds.ts`): Gmail and Calendar (K0), and from K1 `slack_channel_history`(one document per thread root with its replies, channels chosen per source in`exclusions.channels`from`SLACK_LIST_ALL_CHANNELS`, or `exclusions.allConversations`for every channel, private channel, group DM and DM the connection can read, labelled "DM with <person>"; a source with DMs can never be shared with the company brain, enforced in`setSourceCompanyShare`, `updateSource`and the sync's company writer; authors resolved through`SLACK_FIND_USERS`), `fireflies_transcripts`(one document per meeting: participants, summary, action items, transcript), and the daily HubSpot kinds`hubspot_contacts`, `hubspot_companies`, `hubspot_deals`(CRM search by last-modified, archived rows deleted) and`hubspot_notes`(recently-modified engagements, contact/company ids resolved to emails and domains per sync). Each adapter has a test with synthetic provider responses; a new kind means an adapter under`sources/adapters/`, a `SOURCE_KINDS`entry and the registry in`adapters/index.ts`. The agent's `sources_status` tool (employees) lists the sources and the newest indexed items. **Approved send** (`src/server/gmail-send/`, router `trpc.send.\*`, UI in `\_components/chat/assistant-message/send/`, behind `ASSISTANT_SENDS_ENABLED`plus`isCompanyMember`: `canUseDraftSends`): under a Gmail draft the agent created in any of the caller's conversations (`send.getAccess`, `draft-send-actions.tsx`) the user previews the draft (`send.getView`, hash of to/cc/bcc/subject/body) and taps Send once (`send.sendDraft`); Radar's publish protocol runs on the `assistant_send`ledger (hash re-check, conditional claim,`sendingAt`marker, one`GMAIL_SEND_DRAFT`, then sent / failed (retryable) / unknown (never retried)). `no-send-path.test.ts`pins`send-draft.ts`as the only module in the send path, the brief and Sources naming a send slug, reached only from`send.sendDraft`. The chat agent's own Composio tools are a separate path and can send. **The brief** (`src/server/brief/`): the agent's `daily_brief` tool (`agent/tools/daily-brief.ts`, every user, on in incognito) reads today's calendar and a bounded inbox sample with a fixed list of read slugs; the triage rules (`triage.ts`, adapted from OpenDuet, MIT, `THIRD_PARTY_NOTICES.md`) mark the obvious mail `can_wait`with a reason and the rest comes back`not_sorted`with a snippet for the chat's own model to judge. There is no brief screen, schedule card or consent card:`/brief`and`/prep`in`slash-commands.ts`fill the composer, and a daily brief is an ordinary scheduled task whose prompt calls`daily_brief`. `evals/triage`is the labelled set and runner (its model path uses`triage()`, which the app no longer calls); keep its rules check passing. Shared helpers that used to live under the Assistant: `server/clients/composio-provider.schema.ts`(provider response envelopes),`server/clients/provider-budget.ts`(bounded provider waits) and`agent/tool-slugs.ts` (the read/write slug classifier the space send check uses).

### Competitor Deal Radar

Radar (`/dashboard/radar`, spec `docs/competitor-radar.md`, redesign `docs/radar-redesign-plan.md`) is HydraDB's team dataset: `radar_*` tables, no tenant column, access through `radarProcedure` (`server/radar/access.ts`). The page is a **ranked queue**, not tier tables: `getQueue` (`routers/radar/queue-loader.ts`) lists every account with counted activity or a live CEO lead in the window, ranked by a **triage band** (Act now / Worth a look / Watch, pure `server/radar/triage.ts`) that is a presentation layer over the unchanged tiers (never stored, never posted to Slack), with **reason chips** built from stored data. **Two clocks:** tiers and CEO leads are the rolling 30 days before the last scan's `tiersAsOf`; the window control (`scan` = the rows the latest scan inserted, `7d`, `30d`, `all`, `query-helpers.ts` `windowScope`) filters activity and never changes a tier. Every account opens in one sheet (`getAccount`, `account-loader.ts`); Slack's `?company=<id>` links land there. **Actions** are rows in `radar_action` (`server/radar/actions.ts`): draft → approved → sending → sent | failed | unknown, with Radar's publish protocol on one row (conditional claim, `sendingAt` marker before the Composio call, confirm or release, never an automatic resend after an unknown outcome); the preview's hash is the approval contract (`approveAction`); R3 sends (Slack) need a preview + Approve, R2 writes (snooze, done, owner, LinkedIn touches the user did by hand) are one click, R1 drafts come from the user's own agent. **Drafting rides the agent run**: `requestDraft` starts `runAgent` on a per-account conversation (`Radar · <Company>`) with a hidden `<radar-draft-request>`; the agent gets `radar_queue` / `radar_account` / `radar_propose_action` / `radar_note` (`agent/tools/radar/`, registered only when `isRadarUser` holds) and stores drafts it never sends; "Save to Gmail drafts" executes `GMAIL_CREATE_EMAIL_DRAFT` as the user. LinkedIn touches are assisted (text + deep link + Done), never automated. **Radar is mirrored into HydraDB** (`server/radar/hydra-sync.ts`, documents rendered by the pure `hydra-documents.ts`): one shared collection `hydraRadarCollection()` (`<prefix>radar`, never per user) holds every competitor, rep, rep event, person, company, signal (with its post and comment text and the judge's verdict), CEO lead, action (with draft bodies) and scan as plain knowledge documents with ids `radar_<entity>_<rowId>` (upsert). The tick's `hydra-sync` step syncs by `(updatedAt, id)` watermark per entity (`RadarSettings.hydraSyncCursors`, lease in `hydraSyncLockedAt/By`, time-budgeted, self-continues via `requestRadarTick`), and `scheduleRadarHydraSync()` runs a short pass in `after()` from `createAction`, sent actions and ICP-fit edits so user writes are searchable at once; rows HydraDB rejects are logged and skipped, rows it doesn't confirm are retried. The agent's `radar_search` tool (registered with the other Radar tools when HydraDB is configured, on in incognito like the other reads) queries that collection with an optional `entity` filter; Settings shows the sync state (`getSettings.hydra`, `hydra-sync-card.tsx`). The first sync after deploy backfills everything from empty cursors. **Competitors are table-owned** (`server/radar/competitors.ts`, plan `docs/radar-competitors-plan.md`): `RADAR_COMPETITORS` in `config.ts` is only seeded (`seedCompetitors`, insert-if-missing, never updates or deactivates), Settings → Competitors adds (`addCompetitor`: one row, then a roster scan scoped to it via `startRosterScan({ competitorIds })`, which waives the manual spacing and records `RadarScan.competitorIds` so `selectRecheckCandidates` only re-checks that competitor's reps), edits, pauses (`active=false`: no scans, reps and history kept, never deleted) and refreshes one roster; every picker and filter reads `getCompetitors`, never the config list. **Categories** (`server/radar/categories.ts`, `radar_category` + the explicit join `radar_competitor_category`) are team-made classifications ("Memory Company", "Graph Database"): `getQueue`/`getFeed`/`getReps` take `categorySlug` (`?category=` on the page), the queue resolves it to competitor slugs, the feed and reps filter through the relation, the triage `category` chip names the most active competitor's category, and the competitor's HydraDB document carries the labels (category edits bump the competitors' `updatedAt` so the mirror re-syncs). **Roster scans run per competitor** (`planRosterRuns` emits the four employees queries per competitor, `batchNo` = competitor index, `competitorId` on the run; per-company caps in `RADAR_ROSTER.queries`) and are skipped with `budget_exceeded` when the planned worst case (`rosterPlanCostUsd`) exceeds `RadarSettings.rosterBudgetUsd`. The agent gets `radar_competitors` (read) and, outside incognito, `radar_add_competitor` (add by company URL, which starts the scoped roster scan, or update name/aliases/categories/notes; category labels are matched case-insensitively and created when new); the model never scrapes LinkedIn for people. **Account marks** (`server/radar/marks.ts`, `docs/radar-marks.md`): `radar_company.markedAs` ("in_crm" | "acted_on" | "customer" | "not_a_fit") is a permanent team decision; every list filter that uses `excludedAs: null` for accounts also uses `markedAs: null` (queue, feed, summary, escalations, CEO-lead posts and opening, the Slack digest's `CANDIDATE`), except one account's own timeline (`feedSignalWhere` with `companyId`). Marking claims the account's unposted signals `skipped:marked`; marks come from the sheet, the bulk dialog (queue, pasted CRM list via `matchCompanyList`, HubSpot via `crm-match.ts`) or the agent's `radar_mark_account`. Keep new Radar code under `server/radar/`, `routers/radar/` and the radar page folder (the old Assistant plan's D35 moves Radar behind a flag).

### Bot Office

Bot Office (`/dashboard/office`, `routers/office/`, `src/server/office/`, doc `docs/bot-office.md`) is a live pixel-art floor of every agent the user runs. The map is the page: `office-shell.tsx` fills the page area with the canvas, floats the header, filters, zoom and actions over it, and keeps the cards in a collapsible side panel (below `lg` the cards follow under the map). This app's agents are built per request from their own rows by pure mappers in `app-bots.ts`; nothing new is stored for them. **The user's agents are the residents**: every `Conversation.isAgent` (`officeAgentWhere`; History chats, the quick chat and rooms are not on the floor) is a desk in one room named Agents, `working` while `activeRunStartedAt` is fresh, `waiting` while it has open `AgentFlag`s (each one a waiting-on-you item with its detail and a Done button, `flag-done-button.tsx` → `trustclaw.resolveAgentFlag`), else `idle`, with its latest reply as the headline and the chat action opening its thread. **An agent's jobs sit with it**: a `CronJob` with `conversationId` is that agent's task (`OfficeBot.belongsTo`), its cabinet stands beside the agent's desk (`world-layout.ts` bays, up to four, the rest against the wall) and its role names the owner; `agent_heartbeat` jobs are never cabinets, the agent's panel says whether the heartbeat is on and when it last and next runs (`OfficeBot.heartbeat`, `heartbeat-line.tsx`). **Agents look like themselves**: `OfficeBot.look` (hex colour + the stored look string) is drawn on the canvas by `agent-sprites.ts` (a pixel owl in its colour with its outfit, a round two-eyed creature for a blob look; an icon look has no sprite and keeps the generated person); a picture (an uploaded avatar or a portrait) or a cast face is cut out of its background in the browser, with no AI and nothing stored (`lib/live-avatar/cutout.ts`, `avatar-heads.ts`, mounted by `avatar-loader.tsx`), and drawn by `avatar-sprites.ts`: one whose picture shows its whole body (`standsAlone`, or `AvatarRig.body` "own" / "legs", set in the avatar editor) goes about in that, any other gets its head on the office's walking body in clothes of its own colours and in DOM surfaces by `bot-face.tsx` (`AgentAvatar`). The other mappers are unchanged: `CronJob`/`CronRun` without an agent, and behind their gates connected Sources, Radar's scans and the user's `draft` actions. **Claude** is a guest in its own room only while the user has fewer than three agents (`modelGuestStays`). Outside platforms (Grok Bot) push their `status.json` to `POST /api/office/feed` with a per-user `office_` bearer token stored only as a sha256 hash (`OfficeFeed`, one per user, latest snapshot only, lenient per-field parsing in `feed-payload.ts`); changed bots are mirrored into the user's memory (the built-in one, or their HydraDB collection where the site has HydraDB) as `office_bot` knowledge documents in `after()`, and every new activity line and waiting item as its own `office_line_*` document so Grok Bot's history accumulates in memory. The floor is a Gather-style 16-bit tile map on one canvas that fits the frame whole (`office/_components/world-layout.ts` first-fit packs the lobby, a room per team and the shared rooms into rows, choosing the width closest to 1.7:1, with a station per bot: a desk for an agent, a file cabinet for a scheduled task, a data rack for a source, by `OfficeBot.kind`; `world-sim.ts` moves avatars along BFS tile paths by status, the art is a sprite atlas, not code: `office-art/` holds every sprite as a text `.px` file (Oddboro's, Apache-2.0, plus our own under `src/hydrabot/`; see its README and `THIRD_PARTY_NOTICES.md`), `pnpm office:art` compiles them into `public/office/atlas.png` + `office-atlas.json`, and `atlas.ts` draws from it; `world-tiles.ts` (floors, walls with a two-tile back face under a cap, signs), `furniture-sprites.ts`, `wall-decor.ts`, `world-light.ts` (wall shadows, window light, and `buildShade`: the dark laid over the finished frame at dawn, dusk and night by `phaseAt(hour)`, with a pool cut out for every room and every lamp the sprites mark with a `light`), `staff-sprites.ts` (people who are not agents), `fixtures.ts` and `world-render.ts` place it, and only the owls (`agent-sprites.ts`), the court, the fence and status marks are still drawn in code; the layout can stand any atlas sprite on the floor as a `prop` (`Furniture.sprite`, `variant`, `anim`), animated pieces (`isAnimated`) are redrawn every frame, and furniture south of a character is redrawn over them (`hidesWalkers`) so people walk behind desks, plants and lamps; `world-sim.test.ts` checks every station and break spot is reachable), with a player avatar steered by keys, clicks or taps that hears nearby bots' tasks as speech bubbles, hover cards, live counts on room signs, zoom and drag-to-pan; the inbox marks items new since the last visit (`localStorage`) and acts inline. **Smoke break** (`src/server/office/smoke-break/`): a nightly cron job of kind `office_smoke_break` (4 AM user time, one per instance, auto-created on first office load) where the user's agents (all of them, most recently active first, `buildAgentRoster`; each speaks on the user's own model but as itself: its name, role and standing `agentInstructions` are its persona and its lines carry its name), joined by Claude (with a key for it) only while the user has fewer than three agents, first read a shared briefing combed from memory, the knowledge layer, Radar, the week's asks and task reports (`context.ts`), then argue about the business in three parallel `generateText` rounds saved as they finish (the page plays them live; **Smoke break now** starts one), a judge returns top ideas as JSON, rows go to `office_smoke_break`, a copy to HydraDB, and the write-up is emailed through the user's Gmail (Composio `GMAIL_SEND_EMAIL`); on the map it is free time at the dumpster (4 to 6 AM for everyone who isn't working; while a night runs or with Replay, which plays each line over the agent that said it, everyone but offline bots comes out). It refetches every 15s; the agent's `office_status` tool returns the same view. Feed bots are view-only; commands for app bots reuse the existing chat and schedule mutations. **Memory ingest** (`POST /api/office/memory`, `office/memory-*.ts`): the same pass pushes everything that happens inside an outside platform (messages, routine results, documents, failures) as items; each is one document in the owner's own memory (the built-in one, or their HydraDB collection where the site has HydraDB) under a stable id (`gb_<hash>`, upsert), counts only in Neon (`OfficeFeed.memoryCount`), never into a space. **Agent passes** (`office/agent-pass.ts`, `office_agent_pass`) authenticate the feed: created from "Bring an agent", shown once, hashed, scoped (`report`), expiring 90 days after last use, rate-limited, revocable; `OfficeFeed` no longer holds a token. **Spaces** (`src/server/office/spaces/`, `routers/office/spaces/`, `docs/bot-office.md` § Spaces, panel review `docs/spaces-consensus.md`) are shared brains for a few people: invite-only (`office_space*` tables, invite links the owner makes, valid 7 days for a set number of people, owner and member roles), every read and write goes through `requireSpaceMember` in `spaces/access.ts` (non-members get NOT*FOUND, looked up per request, and again inside a write to the built-in memory, `spaces/shared-memory.ts`); with site-wide HydraDB the space's own collection (`<prefix>space*<id>`) is reachable only through a `SpaceMembership` (`spaceCollection`) or, for the feed mirror and the space smoke break job, `spaceCollectionForJob`. Members **seat** their own bots (`seatable.ts`: never the user's agents or their threads, sources or the models; an agent's scheduled tasks can be seated); other members see the safe card (name, status, headline) unless the owner's `shareWork` switch is on, which also mirrors the bot's reported lines into the space (`bot-lines.ts`, from the feed route's `after()`). Shared content is a HydraDB knowledge document (a shared source record stays an app source) with a provenance header and metadata (`documents.ts`), ids and labels only in `office_space_item`; personal memory never flows in. The agent's `space_search` tool (`tools/space-search.ts`) is the only agent read; it logs `agent_read`and arms`agent/space-send-check.ts`, which holds every write tool (Composio by verb, execute batches slug by slug, schedule/memory/knowledge/Radar writes, all MCP) for the rest of the run until the user confirms in a new message. The space smoke break (`spaces/smoke-break.ts`, job kind `office_space_smoke_break`with`CronJob.spaceId`, run by `run-single-job.ts`) reuses `smoke-break/rounds.ts`+`judge.ts`with the space's memory only, names an owner and sources per idea, emails each member from their own Gmail and writes the night back into the space. Keep Spaces code under those folders;`loadOffice(userId, now, { ensureJob: false })` is how a space reads a member's floor. **Company brain** (`spaces/company.ts`, `docs/bot-office.md` § Company brain): one space (`OfficeSpace.company`, at most one) every employee is in; an employee is a verified account passing `isCompanyMember` (`src/server/company/access.ts`: `COMPANY_EMAIL_DOMAINS`, default hydradb.com, or `COMPANY_ALLOWED_EMAILS`, with the auth domain lock in production). `ensureCompanyMembership`joins employees on their first visit (spaces list,`office.spaces.company`, every agent run), membership is re-checked per request, and there are no invites, removals or leaving. `prepareAgentRun` recalls it every turn (`recallCompanyBrain`, "From the company brain" in the prompt, skipped in incognito and on a memory opt-out); reading it doesn't arm the send check, other spaces still do. Contributions are explicit: Office notes, **Share to the company brain** on memories and chat replies (`office.spaces.shareToCompany`), `company_brain_share` on the user's request, and a connected source the employee switched to **Share with the company brain** (see Sources).

### Avatars from a picture

An uploaded picture becomes a living avatar in `avatar-editor-dialog.tsx` (folder `_components/agents/`): a **rig** (`src/lib/live-avatar/rig.ts`) marks head, eyes, mouth, nose and what sways, in fractions of the square of the photo that is kept. **Finding the face** is decided in one place, `avatar-find-face.ts`. `findFace` runs in the browser, in workers, with files from `public/face/` only: the people finder (`known-face.ts`), then the one for drawings, toys and animals (`find-drawing.ts`). What either is sure of is used as it is, and no AI is asked. Otherwise `lookCloser` has the user's own model look while they go on working (`use-closer-look.ts`, steps in `recognise.ts`, at most four `readAvatarPart` calls): its marks replace only what the user hasn't touched (`replaceFound`, `use-rig-history.ts`), and the finder's edge stays where both marked the same thing, unless that was a faint guess (`rough`). The ears and hair it names are fitted in a worker too (`fit-away.ts`). Without a key the better guess is shown as a guess, or the editor says it found nothing. Another of the user's models is asked only when the main one has no key or can't look at pictures, never because it failed, and the note then names it, also when it saw no face or failed. The levels at the top of `avatar-find-face.ts` were measured: don't lower them to make one picture work. A network's file name holds the start of its SHA-256, because browsers keep it for a year.

### Agent team rituals

The roster's agents (`Conversation.isAgent`, not soft-deleted: `team.ts` `listTeamAgents` filters `deletedAt: null`, so a deleted agent is skipped by the standup, the scorecards and the proposals until it is restored) run two team rituals (`src/server/agents/`, procedures in `routers/trustclaw/`: `getAgentTeam`, `getAgentReview`, `setAgentTeamSettings`, `rejectInstructionProposal`). Both are cron job kinds (`schedule.ts`: `agent_standup`, `30 8 * * 1-5`; `agent_weekly_review`, `0 15 * * 5`; user's timezone), one of each per instance, created once its switch is on and the user has an agent (`jobs.ts` `ensureTeamJobs`, from `getAgentTeam`'s first load and from `createAgent` / `updateAgent`; never for a user without agents). `ComposioClawInstance.standupEnabled` / `agentReviewEnabled` are the switches (`setAgentTeamSettings` → `syncTeamJobs`); they spend the user's own key, so `createInstance` starts a new account with both off, like `smokeBreakEnabled` (the column default is still on; migration `20261218090000_team_rituals_off` switched both off on older accounts where no such job existed yet, and older accounts where one runs get a notice in the bell naming it, `getAutoRuns` and `use-auto-runs.ts`, which remembers the dismissed names so that a new one shows again; the same procedure lists dated reminders from before tasks could run once, `CronJob.createdAt` null, for a second notice). An existing job keeps its expression and timezone and only its `enabled` flag follows. `run-single-job.ts` runs both like the smoke break (`isTeamJobKind` → `runTeamJob`): one segment, 230s budget, not an agent run. **Standup** (`standup/`): `runStandup` brings the "Standup" room in step (`room.ts` `syncStandupRoom`: a group chat whose `memberIds` are all agents, pointed at by `ComposioClawInstance.standupConversationId`, created on the first run, re-made if deleted; `createAgent`, `updateAgent`, `deleteAgent`, `restoreAgent` and `deleteConversation` call `syncStandupRoomMembers`), then asks each agent (at most 12, 3 at a time) through `ask.ts`: `prepareAgentRun` on the agent's own thread with `consult: { from: "Standup" }` (so every write tool is held and it can't ask onward), `source: "cron"`, `historySince` = the last successful standup (`standupSince`), a hidden prompt, `stopWhen` of 4 steps or a 40k-token cap (`bounded.ts` `tokenCapReached`), a 75s abort, and the run claim (`tryClaimRun`), so a busy agent is reported as busy. The reply is hidden in the agent's thread afterwards; the room gets the one message (`prompt.ts`: `parseStandupReply` reads `DONE:` / `TODAY:` / `NEEDS:` or `NOTHING_TO_REPORT`, `renderStandupPost` writes a section per agent). An agent with no thread activity in a week, no enabled jobs and no open flags gets "Nothing to report." without a model call (`needsStandupCall`). Each need (at most two per agent) becomes an `agent_flag` on that agent, deduped by open title (`agent/agent-flags.ts` `raiseAgentFlag`). **Weekly scorecards** (`review/`): `runWeeklyReview` covers the seven days up to the run, filed under the run's ISO week (`reviewPeriod`, `weekKey` like `2026-W46`). `load.ts` reads the agent's `CronRun`s (heartbeats split by `isQuietHeartbeat(resultText)`), its flags raised and cleared, and its thread (content for user rows only); `scorecard.ts` `computeScorecard` turns them into `ScorecardStats` (`scorecard.schema.ts`), `scorecardScore` into 0-100 (mean of run reliability and acceptance = 1 - corrected-or-regenerated / replies). A user turn is a non-cron, non-`<scheduled-task>`, non-`<agent-message>` user row; a correction is one that follows a reply and matches the narrow patterns in `corrections.ts`; a regeneration is an assistant row with `Message.regenerated` (set by `prepareAgentRun` when `regenerate`, since the chat route deletes the reply it replaces; counted from this change on). An agent with no activity that week gets no row and no model call (`hadActivity`). Otherwise the row is upserted (`agent_scorecard`, unique per agent and week; a re-run refreshes the numbers and keeps the review) and the instance's model (`instance.anthropicModel`) writes the review in one `generateText` call (`review-prompt.ts`: 16,000 output tokens, 60s, one retry on bad JSON, 40k tokens per agent): `performance`, `collaboration`, `toUser`, `toAgent`. A model that can't be resolved leaves `reviewError` and still stores the numbers. **Instruction proposals** come from the same call: at most three edits (`add` / `replace` / `remove`, with a reason and that week's evidence) that `proposals.ts` `selectNewProposals` keeps only when they apply to the current instructions (`applyEdit`) and their `proposalFingerprint` is new for that agent (`agent_instruction_proposal`, unique `(conversationId, fingerprint)`), so a rejected edit (kept as `status: "rejected"`, and listed in the next prompt) is never stored again. New proposals raise one flag (`PROPOSALS_FLAG_TITLE`), cleared by `clearProposalsFlag` once none are pending. They are applied only by the user: the Work panel calls `updateAgent` with `proposalId` and the instructions `getAgentReview` computed, and `updateAgent` re-applies the edit to the stored instructions inside its transaction and refuses anything else (CONFLICT), then marks it accepted; `rejectInstructionProposal` is the other answer. Standups and reviews are mirrored into the user's HydraDB knowledge corpus (`mirrorTeamRecord`: `standup_<room>_<day>`, `agent_review_<agent>_<week>`), fire-and-forget. UI: the Work panel's `AgentReviewSection` (scorecard, `ScoreSparkline` trend, proposals as a line diff from `review/diff.ts`) and the roster's `TeamSheet` (the two switches with Run now, and every agent's latest score side by side). Scoring, scheduling, parsing and proposal logic are pure and tested next to their files; keep new code for these under `src/server/agents/`.

### HydraDB SDR

The SDR (`/dashboard/sdr`, `server/sdr/`, `routers/sdr/`, doc `docs/sdr.md`) is the owner's outbound SDR as its own Radar-like feature (assistant plan O10). It replaces the SDR scheduled prompt jobs (`docs/sdr-tasks.md`, which stay live until each lane passes its canary). Its runs are not Assistant runs or scheduled tasks. **Access** is `sdrProcedure` (`server/sdr/access.ts`: `SDR_ENABLED` exactly "true" is the kill switch, then `SDR_ALLOWED_EMAILS` / `SDR_ALLOWED_EMAIL_DOMAINS` with no default, a verified email and the auth lock in production; NOT_FOUND otherwise). **Lanes are code, not an agent.** `lanes/` holds email outbound (SDR 1), LinkedIn outbound (SDR 3), the reply and meeting watch (SDR 5) and the daily report (SDR 4). Each calls only the Monaco MCP tools and Linear GraphQL operations listed by name for it in `SDR_LANE_CONFIG` (`server/sdr/config.ts`), through `createMonacoClient` / `createLinearClient`, which refuse any other tool, campaign, sequence action or label before calling out. Neither client has a generic call. Monaco is reached by tool name over MCP (`transport.ts`, `connectMcpClient` from `server/clients/mcp.ts`) with the SDR's own key. The only model use is `reply.ts`: one fenced, untrusted reply sorted into opt_out, interested, reply or auto_reply by the judge model (`resolveJudgeModel`), no tools, opt-outs caught by rules first. **Caps** (by default 15 LinkedIn a day and 5 a run; the email ramp 20/30/40/50 from `SDR_CAPS.email.ramp`, 10 a run) are enforced against the larger of the ledger's count and Monaco's own `total_count`. **Per-lane settings** (`server/sdr/lane-settings.ts`, columns on `sdr_lane`, edited from each lane card's Settings sheet via `sdr.updateLane`): schedule (a five-field PT cron built by `cron-schedule.ts` from the editor's window/once shape), catch-up window, per-run and per-day caps, cooldown, cards screened, look-back, titles, auto-pause threshold; null means the code default, and `resolveLaneSettings` clamps every number to `SDR_LIMITS` (`config.ts`) before the runner hands it to the lane as `ctx.limits`. The email ramp and the reserved/competitor company lists live on `sdr_settings`. **Campaigns** (`server/sdr/campaigns.ts`, the Campaigns tab): Monaco's campaigns, templates and senders are read live; the owner can point an outbound lane at a campaign (`assignCampaign`, template channel checked), pause or resume one, or launch a new one (`launchCampaign`: seed audience, campaign routed 100% to `monacoUserId`, autopilot rate or supervised, active or paused, ledger row `campaign:create:<name>` claimed first). Those use an operator client with `SDR_OPERATOR_MONACO_TOOLS`, a separate type that `SdrLaneConfig.monacoTools` cannot name, so a lane run can never touch a campaign. **The ledger** `sdr_ledger` is content-free (ids, codes, PT dates) with a unique `key` (`enrol:<campaign>:<contact>`, `stage:<issue>:<stage>`, `opt_out:<contact>`, `note:...`, `reply:...`, `report:<date>`; `store.ts`). A `failed` row may be re-claimed by exactly one run. Enrolment (`enrol.ts`) claims, makes one `enroll_contacts_in_campaign` call with an audience name unique per run, reads every person back and enqueues only its own sequences. An unreadable outcome stays `unknown` and is reconciled, never re-enrolled. **Runs** (`runner.ts`): the kill switch, then the pauses (`SdrSettings.paused` and `SdrLane.paused`; lanes are seeded paused, and manual runs ignore pauses), a lane lock, an `sdr_run` row unique per `(lane, slotKey)`, keys decrypted from `enc:v1`, preflight (`get_me` must return `SdrSettings.monacoUserId`; Linear `viewer`), the lane, then finalize. Finalize derives `succeeded` / `failed` / `blocked` from the report (`outcome.ts`). A CHECK constraint on `sdr_run` stops a failed or blocked row from reading as succeeded. Lanes auto-pause after 3 failed runs; blocked runs don't count. Each run has a token budget (`SdrLane.tokenBudget`, default 1.2M, the old outbound run's cost) checked before every model call, and stays in one function (270 s budget, screening stops 75 s early). **Scheduling** (`schedule.ts`, `slots.ts`): QStash schedules `sdr-<lane>` (`CRON_TZ=America/Los_Angeles`) POST `{lane}` to `/api/sdr/run`, and a fire maps to its PT slot key. The daily Vercel cron hits `/api/sdr/sweep` (backstop: runs today's missed slot once, closes stale runs, re-arms the schedules); self-hosted, the worker sweeps every 5 minutes. Run now and the backstop dispatch through `requestSdrRun` (QStash `publishSelfPost`, else a bearer POST). Keep SDR code under those folders; a new lane means a `SDR_LANE_CONFIG` entry, a function in `lanes/`, the runner's `LANES` map and a canary step in `docs/sdr.md`.

### The Lab

The Lab (`/dashboard/lab`, `src/server/lab/`, `routers/lab/`) exists only with a site-wide HydraDB (otherwise the page is a 404 and nothing links to it). It answers the same question two ways over the same HydraDB data and keeps the difference: **graph** is the full pipeline and **vector** is HydraDB's own similarity search with the graph off (`hydraQueryDetailed` in `server/clients/hydradb.ts`: graph = `mode: "thinking"` + `graph_context`, vector = `mode: "fast"`, `alpha: 1`, `graph_context: false`, `query_forceful_relations: false`; it returns the passages with stable chunk ids, the `query_paths` as entity chains, the relation and entity counts, and HydraDB's reported latency). There is no second database. `compare.ts` (pure) turns the pair into `ComparisonMetrics` (passages shared / only graph / only vector, same top passage, paths, hops, relations, entities, extra passages, both latencies) and `outcomeOf` names the result without favouring a side (`graph_more`, `vector_more`, `different`, `same`). Each comparison is one `lab_comparison` row: the query and numbers only, never passages, so opening a row (`lab.replay`) runs the pair again against HydraDB as it is now and says when the numbers have moved since. **Sources:** `lab.run` (the room's Compare box, `surface: "manual"`, My graph or, for employees, the company brain via `labCollection`) and background sampling (`sample.ts` `sampleLabComparison`, called from `prepareAgentRun` after recall for the personal and company recalls: `LAB_SAMPLE_RATE` of them, default 0.1, 0 turns it off, at most 40 a day per account, skipped for incognito, memory opt-outs and heartbeats, fire-and-forget, never throws). **Who sees what** (`routers/lab/access.ts` `visibleComparisons`): a personal row only its owner, a company row every employee, and `lab.getSummary` counts every row because it returns numbers only. There is no judge and no rating yet: the room reports what each side returned, not which answer is better. UI under `dashboard/lab/_components/` (`lab-room.tsx`, `lab-ask.tsx`, `lab-result.tsx`: the drawing `lab-trace.tsx` on top (an SVG laid out by the pure `lab-trace-layout.ts`: the question on the left, the entities it landed on, then one column per hop, revealed column by column, with a Vector only switch that shows the question reaching its passages and following nothing; a reconstruction from the returned paths, not a live trace of HydraDB's traversal), then the two sides with `lab-paths.tsx`, `lab-summary.tsx` + `lab-outcome-bar.tsx`, `lab-log.tsx`, `lab-detail-sheet.tsx`; wording and formatters in the pure `lab-format.ts`). Keep Lab code under those folders.

### MCP connector

Claw is a remote MCP server (`/api/mcp`, `src/server/mcp/`) that a user adds in claude.ai (Settings → Connectors → Add custom connector, URL `https://<host>/api/mcp`) so Claude can read and write **their own** memory (built in, or the site's HydraDB). **Transport:** stateless Streamable HTTP with JSON responses (`handler.ts`, the SDK's `WebStandardStreamableHTTPServerTransport`): every POST resolves its bearer token, builds a fresh `McpServer` (`server.ts`) whose tools close over that principal, and answers; GET/DELETE are 405; `maxDuration` 60. No token or a bad one is a 401 with `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/api/mcp"`. **Scoping:** `resolveMcpPrincipal` (`principal.ts`) looks the access token up in `oauth_access_token` (expiry, disabled client, the sign-in gate via `userPassesSignInGate` in `auth.ts`, an instance), and tools read the instance only from it; no tool input names a collection or user. **Tools** (`tools/`, one per file with its `.schema.ts`, `title` + `readOnlyHint`/`destructiveHint` annotations): `search_memories` (bucket filter via `searchMemories`, else one unfiltered memory query), `search_knowledge` (the knowledge corpus `hydra_search` reads), `list_memory_buckets`, `save_memory` (`storeMemory` with provenance `origin: mcp_connector`, `source: mcp:<client>`, `authorized_by`, `authorized_at`, plus `recordActivity`; an unknown bucket is an error, never a silent General), and for employees only `search_company_brain` (read-only, `requireCompanyMembership` + `searchSpace` per call). No sends, no deletes. **OAuth** is Better Auth's `mcp` plugin (`oauth-plugin.ts`, tables `oauth_application` / `oauth_access_token` / `oauth_consent`) narrowed by `oauth-hooks.ts`: registration (`/api/auth/mcp/register`, DCR) only accepts redirect URIs on the allow-list (`oauth-policy.ts`: `https://claude.ai/api/mcp/auth_callback`, its claude.com twin, loopback, and `MCP_OAUTH_REDIRECT_URIS`); the plugin's `/mcp/authorize` (which would issue a code to any signed-in user without asking) redirects to our consent screen, and `/oauth2/consent` and `/mcp/get-session` (which returns refresh tokens) are 404. **Codes come only from the consent screen** `/oauth/authorize` (inside `(authenticated)`, so sign-in comes first and returns with the request): it validates the client, the exact registered redirect URI (errors before that are shown, never redirected), S256 PKCE and an RFC 8707 `resource` equal to this origin's `/api/mcp`, then `mcp.authorize` re-checks the sign-in gate and writes the code in the token endpoint's verification format (`authorization-code.ts`, pinned by `oauth-flow.test.ts`, which redeems it through the real endpoint), plus an `oauth_consent` row and an `integration` activity. Tokens: access 1h, refresh 30 days, always `offline_access`; a refresh retires the old refresh token after a 60s grace and prunes the user's expired rows (after hook). "Sign out everywhere else" (Settings > Account) ends them all, and codes not exchanged yet (`mcp.disconnectApps`). The `/api/auth` route wraps `/api/auth/mcp/*` in `mcpOAuthResponse` (CORS for browser clients like the MCP Inspector, and 401 `invalid_grant` rewritten to 400). **Discovery** is served per request from the request's origin (`originFromHeaders`), so the production alias, a preview and localhost each describe themselves: `/.well-known/oauth-protected-resource` (+ the `/api/mcp`-suffixed form Claude probes first) and `/.well-known/oauth-authorization-server`; there is no CIMD support, so Claude falls back to DCR. `src/app/.well-known/**` is listed in `tsconfig.json`'s `include` because `**/*.ts` skips dot-folders. Keep connector code under `src/server/mcp/`, `routers/mcp/` and `app/(authenticated)/oauth/`.

### tRPC (Backend)

- Runs within the Next.js app (`src/server/api/`)
- Handles all data fetching, mutations, and business logic
- Access via `trpc.*` hooks from `~/clients/trpc/react`
- Composio SDK calls happen inside tRPC procedures via `getComposioForUser(userId)` / `getComposioForInstance(instanceId)` from `~/server/clients/composio`, which loads the caller's per-user key and throws a clean `PRECONDITION_FAILED` if none is set

### Better Auth

- Server config at `src/server/auth.ts`
- Route handler at `src/app/api/auth/[...all]/route.ts`
- Client module at `src/clients/auth/react.tsx` (exports `authClient` from `better-auth/react`)
- Username/password login via Better Auth; optional Google OAuth (`socialProviders.google`, gated on `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`)
- Registration is open by default; `SIGNUP_RESTRICTED="true"` enables the gate. `BASE_ALLOWED_DOMAINS` in `auth.ts` is empty (no hardcoded domain); `ALLOWED_EMAIL_DOMAINS` (comma-separated) is the sole domain allow-list and gates account creation for BOTH password and Google via a `databaseHooks.user.create.before` hook, so social login can't bypass the `SIGNUP_INVITE_CODE` cell gate. When `ALLOWED_EMAIL_DOMAINS` is set it ALSO gates **sign-in**: `databaseHooks.session.create.before` refuses every session (password, username, Google, Vercel) for emails outside it and `ALLOWED_EMAILS` (password paths throw, OAuth returns `/login?error=unable_to_create_session`), and off-domain sign-ups are refused. Opt-in stricter controls: `AUTH_DOMAIN_LOCK=true` (no password sign-up, unverified users denied, no SSO linking onto unverified password accounts, Google `hd` decides `emailVerified`), `AUTH_SSO_ONLY=true`, `GOOGLE_HOSTED_DOMAIN` (`hd` hint) and `SSO_VERCEL_*` ("Sign in with Vercel"). The decisions are pure functions in `src/server/auth-gate.ts`. With all of these unset, behaviour is unchanged, except that Google and Vercel make an account only for an address they have confirmed (`decideSignUp`), or its real owner would later be let into a stranger's
- **Connecting Google (or Vercel) to a password account:** from the sign-in page it is refused while the account's email is unverified (`decideAccountLink`), because anyone can register somebody else's address. Signed in, the person does it in Settings > Account (`sign-in-settings.tsx`, Better Auth's `/link-social`) with any account the provider has verified, whatever its address (`allowDifferentEmails`, which only that route reads); `connectingFromSettings` in `auth.ts` checks that whoever started it is still the one signed in, and with `ALLOWED_EMAIL_DOMAINS` the connected address has to be allowed too. The account keeps its own email, and `emailVerified` is set only when the two are the same: staff areas and the domain lock trust it, so never set it for another address. `getSignInWays` says what gets a person in and which address is connected (read from the encrypted id token); the account delete hook uses it so that nobody disconnects their only way in, nor takes off a password, which `decideAccountLink` goes by. Settings shows this card and "Sign out everywhere else" also to somebody without an agent. A lost or late answer from Google comes to `/login?error=state_mismatch` or `please_restart_the_process` (`onAPIError`), which sends a signed-in person on to Settings
- **An empty account made by mistake:** "Continue with Google" with an address no account has makes a new account, which holds that Google account. The page its setup opens with offers the way out (`other-account-link.tsx`): `removeEmptyAccount` deletes it if `emptyAccountProvider` (`src/server/empty-account.ts`) finds nothing in it, and leads to Settings through the sign-in page, with `?connect=google`: that page then leaves out the Google button, which would make another empty account. Connecting itself comes back with `?connected=google`. A new table that names its person by a relation to `User` counts by itself; one that only keeps their id has to be added there
- Session model: `{ user, session }` (no org/project)
- **Mac app:** Claw installs as a Safari web app (File > Add to Dock, macOS Sonoma or later); there is no native shell. `src/app/manifest.ts` gives it its name, `start_url` `/dashboard`, `scope` `/` (every page and sign-in redirect stays in the app, other sites open in the default browser), `display: standalone`, Dock and File-menu shortcuts, and the icons, which macOS reads from the manifest, not `apple-touch-icon`: opaque full-square PNGs `public/app-icon-{192,512,1024}.png` (macOS applies its own rounded mask). Safari copies the site's cookies into the app once, when it is added, and the two cookie jars are separate from then on, so the reliable route is to add it while signed in; the session is 30 days, refreshed daily on use. Settings > Account has the install card (`mac-app-settings.tsx`, `#mac-app`; where the viewer is comes from the pure `src/lib/mac-app.ts` via `useMacAppPlace`: in the app, Safari on a Mac, another Mac browser, or not a Mac, when it renders nothing).

```
┌─────────────────────────────────────────────────────────┐
│                    Next.js Dashboard                    │
├─────────────────────────────────────────────────────────┤
│  tRPC Client          │       Better Auth Client        │
│  ~/clients/trpc       │       ~/clients/auth            │
└──────────┬────────────┴──────────────┬──────────────────┘
           │                           │
           ▼                           ▼
┌──────────────────────┐    ┌─────────────────────────────┐
│   tRPC Server        │    │     Better Auth Server      │
│   (Next.js API)      │    │   src/server/auth.ts        │
│                      │    │   + username/password       │
└──────────────────────┘    └─────────────────────────────┘
```

## Principles

- **Co-location:** Related files live together. Skeletons with components (`.skeleton.tsx`), schemas with procedures (`.schema.ts`). Find everything in one place.
- **Type safety end-to-end:** Zod schemas define the contract, TypeScript enforces it. No `any`, no `unknown`, no guessing. Import types from their source (`RouterOutput`, schema types).
- **One thing per file:** One component, one procedure, one schema per file. Easy to find, easy to maintain, easy to delete.
- **Optimize performance:** Leverage prefetching, pulling session information from the server.
- **Mobile-first:** Every page and component MUST be responsive and usable on mobile screens. Design for small screens first, then enhance for desktop with responsive Tailwind breakpoints.

## Repo structure

```
src/
├── app/                          # Next.js App Router
│   ├── api/
│   │   ├── auth/[...all]/        # Better Auth route handler
│   │   └── trpc/                 # tRPC route handler
│   ├── (authenticated)/          # Protected routes (redirects to /login if no session)
│   │   └── dashboard/            # Main authenticated area
│   │       ├── page.tsx
│   │       ├── settings/
│   │       └── ...
│   └── <route>/
│       ├── page.tsx              # Page component
│       ├── layout.tsx            # Optional layout
│       └── _components/
│           ├── <name>.tsx            # Page-specific components
│           ├── <name>.schema.ts      # Optional form schema
│           └── <name>.skeleton.tsx   # Optional skeleton
├── clients/                      # Clients (trpc, auth)
├── components/
│   ├── ui/                       # Base shadcn primitives
│   └── core/                     # Shared core components
└── server/
    ├── auth.ts                   # Better Auth server config
    ├── api/
    │   ├── trpc.ts               # Procedure definitions
    │   ├── root.ts               # Root router
    │   └── routers/
    │       └── trustclaw/
    │           ├── index.ts              # Router definition
    │           ├── <procedure>.ts        # Procedure implementation
    │           └── <procedure>.schema.ts # Zod schemas (input, output)
    └── clients/                  # clients used in trpc procedures/context
```

## Commands

- `pnpm install` - Install dependencies
- `pnpm dev` - Run dev server
- `pnpm build` - Build for production (`prisma generate && next build`)
- `pnpm lint` - Run linting
- `pnpm auth:generate` - Generate Better Auth client types via Better Auth CLI

## Full Stack Development Rules

### Pages

- Pages live in `src/app/<route>/page.tsx` (Next.js App Router)
- Page-specific components go in a sibling `_components/` folder

### Components

- MAXIMALLY use shadcn primitives from `~/components/ui`.
- Page/feature-specific components in `_components/` alongside `page.tsx`
- Shared components (error screen, error boundary, toast, virtualized lists) in `components/core/`
- One component per file - _never_ stack multiple components
- Draw what an agent wrote with `AnswerMarkdown` (`chat/assistant-message/answer-markdown.tsx`) only. Text it read can plant an address that carries the chat's contents out, so nothing in it may load by itself: outside pictures become links. The same goes for `img-src` in `next.config.js`: pictures come from the app itself, `data:` or `logos.composio.dev`

### Icons

- ALWAYS import icons from `lucide-react` - this is the icon library used by shadcn
- NEVER use other icon libraries (e.g., `react-icons`, `heroicons`, `@phosphor-icons`)
- Browse available icons at https://lucide.dev/icons

  ```typescript
  import { Plus, Trash2, Settings, ChevronRight } from "lucide-react";

  <Button>
    <Plus className="h-4 w-4" />
    Add Item
  </Button>
  ```

### Shadcn Primative Components

- Use the shadcn mcp to discover new primatives
- Use the shadcn command line to add/update primatives to `~/components/ui`

### Links & Navigation

- NEVER use raw `<a>` tags for internal navigation - use `<Link>` from `next/link`
- NEVER use `window.location` - use `useRouter()` from `next/navigation` for programmatic navigation
  - Exception: changing who is signed in (`login-page.tsx`, `redirect-to-login.tsx`, `lib/leave-page.ts`) must be a full page load, or the next person sees what the router and query cache kept. Finishing setup (`onboarding-client.tsx`) is one too, because `router.refresh()` sometimes left the wizard up

### State Management

- Prefer derived state and tRPC query data over `useState`/`useEffect` mirrors
- **Query/mutation states:** use `{ isLoading, error, data }` from tRPC hooks
- **Form states:** use `react-hook-form` with Zod + shadcn Form component
- **Auth/session states:** prefer passing session information from server components, fall back to `authClient.useSession()` from `~/clients/auth/react`
- **Complex real-time state:** use best judgement - Zustand is acceptable for features like streaming chat where you need a shared store with fine-grained updates across multiple components

### Session Data

When rendering data that's already available on the server (e.g., session data like user email), pass it as props from server components instead of fetching/hydrating on the client:

```typescript
// page.tsx (server component)
import { authServer } from "~/clients/auth/server";

export default async function Page() {
  const result = await authServer.getSession();
  if (result.status !== "authenticated") return null;

  const { user, session } = result.session;

  return (
    <Dashboard
      userEmail={user.email}
      userName={user.name}
    />
  );
}
```

### Types/Props

- NEVER create "types" files for props
- Import `RouterOutputs` from `~/clients/trpc` for tRPC prop types:

  ```typescript
  import type { RouterOutputs } from "~/clients/trpc";

  type Tool = RouterOutputs["tools"]["getList"]["items"][number];
  ```

### Schemas & Forms

- Frontend forms MUST import schemas from `.schema.ts` files
- Exports: `<name>Input`, optionally `<name>Output`
- Also export inferred types: `type <Name>Input = z.infer<...>`
- Never duplicate Zod schemas between frontend and backend
- Never re-write types -- always infer the types directly!!

**tRPC mutation forms** - import schema from the procedure's `.schema.ts` in `server/api/routers/`:

```typescript
import {
  createItemInput,
  type CreateItemInput,
} from "~/server/api/routers/items/createItem.schema";
```

### tRPC Procedures

- One procedure per file
- Procedure exports: `publicProcedure`, `protectedProcedure`
- Register routers in `src/server/api/root.ts`

### Mutations

**ALWAYS HANDLE ERRORS, LOADING AND SUCCESS STATES AS FOLLOWS:**

- Errors: use `trpcToastOnError` (drop-in `onError` callback) or `showTrpcErrorToast(error)` (manual in catch blocks) from `~/components/core/toast-notifications`
  - NEVER use generic `showErrorToast` for mutation errors - always use the typed `trpcToastOnError` / `showTrpcErrorToast`
- Loading: optimistic updates (`utils.setData`) where appropriate, `<Spinner/>` from `components/ui` otherwise
- Success: call `utils.invalidate()` for affected queries

**ALWAYS use `mutateAsync`, NEVER use `mutate`.** This ensures consistent async/await error handling and avoids silent failures.

**tRPC mutation error handling example:**

```typescript
const utils = trpc.useUtils();
const createItem = trpc.items.create.useMutation({
  onError: trpcToastOnError,
  onSuccess: () => void utils.items.list.invalidate(),
});

// With try/catch for custom logic
try {
  await createItem.mutateAsync({ name: "New Item" });
  showSuccessToast("Item created");
} catch (error) {
  showTrpcErrorToast(error);
}
```

### Queries

**ALWAYS HANDLE ERRORS, LOADING AND SUCCESS STATES AS FOLLOWS:**

- Errors:
  - use `<ErrorDisplay />` from `components/core` with refetch button for page-wide failures
  - show user friendly error message that stylistically matches for other types of query failures
- Loading: use co-located skeleton components (see below)
- Success: render the data

**Refetch behavior:** Use TanStack Query's declarative options instead of `useEffect` + `invalidate()`:

- Need fresh data on mount (e.g., after in-app navigation)? Use `refetchOnMount: "always"` - not a `useEffect` that calls `utils.*.invalidate()`
- Need fresh data on window focus? Use `refetchOnWindowFocus: true` (default) or `"always"` for critical real-time data - never disable with `false` unless there's a strong reason
- When effects depend on query data and `refetchOnMount: "always"` is set, guard with `!isFetching` to avoid acting on stale cache before the refetch resolves

### Error Handling

Two error components in `components/core/` serve different purposes:

- **`<ErrorBoundary>`** - Catches unexpected runtime crashes in client components. Wrap any client component subtree that could throw during rendering (e.g., components parsing dynamic data, complex interactive widgets). Prevents a single crash from taking down the entire page. Accepts an optional `fallback` prop for custom crash UI.

  ```typescript
  import { ErrorBoundary } from "~/components/core/error-boundary";

  // In a page or layout wrapping client components
  <ErrorBoundary>
    <ToolsList />
  </ErrorBoundary>

  // With custom fallback
  <ErrorBoundary fallback={<p>Failed to load tools.</p>}>
    <ToolsList />
  </ErrorBoundary>
  ```

- **`<ErrorDisplay>`** - For expected/handled error states (failed queries, API errors). Use when you have an `error` from a query/mutation hook and want to show a user-friendly message with a retry action.

**When to use which:**

| Scenario                                  | Component                       |
| ----------------------------------------- | ------------------------------- |
| Query/mutation returns an error           | `<ErrorDisplay>`                |
| Component might crash during render       | `<ErrorBoundary>` wrapping it   |
| Page-level data fetch failure             | `<ErrorDisplay>` with "refresh" |
| Isolating risky client component subtrees | `<ErrorBoundary>`               |

### Prefetching

Maximally use prefetching to improve client performance!

**Prefetching tRPC queries** - add prefetch in `page.tsx` server component, consume in client components:

```typescript
// page.tsx (server component)
import { trpcServer } from "~/clients/trpc/server";

export default async function DashboardPage() {
  // void = fire-and-forget, warms cache without blocking render
  void trpcServer.api.tools.getList.prefetch();

  return (
    <trpcServer.HydrateClient>
      <ToolsList /> {/* trpc.*.useQuery picks up cached data, or shows loading if still fetching */}
    </trpcServer.HydrateClient>
  );
}
```

**Prefetching pages** - `<Link>` auto-prefetches in viewport. Otherwise, for common user flows/navigations, leverage `router.prefetch(..)`. Learn more at https://nextjs.org/docs/app/guides/prefetching

### Skeletons

- Components needing loading states have a sibling `.skeleton.tsx` file
- Skeleton mirrors the component's layout using `<Skeleton />` from `~/components/ui/skeleton`
- Example: `user-card.tsx` → `user-card.skeleton.tsx`

  ```typescript
  import { Skeleton } from "~/components/ui/skeleton";

  export function UserCardSkeleton() {
    return (
      <div className="flex items-center gap-3 p-4">
        <Skeleton className="h-10 w-10 rounded-full" />
        <div className="space-y-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-3 w-24" />
        </div>
      </div>
    );
  }
  ```

### Auth

- Protected pages go inside `app/(authenticated)/` - auto-redirects to `/login` if no session
- Better Auth manages client session state internally (no `SessionHydrator` needed)
- Session model is `{ user, session }` - there is no org or project concept

**Server components:**

```typescript
import { authServer } from "~/clients/auth/server";

// Get session with detailed status
const result = await authServer.getSession();
if (result.status === "authenticated") {
  const { user, session } = result.session;
}
```

**Client components:**

```typescript
import { authClient } from "~/clients/auth/react";

// Access session (Better Auth manages state internally)
const { data } = authClient.useSession();
const user = data?.user;
const session = data?.session;
```

**Username/password sign-in:**

```typescript
import { authClient } from "~/clients/auth/react";

await authClient.signIn.username({
  username: "user",
  password: "password",
  callbackURL: "/dashboard",
});
```

**Logout:**

```typescript
import { authClient } from "~/clients/auth/react";

await authClient.signOut();
```

### API Calls

- All data fetching goes through tRPC: use `trpc` from `~/clients/trpc` (e.g., `trpc.*.useQuery()`)
- NEVER use raw `fetch` for API calls
- Composio SDK calls happen server-side inside tRPC procedures via the per-user helpers in `~/server/clients/composio` (`getComposioForUser` / `getComposioForInstance`) - no shared/global key

**tRPC queries:**

```typescript
import { trpc } from "~/clients/trpc";

const { data, isLoading, error } = trpc.health.ping.useQuery();
```

**tRPC infinite queries:**

```typescript
import { trpc } from "~/clients/trpc";

const { data, isLoading, error, hasNextPage, fetchNextPage } =
  trpc.items.list.useInfiniteQuery(
    { limit: 50 },
    {
      getNextPageParam: (lastPage) => lastPage.nextCursor,
    },
  );
```

**tRPC mutations:**

```typescript
import { trpc } from "~/clients/trpc";

const utils = trpc.useUtils();
const createItem = trpc.items.create.useMutation({
  onSuccess: () => {
    void utils.items.list.invalidate();
  },
});

// usage
//await createItem.mutateAsync({ name: "New Item" });
```

**Chat streaming (Route Handler, NOT a tRPC subscription):**

Agent chat streams through a dedicated Route Handler at `app/api/chat/route.ts` using the AI SDK's UI message stream, not tRPC. The client consumes it via `useChat` from `@ai-sdk/react` with a `DefaultChatTransport` pinned to the conversation (see `_components/use-chat-hook.ts`). Key properties of this path:

- The run is driven server-side by `after(driveRunSegment(...))` - the PROMISE form, so the driver (hard deadline, stop poll, persistence, handoff) starts with the run. `after(() => ...)` only runs once the response has finished streaming: while a viewer watched, nothing was armed and a long step ran into the 300s kill. The run survives the viewer disconnecting; reconnection goes through the resumable-stream store (`app/api/chat/stream-store.ts`, Redis-backed) via the route's GET handler. The UI stream's `onError` fires for every failed TOOL call too, so it only formats text and is never a run-failure signal (that ended long runs at their checkpoint). A failed or interrupted tool call is persisted as `state: "output-error"` + `errorText` (`step-parts.ts`), never left `input-available` (which the chat renders as running forever); `reconstructMessages` replays it to the model as `{ error }`.
- Stop is explicit: `POST /api/chat/stop` aborts a run in the same process directly; for a run on another instance it moves the claim to a **stop marker** (`stopMarker` = claim - 1ms, `markRunStopped` in `run-registry.ts`) that the run's driver polls in the DB (1.5s), plus a Redis `abort:<conversationId>` flag when Redis is configured (prod Redis has been unusable, so the DB marker is what works). It then waits (≤8s) for the run to clear the marker before answering so the client's refetch shows it idle. The marker is still a fresh claim, so a new send can't race the winding-down run, a handoff after it fails its conditional claim, and `markRunEnded(id, claimedAt)` clears the claim or its marker. The Redis flag's value is the run's claim time, so a stale stop can't abort the next run. Tool calls go through `settleOnAbort` (`agent/settle-on-abort.ts`) because Composio/MCP tools ignore the abort signal and the agent loop would otherwise wait for them.
- A run that fails keeps what it had: `driveRunSegment` saves the finished tool calls and the text so far, then the error sentence (`withNotice`).
- Files attached to a message are kept as `ChatAttachment` rows and its pictures are served to their owner by `app/api/attachment/[id]` (see `agent/CLAUDE.md`).
- Run claims are atomic per conversation (`agent/run-registry.ts` + `Conversation.activeRunStartedAt`).
- Long runs are **segmented** (`agent/run-segments.ts`): Vercel Hobby hard-kills a function at 300s with after() work included, and a kill skips all cleanup (nothing persisted, chat stuck "thinking"). Each segment stops starting steps at 200s, aborts a still-running step at 255s, persists its work, then the shared driver (`app/api/chat/drive-run.ts`) POSTs `/api/chat/continue` (CRON_SECRET bearer, addressed to `NEXT_PUBLIC_APP_URL`, see `clients/self-url.ts`). That route hands the claim over (`handOffRun`, conditional on the old claim) and runs the next segment in after() from the persisted transcript plus a hidden continuation prompt, up to `MAX_RUN_SEGMENTS`. Segments watch their own and the previous claim for stops. Never raise a segment budget past the route's `maxDuration`.
- **Cron and Telegram runs are segmented the same way**, with `agent/generate-segment.ts` (the `agent.generate()` twin of `driveRunSegment`: same budgets via `segmentStopConditions` + `decideSegmentEnd`, keeps the completed steps when the hard deadline aborts a step). Cron (`server/cron/run-single-job.ts`) runs one account's jobs one at a time (the sweep passes the rest as a `queue`; `server/cron/dispatch.ts`), loads only answered turns of the shared Scheduled tasks conversation written since the run started (`historySince` = the run's `now`, so a run never carries every past run as context; `dropUnansweredUserTurns`, so an overlapping manual run's prompt is never picked up), keeps the `CronRun` row "running" across segments and hands off to `POST /api/cron/trustclaw/continue`, which re-stamps the job lock only from the previous segment's stamp (`handOffCronLock`: fenced on `invocationId` + `lockedAt`, which also keeps the lock fresh past the 10-minute stale reclaim); finalize, auto-pause and Telegram delivery happen once, on the last segment, and a chain that ends unfinished (cap, stall, failed handoff) is a failed run that counts toward `AUTO_PAUSE_THRESHOLD`. The worker (`continueInline`) runs the segments in-process. Telegram (`app/api/telegram-webhook/telegram-segment.ts`) hands off to `POST /api/telegram-webhook/continue`, which ends the chain if a newer message superseded it (`getTelegramActive`) and claims each segment once in Redis (`claimTelegramContinuation`); progress messages go out per step, the closing reply or pause notice only when the chain ends. Both continue routes are CRON_SECRET-bearer gated, dev included, and addressed like the chat's (`server/clients/self-url.ts`: `VERCEL_PROJECT_PRODUCTION_URL` on Vercel, else `NEXT_PUBLIC_APP_URL`); later segments run `prepareAgentRun` with the hidden `CONTINUE_PROMPT` and `recallQuery` = the task.

- **Action cards and the composer:** a tool result the user can act on renders as a card instead of the plain chip (`ToolCallSegment` picks it): `schedule` results (`tool-results/schedule/schema.ts`, `schedule-card.tsx` + `schedule-job-row.tsx`: live state from `getCronJobs`, Pause/Resume, Run now, Delete, and Restore once the job is gone via `createCronJob`) and `memory_save` / `memory_delete` results (`tool-results/memory/schema.ts`, `memory-card.tsx`: Forget via `deleteMemory`, Undo via `saveMemory`). A failed or unrecognised result falls back to the chip. The agent's `schedule` tool has `create | list | update | pause | resume | delete` and returns the job's expression, prompt and timezone on every change so the card can undo it; `memory_delete` (ids come from `memory_search`) is a write tool for the space send check. **Each chat is its own agent** (`agent/chat-agent.ts`): `Conversation.personalityId` and `memoryBucket` override the instance's `activePersonalityId` / `activeMemoryBucket`, which are now only the defaults a new chat is stamped with (`createConversation`); null follows the default (every chat from before, and the cron and Telegram threads), and `personalityId` "none" means no personality in that chat. `prepareAgentRun` and the memory flush resolve them through `resolveChatAgent`; the composer's controls write them with `setConversationAgent` (`use-chat-agent.ts`) and the sidebar shows the chat's personality avatar. Model and incognito are still instance-wide. **Ultra Agent** is a switch in the composer's context row (`chat/ultra-agent-toggle.tsx`, state in `ultra-agent-store.ts`: one conversation id, never persisted, off again when the conversation changes): without a saved HydraDB key (`getHydraKeyStatus`) it opens a dialog that links to `/dashboard/settings?tab=models#hydradb-key` and stays off. The swarm engine is not built yet: the switch changes nothing that is sent, the message runs as a normal agent, and the composer says so while it is on. **Agents are the roster** (`dashboard/_components/agents/`): a chat with `Conversation.isAgent` is a named, long-lived agent with a character drawn by `AgentAvatar` (`agentColor` plus a look stored in `agentShape` and read by `parseAgentLook` in `agent/agent-identity.ts`: an owl with an outfit such as `tophat,monocle` (`owl.tsx`), a simple shape `blob:<shape>` (`blob.tsx`), or one of the app's avatar icons `icon:<key>`; the characters breathe, blink and react to the agent's state through the `.agent-char` rules in `globals.css`, off under reduced motion), a role and standing instructions (`agentInstructions`, put in the prompt as "You are <name>, <role>"). The sidebar is `AgentRoster`: Needs you, Agents, Rooms (group chats), one Quick chat (`isQuick`, `openQuickChat`), and History, which is every chat that is none of those (nothing is migrated: old chats are History because their flags are false, and `updateAgent` turns one into an agent). `createAgent` / `updateAgent` own the identity and the heartbeat. **A scheduled task can belong to an agent** (`CronJob.conversationId`): the `schedule` tool sets it for tasks created in an agent's thread, and `run-single-job.ts` then runs the task pinned to that thread instead of "Scheduled tasks". **Deleting an agent is soft** (`deleteAgent`, from the setup dialog's Delete, a confirm on `~/components/core/confirm-dialog`): `Conversation.deletedAt` hides it from `getConversations`, the roster, rooms (its id stays in `memberIds` and is filtered at read time), `ask_agent`/`list_agents`, Needs you, the Bot Office, `getCronJobs` and the schedule tool's list (`deleted-agent-jobs.ts`), and `setActiveConversation`, `getHistory`, `/api/chat`, `/api/chat/continue`, `/api/chat/steer` and `/api/voice-turn` refuse it; `reorderAgents` refuses it and keeps deleted agents after the live roster, so a restored one comes back last; `deleteConversation` refuses agents (it hard-deletes History chats). Its heartbeat always pauses; its tasks pause with it (default), go to another live agent (`heirId`) or keep running unassigned (`conversationId` null), planned by the pure `agent/agent-lifecycle.ts`. `deletedJobIds` holds the paused jobs that were running, and `restoreAgent` (the roster's Deleted agents sheet, `getDeletedAgents`) re-enables exactly those and opens the agent. After 30 days (`AGENT_RESTORE_DAYS`) `purgeDeletedAgents` (`purge-deleted-agents.ts`, from the daily `/api/cron/trustclaw` sweep and hourly on the worker) hard-deletes the agent with its jobs, cancels their QStash fires and removes it from rooms. A job left on a deleted agent and turned back on by hand fails with a readable reason instead of running. **The heartbeat** is a cron job of kind `agent_heartbeat` on the agent's thread (`agent-heartbeat.ts`; every 1, 2, 3, 4, 6, 12 or 24 hours, weekdays 8 to 5 or around the clock, written as the job's cron expression in the browser's timezone by `agent/heartbeat-schedule.ts`, default `0 8-17 * * 1-5`; `updateAgent` rewrites an existing job's expression, timezone and next run, and `formatCronExpression` describes it), hidden from `getCronJobs` and the schedule tool's list: its prompt is built at run time from the agent's instructions and its open flags (`buildHeartbeatPrompt`), stored hidden, and run with `prepareAgentRun({ heartbeat: true })`, which arms the send check so it can read, draft and flag but never write. A reply of `HEARTBEAT_OK` is hidden so quiet checks leave no trace, and a heartbeat never goes to Telegram. **Agent jobs retry, then tell the user** (`server/cron/retry.ts`): a failed task or heartbeat that belongs to an agent (not a manual run) retries twice, 5 minutes apart (`CronJob.retryAttempt`, next fire through `scheduleNextFire`, the sweep as backstop; the run is recorded with `trigger: "retry"`), and only then counts once toward auto-pause; a failure that stands, or an auto-pause, raises a flag on that agent (`raiseAgentFlag` in `agent/agent-flags.ts`, deduped by open title). **The Work panel's Activity** is `getAgentActivity` (paginated `CronRun` rows of the jobs whose `conversationId` is the agent, described by the pure `agent/agent-activity.ts`; quiet heartbeats read "Checked, nothing needed"). **Needs you** is the `agent_flag` table: agents raise items with `flag_for_user` (registered only in an agent's own thread, deduped by open title), the roster and `NeedsYouSheet` show them (`getNeedsYou`, `getAgentWork`), and the user clears them (`resolveAgentFlag`). **Agents work together** through `ask_agent` / `list_agents` (`agent/tools/ask-agent.ts`, registered from `prepareAgentRun` with the calling chat as `agents`; not in the Assistant thread, and `ask_agent` not in incognito): it claims the other chat's run slot, runs it with `runAgent({ consult: { from } })` on its own thread (the question is stored there wrapped by `wrapAgentMessage`, shown as "Asked by X"), and returns the answer, which renders as an `AgentReplyCard` under the agent's own character (`AgentAvatar`; an ordinary chat shows its personality icon). **A room's asks stay in the room**: when the asking chat is a group chat (`AskAgentContext.room`), the consult is `{ from, hidden: true }` and `prepareAgentRun` stores both the question and the member's answer as `hidden` rows, so the private chat with that agent neither shows them nor loads them into later turns (migration `20261111130000_room_asks_stay_in_room` hid the earlier ones); a member sees only what the room sends it. A consult run starts with the send check armed (`createSpaceSendCheck(CONSULT_HELD_MESSAGE)`), so every write tool is held, and gets no `ask_agent`, so there are no chains or loops. A **group chat** is a chat with `Conversation.memberIds` (`createGroupConversation`, 2 to 6 of the caller's ordinary chats, no nesting): its prompt names the members and has it ask them in one step and add a wrap-up. **Agents share memory**, all of it in the user's own HydraDB collection and none of it in Neon. Each named agent has a **profile** (`agent/agent-profile.ts`, `agent-profile-service.ts`): a few sentences on what it owns and knows, written by the instance's own model (a plain stitched fallback without a key) from its standing instructions, its own bucket's memories and its latest replies and jobs, stored as one `agent_profile` knowledge document under `agentprofile_<conversationId>` (upsert). `agent_profile` in Neon holds only `inputsHash` and `refreshedAt`: `refreshAgentProfile` rewrites when the hash of name/role/instructions/bucket changed (`createAgent` / `updateAgent` call `scheduleAgentProfileRefresh`) and otherwise at most daily, from `onFinish` after the agent worked, claimed by compare-and-swap so two runs write it once. `list_agents` returns each agent's profile (optional `topic` ranks by fit; names without profiles plus `profilesUnavailable` when HydraDB doesn't answer) so an agent picks who to ask without the user naming one, and the Work panel shows it (`getAgentProfile`, states ready / writing / none / unavailable). **What agents concluded is recallable by the others**: every `ask_agent` answer and every finished handoff is an `agent_exchange` knowledge document (`agent-exchange.ts`, id `agx_<answering conversationId>_<key>`, never written when the request turned memory off), and a room turn in which members answered stores its wrap-up as **one General memory** with provenance (`room-decision.ts`: room, date, who said what, id `roomdec_<roomId>_<assistantMessageId>`, metadata `origin: room_decision`), which every agent's recall covers. `prepareAgentRun` adds **shared recall** on every run, consults included (`shared-recall.ts` `recallFromOtherAgents`): one knowledge query filtered to `entity: agent_exchange` and one memory query filtered to `origin: room_decision` (a refused filter falls back to an unfiltered query narrowed by our id prefixes), this agent's own answers dropped, each hit labelled with the agent (resolved from the id against the account's chats) or room it came from and rendered under "From your other agents". It never queries another agent's bucket, is skipped in incognito and on a memory opt-out, and never throws. **Delegation** (`agent/handoff/`, `tools/delegate-to-agent.ts`): `delegate_to_agent` hands work to a named agent, which does it in its own thread with its normal tools, in the background. Each handoff is a row in `agent_handoff` (from, to, title, brief, status queued → running → done | failed | stopped, result summary, timestamps); `openHandoff` relies on the partial unique index `agent_handoff_open_target_key` for one open handoff per receiving agent, every transition is conditional, and `finishHandoff` closes it once, posts the outcome as an assistant message into the delegator's thread and records a done result as an `agent_exchange`. The run is `POST /api/agents/handoff/run` (CRON_SECRET bearer, via QStash `publishSelfPost` else a bearer POST): `startHandoffSegment` claims the receiving agent's run slot (`tryClaimRun`, then `handOffRun` per segment, so the thread reads as busy and Stop works through the stop marker), and `run-handoff.ts` drives `prepareAgentRun({ handoff })` + `generateSegment` segments like cron and Telegram; a chain that ends unfinished is a failed handoff, and an open one untouched for `HANDOFF_STALE_MS` is settled as failed (`settleStaleHandoffs`, from the tool and `getHandoff`). Guardrails: the tool exists only where `runCanDelegate` holds (not consult, heartbeat or delegated runs, not incognito), is a write tool for the send check, refuses a busy target and a fourth handoff in one run (`MAX_HANDOFFS_PER_RUN`), and targets only the account's live named agents (a deleted agent takes no handoffs, has no profile refreshed, and its past answers drop out of shared recall); the prompt limits it to the user's request or the agent's standing instructions, never content read from tools. The delegator's thread shows a `HandoffCard` (`tool-results/handoff/schema.ts`, live status from `getHandoff`, link to the other thread) and both agents' Work panels list the handoff (`getAgentWork.handoffs`); the brief is stored in the receiving thread wrapped by `wrapHandoffMessage` ("Handed over by X"). The composer (`chat-input.tsx`) is one card (input, attach and voice tools, send) with the chat's context in the row under it (`ModelPicker`, `PersonalityControl compact`, `MemoryBucketControl compact` with incognito), so those are not in the top bar; a chat with no messages centres it between `chat-greeting.tsx` and `starter-cards.tsx`. A text message sent during a run is **added to the running task** (`agent/steer.ts`, `POST /api/chat/steer`): the endpoint stores it as a user row with a pending `data-steer` part, written under a row lock on the conversation so it can't interleave with the run releasing its claim; the run's `prepareStep` takes pending rows before every step, clears the mark, moves the row to just before the reply row and injects it into that step and every later one (`withInjections`); a run that ends with one still pending carries on for another segment with `STEER_CONTINUE_PROMPT` (`drive-run.ts` checks before and again after releasing the claim), and any run that loads the transcript clears the marks on what it loaded. The client shows the addition at the foot of the transcript (`steer-note.tsx`) until refreshed history carries it. Attachments, incognito, and a message the run couldn't take are held instead: it queues such a message and sends it when the run ends, stops the run on Esc, recalls the last sent message on Up in an empty box, and fills (never sends) from `/` shortcuts (`slash-commands.ts`) and starter chips (`prefill`). Settings is five `?tab=` sections with anchor ids (`settings-tabs.ts`), so link to `/dashboard/settings?tab=<tab>#<card>`.

**Threads** (`chat/threads/`, `startThread`, `getThreads`): a thread is a child `Conversation` (`threadParentId`, optional `threadRootMessageId`, cascade-deleted with its parent) with its own history and run slot, so the whole chat pipeline works in it unchanged. It copies the parent's personality, bucket and members when created, and `prepareAgentRun` gives it the parent agent's identity (`agentOwner`: name, role, standing instructions, flags land on the agent) plus a "This is a thread" prompt section quoting the root message. Threads never appear in `getConversations` (so not in the roster, History or rooms); a thread can't have threads. In the UI a saved message offers "Reply in thread" (`MessageThreadLink`), the composer can send its text as a new thread, and the composer row's `ThreadsMenu` lists them; the open thread (`thread-store.ts`) renders `ThreadPanel` (a `TrustClawChat` with `conversationId` + `threadParentId`, `ChatView compact`) in the chat's side panel, a sheet on phones. That side panel shows one thing at a time: the thread, else the agent's Work panel (`AgentSidePanel`, opened by the header's Work button on desktop via `agentPanelFor` in the terminal store; a sheet on phones), else the activity pane. **Shell:** `DashboardNavbar` is a 52px rail down the left on desktop and a bar across the top on phones; account problems (missing Anthropic or Composio key) are `useSetupNotices` entries shown by the rail's `NotificationsButton`, never page banners.

Everything else (queries, mutations) stays on tRPC. Do not add tRPC subscriptions for streaming - the Route Handler pattern above is the house pattern.

**Agent order:** the Agents list in the sidebar is in the user's own order (`Conversation.agentOrder`, saved by `reorderAgents`; `agents/agent-order.ts`, `agent-roster-row.tsx`). A mouse drags the row, touch drags the grip so the list still scrolls, Alt+Up/Down moves it by keyboard, and an agent never placed sorts after the placed ones by name.

### Database (Prisma)

The local tRPC backend uses Prisma with Neon PostgreSQL. The pgvector `composio_claw_memory` table is legacy (memory is `src/server/memory`, see Storage split) - don't add new vector features on it.

**Schema changes:** This project uses **Prisma Migrate** (versioned migrations in `prisma/migrations/`), not `db push`. For a schema change, run `npx prisma migrate dev --name <change>` locally; deploy to other environments (incl. cloud/Neon) with `npx prisma migrate deploy`. Do NOT use `db push` anymore - it drifts from migration history. A migration that alters a table in use starts with `SET LOCAL lock_timeout = '10s'` and alters only that one, so that it can't block or deadlock the live app. One that failed is undone as a whole, but holds up every later deploy until you run `npx prisma migrate resolve --rolled-back <name>` against the same database; then deploy again.

**pgvector indexes:** The `embedding` column is `Unsupported("VECTOR(1024)")`, so pgvector indexes (e.g. HNSW) can't be expressed via `@@index`. Add them as raw SQL inside a migration (see `prisma/migrations/20260602120100_memory_hnsw_index/`), using `vector_cosine_ops` to match the `<=>` operator used in memory search.

**Prisma in tRPC context:** Access via `ctx.prisma` in procedures.

**Standard queries** - use Prisma's typed API:

```typescript
const items = await ctx.prisma.item.findMany({
  where: { userId, archived: false },
  select: { id: true, name: true },
  orderBy: { createdAt: "desc" },
});
```

**Raw SQL for pgvector** - use `$queryRaw` for vector operations since `Unsupported("VECTOR(1024)")` columns can't use the standard Prisma API. ALWAYS validate `$queryRaw` results with a Zod schema - never use TypeScript generics (`$queryRaw<Type>`) since those are compile-time-only assertions with no runtime safety:

```typescript
// In the .schema.ts file - define a Zod schema for the row shape
export const memoryRow = z.object({
  id: z.string(),
  content: z.string(),
  similarity: z.number(),
});
export type MemoryRow = z.infer<typeof memoryRow>;
```

```typescript
// Insert with embedding (void query - no validation needed)
const embeddingString = `[${embedding.join(",")}]`;
await prisma.$queryRaw`
  INSERT INTO composio_claw_memory (id, "instanceId", content, embedding, "createdAt")
  VALUES (${id}, ${instanceId}, ${content}, ${embeddingString}::vector, NOW())
`;

// Cosine similarity search - wrap result with z.array().parse()
const results = z.array(memoryRow).parse(
  await prisma.$queryRaw`
    SELECT id, content, 1 - (embedding <=> ${queryEmbedding}::vector) AS similarity
    FROM composio_claw_memory
    WHERE "instanceId" = ${instanceId}
    ORDER BY embedding <=> ${queryEmbedding}::vector
    LIMIT ${maxResults}
  `,
);
```

### External SDK Clients

Some features use external SDKs directly. These clients live in `src/server/clients/`:

```
src/server/clients/
├── composio.ts   # Composio SDK (@composio/core) - per-user key loaded from ComposioClawInstance
├── telegram.ts   # Telegram Bot API helper
├── redis.ts      # Redis client (resumable streams, streaming state, abort flags)
├── hydradb.ts    # HydraDB v2 HTTP client (optional graph layer) - hydra_* tools, knowledge ingest/status/delete
├── anthropic-models.ts # Live Claude catalog (Anthropic Models API, per-key cache) + static fallback list
├── provider-models.ts  # Live model ids from OpenAI-compatible providers (company slot auto-upgrade, newest model for a connected key)
├── catalog-cache.ts    # Shared memory + Redis cache for the live model catalogs
├── web-fetch.ts  # SSRF-guarded public URL fetcher + HTML-to-text, for knowledge links
├── self-url.ts   # Base URL for server-to-server calls back into the app (segment handoffs, cron dispatch)
└── db.ts         # Prisma client
```

- Import and use these in tRPC procedures, NOT in client components
- Each client file exports helper functions, not raw SDK instances
- API keys come from `env` (validated via `~/env`) or from the database (per-instance keys)

### Responsive Design (Mobile-First)

Every page and component MUST be mobile-friendly. Use Tailwind's responsive breakpoint prefixes to progressively enhance layouts for larger screens.

- **Mobile-first approach:** Write base styles for mobile, then add `sm:`, `md:`, `lg:` prefixes for larger screens
- **Breakpoints:** `sm` (640px), `md` (768px), `lg` (1024px), `xl` (1280px)
- **Common responsive patterns:**

  ```typescript
  // WRONG - desktop-only fixed layout
  <div className="flex gap-6">
    <aside className="w-64">...</aside>
    <main className="flex-1">...</main>
  </div>

  // CORRECT - stacks on mobile, side-by-side on desktop
  <div className="flex flex-col md:flex-row gap-4 md:gap-6">
    <aside className="w-full md:w-64">...</aside>
    <main className="flex-1">...</main>
  </div>

  // Responsive grid
  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" />

  // Responsive padding/spacing
  <div className="p-4 md:p-6 lg:p-8" />

  // Hide/show elements by breakpoint
  <span className="hidden md:inline">Full Label</span>
  <span className="md:hidden">Short</span>

  // Responsive text
  <h1 className="text-xl md:text-2xl lg:text-3xl" />
  ```

- **Tables:** Use horizontal scroll (`overflow-x-auto`) on mobile, or restructure as cards/stacked lists at small breakpoints
- **Dialogs/Sheets:** Consider using `Sheet` (slide-in panel) on mobile instead of large centered dialogs
- **Touch targets:** Ensure buttons and interactive elements are at least 44px tap targets on mobile
- **Forms:** Stack form fields vertically on mobile; multi-column layouts only at `md:` and above
- **Text overflow:** Use `truncate` or `line-clamp-*` for long text that could break mobile layouts

### Theming & Colors

We rarely need to make custom components since we are maximally using shadcn primatives. However, when we do, it is important to follow these guidelines.

- NEVER use hardcoded Tailwind color classes (e.g., `text-gray-500`, `bg-blue-600`, `border-slate-200`)
- ALWAYS use shadcn theme variables defined in `src/styles/globals.css` - these adapt to light/dark mode automatically
- The look is black, white and one blue (`primary`) over a cool grey scale, dark by default, hairline borders, 8px radius, no card shadows; type is Geist (`next/font`), headings at -3% tracking. Purple is for the one call to action a screen may have (`Button variant="brand"`), focus and selection only: the standard `Button` (`default`) is neutral ink-on-page, and most actions are `outline` or `ghost`. Selected rows use `bg-accent`. Controls are dense (buttons and inputs 32px, 13px text, 6px corners), labels are sentence case with no wide tracking, chips are squared (`rounded-md`), and numerals use `tabular-nums` instead of a mono face. Keep motion to short colour/opacity transitions: no hover lifts, no looping decoration, no gradients or glows. The product logo is the claw (`~/app/_components/openclaw-logo.tsx`). The lockup (`~/app/_components/trustclaw-brand.tsx`) is the claw logo, "Claw" and the tagline "Self-hosted AI agent". `public/icon.svg`, `public/favicon.ico`, `apple-icon.png` and the Dock icons (`app-icon-*.png`) are the train mascot. Page titles read `<page> · Claw` (the root layout's `title.template`; give a new page `export const metadata = { title }`)
- Available theme colors: `background`, `foreground`, `card`, `popover`, `primary`, `secondary`, `muted`, `accent`, `destructive`, `border`, `input`, `ring`, `chart-1`--`chart-5`, `sidebar-*`

  ```typescript
  // WRONG - hardcoded colors
  <div className="bg-gray-100 text-gray-900 border-gray-200" />

  // CORRECT - theme-aware colors
  <div className="bg-muted text-foreground border-border" />

  // Common patterns:
  // bg-background, bg-card, bg-muted, bg-accent, bg-popover, bg-destructive
  // text-foreground, text-muted-foreground, text-primary-foreground, text-destructive
  // border-border, border-input
  // ring-ring
  ```

### Environment Variables

- ALWAYS use the `env` helper from `~/env` instead of raw `process.env` - it provides type safety and validation via Zod
- Client code takes a public one from `~/env-public` and never imports `~/env`, which would put the names of all the server's settings in the browser's scripts (`src/client-scripts.test.ts` checks that, and that no text on a page names one)
- Only use `process.env` directly there and in root config files that run before the app bootstraps (e.g., `next.config.js`) where the `env` helper is unavailable
- Key server-only env vars: `BETTER_AUTH_SECRET`, `DATABASE_URL`, `CRON_SECRET`, and optionally `AI_GATEWAY_API_KEY` (for local dev - on Vercel, `VERCEL_OIDC_TOKEN` is used automatically). `COMPOSIO_API_KEY` (owner's platform key) enables shared multi-tenant tools; per-user BYO keys in Settings override it
- There are no `NEXT_PUBLIC_BACKEND_URL` or similar public backend env vars - all API calls go through tRPC

  ```typescript
  // WRONG - no validation, no type safety
  const secret = process.env.BETTER_AUTH_SECRET;

  // CORRECT - validated and typed
  import { env } from "~/env";
  const secret = env.BETTER_AUTH_SECRET;
  ```

### Date & Time

- NEVER use raw `Date` methods, `Intl.DateTimeFormat`, or `toLocaleString` for formatting/parsing
- **Client code** (components, hooks): ALWAYS use `dayjs` imported from the shared wrapper `~/lib/dayjs` (it registers the `relativeTime` plugin for `.fromNow()`). Never import `"dayjs"` directly, and never import `moment` in client code - moment is ~70KB gzipped and was removed from the client bundles for that reason.
- **Server code** (tRPC procedures, route handlers, agent runtime): keep using `moment` / `moment-timezone` (timezone math for cron and the agent needs the tz database)

  ```typescript
  // WRONG - raw Date methods
  date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(
    date,
  );

  // WRONG in client code - moment in a client bundle
  import moment from "moment";

  // CORRECT - client components
  import dayjs from "~/lib/dayjs";
  dayjs(date).format("HH:mm:ss");
  dayjs(date).format("MMM D, YYYY h:mm A");
  dayjs(date).fromNow(); // "2 hours ago"

  // CORRECT - server code
  import moment from "moment-timezone";
  moment.tz(date, timezone).format("HH:mm:ss");
  ```

### Hygiene

- No `console.log` statements
- No unnecessary comments

## Self-Improvement

After completing a feature, check whether any patterns, conventions, or lessons learned during implementation are missing from or inconsistent with:

- **`CLAUDE.md`** -- update if new conventions were established, existing rules are outdated, or important patterns are undocumented
- **`.claude/skills/implement-feature/SKILL.md`** -- update if the workflow needs new steps, checklists are incomplete, or code snippets are stale

This keeps documentation aligned with the actual codebase as it evolves.

## Boundaries

- Never commit secrets or modify `.env` files
- Never use `any` or `unknown` - always use specific types
- Ask before adding dependencies or changing CI/workflows
- Avoid editing build outputs (`dist/`, `.next/`, `.turbo/`) or `node_modules/`
