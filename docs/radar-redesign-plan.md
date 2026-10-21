# Competitor Deal Radar: page redesign plan

> **Status, 2026-10-21.** Phases 0 to 3 are built and on `main` (see the commits "Radar: … (Phase N)"). Deviations from the plan below: the outbox extraction (`src/server/outbox/`) is not done, the action protocol lives in `src/server/radar/actions.ts` and `publish.ts` keeps its own copy (the Assistant plan's M2 can extract both); HubSpot (`crm_upsert`) and `email_send` are not wired (Q2, Q5 open; the ledger kinds exist); the feed row kept its three-column layout. Phase 4 (motion polish, CRM read-back, Slack threading) is open.

Planning doc, 2026-10-21. Scope: the Radar page at `/dashboard/radar` (`src/app/(authenticated)/dashboard/radar/`), its read procedures (`src/server/api/routers/radar/`), and a new action layer that rides the existing agent run and Composio. The tiering, CEO-lead, quality and publishing rules in `docs/competitor-radar.md` stay as they are except where section 4.5 says otherwise and why. Nothing here is built yet; this doc is the brief for the implementing agent.

The owner reads this page to decide outreach. Four complaints drove the plan: the time-range control is not applied to the list that matters (section 2); the page does not say which signals matter or why (sections 4, 5); reading it is cumbersome (section 5); and nothing on it leads to an action (section 6).

---

## 0. Decisions

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                        | Why                                                                                                                                                                                                                                |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | **Two clocks, named on screen.** Account _state_ (tier, CEO lead) is the rolling 30 days before the last scan and never changes with the window control. _Activity_ (signals, "new") is what the window filters. Every number says which clock it uses.                                                                                                                                                                                         | Today one control pretends to rule both, which is the root of the time-range bug (section 2).                                                                                                                                      |
| R2  | **One ranked queue replaces the four tiles, the per-tier tables and the separate CEO-leads card.** Tiers and lead status become labels on a row, not sections. Order: triage band, then tier, then ICP, then freshness (section 4).                                                                                                                                                                                                             | The page's job is "what do I look at first". A grouped layout cannot answer that when the groups are empty and the real news sits in a fifth card below the fold.                                                                  |
| R3  | **The "why" lives in the row, built from stored data.** Reason chips (`ceo_confirmed`, `multi_competitor`, `icp_buyer`, `comment`, `strong`, ...) come from `RadarCompany.tierReason`, the lead row, the judge's verdict and the people engaged. The rules text moves behind an info icon.                                                                                                                                                      | The owner should never have to read the rules card to understand a row.                                                                                                                                                            |
| R4  | **Tier rules unchanged.** Super / Hot / Warm / Cooled, the 30-day window anchored on `tiersAsOf`, the 90-day corroboration look-back, CEO lead + dig, ICP fit 60+, noise-vs-signal: all kept, all still what Slack posts. Triage bands are a presentation layer on top (a pure function, tested, never persisted, never posted).                                                                                                                | Slack and the dashboard must keep agreeing (spec D10). The rules are tested and tuned on live data (PRs #3 to #6).                                                                                                                 |
| R5  | **`24h` becomes `scan` ("This scan").** `RADAR_WINDOWS` = `scan`, `7d`, `30d`, `all`; default stays `7d`.                                                                                                                                                                                                                                                                                                                                       | "24 hours before the last scan" can never show everything a Mon/Wed/Fri scan inserted (section 2.3). "What's new since the last scan" is the question the owner asks in the morning, and it is exactly what Slack's digest posted. |
| R6  | **Every account opens in one sheet** (side on desktop, bottom on mobile) that holds the why, the people, the timeline, the CEO lead, the actions and the history. Slack's `?company=<id>` links open that sheet.                                                                                                                                                                                                                                | One place to decide and act; deep links from Slack keep working.                                                                                                                                                                   |
| R7  | **Actions are draft → approve → execute, on the Assistant plan's model.** Drafting is an agent run with Radar tools (memory, knowledge and Composio available). Approval is a click on a rendered preview. Execution is a Composio `tools.execute` under Radar's claim → `sendingAt` → confirm-or-release protocol, through the neutral `src/server/outbox/` module that `docs/assistant-mode-plan.md` D15 already plans to extract from Radar. | No second approval system. Radar becomes the first consumer of the shared outbox instead of a parallel one.                                                                                                                        |
| R8  | **Risk classes from the Assistant plan (§5.5) apply.** R0 reads and R1 drafts need no approval. R2 private writes (snooze, CRM note, "mark done") need one click. R3 outward sends (Slack post, email send) need an explicit approval on a preview. R4+ (money, destructive) are not offered.                                                                                                                                                   | Same floors as the EA so the owner learns one habit.                                                                                                                                                                               |
| R9  | **LinkedIn touches are assisted, not automated.** Radar proposes the like, the comment text, the connection note and the DM, with a deep link; the user does it in LinkedIn and taps "Done", which logs it.                                                                                                                                                                                                                                     | Composio's LinkedIn toolkit cannot like, comment, connect or message on the user's behalf (LinkedIn's API does not allow it), and browser automation against LinkedIn is an owner decision (open question Q3).                     |
| R10 | **Team state, personal credentials.** Radar stays one team dataset: triage state (owner, snooze, done) and the action ledger are visible to every Radar user. Sends go through the acting user's own Composio connections (their Gmail, their Slack when connected, else the configured Radar sender).                                                                                                                                          | Matches how the Slack sender already works (`setSlackSender`).                                                                                                                                                                     |
| R11 | **Everything new stays inside `src/server/radar/`, `src/server/api/routers/radar/` and the radar page folder**, except the outbox extraction, which is shared on purpose.                                                                                                                                                                                                                                                                       | The Assistant plan's D35 moves Radar behind `RADAR_ENABLED` or out of the public repo; the redesign must not spread Radar code around.                                                                                             |

---

## 1. Current state

### 1.1 Files

**Page and components** (`src/app/(authenticated)/dashboard/radar/`, 64 files, 4,928 lines):

- `page.tsx`: async RSC; access gate (`radarAccessDecision`), URL params via `parseRadarParams`, awaited prefetches per view, `<HydrateClient><RadarPageClient/>`.
- `_components/radar-page-client.tsx`: `getSummary` query (`refetchOnMount: "always"`, 30 s poll while a scan runs), header, two banners, `Tabs` Signals / Reps / Settings.
- `_components/accounts-view.tsx` (the Signals tab): `WindowTabs` + `IcpToggle`, then `KpiTiles`, then a 2+1 grid of `CompetitorActivityCard` and `TierRulesCard`, then `CeoLeadsCard`, then `AccountsSection` (one `TierAccountsTable` per tier), then `SignalFeed`.
- `_components/radar-format.ts`: URL param parsing, query inputs (`radarSummaryInput`, `radarFeedInput`, `RADAR_CEO_LEADS_INPUT = { limit: 20 }`), `buildTakeaway`, `safeLinkedInHref`, label helpers. Tested in `radar-format.test.ts`.
- `_components/use-radar-params.ts`: URL state (`view`, `window`, `icp`, `company`, `feed`) with `useOptimistic` + `router.replace`.
- Reps tab: `reps-view.tsx`, `competitor-reps-table.tsx`, `rep-actions-menu.tsx`, `add-rep-dialog.tsx`, `remove-rep-dialog.tsx`, `rep-events-card.tsx`, `rep-events-sheet.tsx`, `roster-truncation-banner.tsx`.
- Settings tab: `settings-view.tsx` with `slack-sender-card.tsx`, `signal-quality-card.tsx`, `monitored-roles-card.tsx`, `scan-days-card.tsx`, `scan-settings-card.tsx`, `ceo-lead-settings-card.tsx`, `scheduling-card.tsx`, `post-held-signals-dialog.tsx`.
- Skeletons exist for the page, header, tiles, activity card, CEO leads, accounts section, feed, rep events, reps view, settings view, signal quality.

**tRPC** (`src/server/api/routers/radar/`, all `radarProcedure`): reads `getSummary`, `getAccounts`, `getFeed`, `getCeoLeads`, `getReps`, `getRepEvents`, `getSettings`, `getSignalQuality`; mutations `updateSettings`, `setSlackSender`, `sendSlackTest`, `excludeRep`, `restoreRep`, `addRep`, `syncNow`, `runScanNow`, `runRosterRefreshNow`, `setCompanyIcpFit`, `recheckSignals`, `postHeldSignals`. Shared helpers in `query-helpers.ts` (`getAsOf`, `windowStart`, `feedSignalWhere`, `accountWhere`, `icpCompanyWhere`, `member`).

**Server** (`src/server/radar/`): `config.ts` (competitors, labels, `RADAR_WINDOW_HOURS`, `RADAR_TIER_RULES`, `RADAR_CEO_LEADS`, rule text), `types.ts` (client-safe tuples and zod), `tiers.ts` (pure tier algorithm), `tiering.ts` (`recomputeTiers`), `ceo-leads.ts`, `finalize.ts`, `publish.ts` (claim/lease Slack protocol), `slack-format.ts` (Block Kit builders), `quality*.ts` (noise-vs-signal), `scan.ts`, `tick.ts`, `runs.ts`, `roster.ts`, `lifecycle.ts`, `access.ts`. Tests: 37 files, with the in-memory Prisma fake in `testing/fake-db.ts`, `harness.ts` and `scan-driver.ts`.

**Clients**: `src/server/clients/radar-slack.ts` (`sendRadarSlackMessage`, `checkSlackConnection`, outcome classification), `composio.ts` (`getComposioForUser`), `apify.ts`.

**Routes and crons**: `src/app/api/radar/{scan,roster,tick,apify-webhook}/route.ts`; `vercel.json` runs the scan daily at 14:00 UTC and the roster on Mondays.

**Agent** (for section 6): `src/server/api/routers/trustclaw/agent/setup.ts` (`prepareAgentRun`), `agent/tools/index.ts` (`createCustomTools`), `agent/run-registry.ts` (`tryClaimRun`, `markRunEnded`), `src/server/workers/agent-runner.ts` (`runAgent`), `src/app/api/chat/route.ts`.

### 1.2 Data flow

```
cron / Run scan now
  └─ scan.ts: RadarScan row + Apify runs (reactions, comments per rep batch)
       └─ apify-webhook / tick: processApifyRun → ingest.ts (RadarSignal rows, status pending_enrichment | excluded)
            └─ enrich.ts: RadarPerson (title, company, isTechnical, isIcpBuyer) → resolvePendingSignals → ready | excluded
                 └─ quality.ts: rules, then the house-model judge → qualityVerdict signal | noise | unjudged
                      └─ ceo-leads.ts: syncCeoLeads (CEO signal opens a lead) → dig phase (Apify pull of the competitor's reps) → evaluateCeoLeads
                           └─ finalize.ts: asOf = now → recomputeTiers(asOf) → RadarCompany.tier/tierReason/…, RadarScan.tiersAsOf
                                └─ publish.ts (next tick): escalations → CEO-lead updates → digest → scan notice, to Slack via Composio
```

The dashboard reads back from `asOf = getAsOf()` = the newest `RadarScan.tiersAsOf`. Only "counted" rows matter anywhere: `status = ready AND qualityVerdict = signal` (`COUNTED_SIGNAL_WHERE`).

### 1.3 What each section shows today, and which input it takes

| Section (component)                                       | Procedure                 | Takes `window`? | Takes `icpOnly`? | What it counts                                                                           |
| --------------------------------------------------------- | ------------------------- | --------------- | ---------------- | ---------------------------------------------------------------------------------------- |
| Takeaway sentence (`radar-header.tsx`)                    | `getSummary`              | yes             | yes              | Companies with `tier ∈ {super,hot,warm}` and `lastSignalAt` inside the window            |
| 4 KPI tiles (`kpi-tiles.tsx`)                             | `getSummary`              | yes             | yes              | Same for the three tier tiles; "Signals" = counted rows with `actedAt` in the window     |
| Competitor activity bars                                  | `getSummary.byCompetitor` | yes             | yes              | Counted rows grouped by competitor                                                       |
| How tiers work (`tier-rules-card.tsx`)                    | none                      | n/a             | n/a              | Static text                                                                              |
| **CEO leads** (`ceo-leads-card.tsx`, `ceo-lead-item.tsx`) | `getCeoLeads`             | **no**          | **no**           | Every non-expired `RadarCeoLead`, newest `firstSeenAt` first, limit 20                   |
| Accounts by tier (`tier-accounts-table.tsx`)              | `getAccounts`             | yes             | yes              | Companies per stored tier with `lastSignalAt` in the window, 200 per tier                |
| Signal feed (`signal-feed.tsx`)                           | `getFeed`                 | yes             | yes              | Counted rows (or unjudged / noise / excluded) with `actedAt` in the window, cursor-paged |

---

## 2. Root cause of the time-range bug

### 2.1 Symptom

With "24 hours" selected the tiles read Super 0 / Hot 0 / Warm 1 / Signals 2 and the bars show one competitor, while "CEO leads" lists five accounts with CEO engagements 6, 8, 10 and 11 days old, tier pills reading Super or Warm, and a corroborating sub-row from "3 months ago".

### 2.2 Causes, in order of weight

1. **`getCeoLeads` has no window or ICP input.** Its schema is `{ includeExpired, limit }` (`getCeoLeads.schema.ts`), and the query is `where: status != "expired"`, ordered by status then `firstSeenAt` (`getCeoLeads.ts:45-48`). The card and the page prefetch both call it with the constant `RADAR_CEO_LEADS_INPUT = { limit: 20 }` (`radar-format.ts:109`, `ceo-leads-card.tsx:23-25`, `page.tsx:46`). The window tabs and the ICP switch never reach the list. This is the bug.
2. **The tier pill on a lead row is the company's rolling state, not a window value.** `getCeoLeads` selects `company.tier` (`getCeoLeads.ts:65`) and `ceo-lead-item.tsx:83` renders it next to the lead's status badge. `RadarCompany.tier` is recomputed over the 30 days before `tiersAsOf` (`tiers.ts:61-65`), so under "24 hours" it shows accounts whose activity is days old as "Super" or "Warm" while the tiles, which filter on `lastSignalAt` in the window, say 0 and 1.
3. **"Super · No rep found" is two objects on one line.** The pill is the company tier; the badge is this (competitor, company) lead's dig status. JPMorganChase can be Super through two competitors (or another competitor's confirmed lead) while TigerGraph's lead is `none_found`. The data is consistent with the rules; the row design makes it read as a contradiction.
4. **The sub-row from "3 months ago" is a corroborating engagement inside the 90-day look-back.** `corroborationWindowDays` defaults to 90 (`prisma/schema.prisma`, `RadarSettings`), counted back from now, so a 3-month-old rep like is exactly what confirms a lead. Correct by the rules, jarring under a "24 hours" heading with no label.
5. **"Watching until Nov 9/10/12" is `RadarCeoLead.expiresAt`**, which is `min(now + 30 d, ceoActedAt + 30 d)` and therefore always `ceoActedAt + 30 d` (`ceo-leads.ts:134-141`, asserted in `ceo-leads.test.ts:686-705`). It is the end of the lead's 30-day life, not a 90-day watch and not related to the window. The label implies something it is not.
6. **Every window counts back from `asOf`, the last finalized scan's `tiersAsOf`, not from now** (`query-helpers.ts:78-82`, spec D5 and D10). "24 hours" means the 24 hours before the last scan. On the default Mon/Wed/Fri cadence a Monday scan's "24 hours" covers Sunday 7 AM to Monday 7 AM and silently drops Friday-to-Sunday activity that the same scan inserted. No label on the page says this.

### 2.3 Fix

Phase 0 (a small PR, section 8):

- `getCeoLeadsInput` gains `window` and `icpOnly` (reuse `radarWindowSchema`, default `RADAR_DEFAULT_WINDOW`). A lead is inside a window when any of `ceoActedAt`, `corroboratedAt` or `statusChangedAt` is after `windowStart(asOf, window)`; `all` keeps every non-expired lead. ICP uses `icpCompanyWhere` on the company relation. `page.tsx` and `ceo-leads-card.tsx` pass `radarSummaryInput(params)`.
- The lead row says what each badge is: "Account: Super (30 d)" with a tooltip, and "Lead: Confirmed / No rep found / Checking". Corroborating rows get the caption "within the 90-day look-back". "Watching until Nov 9" becomes "Lead expires Nov 9 (30 days after the CEO's engagement)".
- The window control gets a helper line: "Counted back from the Oct 20 scan".

Phase 1 then replaces `24h` with `scan` (R5): rows whose `firstSeenScanId` is the latest activity scan, and leads whose `statusChangedAt` is at or after that scan's `startedAt`. The Slack digest for a scan and the dashboard under "This scan" then show the same rows.

What not to change: the `asOf` anchor (Slack and the dashboard share it, D10), the 30-day tier window, the 90-day corroboration look-back, `expiresAt`. Those are rules, not bugs.

---

## 3. UX principles

1. **Say which clock.** State is "30 d before the Oct 20 scan". Activity is the window. Every count and every pill carries its clock in its label or tooltip, never in a sidebar.
2. **Rank, don't group.** One list ordered by what to do first. Tier, lead status and ICP are attributes of a row. Empty groups never take space.
3. **Reasons in the row.** The first line under an account name is the why, in words built from data, at most three chips plus the tier reason. The full explanation is one tap away in the sheet; the rules text is behind an info icon.
4. **Progressive disclosure, three levels.** Row (decide whether to look) → sheet (decide what to do) → chat (iterate on a draft). No fourth level.
5. **One action surface per account.** Drafts, approvals, touches and history for an account live in its sheet. Nothing outward happens without a preview and a click.
6. **Mobile first.** Rows are cards at `< md`; filters are a scrollable chip row; sheets open from the bottom; tap targets are 44 px; no table has more than one scroll axis.
7. **Color only for meaning.** Theme tokens only. Super = `destructive`, Hot = `chart-4`, Warm = `muted`, ICP = `primary`, CEO = `destructive` outline. Text wears text tokens, never a series color. Exactly one hero figure per view.
8. **Scan status is always visible and never loud.** One line in the header; banners only for failures.
9. **Nothing is "new" twice.** "New this scan" is computed from `firstSeenScanId`; a visited account does not keep shouting (section 4.3).

---

## 4. Triage model

### 4.1 Inputs (all stored today)

| Signal of importance         | Source                                                                                                                                               |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tier and reason              | `RadarCompany.tier`, `tierReason`, `previousTier`, `tierChangedAt`, `competitors30d`, `people30d`, `signals30d`, `icpBuyers30d`                      |
| CEO lead                     | `RadarCeoLead.status`, `ceoActedAt`, `corroboratedAt`, `tierReason`, `repsChecked`, `expiresAt`, `digSkipReason`, `corroboratingSignalIds`           |
| ICP                          | `RadarCompany.icpFit` (manual, 60+), `hasIcpBuyer`; `RadarPerson.isIcpBuyer`, `icpLevel` (c_level, founder, vp, head, senior_ic, architect), `title` |
| Signal strength              | `RadarSignal.qualityStrength` (1 to 3), `qualityReason`, `kind` (comment > reaction), `reactionType`, `commentText`, `postText`                      |
| Freshness                    | `RadarSignal.actedAt`, `firstSeenScanId`, `RadarCompany.lastSignalAt`, `RadarScan.startedAt` of the latest activity scan                             |
| Touch state (new, section 7) | `RadarCompany.triageStatus`, `snoozedUntil`, `ownerEmail`; `RadarAction` rows                                                                        |

### 4.2 Bands and order (pure, `src/server/radar/triage.ts`)

```ts
type TriageBand = "act" | "look" | "watch";

triageBand(a): TriageBand
  act   when tier = super (any path),
        or tier = hot and (icpQualified or maxStrengthInWindow = 3),
        or a live corroborated CEO lead exists (always super already; listed for clarity)
  look  when tier = hot,
        or tier = warm and (icpQualified or hasCommentInWindow or maxStrengthInWindow = 3
                            or a live CEO lead in queued | digging | none_found)
  watch otherwise (warm without any of the above, cooled under "all")

icpQualified = icpFit >= 60, or icpFit null and hasIcpBuyer   // the existing ICP rule, query-helpers.ts:84-93
```

Order inside a band: `newInWindow` desc (counted signals with `actedAt` in the window; under `scan`, rows from the latest scan), then `people30d` desc, then `icpQualified`, then `lastSignalAt` desc, then name. Snoozed accounts sort last in their band with a muted row; done accounts leave the queue until new activity arrives (section 4.3).

Bands are shown as a label and a glyph (three bars filled 3/2/1, `text-destructive` / `text-chart-4` / `text-muted-foreground`), never as a number. They are computed in the read procedure, never stored, never posted to Slack. `triage.test.ts` locks the table above with synthetic accounts.

Why a band on top of tiers: tiers measure competitor pressure. The owner's question also depends on fit (ICP), evidence (a comment with a strength-3 reason beats a like) and the CEO-lead state. Today those sit in four different places; the band folds them into one ordering with an explicit rule. Tiers are unchanged (R4).

### 4.3 Reason chips (pure, same file)

Computed per account in the window, ordered by weight; the row shows the first three, the sheet shows all.

| Key                | Text (copy)                                                                    | When                                                         |
| ------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| `ceo_confirmed`    | "{Competitor} CEO + {Role} {Name} both engaged"                                | lead `corroborated`, live                                    |
| `ceo_checking`     | "{Competitor} CEO engaged {ago} · checking {n} reps"                           | lead `queued` or `digging`                                   |
| `ceo_watch`        | "{Competitor} CEO engaged {ago} · no rep yet, lead expires {date}"             | lead `none_found`, live                                      |
| `multi_competitor` | "{n} competitors: {A}, {B}"                                                    | `competitors30d.length >= 2`                                 |
| `escalated`        | "{Prev} → {Tier} {ago}"                                                        | `tierChangedAt` in the window and `previousTier` set         |
| `icp_buyer`        | "ICP buyer: {Name}, {Title}"                                                   | a counted signal in the window on a person with `isIcpBuyer` |
| `icp_fit`          | "ICP fit {n}"                                                                  | `icpFit >= 60`                                               |
| `comment`          | "{Rep} ({Competitor}) commented"                                               | a counted comment in the window                              |
| `strong`           | "Strong: {qualityReason}"                                                      | max `qualityStrength` = 3 in the window                      |
| `reach`            | "{Competitor} reached {n} people"                                              | `people30d >= 2` and no stronger chip                        |
| `new`              | "{n} new this scan"                                                            | counted rows with `firstSeenScanId` = latest scan            |
| `touched`          | "{You/Name} emailed {Person} {ago}" / "Snoozed until {date}" / "Owner: {Name}" | ledger and triage state                                      |

The tier reason (`RadarCompany.tierReason`, e.g. "2 competitors · Pinecone CEO + AE Jane D. engaged here") is shown verbatim as the second line when it adds something the chips do not already say.

### 4.4 "New" and "seen"

- "New this scan" is data (`firstSeenScanId`), so it is the same for every Radar user and matches Slack.
- Per-user "seen" is not stored. A visited account stops being visually emphasised through `localStorage` (`radar:seen:<companyId>:<scanId>`), wrapped in try/catch, per CLAUDE.md's rule that browser storage is for conveniences only. Nothing depends on it.

### 4.5 Rule changes proposed, with reasons

| Change                                                           | Why                                                                                                                                 | Risk                                                                                                                                                                                                    |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `24h` → `scan` (R5)                                              | A 24-hour window anchored on the last scan drops two days of a Mon/Wed/Fri scan's own inserts; "This scan" equals the Slack digest. | `RADAR_WINDOWS` is in a zod schema and URL params; old `?window=24h` links fall back to the default through `parseRadarWindow`. `RADAR_WINDOW_HOURS["scan"]` is handled as a scan-id filter, not hours. |
| Lead inclusion by any lead timestamp in the window (section 2.3) | A dig result is news even when the CEO engagement is older.                                                                         | None to tiers.                                                                                                                                                                                          |

No change to Super/Hot/Warm thresholds, the 30-day window, the 90-day look-back, ICP 60+, or what Slack posts.

---

## 5. Page design

### 5.1 Information architecture

```
/dashboard/radar?view=queue|activity|reps|settings&window=scan|7d|30d|all&icp=1&competitor=<slug>&band=act|look|watch&company=<id>&feed=signals|unjudged|noise|excluded
```

- **Queue** (default; `accounts` stays an alias so old links work): header, brief strip, filter bar, the ranked queue, competitor pressure (right rail on `lg`, below the queue otherwise).
- **Activity**: the signal feed with its audit filters (today's "Signals / Unjudged / Noise / Excluded"), window and ICP shared with the queue.
- **Reps** and **Settings**: unchanged in this plan, apart from the rules sheet being reachable from Settings too.
- `company=<id>` opens the account sheet over whichever view is active. Slack's `{dash}?company={id}` links (spec 7.1, 7.2) therefore land on the sheet.

Component files (one per file, skeleton siblings where there is a loading state), all under `src/app/(authenticated)/dashboard/radar/_components/`:

| New file                                                                                                                                                                         | Replaces                                                                                     | Role                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `queue-view.tsx`                                                                                                                                                                 | `accounts-view.tsx`                                                                          | Composes the Queue view                                                       |
| `brief-strip.tsx` (+ skeleton)                                                                                                                                                   | `kpi-tiles.tsx`, `kpi-tile.tsx`, `buildTakeaway`                                             | Hero figure + one sentence + secondary counts                                 |
| `filter-bar.tsx`                                                                                                                                                                 | `window-tabs.tsx`, `icp-toggle.tsx`                                                          | Window `Select` with the asOf helper, ICP `Switch`, competitor and band chips |
| `queue-list.tsx` (+ skeleton), `queue-row.tsx`                                                                                                                                   | `ceo-leads-card.tsx`, `ceo-lead-item.tsx`, `accounts-section.tsx`, `tier-accounts-table.tsx` | The ranked list                                                               |
| `reason-chips.tsx`, `band-glyph.tsx`                                                                                                                                             | `ceo-lead-status-badge.tsx` (kept for the sheet)                                             | Row explanations                                                              |
| `account-sheet.tsx` (+ skeleton) and its parts `account-why.tsx`, `account-people.tsx`, `account-timeline.tsx`, `account-lead.tsx`, `account-actions.tsx`, `account-history.tsx` | nothing                                                                                      | The one account surface                                                       |
| `competitor-pressure.tsx` (+ skeleton)                                                                                                                                           | `competitor-activity-card.tsx`                                                               | Compact bars that filter the queue                                            |
| `rules-sheet.tsx`                                                                                                                                                                | `tier-rules-card.tsx`                                                                        | The rules, opened from info icons and Settings                                |
| `scan-status-line.tsx`                                                                                                                                                           | part of `radar-header.tsx`                                                                   | Last scan / next scan / scanning badge                                        |
| `activity-view.tsx`                                                                                                                                                              | wraps `signal-feed.tsx`                                                                      | Feed as its own view                                                          |
| Action dialogs (section 6): `draft-email-sheet.tsx`, `linkedin-touches-card.tsx`, `share-to-slack-dialog.tsx`, `approve-action-dialog.tsx`, `triage-menu.tsx`                    | nothing                                                                                      |                                                                               |

`radar-format.ts` keeps the param helpers (`view` gains `queue` and `activity`; `window` gains `scan`; add `competitor`, `band`).

### 5.2 Header and scan status

```
Competitor Deal Radar                                   [Sync now] [Run scan now]
Last scan Mon Oct 20, 7:00 AM PT · next Wed, Oct 22 · 41 engagements judged · 12 new signals
```

- One line, `text-muted-foreground text-xs`, lucide `History` and `CalendarClock` as today. While a scan runs: a `Badge` with `Spinner` ("Scanning · 6 of 9 runs") in place of the counts.
- Banners (`not-configured-banner.tsx`, `slack-status-banner.tsx`) stay, in that order, under the header. They are the only two things on the page allowed to use a tinted background.
- Mobile: title and buttons stack; the two buttons become `size="sm"` and sit in one row.

### 5.3 Brief strip (replaces the four tiles)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  3                 Act now                                                   │
│  accounts          Pinecone and Weaviate are both working Shell; Qdrant's    │
│                    CEO engaged Antz AI and an AE confirmed it. 5 worth a     │
│                    look, 12 to watch.                     (i) How Radar ranks │
│                                                                               │
│  Window: 7 days before the Oct 20 scan · 27 signals · 9 accounts · 4 competitors │
└──────────────────────────────────────────────────────────────────────────────┘
```

- One hero figure (the `act` count, `text-5xl font-semibold`, proportional figures, `font-heading`), the band label, and one generated sentence. The sentence is built by a pure function `buildBrief(queue)` from the top two rows' chips (no LLM): "{A} and {B} are both working {Company}" for `multi_competitor`, "{Competitor}'s CEO engaged {Company} and {Role} confirmed it" for `ceo_confirmed`, and so on, with a fixed fallback "No account needs action; {n} worth a look." Tested like `buildTakeaway` is today.
- Secondary counts in one `text-xs` line with the clock named. These replace the Super / Hot / Warm tiles; the tier counts still exist in the rules sheet and the Slack digest.
- The `(i)` opens `rules-sheet.tsx`.
- Mobile: hero and sentence stack; counts wrap.

### 5.4 Filter bar

```
[This scan ▾]  Counted back from the Oct 20 scan     [ICP fit only ○]   Band: (Act) (Look) (Watch)   Competitor: (Pinecone ×)
```

- Window is a `Select` (four options with a one-line description each), not four tabs; the helper text names the anchor (R1).
- ICP stays a `Switch` + `Label` with the existing tooltip.
- Band and competitor are `Badge` chips (toggle; URL state). Competitor chips are set by clicking a bar in competitor pressure.
- Mobile: one horizontally scrollable row (`-mx-4 overflow-x-auto px-4`, as `reps-view.tsx` already does).

### 5.5 The queue

Desktop row (`md+`), one `li` per account, `divide-y`, no table:

```
▌▌▌ Shell                       Super  ICP 88            New 3 · 4 people · Pinecone, Neo4j · 2 h ago     [Draft ▾] [⋯]
     Neo4j CEO + Solutions Engineer Claus Z. both engaged · 2 competitors · ICP buyer: Menno Van Vechgel, IDT Manager
     Latest: Claus Zitzelsberger (Neo4j SE) celebrated a post by Menno Van Vechgel · Strong: Data leader on graph migration
```

- Line 1: band glyph, name (button → sheet), `TierPill`, ICP fit as a small `Badge` when 60+ (editable in the sheet, not here), then the meta cluster right-aligned in `text-xs tabular-nums`: new count, people reached (30 d), competitors, last activity (`dayjs().fromNow()`, absolute in `title`), then the primary action `Button size="sm" variant="outline"` ("Draft ▾": email / LinkedIn touches / Slack) and a `⋯` menu (Snooze 7 d, Mark done, Set owner, Open on LinkedIn, Copy link). The menu is a `Popover` with a button list, as `rep-actions-menu.tsx` does today; `dropdown-menu` is not in `src/components/ui/` and adding it pulls in a new Radix package, which needs the owner's OK first (CLAUDE.md boundaries).
- Line 2: reason chips (max three) and the tier reason.
- Line 3: the newest counted signal in the window, with the judge's strength and reason (`SignalQualityLine` reused). Hidden when the row is snoozed.
- A row with an unresolved CEO lead shows a fourth line: "TigerGraph CEO liked a post by Sunil Nair, MD CIO · 11 d ago · no TigerGraph rep in 90 d (5 reps checked) · lead expires Nov 9". The company tier and the lead status never share a badge again (section 2.2, cause 3).
- Hover: `bg-accent/40`. Keyboard: rows are focusable; Enter opens the sheet; `d` focuses the draft menu.
- Paging: 50 per page with a "Load more" button and an intersection sentinel (as `signal-feed.tsx`). Virtualise with `~/components/core/virtualized-list` only if a page exceeds 200 rows.
- Reorder animation: `framer-motion` `layout` on rows when the window or band changes (already a dependency; `animate-on-view.tsx` shows the house pattern). 200 ms, `--ease-out-quad`.

Mobile card (`< md`):

```
▌▌▌ Shell                               Super
Neo4j CEO + SE Claus Z. both engaged · 2 competitors
ICP buyer: Menno Van Vechgel, IDT Manager
New 3 · 4 people · 2 h ago                    [Draft]
```

Tapping anywhere but the button opens the sheet from the bottom. The `⋯` menu moves into the sheet.

Empty states (`EmptyState` from `components/core`):

- No scan yet: the existing `RadarEmptyState` (set a sender, refresh roster, run first scan).
- Scan exists, window empty: "Nothing new in {window label}. {n} accounts are in a live state; widen to 30 days or clear the band filter." with a button that sets `30d`.
- Filters too narrow (band or competitor set): "No {band} accounts for {competitor}." with "Clear filters".

### 5.6 Account sheet

`Sheet` from `~/components/ui/sheet`, `side="right"` and `sm:max-w-xl` on desktop, `side="bottom"` with `h-[92dvh]` below `sm`, `overflow-y-auto`. Opened by `company=<id>`; closing clears the param. Prefetch `getAccount` on row hover (`utils.radar.getAccount.prefetch`).

```
┌ Shell ─────────────────────────────────────────── Super (30 d) · Act now ─┐
│ shell.com · LinkedIn ↗ · ICP fit 88 [edit] · Owner: Thomas · ⋯            │
│                                                                           │
│ Why                                                                       │
│  • Neo4j CEO + Solutions Engineer Claus Z. both engaged (confirmed Oct 11)│
│  • 2 competitors in 30 d: Neo4j, Pinecone                                 │
│  • ICP buyer engaged: Menno Van Vechgel, IDT Manager Information, Data…   │
│  Tier: Warm → Super on Oct 11 · 6 signals · 4 people · 30 d before Oct 20 │
│                                                                           │
│ Actions                                                                   │
│  [Draft email] [LinkedIn touches] [Send to Slack] [Add to HubSpot]        │
│  [Snooze ▾] [Mark done]                                                   │
│  Drafts: Email to Menno Van Vechgel · drafted 10 min ago · [Review]       │
│                                                                           │
│ People at Shell (4)                                                       │
│  Menno Van Vechgel · IDT Manager Information, Data and Analytics · ICP    │
│    Neo4j CEO commented · Neo4j SE celebrated · Neo4j sales leader liked   │
│  …                                                                        │
│                                                                           │
│ CEO lead · Neo4j                                                          │
│  Emil Eifrem, Neo4j CEO commented ↗ a post by Menno Van Vechgel · Oct 11  │
│  Confirmed by Claus Zitzelsberger (SE) and Matthew Rogers (Sales leader)  │
│  203 reps checked · lead expires Nov 10                                   │
│                                                                           │
│ Timeline (window: 7 d)                                        [All time] │
│  Oct 20  Matthew Rogers (Neo4j Sales leader) liked ↗ a post by Menno …   │
│          "…" · Strong · Data leader on graph migration (judge)            │
│  Oct 11  …                                                                │
│                                                                           │
│ History                                                                   │
│  Oct 20  Thomas · email draft created · [Review]                          │
│  Oct 18  Thomas · snoozed 7 d                                             │
└───────────────────────────────────────────────────────────────────────────┘
```

- "Why" lists every chip plus the tier line with its clock.
- "People" groups counted signals by `authorPersonId`: title, ICP level badge, which reps engaged and how (kind and reaction type), LinkedIn link, and the person's own actions below (section 6).
- "CEO lead" renders only when a lead exists; statuses use `CeoLeadStatusBadge` with the copy from section 2.3.
- "Timeline" is the account's counted signals grouped by day, newest first; "All time" widens. Excluded and noise rows are not shown here (they stay in Activity's audit filters).
- "History" is the action ledger for this account (section 6), team-wide.
- Error: `ErrorDisplay` inside the sheet with retry. Loading: `account-sheet.skeleton.tsx`.

### 5.7 Competitor pressure

A compact card: one horizontal bar per competitor in the window, single hue (`bg-primary`, a lighter track), label "Pinecone · 9 signals · 4 accounts · 6 people", sorted by signals. Clicking a bar toggles the competitor chip. No legend (one series), values direct-labelled, no axis. Sits in the right rail (`lg:grid-cols-[minmax(0,1fr)_18rem]`), below the queue on smaller screens as a `Collapsible` that defaults closed on mobile.

### 5.8 Activity view

The existing feed, with three changes: the four audit tabs become a `Select` ("Show: Signals ▾"), the row gets the two-line layout of the queue's third line (who did what to whose post, then strength and reason), and the company name opens the sheet instead of filtering the feed. `CompanyFilterChip` stays for the `company` + `feed` combination reached from the sheet's "All time".

### 5.9 Rules sheet

`Sheet` with the four `TIER_RULE_TEXT` rows, the band table (section 4.2) in words, the technical-author and company-page notes, the CEO-lead paragraph, and the two clocks explained with the current dates filled in ("State: 30 days before Oct 20, 7:00 AM PT. Activity: the window you pick, counted back from the same scan."). Linked from the brief strip's `(i)`, from every `TierPill`'s tooltip ("Super · 30 d · what this means"), and from Settings.

### 5.10 States

| State                                    | Treatment                                                                                                                                                 |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page loading                             | `radar-page.skeleton.tsx` updated to the new layout (brief, filter row, 6 row skeletons, rail)                                                            |
| Summary error                            | `ErrorDisplay` with retry (as today)                                                                                                                      |
| Queue error                              | `ErrorDisplay` inside the list area, brief strip still shown                                                                                              |
| Scan running                             | header badge; `getSummary` polls every 30 s (as today); queue refetches on summary change (`refetchOnMount: "always"`, invalidate on `activeScan` → null) |
| Not configured                           | banner; Run scan disabled                                                                                                                                 |
| Slack paused / error                     | banner with "Open Slack settings" (as today)                                                                                                              |
| Sheet for an unknown or excluded company | `EmptyState` "Not an account Radar tracks"                                                                                                                |
| Action pending (draft running)           | row and sheet show a `Spinner` chip "Drafting…"; the sheet polls `getAccount` every 5 s while any action is `drafting`                                    |

### 5.11 Mobile layout (375 px)

- Header: title, status line, two small buttons in one row.
- Brief strip: hero number left, sentence right, wraps under 360 px.
- Filter row scrolls horizontally; the window `Select` is first.
- Queue: cards (5.5); 44 px targets; the primary button is the only control on the card.
- Competitor pressure: collapsed by default.
- Sheet: bottom, full height, sticky header with the account name and tier, action buttons in a 2-column grid, each section a `Collapsible` that starts open except History.
- Acceptance: `document.documentElement.scrollWidth <= 375` on `/dashboard/radar`, `?view=activity`, and with the sheet open (the spec's WP4 check, extended).

### 5.12 Visual system

- Type: `font-heading` for the title and the brief sentence; body `text-sm`; meta `text-xs`; numerals `tabular-nums` only inside aligned columns (meta cluster), proportional for the hero.
- Surfaces: `bg-card` rows inside one `Card` with `divide-y`; the page background stays `bg-background`; no nested cards inside rows.
- Color: tier pills as today (`tier-pill.tsx`); band glyph in the tier's token; ICP `Badge` default (primary); CEO `Badge variant="outline"` with `border-destructive/40`; no new tokens, no raw colors.
- Motion: row `layout` transitions on reorder, `AnimatePresence` on the sheet, chips fade in (`--duration-fast`). Respect `prefers-reduced-motion` (framer-motion `useReducedMotion`).
- Density: 12 px vertical padding per row on desktop, 16 px on mobile; one empty line between sections in the sheet.

---

## 6. Action layer

### 6.1 Shape

Every action is a row in a ledger and moves through one lifecycle:

```
draft ──(approve)──▶ approved ──(claim)──▶ sending ──▶ sent | failed | unknown
  │
  └──(cancel)──▶ cancelled                 done_manually (LinkedIn touches, R9)
```

- **Draft**: produced by an agent run (6.4) or by the page (templated touches, Slack share). Nothing has left the system.
- **Approve**: the user reads a code-rendered preview (subject, recipient, body; or the Slack blocks; or the CRM fields) and clicks Approve. R3 actions require this; R2 actions approve on the same click that creates them.
- **Execute**: `executeRadarActionOnce(actionId)`: conditional claim (`claimToken`, `claimedAt`), durable `sendingAt`, one Composio `tools.execute`, then `confirm` (status `sent`, `externalId`) or `release` on a definite failure (`not_delivered`, back to `approved` for a later run), or `unknown` (never resent automatically). This is Radar's publish protocol (`publish.ts:348-507`, `radar-slack.ts:99-282`) applied to one row.

The protocol functions (`claim`, `markSending`, `confirm`, `release`, `classifyOutcome`) are extracted into `src/server/outbox/protocol.ts` and used by both `publish.ts` and the action executor. This is the D15 extraction the Assistant plan already schedules for M2 (`docs/assistant-mode-plan.md` D15, WP21); doing it here first means the EA's `AssistantAction` and Radar's ledger share one implementation. Open question Q1 covers whether to go further and make `RadarAction` a kind of `AssistantAction` from day one.

### 6.2 Destinations

| Destination          | Kind             | Risk                                        | Executor                                                                                                                                                                                            | Notes                                                                                                                                                                                                                                                  |
| -------------------- | ---------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Slack** (exists)   | `slack_share`    | R3                                          | `SLACK_SEND_MESSAGE` as the clicking user when `checkSlackConnection(me.id)` passes, else the configured Radar sender; channel defaults to `RadarSettings.slackChannelId`, with a DM-to-self option | New builder `buildAccountShareMessage` in `slack-format.ts`: the account's why, people, CEO lead and last three signals, under the same escaping and limits. Threads under the account's last digest message when `RadarSignal.publishSlackTs` exists. |
| **Email draft**      | `email_draft`    | R1                                          | Gmail toolkit "create draft" tool (slug verified against Composio's catalog at implementation time) as the clicking user                                                                            | The default outward action. The draft lands in the user's Gmail drafts folder; sending from Gmail is the user's own act.                                                                                                                               |
| **Email send**       | `email_send`     | R3                                          | Gmail "send" tool                                                                                                                                                                                   | Behind the preview + Approve. Off until Q2 is decided (mirrors the Assistant plan's Q1: drafts-only first).                                                                                                                                            |
| **CRM (HubSpot)**    | `crm_upsert`     | R2                                          | HubSpot toolkit: upsert company (by domain / LinkedIn URL), upsert contact (the person), create a note with the evidence (the chips, the three latest signals with links)                           | Writes `RadarCompany.domain` back when HubSpot knows it, and sets `icpFitSource = "crm"` when a fit score exists (spec section 10). The user must have HubSpot connected in Toolkits.                                                                  |
| **Shareable brief**  | `brief_share`    | R3 (Slack) / R1 (Gmail draft) / none (copy) | The window's brief (hero sentence + the `act` and `look` rows with their why) rendered as Slack blocks, as an email draft, or copied as Markdown                                                    | No public link: Radar data stays behind the Radar gate (D12, D35).                                                                                                                                                                                     |
| **LinkedIn touches** | `linkedin_touch` | R2 (log only)                               | none; the user acts in LinkedIn                                                                                                                                                                     | Section 6.5.                                                                                                                                                                                                                                           |

### 6.3 Email drafting

Inputs the agent gets (from `radar_account`, 6.4): the account's why, the person (name, title, ICP level, LinkedIn URL, the post they wrote and its excerpt), which competitor reps engaged and how, the judge's reason, the account's history (previous emails, touches), and whatever HydraDB memory and knowledge recall returns for the company and person (the agent's normal tools). The prompt frame is fixed in `src/server/radar/outreach-prompt.ts`: HydraDB's one-paragraph positioning (`HYDRADB_ICP_SUMMARY` already exists in `config.ts`), the owner's voice rules (short, specific to the post, no pitch in the first line, one ask), and the output contract.

Output contract: the agent calls `radar_propose_action` with `{ kind: "email_draft", companyId, personId, to?: string, subject, body, rationale }`. `to` is optional because Radar stores no email addresses today (`RadarPerson` has none); the approve dialog has a `to` field the user fills, with the CRM contact's address pre-filled when a HubSpot contact exists. Open question Q4 covers email finding.

The draft is shown in `draft-email-sheet.tsx`: subject and body editable (`Textarea`), rationale shown as muted text, "Regenerate" (re-runs the agent with the edited text as feedback), "Open in chat" (the conversation the draft came from), "Save to Gmail drafts" (R1), and "Send" (R3, disabled until Q2).

### 6.4 How drafting rides the agent run

- **Tools** (`src/server/api/routers/trustclaw/agent/tools/radar/`, one file plus schema each, registered in `createCustomTools` only when `isRadarUser` holds for the instance's user; the tools are closed over the instance like the others):
  - `radar_queue({ window, icpOnly, limit })` R0: the ranked rows with chips.
  - `radar_account({ companyId })` R0: everything the sheet shows.
  - `radar_propose_action({ kind, companyId, personId?, payload, rationale, supersedesId? })` R1: writes a `RadarAction` row with status `draft`, `draftedByRunId`, `conversationId`. Never sends.
  - `radar_note({ companyId, text })` R2: appends a `RadarAction` of kind `note` (status `sent`), so chat-side observations show in the account's history.
- **Trigger from the page**: `radar.requestDraft({ companyId, kind, personId?, instructions? })` (mutation). It checks the clicking user's instance, claims a run on a per-account conversation titled `Radar · {Company}` (`dedicatedConversationTitle`, created on first use), inserts a hidden user message (`userMessageType: "hidden"`) with the structured brief, and runs `runAgent` in `after()` with `markRunEnded` and `closeMcp` in `finally`. It returns `{ conversationId, actionId: null }`; the sheet polls `getAccount` until a `draft` row with `draftedByRunId` appears or the run ends without one (then a toast "The assistant did not produce a draft; open the chat").
  - Fix needed first: `runAgent` never calls `closeMcp` and never fills the empty assistant row on failure (`src/server/workers/agent-runner.ts:34-46`). The mutation wraps it; a follow-up moves the fix into `runAgent`.
  - The tRPC route's `maxDuration` is 120 s; drafting runs take less, and the conversation is visible in the sidebar either way ("Open in chat").
- **Iterate**: "Open in chat" goes to the Radar conversation. The agent's system prompt gets a short Radar section (what the tools are, that outward sends are never done by the model, that it proposes through `radar_propose_action`). A new proposal with `supersedesId` replaces the previous draft in the sheet.
- **Approval and execution** stay in Radar code (`approveAction`, `cancelAction`, `executeRadarActionOnce`), not in the agent. When the Assistant plan's `resolveApproval` and `executeIntentOnce` land (M2), `RadarAction` rows become `AssistantAction` rows of Radar kinds and these procedures become thin wrappers (Q1).
- **Telegram**: not in scope for Radar approvals; the Assistant plan's inline-button approvals will cover Radar kinds once they exist.

### 6.5 LinkedIn touches

For a person at an account (the post author) the sheet offers four touches, each with a deep link and copy-ready text, and a "Done" button that writes a `linkedin_touch` row (status `done_manually`, `payload.touch`):

| Touch           | What Radar gives                                                                                                                                                                        | Source    |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| Like the post   | the `postUrl` link                                                                                                                                                                      | data only |
| Comment         | a two-sentence comment angle, drafted by the agent (`radar_propose_action` kind `linkedin_touch`, `payload.touch = "comment"`), reacting to the post's content, never to the competitor | agent     |
| Connection note | ≤ 300 characters, drafted by the agent                                                                                                                                                  | agent     |
| DM              | 3 to 5 sentences, drafted by the agent, only offered when a connection touch is already logged                                                                                          | agent     |

The touches card groups by person and shows which touches are done and when. Nothing is automated (R9); Q3 asks whether the EA's browser capability should ever execute these.

### 6.6 Triage state (R2, no approval)

`Snooze` (7 d / 30 d / until a date), `Mark done` (leaves the queue until a new counted signal or a lead status change arrives, which clears it), `Set owner` (a Radar user's email). Stored on `RadarCompany` (section 7.1), shown as the `touched` chip and in History, visible to the whole team.

### 6.7 Approval UI

`approve-action-dialog.tsx` (an `AlertDialog`): the kind and destination in the title ("Post Shell to #competitor-radar as thomas@…"), the rendered preview (Slack blocks rendered as text, or the email with To / Subject / Body), the risk line ("This posts to Slack. It cannot be unsent."), Cancel and Approve. Approve calls `radar.approveAction({ actionId, previewHash })`; the server refuses when the stored preview hash differs (the preview is the contract, as in the Assistant plan §5.5). Execution starts in `after()`; the dialog closes to a toast; the History row updates on the next poll.

---

## 7. Data model and tRPC changes

### 7.1 Prisma (one additive migration, generated offline per spec 2.3)

```prisma
model RadarCompany {
  // … existing …
  triageStatus     String?   // "snoozed" | "done" | null = open
  snoozedUntil     DateTime?
  triageUpdatedAt  DateTime?
  triageByEmail    String?
  ownerEmail       String?
}

model RadarAction {
  id             String    @id @default(cuid())
  companyId      String
  personId       String?   // RadarPerson
  leadId         String?   // RadarCeoLead
  kind           String    // "email_draft" | "email_send" | "slack_share" | "crm_upsert" | "brief_share" | "linkedin_touch" | "note"
  riskClass      String    // "r1" | "r2" | "r3"
  status         String    // "draft" | "approved" | "sending" | "sent" | "failed" | "unknown" | "cancelled" | "done_manually"
  payload        Json      // kind-specific: { to, subject, body, rationale } | { channelId, blocks, fallbackText } | { touch, text, url } | …
  previewHash    String?   // sha256 of the rendered preview the user approved
  summary        String    // one line for History, e.g. "Email draft to Menno Van Vechgel"
  actorUserId    String    // app User.id of the Radar user who owns the action (their Composio connections send)
  actorEmail     String
  conversationId String?   // the Radar conversation a draft came from
  draftedByRunId String?
  supersedesId   String?
  approvedAt     DateTime?
  claimToken     String?
  claimedAt      DateTime?
  sendingAt      DateTime?
  sentAt         DateTime?
  externalId     String?   // Slack ts, Gmail draft id, HubSpot object id
  error          String?
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt

  company RadarCompany @relation(fields: [companyId], references: [id], onDelete: Cascade)

  @@index([companyId, createdAt(sort: Desc)])
  @@index([status, claimToken])
  @@index([actorUserId, createdAt(sort: Desc)])
  @@map("radar_action")
}
```

- The column set is the Radar-relevant subset of the Assistant plan's `AssistantAction` (`docs/assistant-mode-plan.md:5528-5567`) with the same names, so a later move is a copy. `payload` is plain JSON for now, like the post text already in Neon (spec's CLAUDE.md override); it switches to `payloadEnc` when `enc:v2` lands (Assistant plan D34).
- No change to `RadarCeoLead`, `RadarSignal`, `RadarPerson`. Email addresses are not stored until Q4 is decided.

### 7.2 tRPC

Reads (all `radarProcedure`, inputs in `.schema.ts` siblings):

| Procedure                        | Input                                                                              | Output (shape)                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `getSummary` (changed)           | `{ window, icpOnly }`                                                              | existing fields + `brief: { act, look, watch, newThisScan, sentence }`, `lastScan.id` (already)                                                                                                                                                                                                                                                                                                                                                        |
| `getQueue` (new)                 | `{ window, icpOnly, competitorSlug?, band?, cursor?, limit=50 }`                   | `{ asOf, scanId, items: QueueRow[], nextCursor }` where `QueueRow = { company: { id, name, linkedinUrl, tier, tierReason, icpFit, hasIcpBuyer, previousTier, tierChangedAt }, band, reasons: ReasonChip[], counts: { newInWindow, signals30d, people30d, competitors30d }, lastSignalAt, latest: SignalLine \| null, lead: LeadSummary \| null, triage: { status, snoozedUntil, ownerEmail }, lastAction: { kind, summary, at, actorEmail } \| null }` |
| `getAccount` (new)               | `{ companyId, window }`                                                            | `{ company, band, reasons, tierHistory, people: PersonBlock[], lead: LeadDetail \| null, timeline: DayGroup[], actions: RadarActionRow[] }`                                                                                                                                                                                                                                                                                                            |
| `getCeoLeads` (changed, Phase 0) | `{ window, icpOnly, includeExpired, limit }`                                       | as today                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `getFeed`, `getAccounts`         | unchanged (`getAccounts` becomes unused by the page and can be deleted in Phase 1) |

`getQueue` loads in three queries: companies matching `accountWhere` (plus lead-only companies whose lead timestamps fall in the window), their live leads, and the window's counted signals grouped by company (`groupBy` for counts, one `findMany` for the latest row per company via `distinct: ["companyId"]` ordered by `actedAt desc`). Bands and chips are computed in `triage.ts`. Sorting happens in SQL where it can (band is not a column, so the procedure sorts the page in memory; the cursor is `(band, newInWindow, lastSignalAt, id)` encoded as a string).

Mutations:

| Procedure                                                                                                | Risk                        | Does                                                                                                           |
| -------------------------------------------------------------------------------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `setTriage({ companyId, status: "snoozed" \| "done" \| "open", until? , ownerEmail? })`                  | R2                          | updates `RadarCompany`, writes a `note` action for History                                                     |
| `requestDraft({ companyId, kind: "email_draft" \| "linkedin_touch", personId?, touch?, instructions? })` | R1                          | section 6.4                                                                                                    |
| `approveAction({ actionId, previewHash, to? })`                                                          | R3 (or R2 for `crm_upsert`) | validates hash and ownership (`actorUserId = me`), sets `approved`, runs `executeRadarActionOnce` in `after()` |
| `cancelAction({ actionId })`                                                                             | -                           | `draft`/`approved` → `cancelled` (conditional)                                                                 |
| `markTouchDone({ companyId, personId, touch })`                                                          | R2                          | writes a `linkedin_touch` row `done_manually`                                                                  |
| `shareAccountToSlack({ companyId, channel: "radar" \| "dm" })`                                           | R3                          | builds the message, creates a `slack_share` action in `draft`, returns the preview for the dialog              |
| `shareBrief({ window, icpOnly, destination: "slack" \| "gmail_draft" \| "markdown" })`                   | R3 / R1 / none              | builds the brief; `markdown` returns text only                                                                 |
| `addToCrm({ companyId, personId? })`                                                                     | R2                          | creates a `crm_upsert` action and executes it on the same call (one click)                                     |

Server modules (new): `src/server/radar/triage.ts` (pure), `src/server/radar/brief.ts` (pure), `src/server/radar/actions.ts` (ledger + `executeRadarActionOnce`), `src/server/radar/outreach-prompt.ts`, `src/server/outbox/protocol.ts` (extracted), `src/server/radar/crm-hubspot.ts` (argument builders, no SDK), `slack-format.ts` gains `buildAccountShareMessage` and `buildBriefMessage`.

---

## 8. Phased plan

### Phase 0: the window bug (1 PR, ~1 day)

Scope: section 2.3's first bullet list. Files: `getCeoLeads.schema.ts`, `getCeoLeads.ts`, `radar-format.ts` (drop `RADAR_CEO_LEADS_INPUT`, add `radarCeoLeadsInput(params)`), `page.tsx`, `ceo-leads-card.tsx`, `ceo-lead-item.tsx`, `window-tabs.tsx` (helper line), `config.ts` labels.

Acceptance:

- Under every window, every lead returned has `ceoActedAt`, `corroboratedAt` or `statusChangedAt` after `windowStart(asOf, window)`; `all` returns all non-expired leads.
- With `icpOnly`, every lead's company passes `icpCompanyWhere`.
- The lead row renders "Account: Super (30 d)" and "Lead: No rep found" as two labelled badges; the expiry line reads "Lead expires {date}".
- The window control shows "Counted back from the {asOfLabel} scan".

Tests: `getCeoLeads.test.ts` with the fake db (leads at 6 d, 10 d, 40 d; corroborated 2 d ago with an old CEO engagement; ICP on/off); `radar-format.test.ts` for the new input helper; `query-helpers.test.ts` for a `ceoLeadWhere` helper.

### Phase 1: the Queue (read side, ~1.5 to 2 weeks)

Scope: `triage.ts`, `brief.ts`, `getQueue`, `getAccount`, `getSummary.brief`, `scan` window, the Queue and Activity views, the account sheet without the Actions block, competitor pressure, rules sheet, mobile layout, skeletons, delete `getAccounts` and the replaced components.

Acceptance:

- The default view is the queue; the first row is the account with the highest band, then the most new signals; its why line is built from data; no tier tables, no rules card.
- `?company=<id>` from a Slack message opens the sheet for that company on top of the queue.
- Under `scan`, the queue's accounts are exactly the companies in the latest scan's digest (same `firstSeenScanId`), plus leads whose status changed in that scan.
- Band and chips match the tables in 4.2 and 4.3 for the synthetic fixtures.
- 375 px: no horizontal overflow on Queue, Activity, and with the sheet open; every button ≥ 44 px.
- Lighthouse accessibility ≥ 95 on the Queue view; rows reachable by keyboard; sheet traps focus.
- `pnpm lint`, `pnpm build` and the vitest suite pass; no `console.log`, no raw colors, no `any`.

Tests: `triage.test.ts` (band table, chip order, snoozed/done ordering), `brief.test.ts` (sentence builder cases), `getQueue.test.ts` and `getAccount.test.ts` on the fake db (window inclusion, ICP filter, cursor stability, lead-only Super account with no counted signal in window, excluded company never listed), `radar-format.test.ts` (new params), a `slack-format.test.ts` case asserting the digest's company set equals `getQueue(scan)` for one synthetic scan.

### Phase 2: triage and share (no LLM, ~1 week)

Scope: `RadarAction` + `RadarCompany` triage columns (migration), `src/server/outbox/protocol.ts` extraction with `publish.ts` switched to it, `setTriage`, `shareAccountToSlack`, `shareBrief` (Slack and Markdown), `markTouchDone`, the Actions block (Snooze, Done, Owner, Send to Slack, Share brief, LinkedIn like/"Done" touches), History, the approve dialog for Slack.

Acceptance:

- A snoozed account sorts last in its band and leaves the queue entirely under a band filter; `Mark done` removes it until a new counted signal arrives.
- "Send to Slack" shows a preview; Approve posts once (the fake Composio sink receives exactly one message under a concurrent double-click), History shows `sent` with the Slack ts; a `not_delivered` outcome returns the row to `approved` with the error visible; an `unknown` outcome is never resent.
- `publish.ts` behaviour is unchanged after the extraction (its existing tests pass untouched).
- Markdown brief pastes cleanly into Slack and Notion (headings, bullets, links).

Tests: `actions.test.ts` (lifecycle, claim race via the harness, hash mismatch refused, ownership), `outbox/protocol.test.ts` (moved cases from `publish.test.ts`), `slack-format.test.ts` for the two new builders (limits, escaping), UI copy tests in `radar-format.test.ts`.

### Phase 3: drafting through the agent (~2 to 3 weeks)

Scope: Radar tools, `requestDraft`, the Radar conversation, `outreach-prompt.ts`, email draft sheet, LinkedIn comment / note / DM drafting, Gmail draft execution, HubSpot upsert, `runAgent` cleanup, system-prompt section, the `drafting` state in the sheet.

Acceptance:

- "Draft email" from the sheet produces a `draft` row within one run; the sheet shows it with subject, body and rationale; "Open in chat" lands in `Radar · {Company}` with the draft visible as the assistant's last message.
- The draft references the person's post and the judge's reason, never names the competitor's rep to the prospect, and stays under 150 words (prompt tests with a recorded house-model fixture; a snapshot of the system prompt section as `system-prompt.test.ts` does today).
- "Save to Gmail drafts" creates one draft (fake Composio) and stores its id; a second click is a no-op while `sent`.
- A Radar user without Gmail connected sees "Connect Gmail in Toolkits first" (PRECONDITION_FAILED toast via `showTrpcErrorToast`).
- Non-Radar users never get the Radar tools (snapshot of `createCustomTools` output).
- `runAgent` closes MCP and fills the assistant row on failure.

Tests: `tools/radar/*.test.ts` (schemas, ownership, `supersedesId`), `requestDraft.test.ts` (claim conflict → CONFLICT, hidden message, dedicated conversation reuse), `actions.test.ts` additions for `email_draft` and `crm_upsert`, `outreach-prompt.test.ts`.

### Phase 4: polish and CRM feedback (~1 week, optional)

Row reorder motion, reduced-motion path, prefetch on hover, `email_send` behind Q2, HubSpot → `icpFit`/`domain` read-back on a daily cron (spec section 10), the per-user "seen" convenience, Slack threading under the digest.

### Cross-phase test strategy

- Pure logic (`triage.ts`, `brief.ts`, builders) is table-driven with synthetic fixtures, like `tiers.test.ts`.
- Procedures run against `src/server/radar/testing/fake-db.ts`; races use `harness.ts`.
- Composio is replaced by the existing dry-run sink pattern (`setRadarSlackDryRun`) generalised to `setRadarActionDryRun`.
- The model is never called in tests; prompt output is a recorded fixture.
- One end-to-end check per phase in `pipeline.test.ts` style: scan → digest → queue under `scan` → sheet → action → History.
- Mobile overflow and keyboard checks are a vitest + jsdom test of the rendered tree where feasible, plus a manual pass on an iPhone-size viewport before merge (the browser pane in this session can take the screenshots).

---

## 9. Copy deck

| Element               | Copy                                                                                                                 |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Window options        | "This scan · what the Oct 20 scan found", "7 days · before the Oct 20 scan", "30 days · the tier window", "All time" |
| Band labels           | "Act now", "Worth a look", "Watch"                                                                                   |
| Tier tooltip          | "Super · 30 days before the last scan · 2+ competitors, or a confirmed CEO lead" (from `TIER_SHORT_RULE`)            |
| Lead badges           | "Lead: Confirmed", "Lead: Checking {n} reps", "Lead: No rep found", "Lead: Queued"                                   |
| Lead expiry           | "Lead expires {MMM D} (30 days after the CEO's engagement)"                                                          |
| Corroboration caption | "Rep engagement within the 90-day look-back"                                                                         |
| Empty window          | "Nothing new in {window}. {n} accounts are in a live state."                                                         |
| Snooze menu           | "Snooze 7 days", "Snooze 30 days", "Snooze until…"                                                                   |
| Done                  | "Mark done · comes back when something new happens"                                                                  |
| Approve (Slack)       | "Post {Company} to {channel} as {email}? This cannot be unsent."                                                     |
| Approve (email send)  | "Send to {to}? This leaves your Gmail now."                                                                          |
| Touch done            | "Logged · {touch} · just now"                                                                                        |

---

## 10. Open questions

| #   | Question                                                                                                                                                                                                                                                     | Default if unanswered                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Q1  | Should `RadarAction` be a kind of the Assistant plan's `AssistantAction` from the start (one table, Radar as its first consumer, which pulls part of M2 forward), or a Radar table with the same columns that migrates later?                                | Radar table now, same columns; shared `outbox/protocol.ts` from Phase 2.  |
| Q2  | Is `email_send` (R3) in scope, or drafts only, as the Assistant plan proposes for its first milestone?                                                                                                                                                       | Drafts only; the Send button ships disabled with the preview.             |
| Q3  | LinkedIn execution: stay assisted (deep link + Done), or let the EA's browser capability like/comment/connect on approval? LinkedIn's terms and account-risk are the owner's call.                                                                           | Assisted.                                                                 |
| Q4  | Email addresses: store none, ask the user per draft, pull from HubSpot, or add an enrichment tool (Composio has finders) as an R0 read in the drafting run?                                                                                                  | Ask per draft; pre-fill from HubSpot when a contact exists.               |
| Q5  | Which CRM is canonical: HubSpot through Composio, or the sales-engagement MCP connected to the owner's Claude session? MCP servers are per instance and already loaded into agent runs, so the agent can read either, but the executor needs one write path. | HubSpot via Composio for `crm_upsert`; MCP reads in drafting only.        |
| Q6  | Default window: keep `7d` (covers a missed scan) or switch to `scan` (what the morning digest showed)?                                                                                                                                                       | `7d`, with "This scan" first in the list.                                 |
| Q7  | Should Hot accounts with an ICP buyer be "Act now" (4.2) or stay "Worth a look" so "Act now" means Super only?                                                                                                                                               | As written in 4.2; one constant flips it.                                 |
| Q8  | Team triage: is one owner per account enough, or do we need per-user snoozes?                                                                                                                                                                                | One owner, team-wide snooze.                                              |
| Q9  | Does the Reps tab need the same treatment now, or after the queue lands?                                                                                                                                                                                     | After.                                                                    |
| Q10 | The Assistant plan's D35 flag (`RADAR_ENABLED`): should Phase 1 add the flag so the new page ships behind it?                                                                                                                                                | Yes if D35 is accepted before Phase 1 merges; otherwise unchanged gating. |

---

## Appendix A: what the implementing agent should read first

1. `docs/competitor-radar.md` sections 1.1, 4.6 to 4.9, 7.1, 7.2, 7.6 (the rules and what Slack posts).
2. `src/server/radar/tiers.ts`, `ceo-leads.ts:134-141` (`leadExpiresAt`), `src/server/api/routers/radar/query-helpers.ts` (the clocks).
3. `src/server/radar/publish.ts:348-507` and `src/server/clients/radar-slack.ts:99-282` (the send protocol to extract).
4. `src/server/api/routers/trustclaw/agent/setup.ts:104-671`, `tools/index.ts:22-56`, `src/server/workers/agent-runner.ts:34-46` (how a run starts and how tools register).
5. `docs/assistant-mode-plan.md` §5.5 (`:2057-2336`), D15, D33, D35, and the `AssistantAction` fields at `:5528-5567`.
6. CLAUDE.md: shadcn primitives only, theme tokens only, `mutateAsync` + `trpcToastOnError`, skeleton siblings, `~/lib/dayjs` on the client, mobile first.

## Appendix B: component-to-procedure map after Phase 1

| Component                                                                   | Query                                                                      |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `radar-page-client.tsx`, `brief-strip.tsx`, `scan-status-line.tsx`, banners | `getSummary({ window, icpOnly })`                                          |
| `queue-list.tsx`                                                            | `getQueue({ window, icpOnly, competitorSlug?, band?, cursor })` (infinite) |
| `competitor-pressure.tsx`                                                   | `getSummary.byCompetitor`                                                  |
| `account-sheet.tsx`                                                         | `getAccount({ companyId, window })`                                        |
| `activity-view.tsx` → `signal-feed.tsx`                                     | `getFeed` (unchanged)                                                      |
| `rules-sheet.tsx`                                                           | none (`config.ts` text + `getSummary.asOfLabel`)                           |
| `reps-view.tsx`, `settings-view.tsx`                                        | unchanged                                                                  |
