# Knowledge sync and the living graph

> **Note (2026-11-10).** Sources now lives in `src/server/knowledge/sources/`, is shown in Settings → Memory and knowledge, and is gated on `isCompanyMember`; the Assistant page this plan refers to was removed (`docs/assistant-what-remains.md`).

Wireframe v1, 2026-10-21, `main` at `646d5e3`. Planning only. The question it answers: does HydraSpace today sync email, Slack, calendar, CRM, Fireflies, Granola and friends every day, and does every chat build a knowledge graph with relationships? Short answer: email and calendar yes (opt-in, daily), every chat yes (as of today), everything else no. This document is the wireframe for the rest.

## 1. Where it stands today

| Thing | Today | Where |
|---|---|---|
| Gmail mail | Opt-in source, incremental by date, daily sweep + on demand + on enable | `server/knowledge/sources/adapters/gmail.ts` |
| Google Calendar | Opt-in source, sync token, 90 days ahead, daily sweep | `adapters/googlecalendar.ts` |
| Slack, Google Drive, Google Docs | Listed in the inventory with a "not built yet" note | `sources/kinds.ts` `TOOLKIT_NOTES` |
| CRM (HubSpot), Fireflies, Granola, Notion, Linear | Nothing. Not in the inventory notes either | - |
| Every chat turn | Stored in the user's HydraDB collection as a `conversation_turn` document (user words, reply, every tool call) | `routers/trustclaw/activity-memory.ts` (shipped 2026-10-21) |
| Every app change | Stored as an `app_activity` document (settings, skills, schedules, keys, Radar actions, …) | same |
| Radar | Mirrored into the shared `radar` collection on every tick | `server/radar/hydra-sync.ts` |
| Knowledge sources (files, links, agent-ingested app content) | In the user's collection, upsert by stable id | `knowledge-service.ts` |
| Memories | HydraDB memory items, one collection per user | `agent/tools/hydra-memory.ts` |
| The graph | HydraDB extracts entities and relations from everything in a collection. Settings → Memory draws it (`getHydraGraph`, capped at 60 nodes); the agent has `hydra_relations`; queries run with `graph_context: true` but the client discards the graph slice | `server/clients/hydradb.ts`, `getHydraGraph.ts` |
| Schedule | One daily sweep at 14:00 UTC (`/api/cron/trustclaw`): due link re-syncs, then due Assistant sources. Composio triggers are listed per kind but no webhook is wired | `app/api/cron/trustclaw/route.ts`, `sources/sync-due.ts` |
| Gate | Sources, brief, prep, thread all sit behind `ASSISTANT_BRIEF_ENABLED` + allowed emails | `server/assistant/access.ts` |

So: **two of the sources sync daily, every chat and every Radar row already feed the graph, and the graph is built by HydraDB, not by us.** What is missing is the rest of the sources, a cadence faster than daily, cross-source entity anchors so the graph joins people and companies across email, meetings, Slack and CRM, and a page that shows the result as people and companies rather than a 60-node blob.

Two things to verify before building (UNVERIFIED, one live check each):

- that HydraDB runs entity extraction on `app_knowledge` documents (turns, activity, Radar) the way it does on uploaded documents. Check: `hydraRelations({ sourceId: "turn_<id>" })` on a turn that names people, after indexing finishes.
- which of Fireflies, Granola, HubSpot, Slack and Notion have read actions in Composio's live catalog for this project. The inventory page already reads the catalog per connected toolkit; connect each once and read it. Granola had no public API when the Assistant plan was written; if that still holds, Granola comes in through its export (Google Docs/Notion sync) or its MCP, not Composio.

## 2. Target: one pipeline, every source, one graph

Keep the Sources pipeline as the only ingestion path for connected apps (`docs/assistant-mode-plan.md` 5.4 and the Sources slice): one adapter per source kind, fixed read-slug allow-list, checkpoints in Neon, content only in HydraDB under stable `asrc_` ids with `upsert`, deletions through strict delete. Everything below is adapters, cadence, document shape and a page. No new store.

```
                 ┌────────────── Composio (per-user OAuth) ──────────────┐
  Gmail ─┐       │  Slack   Calendar   HubSpot   Fireflies   Drive/Docs  │   Granola (export/MCP)
         ▼       └───────────────┬──────────────────────────────────────┘        │
   ┌───────────────────── Sources pipeline (server/knowledge/sources) ───────────────────┐
   │ adapter.read(checkpoint) → items → render(item) → HydraDB upsert asrc_<kind>_<id>    │
   │ Neon: assistant_source / _record / _sync_run (checkpoints, hashes, tombstones)      │
   └────────────┬──────────────────────────────────────────────────────────────────────┘
                │ + chat turns (turn_*)  + app activity (act_*)  + files/links (ks_*)
                ▼
   ┌──────────── HydraDB: one collection per user ────────────┐    ┌── radar collection (team) ──┐
   │ chunks + entities + relations (HydraDB extracts them)    │    │ radar_* documents            │
   └───────┬───────────────────────────┬──────────────────────┘    └──────────────┬──────────────┘
           │ recall per turn           │ /relations, /subgraph                    │ radar_search
           ▼                           ▼                                          ▼
      the agent                "What I know" page (people, companies, threads)   Radar agent tools
```

### 2.1 Source matrix

| Source | Kind id | Read (Composio slugs, to confirm against the catalog) | Document per | Cadence | Anchors the document must name |
|---|---|---|---|---|---|
| Gmail | `gmail_mail` (built) | FETCH_EMAILS, FETCH_MESSAGE_BY_MESSAGE_ID, history | message | hourly (today daily) | from/to/cc emails, thread id, subject, date |
| Google Calendar | `googlecalendar_events` (built) | EVENTS_LIST with sync token | event instance | hourly | attendee emails, organizer, title, start, conference link |
| Slack | `slack_channel_history` | CONVERSATIONS_HISTORY per allow-listed channel, USERS_INFO | message or thread | hourly | channel, author (name + email when resolvable), thread ts, mentions |
| HubSpot (CRM) | `hubspot_contacts`, `hubspot_companies`, `hubspot_deals`, `hubspot_notes` | search/list by `hs_lastmodifieddate` | object | daily | contact email, company domain, deal stage, owner |
| Fireflies | `fireflies_transcripts` | list transcripts since date, get transcript + summary | meeting | hourly | title, date, attendee emails, calendar event id when present |
| Granola | `granola_notes` | no public API known: import from its Google Docs / Notion export folder, or its MCP | note | daily | title, date, attendees (parsed from the note header) |
| Google Drive / Docs | `googledrive_files` | changes feed, export as text | file | daily | owner, shared-with, title, modified |
| Notion | `notion_pages` | search by last_edited_time, blocks | page | daily | title, parent, last editor |
| Linear / GitHub | later | issues, PRs by updated | issue | daily | assignee, project |

Every document, whatever the source, is rendered as plain prose that names its people by **email first, display name second** ("Sam Author <sam@acme.example>"), its company by **domain** when known, and its date. That is what lets HydraDB resolve the same person across a calendar invite, a Fireflies transcript, a Slack mention and a HubSpot contact. The `additional_metadata` tags stay short and exact (`source`, `kind`, `day`, `people` as a comma-joined email list, `company` domain) so recall can filter by source or person without a graph walk.

### 2.2 Cadence

- **Hourly sweep** for mail, calendar, Slack and Fireflies; **daily** for CRM, Drive, Notion, Granola. One cron entry (`/api/cron/trustclaw` hourly instead of daily; the job dispatcher already tolerates that) with per-kind `resyncAfterMs`. On Hobby the hour is fuzzy; fine.
- **Triggers when configured**: each kind already lists its Composio trigger slugs. One signed webhook route (`/api/sources/trigger`, Composio signature) that marks the source due and asks for a tick; polling stays the baseline so nothing depends on the webhook.
- **Budget**: the sweeper's 300 s function stops starting syncs at 215 s today; with more kinds, move the sweep to the worker when it is running (the Assistant plan's D20) and keep the cron path as the fallback. Each adapter stays bounded per pass (pages, items, bytes) and resumes from its checkpoint.

### 2.3 The graph: what we add on top of HydraDB

HydraDB extracts entities and relations; we do not build a second graph. What we add:

1. **Anchors** (2.1): consistent naming so one person is one entity. A small `people-resolver.ts` normalises emails (lower-case, strip `+tags`), maps aliases the user confirmed, and marks the user's own addresses so "me" is one node.
2. **Provenance on every document**: `source`, `kind`, `asrc_` id, `day`. Already the shape of Sources; turns and activity carry `entity`, `source`, `conversation`.
3. **Per-person and per-company views** read live from HydraDB: `/context/{id}/subgraph` for a document, `hydraRelations` filtered by entity for a person. Nothing cached in Neon beyond ids.
4. **Chat turns as first-class graph input** (done today): the turn document names the tools used and what they touched, so "the agent read Sam's email on Tuesday" is a relation too. Open: whether to also store a one-line extracted summary per turn with `infer:true` into memory; the Assistant plan's taint rules (D6, D9) say derived content from email is tainted and must not become a preference, so leave turns as knowledge, not memory.

## 3. Wireframes

### 3.1 Sources (extend the existing `/dashboard/assistant/sources`)

```
┌ Sources ────────────────────────────────────────────────────────────────────┐
│ Everything here is read-only, incremental, and stored in your HydraDB.      │
│                                                                             │
│ CONNECTED                                                                   │
│ ┌ Gmail ───────────────────────────┐ ┌ Google Calendar ────────────────────┐│
│ │ ● Syncing hourly · last 12 min   │ │ ● Syncing hourly · last 12 min      ││
│ │ 4,212 messages · 0 errors        │ │ 318 events · 0 errors               ││
│ │ Bounds: no attachments, no spam  │ │ Bounds: primary calendar only       ││
│ │ [Sync now] [Pause] [Remove data] │ │ [Sync now] [Pause] [Remove data]    ││
│ └──────────────────────────────────┘ └─────────────────────────────────────┘│
│ ┌ Slack ───────────────────────────┐ ┌ Fireflies ──────────────────────────┐│
│ │ ○ Not enabled                    │ │ ● Syncing hourly · last 40 min      ││
│ │ Channels: [#sales] [#eng] [+]    │ │ 57 meetings · 1 error (view)        ││
│ │ [Enable]                         │ │ [Sync now] [Pause] [Remove data]    ││
│ └──────────────────────────────────┘ └─────────────────────────────────────┘│
│                                                                             │
│ AVAILABLE (connect in Integrations first)                                   │
│  HubSpot · Google Drive · Notion · Granola (via export folder)              │
│                                                                             │
│ LAST 24 HOURS                                                               │
│  09:00 Gmail      +31 new, 2 deleted            ok                          │
│  09:00 Calendar   +4 new, 1 cancelled           ok                          │
│  08:40 Fireflies  +1 meeting "Acme intro"       ok                          │
│  08:00 Slack      skipped: not enabled                                      │
└─────────────────────────────────────────────────────────────────────────────┘
```

Per-card state comes from `assistant_source` + the last `assistant_sync_run`; the 24-hour list is the sync runs. "Remove data" is the existing tombstone + strict delete path.

### 3.2 What I know (new `/dashboard/assistant/know`)

```
┌ What I know ────────────────────────────────────────────────────────────────┐
│ [People] [Companies] [Threads] [Graph]            search: [ sam acme      ] │
│                                                                             │
│ PEOPLE (sorted by recent contact)                                           │
│ ┌──────────────────────────────────────────────────────────────────────────┐│
│ │ Sam Author  sam@acme.example  · VP Engineering, Acme                     ││
│ │ last touch 2d (Fireflies "Acme intro") · 14 emails · 3 meetings · 1 deal ││
│ │ sources: Gmail, Calendar, Fireflies, HubSpot, Radar                      ││
│ │ what I know: wants to migrate vector search by Q1; prefers Tuesday calls ││
│ │ [Open] [Correct…] [Forget everything from Fireflies about Sam]           ││
│ └──────────────────────────────────────────────────────────────────────────┘│
│ ┌──────────────────────────────────────────────────────────────────────────┐│
│ │ Jane Doe  jane@pinecone.io · AE, Pinecone (competitor rep, from Radar)   ││
│ │ …                                                                        ││
│ └──────────────────────────────────────────────────────────────────────────┘│
│                                                                             │
│ ▸ Person: Sam Author                                                        │
│   ┌ Timeline ───────────────────────────┐ ┌ Relations ──────────────────┐   │
│   │ 10-20 Fireflies  Acme intro (45m)   │ │ Sam —works_at→ Acme         │   │
│   │ 10-19 Gmail      Re: pilot scope    │ │ Sam —attended→ Acme intro   │   │
│   │ 10-18 Chat       you asked me to…   │ │ Sam —mentioned_in→ #sales   │   │
│   │ 10-15 HubSpot    Deal moved to Demo │ │ Acme —tier→ Super (Radar)   │   │
│   │ 10-12 Slack      #sales: "Sam said" │ │ …                           │   │
│   └─────────────────────────────────────┘ └─────────────────────────────┘   │
│   Every line links to its source document; nothing here is a model claim.   │
└─────────────────────────────────────────────────────────────────────────────┘
```

Backed by: `hydraQuery` with `additionalMetadataFilter: { people: <email> }` for the timeline (sorted by `day`), `hydraRelations` for the relations pane, the existing memory recall for "what I know" (memory items that mention the entity), and the Assistant memory service's correct/forget for the actions. The Graph tab is today's `memory-graph.tsx` with a person/company filter instead of a 60-node cap.

### 3.3 In chat: "what this added"

Small and optional: after a turn that ingested something (a `knowledge_ingest`, or a source sync the agent kicked), a one-line footer "Added 1 document to your knowledge · 3 new relations" linking to What I know. Reads `hydraRelations({ sourceId })` for the turn id once indexing finishes. Skip if it costs a HydraDB call per turn for everyone.

## 4. Phases

| Phase | What | Effort |
|---|---|---|
| K0 | Two verifications in section 1. Hourly cron with per-kind cadence. People resolver + anchors applied to the two existing adapters and to turns/activity. | 1 week |
| | **Status 2026-10-21: built.** Cadence: `syncEveryMin` per kind + `isSourceDue`; Vercel Hobby caps crons at once a day (verified against Vercel's docs), so the hourly tick is the worker's `SOURCES_SWEEP_MINUTES` timer, and the sweep route accepts any hourly caller with `CRON_SECRET`. Anchors: `src/server/knowledge/people.ts` applied to Gmail (From/To canonical + `people` tag), Calendar (`(me)` marker + `people` tag) and every turn/activity record (`people` from addresses in the text). Verification 2 (Composio catalog, from the public toolkit docs): **Fireflies** exists (`FIREFLIES_GET_TRANSCRIPTS` with summaries, `_GET_TRANSCRIPT_BY_ID`, `_GET_MEETING_PARTICIPANTS`, trigger `FIREFLIES_TRANSCRIPTION_COMPLETE`); **Granola** has no Composio toolkit (404), so it comes in via export; **HubSpot** has contact search/list reads and batch company reads, deal/note reads not confirmed in the visible catalog, triggers need a HubSpot developer app; **Slack** has `SLACK_FETCH_CONVERSATION_HISTORY` (cursor, non-Marketplace apps may be capped at 15 messages a page), thread fetch, `SLACK_FIND_USERS` / `_FIND_USER_BY_EMAIL_ADDRESS`; **Notion** has `NOTION_SEARCH_NOTION_PAGE` (sort by `last_edited_time`, no filter), `NOTION_GET_PAGE_MARKDOWN`, database queries filterable by `last_edited_time`. Verification 1 (graph on app-knowledge documents) **could not be run from a dev machine**: the production HydraDB key is a Vercel sensitive secret, and the local `.env.local` has no HydraDB key; HydraDB's docs describe the graph as "relationships HydraDB extracted from your context" without limiting it to uploads. Self-serve check: open Settings → Memory after today's chats and look for the people and companies they named. | |
| K1 | Slack adapter (channel allow-list), Fireflies adapter, HubSpot adapters (contacts, companies, deals, notes). Sources page as in 3.1. | 2-3 weeks |
| | **Status 2026-10-21: adapters built; the 3.1 page is K2.** Six new kinds in `sources/kinds.ts`, each an adapter under `sources/adapters/` with a fixed slug allow-list and a test. **Slack** `slack_channel_history` (hourly): per-source channel allow-list in `exclusions.channels` (ids), picked in the enable dialog from `SLACK_LIST_ALL_CHANNELS` (`sources/slack-channels.ts`, public + private, never DMs); reads `SLACK_FETCH_CONVERSATION_HISTORY` with `oldest` = checkpoint and a cursor, `SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION` for roots with replies; **one document per thread root with its replies**, re-ingested when a reply or edit changes its version; authors resolved to name + email through `SLACK_FIND_USERS` (by user id, cached per sync); metadata `channel`, `people`, `day`, `thread`. Each pass re-reads the last 24 h, so replies to older threads and deletions are not detected (no deletion feed). **Fireflies** `fireflies_transcripts` (hourly): `FIREFLIES_GET_TRANSCRIPTS` (`from_date`/`to_date`, `skip` paging, `include_summary`), then `FIREFLIES_GET_TRANSCRIPT_BY_ID` and `FIREFLIES_GET_MEETING_PARTICIPANTS` per meeting; one document per meeting (title, date, participants email-first, summary, action items, keywords, transcript bounded by `boundText`); metadata `people`, `day`, `meeting`, `organizer`. **HubSpot** (daily): `hubspot_contacts` (`HUBSPOT_SEARCH_CONTACTS_BY_CRITERIA`, `lastmodifieddate`), `hubspot_companies` (`HUBSPOT_SEARCH_COMPANIES`, `hs_lastmodifieddate`), `hubspot_deals` (`HUBSPOT_SEARCH_DEALS`, `hs_lastmodifieddate`), each a search filtered GTE the checkpoint, sorted ascending, paged by `after`; archived rows in a result are deleted. `hubspot_notes` reads `HUBSPOT_LIST_RECENTLY_MODIFIED_ENGAGEMENTS` (`since`/`offset`), keeps NOTE, CALL, MEETING and EMAIL engagements, and resolves their contact and company ids with the two search slugs (`hs_object_id IN`, cached per sync) so notes name people email-first and companies by domain. **Catalog gaps:** the HubSpot search API returns no associations, so a deal document does not name its contacts or company (needs the associations API, not in the read list this pilot inspected); owners are owner ids (no owners read used). **Not verified without a connected account:** the exact response envelopes (schemas are lenient: Fireflies unwraps `data`/`outputs.data`, Slack's user lookup accepts `users`/`members`/`user`), Slack's non-Marketplace 15-message page cap, HubSpot's `IN` filter spelling for `values`. | |
| K2 | What I know page (3.2): people and companies from the graph, timeline, relations, correct/forget by source. | 2 weeks |
| K3 | Drive/Docs, Notion, Granola import; signed Composio trigger webhook; sweep on the worker. | 2 weeks |
| K4 | "What this added" in chat; per-audience style and commitments (hands over to the Assistant plan's memory v2). | later |

Order matters: anchors (K0) before more sources, or the graph grows as disconnected islands and K2 has nothing to join.

## 5. Open questions for the owner

1. Which Slack channels, and is DM history in scope? Reading DMs through a user token is a different consent than channels.
2. HubSpot or another CRM? The adapters are per object type; the CRM decides the field names.
3. Granola: confirm there is still no API. If so, which export (Docs folder or Notion) do you use?
4. Should competitor people from Radar appear in What I know for Radar users (as in 3.2), or stay in the Radar page only? They live in a different collection, so it is a deliberate join, not an accident.
5. Hourly sync on Hobby is fine for one user; past a handful of users it needs the worker (Assistant plan D20) or QStash. Which first?
