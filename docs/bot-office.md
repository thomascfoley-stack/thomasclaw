# Bot Office

A live, animated floor at `/dashboard/office` that shows every agent the user runs at a desk: what each is doing, what is waiting on the user, and what changed recently. Ported from the Bot Office page Grok Bot built (a static `index.html` plus a Grok Bot canvas), so the look, rooms and rules match it.

## Scope

**Shipped**

- One floor for two kinds of agents:
  - **This app's agents**, built per request from the rows that already describe them (`src/server/office/app-bots.ts`, loaded by `load-office.ts`): chat threads from the last 7 days (working while `Conversation.activeRunStartedAt` is fresh), scheduled tasks (`CronJob` + its last `CronRun`s; auto-paused jobs are blocked and waiting on the user), and, behind their own gates, the Assistant (thread, daily brief, each Source) and Radar (the scanner, from `RadarScan`; the drafter, whose `draft` actions are the user's inbox).
  - **Outside bots** from a connected platform (Grok Bot today) that pushes its `status.json` to `POST /api/office/feed`.
- A walkable 16-bit map, Gather style (`_components/world-*.ts`, drawn on one canvas), packed so the **whole office fits one frame**: a lobby (where you start), one carpeted room per team, and the lounge, kitchen, nap room and bathroom, first-fit into rows of a wide building (`world-layout.ts` picks the width whose shape is closest to 1.7:1 and lets the nap room, lounge and kitchen absorb leftover row width), with a hallway down the left, corridors between rows, windows that show day or night, and a backyard with a tennis court below. Agents (chats, Radar, every outside bot) are avatars at desks with a live screen and a speech bubble (typing, a blue "!", a red "!"); **scheduled tasks are file cabinets** (open drawer with papers while a run is going, lock when paused, red light when auto-paused) and **Assistant sources are data racks** (LEDs chase while syncing, blink red on a failed sync, dark when paused or revoked). Idle agents nap after 70 minutes, the two longest-idle awake ones play tennis, and the rest wander between the kitchen, lounge, bathroom, bench and their desk along tile paths (`world-sim.ts`). Offline agents leave an empty desk. A roomba patrols the corridors.
- "You" are on the map too: walk with the arrow keys or WASD, click or tap the floor to walk there, drag to pan, ⌘/Ctrl+scroll or the toolbar to zoom (Fit, 1.5×, 2×, 3×, the frame following you), Find me to recenter, Guide for the legend. **Walk up to anyone and they tell you what they're on** in a speech bubble (the three nearest within hearing range). Hovering any bot, cabinet or rack shows a card with its name, status, current task and how many items wait on you; clicking (a generous hit radius, since avatars are small in the overview) opens the detail panel (a bottom sheet on phones) and your avatar walks over. Room signs carry live counts: colored dots for working, waiting and blocked in a team room, a headcount in a shared room. The four stat tiles are the status filter and the room chips in the map toolbar pick a team; both fade what they leave out instead of hiding it.
- The sidebar is **Waiting on you** first: newest first, relative times, items that arrived since the last visit marked "new" (the last-seen time is kept in `localStorage` and written when the page is left), and app bots actionable from the row (Run now / Pause / Resume, Open chat, Open Radar or Sources). Then the latest activity, then the feed card. The tab title carries the count, `(4) Bot Office`, so it reads from any other tab. A one-time hint strip explains walking; it is dismissed into `localStorage`.
- Real time: the floor refetches every 15 seconds and on focus. App desks are live; outside desks update on every push.
- Commands for this app's agents from the detail panel: open a chat thread, run a scheduled task now, pause or resume it, open the Assistant's Sources or Radar. Outside bots stay view-only here; their commands go through their own platform.
- The agent's `office_status` tool returns the same floor as data, so chat, Telegram and the Assistant thread can answer "what is everyone working on?" or "what is waiting on me?". `smoke_break_ideas` reads the smoke break's ideas and morning email the same way (below).
- Outside bots are mirrored into HydraDB: each new or changed bot is one `office_bot` app-knowledge document in the user's collection (`office_<sha256(feedId:botId)>`, upserted), so `hydra_search` and knowledge recall find them. Neon keeps only the latest snapshot (`OfficeFeed.snapshot`).

**Not in this version**

- Sending commands to outside bots. That needs the platform to accept them (an inbound API or webhook on Grok Bot's side).
- A history of snapshots in Neon. HydraDB holds each bot's latest document; earlier states are replaced.
- Plan and usage numbers for this app's own agents. The header shows usage only when the feed reports it.

## Smoke break (free time, 4 to 6 AM)

Every night the agents get free time: everyone in the office walks out to the **dumpster** behind the building, smokes, and argues about the business. On the map that is the 4 to 6 AM window in the user's timezone, **any time a night is running** (the card's and the map toolbar's **Free time now** button starts one; each round is saved as it finishes and the page polls every 4 seconds, so the newest lines play live over whoever said them), and any time with **Replay on the map**, which cycles through last night's lines. The rest of the day idle agents still drift out there for a cigarette now and then.

The discussion itself is a server-side session (`src/server/office/smoke-break/`), run as a cron job of kind `office_smoke_break` (`job.ts`, one per instance, `0 4 * * *` in the user's timezone, created the first time the office loads with the break on; `run-single-job.ts` branches on the kind and settles the job's lock and run row). On Vercel Hobby without QStash it fires at the daily 14:00 UTC sweep (about 7 AM Pacific), with QStash at 4:00 exactly. **Run now** on the card dispatches it the same way Settings runs any task (`server/cron/dispatch-now.ts`).

- **Who comes out** (`roster.ts`): the house models as themselves, DeepSeek (`house/deepseek-pro`) and Kimi (`house/kimi-k3`), plus Claude when the user has an Anthropic key (their selected Claude model, else `claude-sonnet-5-5`), and up to six of the office's agents (chats, Radar, every outside bot; never cabinets, racks or offline bots), rotated by day and voiced by the house models. DeepSeek, Kimi and Claude also live on the map as the **House models** room: click one to make it the chat model.
- **What they read first** (`context.ts`): before anyone speaks, the office combs through everything it knows: saved memories (five topic queries), the knowledge layer (synced mail, Slack, meetings, CRM, chat turns and Grok Bot's activity, five queries), Radar's shared collection for Radar users, what the owner asked the agents this week, and what the scheduled tasks reported. Every participant gets the same briefing (about 9,000 characters), and the card shows what was read ("Read first: 18 memories, 15 knowledge docs…").
- **How it runs** (`run.ts`, `prompts.ts`): three rounds, pitch, argue, pick; everyone in a round speaks at once (one `generateText` call per turn, about 80 words, grounded in the office snapshot, memory recall and the last five nights' ideas so nothing repeats) so a night fits the job's 300 s ceiling. The house DeepSeek models think before answering and the thinking counts against the output budget, so turn and judge budgets are generous and the prompt asks for direct answers. A turn that fails or comes back empty silences that participant for the night and the reason is kept (`notes.quiet`, shown on the card as "X stayed quiet: …"). A judge (Claude when the user has a key, else DeepSeek, then DeepSeek Pro, then Kimi) returns the top 2 or 3 ideas as JSON (`smokeBreakVerdict`): title, summary, who proposed it, how it came about, backers, pushback, first step, plus one line on the mood. Chat threads are not characters: participants are the models, the Assistant, Radar and the outside bots.
- **Where it goes**: `office_smoke_break` rows in Neon (participants, transcript, verdict, email status, tokens), a copy in the user's HydraDB collection (`smoke_<id>`) for recall, a Telegram line when linked, and the **morning email** (`email.ts`, `send-email.ts`): sent through the user's own Gmail via Composio to the account's address, so it comes from them, to them. Without Gmail connected the night still succeeds and the card says why the email didn't go out.
- **Settings**: `ComposioClawInstance.smokeBreakEnabled` and `smokeBreakEmail` (both on by default), the switches on the card (`office.setSmokeBreakSettings`). `office.getSmokeBreaks` returns the last week with the latest night's transcript.

## Feed contract

`POST /api/office/feed` with `Authorization: Bearer office_…` (from Office > Outside bots > Connect) and the same JSON Grok Bot's Bot Office already writes:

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
- `GET` with the same token returns `{ ok, name, pushCount, receivedAt }`, for checking the token.
- One feed per user. Rotating the token stops the old one at once and keeps the snapshot; disconnecting drops the snapshot (HydraDB documents stay).

## Grok Bot in memory

Every push mirrors into the owner's HydraDB collection twice over: each changed bot's current state as one document (`office_<hash>`, replaced on change), and **every new activity line and waiting-on-you item as its own document** (`office_line_<hash>`, `office_activity` / `office_waiting`), so the history of what the Grok Bot crew did accumulates instead of being overwritten. Chat recall, `hydra_search` and the smoke break's briefing all find it.

## Coworkers

Every ThomasClaw account has its own Office and its own **Connect Grok Bot** card: a coworker signs in, opens Office, connects their own Grok Bot workspace, and their bots land on their floor and in their memory. Feeds are per user (one each); there is no shared team floor yet.

## Connecting Grok Bot

1. Office > Outside bots > Connect Grok Bot. Copy the instructions it shows (the token is shown once).
2. Paste them to the bot that refreshes `status.json` (Bongo). After each refresh it runs:

```bash
curl -sS -X POST https://<app>/api/office/feed -H "Authorization: Bearer office_…" -H "Content-Type: application/json" --data-binary @status.json
```

Grok Bot's box blocks inbound tunnels, not outbound HTTPS, so a push works where hosting the page did not.
