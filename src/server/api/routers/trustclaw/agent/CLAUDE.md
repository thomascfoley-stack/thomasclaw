# Claw Agent

## Overview

This is the AI agent runtime for Claw. It orchestrates LLM calls (the owner-funded house models - default `house/kimi-k3` -, the members-only `company/` GPT and Gemini slots, or Anthropic Claude on the user's own key, else the company's for a member) with Composio tools (external service integrations) and custom tools (memory, scheduling), while managing the context window through a 3-layer system adapted from [pi-mono](https://github.com/nicholasgasior/pi-mono) and [OpenClaw](https://github.com/nicholasgasior/openclaw).

Entry point: `prepareAgentRun()` in `setup.ts`, consumed by `app/api/chat/route.ts` (web), `app/api/telegram-webhook/telegram-segment.ts`, and `server/cron/run-single-job.ts` (plus their `continue` routes for later segments of a long run).

## Architecture

```
User message (web / telegram / cron)
    │
    ▼
┌─────────────────────────────────────────────────┐
│  setup.ts - prepareAgentRun()                   │
│                                                 │
│  1. Load instance from DB                       │
│  2. Build system prompt                         │
│  3. Load messages (compaction-aware)      ◄─── context/build-context.ts
│  4. Prune context (trim/clear old tools)  ◄─── context/context-pruning.ts
│  5. Save user message to DB                     │
│  6. Init Composio session + tools               │
│  7. Create ToolLoopAgent (house/Claude)   ◄─── Vercel AI SDK
│     (memory_save / memory_search tools           │
│      backed by HydraDB, the memory layer)        │
│  8. Return agent + messages to caller           │
│     (caller runs agent.stream() or .generate()) │
│  9. Update assistant message in DB (onFinish)   │
│ 10. Fire-and-forget post-response tasks:        │
│     a. Memory flush (if approaching limit) ◄── compaction/memory-flush.ts
│     b. Compaction (if over limit)         ◄─── compaction/run-compaction.ts
└─────────────────────────────────────────────────┘
```

## Directory Structure

```
agent/
├── setup.ts                    # prepareAgentRun() - builds agent, tools, context
├── index.ts                    # Re-exports prepareAgentRun, types, cron-utils
├── types.ts                    # ReconstructedMessage, JsonValue, ToolResultOutput
├── strip-tool-echoes.ts        # Strips echoed tool results from assistant text
├── system-prompt.ts            # Builds system prompt from identity + soul + user + memory
├── error-parser.ts             # Parses Composio/Anthropic errors into user-friendly messages
├── run-segments.ts             # Segment budgets, continuation prompt, decideSegmentEnd (long runs)
├── generate-segment.ts         # One segment via agent.generate() - cron and Telegram
├── step-parts.ts               # Steps -> persisted assistant parts (onFinish + aborted segments)
├── reply-notice.ts             # A sentence of ours under a reply (it was cut off, apps unavailable)
├── connected-apps.ts           # Composio tools for a run, or why there are none
├── agent-profile.ts / agent-profile-service.ts  # Agent profiles: text in HydraDB, bookkeeping in agent_profile
├── agent-exchange.ts           # What one agent concluded for another, as a HydraDB document
├── room-decision.ts            # A room's wrap-up, saved as one General memory
├── shared-recall.ts            # Per-turn recall of other agents' conclusions
├── handoff/                    # delegate_to_agent: rules, agent_handoff ledger, dispatch, segmented run
│
├── context/                    # Context window management
│   ├── build-context.ts        # DB loading, message reconstruction, post-response orchestration
│   ├── attachments.ts          # Attached files: to model parts, and which earlier ones go back
│   ├── context-window.ts       # Maps model IDs → context window size (256K house models, 200K Claude)
│   ├── token-estimation.ts     # chars/4 heuristic, shouldCompact()
│   └── context-pruning.ts      # 2-phase pruning: soft trim then hard clear of tool results
│
├── compaction/                 # Context compaction (summarization when context overflows)
│   ├── run-compaction.ts       # Cut point algorithm, LLM summarization, DB persistence
│   └── prompts.ts              # Summarization prompts, message serialization, tool failure tracking
│
└── tools/                      # Agent tool definitions (one tool per file + sibling .schema.ts)
    ├── index.ts                # createCustomTools()
    ├── memory-save.ts / .schema.ts    # Save a memory (to HydraDB)
    ├── memory-search.ts / .schema.ts  # Cosine-similarity search over memories (+ HydraDB recall, merged)
    ├── hydra-memory.ts                # The memory layer: store/search/remove in HydraDB, bucket rules, legacy migration
    ├── hydra-search.ts / hydra-relations.ts  # Explicit HydraDB read tools (per-instance collection)
    ├── knowledge-ingest.ts / knowledge-add-url.ts  # Knowledge write tools (HydraDB), dropped in incognito
    ├── schedule.ts / .schema.ts       # Create/list/delete cron jobs
    ├── radar/                         # Radar tools (queue, account, propose action, note, search over the HydraDB mirror)
    └── cron-utils.ts           # computeNextRunAt(), validateCronExpression()
```

## 3-Layer Context Management

The agent can run indefinitely without losing context. Three layers work together, all running **after** the response is sent to the user (fire-and-forget via `void runPostResponseTasks()`):

### Layer 1: Context Pruning (`context/context-pruning.ts`)

Runs **before** every LLM call. Trims large tool results to save tokens.

| Phase | Trigger | Action |
|-------|---------|--------|
| Soft trim | Context chars > 30% of window | Tool results > 4KB: keep first 1500 + `...[trimmed]...` + last 1500 chars |
| Hard clear | Context chars > 50% of window | Replace oldest tool results (> 50KB total) with `[Old tool result content cleared]` |

Protected zone: the last 3 assistant turns, capped at 25% of the window - past that, older protected turns become prunable (a segmented long run packs dozens of tool results into each row). The newest turn is never pruned.

### Layer 2: Memory Flush (`compaction/memory-flush.ts`)

Runs **before** compaction when context is approaching the compaction threshold (`contextWindow - reserveTokens - FLUSH_SOFT_TOKENS`) and the flush hasn't yet run for the current compaction cycle. Performs a single non-streaming LLM call with only `memory_save` / `memory_search` tools and the recent conversation, prompting the model to persist any durable facts (user preferences, key decisions, ongoing task state) to HydraDB (the memory layer) before the conversation is summarized away. Skipped entirely when HydraDB isn't configured.

Memories are HydraDB memory items in the instance's collection, tagged with their bucket. Flush failure is non-fatal - the next compaction cycle will retry.

### Layer 3: Compaction (`compaction/run-compaction.ts`)

Runs **after** the response when `contextTokens > contextWindow - reserveTokens` (default reserve: 20K tokens).

**Cut point algorithm** (from pi-mono): Walk backwards from newest messages, accumulate token estimates (chars/4), stop at `keepRecentTokens` (20K). Snap forward to nearest valid cut point (user/assistant message - never split a tool-call/tool-result pair).

**Summarization**: Calls `generateText()` with the compaction system prompt. Two modes:
- **Initial** (no previous summary): Produces structured summary with Goal, Constraints, Progress (Done/In Progress/Blocked), Key Decisions, Next Steps, Critical Context
- **Update** (has previous summary): Integrates new messages into the existing summary, moving progress items from In Progress → Done

**Staged summarization**: If messages to compact > 100K chars, splits into halves, summarizes each, then merges with a final LLM call.

**Fallback chain**: Full summarization → retry without large tool results → give up for this turn. An empty summary counts as a failure. Nothing is saved on a failure, so the messages and the last good summary stay and the next turn retries.

**Persistence**: Updates `instance.lastCompactionSummary` with an optimistic lock on `compactionCount` to prevent concurrent compactions. The summary is injected as the first user message (wrapped in `<summary>` tags) on subsequent turns. When HydraDB is configured the summary is also ingested into the instance's HydraDB memories with `infer: true`, so facts from compacted turns remain recallable in later conversations.

## Message Flow Through DB

Messages stored in `composio_claw_message` with `messageType`:
- `regular` - normal user/assistant messages (loaded into context)
- `hidden` - internal trigger messages not shown to user (excluded from context loading and history)
- `memory_flush` - flush turn messages (excluded from context loading)
- `compaction_summary` - reserved for future use

Attached files are `ChatAttachment` rows (cascade with the message); the message's content has a `file-attachment` marker per file with the row's id. Each turn sends the newest earlier files back (`loadEarlierFiles`: 8 files / 3 MB, and 200K characters of text files from before the newest message) and names the rest `[attached earlier: name]`, as it does for old markers without an id. Incognito and hidden asks store no bytes. A reply part with `refused: true` means the provider refused that request, so files from before it are only named; when that message is retried, the mark moves to the user row and only the message's own files go.

After compaction, `loadContextMessages()` only loads messages where `createdAt >= lastCompactionAt`, plus prepends the compaction summary. This keeps DB queries fast regardless of total conversation length.

## Token Estimation

All token estimation uses the **chars/4 heuristic** (from pi-mono):
- User messages: `content.length / 4`
- Assistant messages: text + `JSON.stringify(tool call inputs)` / 4
- Tool results: `JSON.stringify(output)` / 4

When real LLM usage is available (from `result.usage` after `streamText()`), those values are used instead. The sum `inputTokens + outputTokens` from the completed turn approximates next turn's context size.

## Tools

### Custom tools (always available)
- **memory_save / memory_search**: only when HydraDB is configured (memory has no other store) and not incognito. They write/search HydraDB memory items via `tools/hydra-memory.ts`; a failure is returned to the model with an `error` so it can't claim success. Per-turn recall (`searchMemoriesForContext`) runs on every run, covers the active bucket plus General, capped at 5, and never throws: it returns `{ memories, failed }`, retrying once when the first attempt failed fast, and a failed recall puts "Memory recall failed" in the prompt so the model calls `memory_search` itself. The only ways a run skips memory are incognito and an explicit per-request opt-out (`memory-opt-out.ts`: "answer without memory", "don't save this"), which drops recall, product knowledge, the memory tools and `recordTurn` for that request (skills and knowledge tools stay)
- **memory_delete**: registered with the other memory tools; forgets one memory by the id `memory_search` returned (strict HydraDB delete), only on the user's request, and returns the text and bucket so the chat card can undo it
- **hydra_search / hydra_relations**: only when `HYDRADB_API_KEY` + `HYDRADB_DATABASE` are set; scoped to `hydraCollectionFor(instanceId)`. There is no separate `hydra_remember` - `memory_save` is the HydraDB write path
- **knowledge_ingest / knowledge_add_url**: write paths into the HydraDB knowledge layer (dropped in incognito, like `memory_save`). `knowledge_ingest` takes content the agent already read through a Composio app tool plus a stable `sourceKey`; `knowledge_add_url` fetches a public page/PDF. Both go through `../knowledge-service.ts`, which records a `KnowledgeSource` row in Neon and never stores the content there. Both send the text to HydraDB as a plain knowledge document (`hydraIngestTextDocument`: a `.txt` upload whose `additional_metadata` carries `doc_type` = the app type or `webpage`, plus the bucket), not as `app_knowledge`, which is only for the connector Sources. The same path stores agent exchanges, profiles and conversation turns. The system prompt restricts ingestion to explicit user requests (or user-created schedules) because the content is untrusted.
- **daily_brief / sources_status**: reads, on in incognito. `daily_brief` (every user, `src/server/brief/get-brief.ts`) is today's calendar plus an inbox sample: the triage rules mark obvious mail `can_wait`, the rest is `not_sorted` for the model to judge. `sources_status` (employees only) lists the connected sources (`src/server/knowledge/sources/`) and their newest indexed items.
- **schedule**: Create/list/delete cron jobs (see `../../../app/api/cron/trustclaw/CLAUDE.md`)
- **radar_queue / radar_account / radar_propose_action / radar_note / radar_search**: Competitor Deal Radar, only for users who pass the Radar gate (`tools/radar/`). `radar_search` exists only when HydraDB is configured and reads the team's shared Radar collection (`hydraRadarCollection()`), never the user's own.
- **company_brain_share**: employees only, outside incognito: adds something to the company brain (`src/server/office/spaces/company.ts`) on the user's request. The company brain is also recalled every turn (`recallCompanyBrain` in `setup.ts`, "From the company brain" in the prompt).
- **list_agents / ask_agent / delegate_to_agent**: the user's other agents (`ask_agent` and `delegate_to_agent` not in incognito). `list_agents` returns each agent's profile from HydraDB (`agent-profile-service.ts`). `ask_agent` runs the other agent as a consult and records its answer as an `agent_exchange` document; asked from a room, the consult is `hidden`, so the exchange is stored as `hidden` rows and stays out of the member's own thread. `delegate_to_agent` (only where `runCanDelegate` holds: never in consult, heartbeat or delegated runs) opens an `agent_handoff` row and starts the other agent's run through `/api/agents/handoff/run` (`handoff/`); it is a write tool for the send check.
- **office_status / smoke_break_ideas**: reads of the user's own agents, on in incognito. `office_status` is the Bot Office floor; `smoke_break_ideas` reads `office_smoke_break` rows (ideas, participants, email status, a bounded transcript on request).

### What a turn leaves behind
`onFinish` persists the assistant row, then (never in incognito) calls `recordTurn` (`../activity-memory.ts`) so the whole turn - the user's words, the reply, every tool call with bounded input and output - is one `conversation_turn` document in the user's HydraDB collection (`turn_<assistantMessageId>`, upserted). It is knowledge, not memory: `hydra_search` and knowledge recall find it, per-turn memory recall does not. A room turn in which members answered also stores its wrap-up as one General memory (`room-decision.ts`), and an agent's turn refreshes its profile when it is a day old (`agent-profile-service.ts`).

### Shared recall
Next to its own memories, every run recalls what the user's other agents already concluded on the topic (`shared-recall.ts`): `agent_exchange` documents and room decisions only, labelled with the agent or room, rendered as "From your other agents". Other agents' bucket memories are never read. Skipped in incognito and on a memory opt-out; failures return nothing and never break the turn.

## Skill selection

`setup.ts` no longer injects every enabled skill unconditionally. `getEnabledSkills()` still reads the rows, then `selectSkillsForTurn()` (`../skill-retrieval.ts`) narrows them:

- At or below `SKILL_SELECTION_THRESHOLD` (8) skills, every skill is sent - a HydraDB round-trip would only add latency.
- Above it, the turn's user message is matched against the instance's **skill** collection (`hydraSkillCollectionFor(instanceId)` = `<memory collection>_skills`, kept separate so a skill's trigger text never surfaces as a recalled memory) and only the matching skills are injected.
- It **fails open** in every direction - not configured, empty message, HydraDB down, or zero matches all return the full list. A context-layer problem must never silently strip the agent's abilities.

Skills are indexed on create/update (`indexSkillInHydra`) as a verbatim `Skill: <name>\nWhen to use: <text>` document (`infer: false` - fact extraction would shred the marker line). There is no delete in the HydraDB client, so renamed/deleted skills leave stale entries behind; that is safe because selection only ever *filters* live Postgres rows, so a stale hit matches nothing.

### Composio tools (dynamic)
Created per-session via `getComposioForInstance(instanceId)` → `{ client, composioUserId }`, then `client.create(composioUserId, {...}).tools()`. Key resolution: a per-user BYO key (`ComposioClawInstance.composioApiKey`) wins; otherwise the owner's shared `COMPOSIO_API_KEY` env is used with a NAMESPACED tenant id (`trustclaw_<appUserId>`) so users' OAuth connections stay isolated. With neither, the helper throws `PRECONDITION_FAILED`. A run loads them through `loadConnectedApps` (`connected-apps.ts`), which never throws: when Composio fails the run goes ahead without those tools, the prompt says why, and the reply ends with the reason.

### MCP tools (user-configured)
`loadMcpTools(instanceId, { toolResultImages })` (`server/clients/mcp.ts`) loads every server in Settings → MCP servers. Each tool (`mcpTool`) returns a **record** `{ text, images }`, never MCP's raw content array: persisted tool parts must be records, and an array was saved as `{}`, so later turns and segments saw MCP results as empty. An `isError` result throws, so it persists as `output-error`. Calls get `MCP_CALL_TIMEOUT_MS` (180s, inside the segment budget; progress resets it) and the run's abort signal. `toModelOutput` sends images as `image-data` parts only when `acceptsToolResultImages(modelId)` (`resolve-model.ts`) holds - Claude presets and `anthropic/*` customs; `@ai-sdk/openai`'s Chat Completions path (house models) JSON-stringifies them into base64 text, so other models get a "not shown" note instead. Image bytes are never persisted: `persistedToolOutput` (`step-parts.ts`, also used by `app/api/chat/drive-run.ts`) keeps each image's media type with `omitted: true`.

## System Prompt

Built by `system-prompt.ts`. Sections:
1. Soul prompt (personality/values - default or user-customized)
2. Identity + user prompts (sourced from `OnboardingState`)
3. Custom tools description
4. Messaging guidelines
5. Session continuity note (only when compaction summary exists)
6. Current time

## Key Constants

| Constant | Value | Location |
|----------|-------|----------|
| Context window | 256K house and company slots; 200K Claude/BYO | `context/context-window.ts` |
| Reserve tokens | 20,000 | `context/token-estimation.ts` |
| Keep recent tokens | 20,000 | `context/token-estimation.ts` |
| Message safety cap | 200 | `context/build-context.ts` |
| Max tool steps | 100 (per segment for web, cron, Telegram) | `setup.ts` default `stopWhen`; `run-segments.ts` |
| Segment budget (web, cron, Telegram) | 200s soft / 255s hard, 30 segments | `run-segments.ts` |
| Protected tail cap | 25% of window (newest turn always whole) | `context/context-pruning.ts` |
| Soft trim ratio | 0.3 | `context/context-pruning.ts` |
| Hard clear ratio | 0.5 | `context/context-pruning.ts` |
| Soft trim head/tail | 1,500 chars each | `context/context-pruning.ts` |
| Min prunable tool chars | 50,000 | `context/context-pruning.ts` |

## Algorithm Origins

The compaction system is adapted from two open-source projects. All prompts and algorithms are copied with the source references noted in file comments:

| Component | Source |
|-----------|--------|
| Token estimation (chars/4) | `pi-mono/packages/coding-agent/src/core/compaction/compaction.ts:225-283` |
| Cut point algorithm | `pi-mono/packages/coding-agent/src/core/compaction/compaction.ts:376-438` |
| Initial/Update summarization prompts | `pi-mono/packages/coding-agent/src/core/compaction/compaction.ts:444-514` |
| Summarization system prompt | `pi-mono/packages/coding-agent/src/core/compaction/utils.ts:152-154` |
| Message serialization | `pi-mono/packages/coding-agent/src/core/compaction/utils.ts:93-146` |
| Compaction summary prefix | `pi-mono/packages/coding-agent/src/core/messages.ts:11-17` |
| Context pruning | `openclaw/src/agents/pi-extensions/context-pruning/pruner.ts:225-346` |
| Pruning settings | `openclaw/src/agents/pi-extensions/context-pruning/settings.ts:48-65` |
| Adaptive chunking / staged summarization | `openclaw/src/agents/compaction.ts:110-129, 244-305` |
| Fallback chain | `openclaw/src/agents/compaction.ts:176-242` |
| Tool failure tracking | `openclaw/src/agents/pi-extensions/compaction-safeguard.ts:78-135` |

## External Consumers

| File | Imports |
|------|---------|
| `app/api/chat/route.ts` | `prepareAgentRun` - web streaming via `agent.stream()`, first segment |
| `app/api/chat/continue/route.ts` | `prepareAgentRun` - later segments of a long web run (hidden continuation prompt, `recallQuery` = the task) |
| `app/api/telegram-webhook/telegram-segment.ts` | `prepareAgentRun` + `generateSegment` - telegram via `agent.generate()`, one segment per webhook / `telegram-webhook/continue` invocation |
| `server/cron/run-single-job.ts` | `prepareAgentRun` + `generateSegment`, `computeNextRunAt` - cron via `agent.generate()`, one segment per `execute` / `cron/trustclaw/continue` invocation (cron prompt re-attached to the continuation, since scheduled runs share one conversation; `historySince` = the run's start, so each run loads only its own turns and no compaction summary) |
