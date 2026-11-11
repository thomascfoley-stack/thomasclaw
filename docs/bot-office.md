# Bot Office

A live, animated floor at `/dashboard/office` that shows every agent the user runs at a desk: what each is doing, what is waiting on the user, and what changed recently. Ported from the Bot Office page Grok Bot built (a static `index.html` plus a Grok Bot canvas), so the look, rooms and rules match it.

## Scope

**Shipped**

- One floor for two kinds of agents:
  - **This app's agents**, built per request from the rows that already describe them (`src/server/office/app-bots.ts`, loaded by `load-office.ts`): **your agents** (below), scheduled tasks (`CronJob` + its last `CronRun`s; auto-paused jobs are blocked and waiting on the user), and, behind their own gates, the Assistant (thread, daily brief, each Source) and Radar (the scanner, from `RadarScan`; the drafter, whose `draft` actions are the user's inbox).
  - **Outside bots** from a connected platform (Grok Bot today) that pushes its `status.json` to `POST /api/office/feed`.
- A walkable 16-bit map, Gather style (`_components/world-*.ts`, drawn on one canvas), packed so the **whole office fits one frame**: a lobby (where you start), one carpeted room per team, and the lounge, kitchen, nap room and bathroom, first-fit into rows of a wide building (`world-layout.ts` picks the width whose shape is closest to 1.7:1 and lets the nap room, lounge and kitchen absorb leftover row width), with a hallway down the left, corridors between rows, windows that show day or night, and a backyard with a tennis court below. Agents (your own agents as their owls, the Assistant, Radar, every outside bot) are avatars at desks with a live screen and a speech bubble (typing, a blue "!", a red "!"); **scheduled tasks are file cabinets** (open drawer with papers while a run is going, lock when paused, red light when auto-paused) and **Assistant sources are data racks** (LEDs chase while syncing, blink red on a failed sync, dark when paused or revoked). Idle agents nap after 70 minutes, the two longest-idle awake ones play tennis, and the rest wander between the kitchen, lounge, bathroom, bench and their desk along tile paths (`world-sim.ts`). Offline agents leave an empty desk. A roomba patrols the corridors.
- "You" are on the map too: walk with the arrow keys or WASD, click or tap the floor to walk there, drag to pan, ⌘/Ctrl+scroll or the toolbar to zoom (Fit, 1.5×, 2×, 3×, the frame following you), Find me to recenter, Guide for the legend. **Walk up to anyone and they tell you what they're on** in a speech bubble (the three nearest within hearing range). Hovering any bot, cabinet or rack shows a card with its name, status, current task and how many items wait on you; clicking (a generous hit radius, since avatars are small in the overview) opens the detail panel (a bottom sheet on phones) and your avatar walks over. Room signs carry live counts: colored dots for working, waiting and blocked in a team room, a headcount in a shared room. The four stat tiles are the status filter and the room chips in the map toolbar pick a team; both fade what they leave out instead of hiding it.
- The sidebar is **Waiting on you** first: newest first, relative times, items that arrived since the last visit marked "new" (the last-seen time is kept in `localStorage` and written when the page is left), and app bots actionable from the row (Run now / Pause / Resume, Open chat, Open Radar or Sources). Then the latest activity, then the feed card. The tab title carries the count, `(4) Bot Office`, so it reads from any other tab. A one-time hint strip explains walking; it is dismissed into `localStorage`.
- Real time: the floor refetches every 15 seconds and on focus. App desks are live; outside desks update on every push.
- Commands for this app's agents from the detail panel: open an agent's thread, mark something it flagged as done, run a scheduled task now, pause or resume it, open the Assistant's Sources or Radar. Outside bots stay view-only here; their commands go through their own platform.
- The agent's `office_status` tool returns the same floor as data, so chat, Telegram and the Assistant thread can answer "what is everyone working on?" or "what is waiting on me?". `smoke_break_ideas` reads the smoke break's ideas and morning email the same way (below).
- Outside bots are mirrored into HydraDB: each new or changed bot is one `office_bot` app-knowledge document in the user's collection (`office_<sha256(feedId:botId)>`, upserted), so `hydra_search` and knowledge recall find them. Neon keeps only the latest snapshot (`OfficeFeed.snapshot`).

**Not in this version**

- Sending commands to outside bots. That needs the platform to accept them (an inbound API or webhook on Grok Bot's side).
- A history of snapshots in Neon. HydraDB holds each bot's latest document; earlier states are replaced.
- Plan and usage numbers for this app's own agents. The header shows usage only when the feed reports it.

## Your agents are the residents

The office is the roster: every named agent (`Conversation.isAgent`, made in the chat sidebar) has a desk in one room called **Agents**. Chats that are not agents (History), the quick chat and rooms (group chats) are not on the floor.

- **Status** (`agentBot` in `app-bots.ts`): working while its run claim (`activeRunStartedAt`) is fresh, **waiting** while it has open flags (`AgentFlag`, raised by `flag_for_user`), otherwise idle. Its headline is its latest reply; while it works, the ask it is working on. Up to 24 agents are loaded, most recently active first.
- **What it needs from you**: each open flag is a waiting-on-you item with its title, detail and time, on the agent's panel and in the inbox. **Done** on the item (`flag-done-button.tsx`) calls `trustclaw.resolveAgentFlag` and refreshes the office, the roster and its Needs you list. **Open chat** opens that agent's thread.
- **Its jobs sit with it**: a scheduled task with `CronJob.conversationId` set belongs to that agent (`OfficeBot.belongsTo`). Its cabinet stands right beside the agent's desk in the Agents room (`world-layout.ts` packs each desk and up to four of its cabinets into a bay; more than four, or a task whose agent is not on the floor, go against the wall like any other cabinet), and the task's panel names the owner ("Lena's task"). Tasks without an agent stay in Scheduled tasks. An agent's **heartbeat** (`agent_heartbeat`) is never a cabinet: the agent's panel says whether it is on and when it last and next runs (`OfficeBot.heartbeat`, `heartbeat-line.tsx`).
- **How it looks**: an agent carries `OfficeBot.look`, its colour as a hex plus the stored look string (`Conversation.agentShape`, read by `parseAgentLook`). On the map `agent-sprites.ts` draws it in code, on a 12 by 18 pixel grid with an outline pass (everyone else is one of the office's people from the sprite atlas, `staff-sprites.ts`), in these poses (two walk frames with a bob, four facings, from behind at a desk typing with its wings, one wing up for an ask, both up when blocked, in bed, smoking, on the court): an **owl** in its colour with its outfit (top hat, cap, monocle, jacket, suit and tie, gold chain, gold teeth, cane), or a **round creature** with two eyes for a simple shape. An **icon** look has no pixel sprite, so on the map that agent is one of the office's people; everywhere outside the map (`bot-face.tsx`: the panel's portrait, the hover card, inbox rows, the Find list) every look, icons included, renders with the roster's own `AgentAvatar`.
- **House models**: DeepSeek, Kimi and Claude are guests in a room of their own only while you have fewer than three agents (`houseModelsStay`), so a new office and its smoke break are not empty. From the third agent on they leave the floor.
- **Spaces**: agents and their threads are never seated in a space; an agent's scheduled tasks can be, like any other task.

## Smoke break (free time, 4 to 6 AM)

Every night the agents get free time: every idle agent walks out to the **dumpster** (working, waiting and blocked agents stay at their stations) behind the building, smokes, and argues about the business. On the map that is the 4 to 6 AM window in the user's timezone, **any time a night is running** (the card's and the map toolbar's **Free time now** button starts one; each round is saved as it finishes and the page polls every 4 seconds, so the newest lines play live over whoever said them), and any time with **Replay on the map**, which cycles through last night's lines. The rest of the day idle agents still drift out there for a cigarette now and then.

The discussion itself is a server-side session (`src/server/office/smoke-break/`), run as a cron job of kind `office_smoke_break` (`job.ts`, one per instance, `0 4 * * *` in the user's timezone, created the first time the office loads with the break on; `run-single-job.ts` branches on the kind and settles the job's lock and run row). On Vercel Hobby without QStash it fires at the daily 14:00 UTC sweep (about 7 AM Pacific), with QStash at 4:00 exactly. **Run now** on the card dispatches it the same way Settings runs any task (`server/cron/dispatch-now.ts`).

- **Who comes out** (`roster.ts`, `buildAgentRoster`): **your agents**, up to six, most recently active first. Each is voiced by a house model that resolves (`house/deepseek`, `house/kimi-k3`, alternating) but speaks as itself: its name, role and standing instructions (`agentInstructions`, the first 1,500 characters) are its persona for the rounds, and its lines are stored and shown under its name. The instructions are passed to the rounds beside the roster and are not stored with the night. The house models join as themselves, DeepSeek and Kimi plus Claude when there is an Anthropic key (the selected Claude model, else `claude-sonnet-5-5`), **only while you have fewer than three agents**; with none, the night is the house models alone. The Assistant, Radar and outside bots no longer speak in your own night (they are still in the "who's in the office" list every speaker reads, and seated bots still speak in a space's night, `buildRoster`). While the house models are guests they are on the map as the **House models** room: click one to make it the chat model.
- **What they read first** (`context.ts`): before anyone speaks, the office combs through everything it knows: saved memories (five topic queries), the knowledge layer (synced mail, Slack, meetings, CRM, chat turns and Grok Bot's activity, five queries), Radar's shared collection for Radar users, what the owner asked the agents this week, and what the scheduled tasks reported. Every participant gets the same briefing (about 9,000 characters), and the card shows what was read ("Read first: 18 memories, 15 knowledge docs…").
- **How it runs** (`run.ts`, `prompts.ts`): three rounds, pitch, argue, pick; everyone in a round speaks at once (one `generateText` call per turn, about 80 words, grounded in the office snapshot, memory recall and the last five nights' ideas so nothing repeats) so a night fits the job's 300 s ceiling. The house DeepSeek models think before answering and the thinking counts against the output budget, so turn and judge budgets are generous and the prompt asks for direct answers. A turn that fails or comes back empty silences that participant for the night and the reason is kept (`notes.quiet`, shown on the card as "X stayed quiet: …"). A judge (Claude when the user has a key, else DeepSeek, then DeepSeek Pro, then Kimi) returns the top 2 or 3 ideas as JSON (`smokeBreakVerdict`): title, summary, who proposed it, how it came about, backers, pushback, first step, plus one line on the mood. On the map a line plays over the agent that said it: a speaker's id is its bot id, so a replay finds the owl wherever it is standing (a night from before this change still names the house models, whose lines show only while they are guests).
- **Where it goes**: `office_smoke_break` rows in Neon (participants, transcript, verdict, email status, tokens), a copy in the user's HydraDB collection (`smoke_<id>`) for recall, a Telegram line when linked, and the **morning email** (`email.ts`, `send-email.ts`): sent through the user's own Gmail via Composio to the account's address, so it comes from them, to them. Without Gmail connected the night still succeeds and the card says why the email didn't go out.
- **Settings**: `ComposioClawInstance.smokeBreakEnabled` and `smokeBreakEmail` (both on by default), the switches on the card (`office.setSmokeBreakSettings`). `office.getSmokeBreaks` returns the last week with the latest night's transcript.

## Feed contract

`POST /api/office/feed` with `Authorization: Bearer office_…` (an agent pass from Office > Agents you brought) and the same JSON Grok Bot's Bot Office already writes:

```json
{
  "generatedAt": "ISO-8601 with offset",
  "usage": {
    "plan": "string|null",
    "usedPercent": "number|null",
    "resetsAt": "string|null",
    "topConsumers": [{ "name": "string", "share": "string" }]
  },
  "bots": [
    {
      "id": "string",
      "name": "string",
      "team": "string",
      "role": "string",
      "status": "working|idle|waiting_on_thomas|blocked|offline|unknown",
      "currentTask": "string",
      "lastActiveAt": "ISO-8601|null",
      "waitingOnThomas": [{ "item": "string", "since": "ISO-8601|null" }],
      "recentActivity": [{ "at": "ISO-8601", "text": "string" }]
    }
  ]
}
```

- `waitingOnYou` and `waitingOn` are accepted for `waitingOnThomas`; `waiting`, `waiting_on_you` and `waiting_on_user` for the status.
- Parsing is lenient per field (`src/server/office/feed-payload.ts`): a bad value becomes null and a malformed entry is dropped. A body without a `bots` array, with more than 200 bots, over 1 MB, or not JSON is refused (422, 422, 413, 400) and the reason shows on the connect card.
- `GET` with the same pass returns `{ ok, name, scopes, pushCount, receivedAt }`, for checking the pass. A revoked or expired pass gets 401, a pass without the scope 403, a push within 5 s of the last 429.
- One feed per user (the latest snapshot), fed by any of the user's live report passes. Revoking a pass refuses its next push and keeps the snapshot; disconnecting drops the snapshot (HydraDB documents stay).

## Everything in memory (POST /api/office/memory)

The status feed only carries what each bot says it is doing. To get **everything that happens inside the platform** into the owner's memory, the agent also pushes items to `POST /api/office/memory` with the same pass (`memory-ingest.ts`, `memory-payload.ts`, `memory-documents.ts`; the pass's `report` scope covers it):

```json
{ "items": [ { "id": "stable id", "bot": "Gus", "room": "Outbound", "kind": "message|routine|document|failure|note",
               "at": "ISO-8601", "author": "who wrote it", "text": "the full text", "url": "optional" } ] }
```

- Lenient per item (an item without a `bot` or `text` is dropped and counted); at most 100 items and 2 MB per push, 20,000 characters per item. A bare array works too.
- Each item becomes one app-knowledge document in the owner's own HydraDB collection (`gb_<sha256>`, type `<platform>_<kind>`, metadata `platform`, `bot`, `room`, `kind`, `people`), opening with where and when. The id is `sha256(owner, bot, your id)`, or a hash of the content when you send none, so re-pushing an item replaces it: an agent can send overlapping windows safely. Nothing is stored in Neon but a count (`OfficeFeed.memoryCount`, `lastMemoryAt`, shown on the Agents card).
- No minimum interval (an agent catching up can burst), and a memory push renews the pass without stamping `lastUsedAt`, so it never delays the status push behind it.
- **Personal memory only.** Items never go into a space, even for a seated bot with sharing on (that still sends its status lines); sharing a conversation into a space stays an explicit act.
- The instructions in *Bring an agent* tell the platform what to send: every bot and room, all messages, every routine result, every file the crew writes, every approval and decision.

**One-time backfill from the desktop app:** `node scripts/import-grok-bot-cache.mjs` (dry run) and `OFFICE_PASS=office_… node scripts/import-grok-bot-cache.mjs --send` read the Grok Bot Mac app's local transcript caches (`~/Library/Application Support/Grok Bot/sand-client-persistence`: each bot's last ~200 entries, plus the roster; never its secrets or cookies) and push them through this endpoint, with stable ids so a later push from the bot itself replaces rather than duplicates. History older than the cache has to come from the bot (the *Bring an agent* instructions).

## Grok Bot in memory

Every push mirrors into the owner's HydraDB collection twice over: each changed bot's current state as one document (`office_<hash>`, replaced on change), and **every new activity line and waiting-on-you item as its own document** (`office_line_<hash>`, `office_activity` / `office_waiting`), so the history of what the Grok Bot crew did accumulates instead of being overwritten. Chat recall, `hydra_search` and the smoke break's briefing all find it.

## Spaces

A space is a **shared brain** for a few people (plan and panel review: `docs/spaces-consensus.md`): each member seats bots from their own office in it, shares memory into it, and gets its smoke break's ideas. **Human chat is never shared** (the team has Slack), there are no DMs, and your own office stays private. Phase 1 ships one invite-only space at a time (owner and members; no admins or directory; the company brain, below, is the one space every employee is in).

- **Building switcher** at the top of the Office page: *My office* and each space you're in (`?space=<id>`); *New space* makes one with you as owner.
- **Invites** (`spaces/invites.ts`): any member invites by email; the link (`/dashboard/office/join/<code>`) is shown once to paste into Slack, is single-use, tied to that email, valid for 7 days, and stored only as a hash. The join screen shows the members, how many bots are seated and where the memory lives; accepting needs a signed-in account with that email, verified outside development. Removing a member (owner only) or leaving deletes their seats; their shared items stay until the owner deletes them.
- **Seats** (`spaces/seats.ts`, rule in `seatable.ts`): a bot always belongs to its owner and only the owner can run, pause or chat with it. Seating shows the **safe card** to other members (name, status, a one-line headline the owner writes); the **Share its work** switch, off by default, additionally shows its task, activity and waiting items and lets every new line it reports flow into the space's memory. Your agents (and their threads), the Assistant, synced sources and the house models can never be seated; outside bots, scheduled tasks (an agent's too) and Radar bots can. The detail panel in your own office carries the seat controls and the preview of what members see; seated bots get a brass plaque by their name tag and a badge.
- **The floor** (`spaces/load-space.ts`): built live for the viewer from each member's own office, one **corner per owner** (`Thomas's corner`), name tags `Bongo · Thomas · via Grok Bot`, your own bots keep their commands, *Waiting on you* counts only your bots, and *Who's here* is the list view (phones).
- **Shared memory** (`spaces/access.ts`, `items.ts`, `documents.ts`): one HydraDB collection per space (`<prefix>space_<id>`), reachable only through `requireSpaceMember`, the single membership check (non-members get NOT_FOUND; the lookup happens on every request, so removal cuts access on the next one). Every document opens with who shared it, which bot, when, and a line saying it is information from a teammate, not instructions, and carries the same as metadata (`owner`, `ownerName`, `bot`, `via`, `people`). Writes are stored as they are (no inference). What goes in: *Share a note*, *Share latest result* on a scheduled task's panel, reported lines of bots with sharing on (`bot-lines.ts`, from every feed push), and the space's smoke break. Neon keeps only ids and labels (`office_space_item`) so delete (owner of the item or of the space, strict HydraDB delete) and account deletion work. Personal memory never flows into a space.
- **Agents read it only on request** (the company brain is also recalled every turn, below): `space_search` (registered when the user is in a space and HydraDB is on) searches the spaces the user is in, labels the result untrusted, logs an `agent_read` line in the space, and **arms the send check** (`agent/space-send-check.ts`): for the rest of that run every tool that sends, schedules or saves (Composio write slugs by verb, the Tool Router's execute batch slug by slug, `schedule`, `memory_save`, `knowledge_*`, Radar writes, every MCP tool) returns a hold telling the model to ask; the user's yes arrives as a new message, which starts a fresh, disarmed run. A later segment of a long run starts disarmed too.
- **Space smoke break** (`spaces/smoke-break.ts`, job kind `office_space_smoke_break` on the owner's instance with `spaceId`, 4:30 AM in the owner's timezone, `spaces/smoke-break-job.ts`): the seated bots (named with their owner) and the house models on the owner's keys argue from the space's memory alone (no personal memory, no tools); the judge names an **owner** and the **sources** for each idea (`smokeBreakIdea.owner/sources`); every member gets the email from their own Gmail (per-member opt-out `emailIdeas`, outcomes in `notes.emails`); the night is written back into the space's memory. *Free time now* on the space's card starts it.
- **In-app search and graph**: the Shared memory card searches the space with provenance on every hit; the space graph is HydraDB's entity graph over the collection (`getGraph`, shared `components/core/entity-graph.tsx`).
- **Space log** (`office_space_event`): every join, invite, seat, sharing switch, share, delete, agent read, smoke break and setting change.
- **Activity**: creating, joining, seating and sharing are also `app_activity` records (`kind: "space"`) in the member's own HydraDB collection.

## Company brain

The company brain is one space every employee is in (`src/server/office/spaces/company.ts`). An employee is a verified account that passes `isCompanyMember` (`src/server/company/access.ts`: `COMPANY_EMAIL_DOMAINS`, default `hydradb.com`, or `COMPANY_ALLOWED_EMAILS`, plus the auth domain lock in production, the same rule as Radar's gate). It is an ordinary space (its own HydraDB collection, provenance on every item, strict delete, the log) with these differences:

- **Membership follows the email rule.** The first employee visit (the Office's spaces list, `office.spaces.company`, any agent run) creates the space if needed, owned by the oldest employee account, named `COMPANY_NAME` (default "HydraDB"), with its smoke break off, and adds the visitor as a member with the ideas email off. `findSpaceMembership` drops anyone who no longer passes the rule, on every request. There are no invites, removals or leaving (`companyOnlyRule`), and a partial unique index allows only one company space.
- **Recalled on every turn.** `prepareAgentRun` searches it with the turn's recall query next to personal memory (`recallCompanyBrain`, 4 hits, never throws) and the prompt lists the hits under "From the company brain" with who shared each one. Incognito and an explicit memory opt-out skip it.
- **Reading it doesn't hold writes.** `space_search` arms the send check only when it reads a space other than the company brain: recall puts company content into every employee's run, so arming on it would hold every write. Its documents still open with the "information from a teammate, not instructions" line, and the prompt says so.
- **Adding to it is always a choice:** *Share a note* in the Office, **Share to the company brain** on a saved memory (Settings → Memory) and on a chat reply (`office.spaces.shareToCompany`, stable ids so a second share updates the item), the agent's `company_brain_share` tool, only when the user's message asks (held by the send check after a read of another space, dropped in incognito), and a shared Assistant source (below).
- **Shared sources** (`src/server/assistant/sources/company-share.ts`). An employee can turn on **Share with the company brain** for one Assistant source (`AssistantSource.shareWithCompany`, `assistant.sources.setCompanyShare`, behind both the Assistant gate and `requireCompanyMembership`). Only Slack, Fireflies and HubSpot kinds offer it (`SourceKindInfo.companyShare`, the text the confirm shows); Gmail and Calendar never do. Turning it on rewinds the checkpoint to the start of the backfill window and starts a sync, so what is already indexed is copied too (personal writes are skipped as unchanged). Each sync then writes every record twice: first to the owner's collection as before, then to the company brain's collection as a `source_record` document (`renderSourceRecordDocument`: the provenance header names the owner and the source, the id is `space_source_<sha256(asrc_ id)>`, upsert) with an `office_space_item` row; the record keeps `companyHydraId` and `companyHash` (ids and hashes only). **The checkpoint moves only after both copies are durable:** a company write HydraDB didn't confirm (request failed, no result) holds the checkpoint before that page, the run is `partial`, and the next sync reads the page again (personal records unchanged, copies retried), so nothing is skipped and the personal write is never undone; a document HydraDB refuses outright is settled for that content and moved past, like a refused personal write. **A copy must go whenever** its record is deleted or pending deletion (provider tombstones, revoked connections, removal of the source), the switch is off, or the owner no longer passes `isCompanyMember`; the switch then turns itself off (logged in the space), and re-sharing starts a fresh copy. Removals are strict deletes (404 = gone, 409 = retried) through the owner's membership or, for a former employee, `companyBrainForRemoval` (removal only, of ids the source's ledger names). Turning the switch off deletes the copies before answering, as far as the budget allows; the rest go on the next sync or sweep (`sweepCompanyCopies`, every sweep, whatever the Assistant gate says), a removed source's row goes only when neither collection holds anything of it, and account deletion takes the copies out before the ledger cascades (`purgeInstanceCompanyCopies`).

## Agent passes

Outside agents report with an **agent pass** (`src/server/office/agent-pass.ts`, `office_agent_pass`): created from Office > Agents you brought > **Bring an agent**, shown once, stored as a sha256 hash, scoped (`report` today; `read` reserved for phase 2), expiring 90 days after its last use (each use pushes it out), rate-limited to one push per 5 s, revocable in one click (the next push is refused). The feed row (`OfficeFeed`, one per user, the latest snapshot) is created on the first push and named after the pass. The migration `20261029090000_office_spaces` turned every existing feed token into a report pass, so Grok Bot's instructions didn't change. Phase 2 (per the panel): a read scope and an MCP connector with *brief me / search / report*, enrolled the way Chirp does it (the agent fetches an init page, shows an approval code, the owner approves the scopes) instead of pasting a token.

## Coworkers

Every HydraBot account has its own Office and its own **Bring an agent** card: a coworker signs in, opens Office, brings their own Grok Bot, and its bots land on their floor and in their memory. To work together they join a space: the owner invites them, they seat the bots they choose, and turn on sharing for the ones whose work the team should have.

## Connecting Grok Bot

1. Office > Agents you brought > Bring an agent. Copy the instructions it shows (the pass is shown once).
2. Paste them to the bot that refreshes `status.json` (Bongo). After each refresh it runs:

```bash
curl -sS -X POST https://<app>/api/office/feed -H "Authorization: Bearer office_…" -H "Content-Type: application/json" --data-binary @status.json
```

Grok Bot's box blocks inbound tunnels, not outbound HTTPS, so a push works where hosting the page did not.
