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
- The agent's `office_status` tool returns the same floor as data, so chat and Telegram can answer "what is everyone working on?" or "what is waiting on me?".
- Outside bots are mirrored into HydraDB: each new or changed bot is one `office_bot` app-knowledge document in the user's collection (`office_<sha256(feedId:botId)>`, upserted), so `hydra_search` and knowledge recall find them. Neon keeps only the latest snapshot (`OfficeFeed.snapshot`).

**Not in this version**

- Sending commands to outside bots. That needs the platform to accept them (an inbound API or webhook on Grok Bot's side).
- A history of snapshots in Neon. HydraDB holds each bot's latest document; earlier states are replaced.
- Plan and usage numbers for this app's own agents. The header shows usage only when the feed reports it.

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

## Connecting Grok Bot

1. Office > Outside bots > Connect Grok Bot. Copy the instructions it shows (the token is shown once).
2. Paste them to the bot that refreshes `status.json` (Bongo). After each refresh it runs:

```bash
curl -sS -X POST https://<app>/api/office/feed -H "Authorization: Bearer office_…" -H "Content-Type: application/json" --data-binary @status.json
```

Grok Bot's box blocks inbound tunnels, not outbound HTTPS, so a push works where hosting the page did not.
