# Competitor Deal Radar

Design v2, 2026-10-13, branch `feat/competitor-radar`. v1 was revised after the idempotency, ops-platform and security reviews. v2 adds the owner's decisions of 2026-10-13 and the live Apify test results: Slack through Composio, Vercel Cron as the baseline scheduler, the real Apify input and output shapes, the author relevance rule and the rep lifecycle. This doc is the build spec for work packages WP0 to WP5 and the module's long-term documentation. If the code and this doc disagree, fix one of them in the same PR.

Radar is a separate tab at `/dashboard/radar` for HydraDB's sales team. It does four things:

1. Finds the sales-facing people (reps) at every tracked competitor (ten seeded from `config.ts`, more added from Settings; `docs/radar-competitors-plan.md`), and keeps that list current: it adds new reps, removes people who left or changed role, and accepts manual overrides.
2. Watches what those reps like and comment on on LinkedIn, once a day in the morning (7am PDT / 6am PST) on the configured scan days (default Monday, Wednesday, Friday).
3. Turns each engagement on a post by a **technical** author into a signal against that author's company (the prospect). Posts by non-technical authors (marketing, sales, recruiting, investors, creators and similar) are stored as excluded and never counted.
4. Tiers those companies and posts every new signal and every escalation to Slack `#competitor-radar`. The message is sent from a team member's Composio-connected Slack account.

It shares nothing with the TrustClaw tables. It is meant to become the base for HydraDB's sales operating system: a HydraDB search and graph layer and the CRM will be added later (section 10).

---

## 0. Key decisions

| # | Decision | Why |
|---|---|---|
| D1 | **All Apify work is asynchronous.** A scan inserts its scan row and run rows in one transaction, starts the Apify runs (`POST /v2/acts/{owner~name}/runs`) with ad-hoc webhooks, and returns. The webhook route acknowledges, then ingests in `after()`. A **tick** handles reconcile, backstop and publish. It runs on every Vercel cron hit, after every Apify webhook, from **Sync now**, and from `requestRadarTick()`, which is an authenticated self-dispatch POST to `/api/radar/tick` that gets a fresh 300 s function. When `NEXT_PUBLIC_APP_URL` is unset or not public (localhost), webhooks are skipped and polling does everything. Every long step carries a deadline and resumes in a fresh invocation. | Vercel caps a function at 300 s, and Apify runs take minutes. QStash is not configured in this deployment, so nothing may depend on it. |
| D2 | **Scheduling: Vercel Cron is the baseline.** The activity scan cron runs daily at `0 14 * * *` UTC, which is 7am PDT or 6am PST, and scans only on the PT weekdays in `RadarSettings.scanDays` (default Mon/Wed/Fri, to keep Apify costs down); on other days it skips with `not_scan_day` (no scan row, no Apify spend). A manual "Run scan now" works on any day. The weekly roster refresh runs at `0 13 * * 1`. On Hobby a cron fires anywhere within its hour, so the scan slot key is the **PT date** (one scheduled activity scan per day), which tolerates that drift. When `QSTASH_TOKEN` and the signing keys are set, `ensureRadarSchedules()` also creates QStash schedules: exact daily 07:00 `America/Los_Angeles` (same scan-day skip), Monday 06:00, and a 10-minute tick. They are idempotent by scheduleId and map to the same slot keys. | Works correctly without QStash (the backstop is just slower) and gets more precise with it. |
| D3 | **Every step is a conditional `UPDATE … WHERE status = …` claim, backed by unique keys.** Nothing relies on a message being delivered only once. Every claim that a crash could strand is a **lease**: it expires, and the tick recovers it. | Apify webhooks, cron hits, self-dispatched ticks and Sync now all overlap. Vercel kills functions at 300 s. |
| D4 | **Signal identity is `@@unique([repId, kind, externalId])`.** `externalId` is the Apify item's own `id`: the reaction's activity id or the comment id. `kind` is `reaction` or `comment`. Items map to reps through `item.query.profile`, the exact echo of the URL we sent, which is stored as `RadarRep.linkedinUrl`. A **new signal** is a row inserted by this scan (`createManyAndReturn({ skipDuplicates: true })`). | The live test showed one rep can make two different reactions on one post (one on the post, one on a comment), so `postId` is not unique. |
| D5 | **Time is `actedAt = item.createdAt`, the rep's action time.** `firstSeenAt` and `firstSeenScanId` record the scan that inserted the row. The dashboard windows (24h/7d/30d/all; default 7d, because a scan on the default Mon/Wed/Fri covers 48-72h of activity) and the 30-day tier window use `actedAt`, counted back from `asOf`, the `tiersAsOf` of the latest finalized activity scan. | Both actors return `createdAt`, and it is later than the post's own time. |
| D6 | **Slack goes through Composio, at most once per message.** The `SLACK_SEND_MESSAGE` tool runs as the sender stored in `RadarSettings` (`slackSenderUserId`, `slackChannelId`, default `C0C8Y2MECM8`). An allowed user sets the sender in the Radar UI ("Post to Slack from my connected Slack account"), and a "Send test message" button checks it. The call is **not idempotent**, so rows are claimed (token plus lease) before sending and get a durable `sendingAt` marker immediately before the call. They are marked published on `successful: true` and released on a definite failure. A thrown error, timeout or other unknown outcome is never re-sent automatically, and the same send is never retried within one run. With no sender set, or while Composio fails, signals stay unpublished, the dashboard shows a warning, and the next run publishes them. | No duplicates in Slack, and no signal silently lost. |
| D7 | **Author relevance (owner rule).** A signal counts only when the **post author** is a technical persona, at any seniority. Marketing, growth, sales (including vendor solutions engineers), recruiting/HR, finance, investors/VCs, creators/influencers, coaches and assistants are excluded with status `excluded` and reason `non_technical_author`. Exclusion keywords beat inclusion keywords. `RadarPerson.isTechnical` controls eligibility. `isIcpBuyer` (senior buyer, US) controls ranking. **Only posts written by a person count** (`post.author.type = "profile"`): a company-page post is stored as `excluded` / `company_page_post` and counts toward no tier, lead or alert (`RADAR_SIGNAL_RULES.countCompanyPagePosts`, default `false`). All keyword lists are in `config.ts`. | Live data: most rep engagements were with VCs, influencers and peers. The live test also made every CEO like Super, e.g. a competitor CEO liking a viral company-page news post. |
| D8 | **The rep lifecycle is configurable.** `config.ts` maps title patterns to tracked roles. `RadarSettings.monitoredRoles` chooses which roles are scanned. The weekly roster refresh adds new reps. A rep missing from the roster is re-checked with the profile scraper: a different current company makes them `departed`, and a non-tracked title makes them `out_of_scope`. `isCeo` is recomputed from the title. The Reps view offers Remove (`excluded`, never auto-reactivated), Restore, and Add by LinkedIn URL (`active`, pinned). Every change writes a `RadarRepEvent`, and roster changes go to Slack. Only `active` reps are monitored. | The owner asked for Radar to "know when to remove AEs or CEOs". |
| D9 | **Baseline per (rep, kind) in `radar_rep_monitor`.** The first successful run of a kind for a rep is stored and tiered but not posted signal by signal. Slack gets escalations and one "baseline loaded" note instead. | Otherwise the first scan, or a newly added rep, would flood the channel. |
| D10 | **Tiers are recomputed for every company at the end of each activity scan** (failed scans included) as of `asOf = now`, which is stored as `radar_scan.tiersAsOf`. The dashboard, the feed cut-off and Slack tier labels all use the latest `tiersAsOf`. Escalation alerts are deduped by `alertedTier`. | One consistent clock for Slack and the dashboard. |
| D15 | **A competitor CEO's engagement is a lead, not a verdict ("CEO lead + dig", section 4.8).** A CEO reaction or comment on a person's post at a resolved prospect opens a `radar_ceo_lead` for (competitor, company); the CEO's signal is otherwise tiered like any other. The company becomes **Super** only when another (non-CEO) rep of the **same** competitor engaged with anyone at that company within `corroborationWindowDays` (90). Radar checks stored signals first and, if there are none, **digs**: a deeper Apify pull of that competitor's monitored non-CEO reps inside the same scan, capped by `digBudgetUsd`, `maxDigsPerScan` and `digCooldownDays`. | A CEO liking a post is weak evidence on its own; a CEO plus a rep working the same account is a deal. |
| D11 | **Eleven `radar_*` tables (twelve since D16 added `radar_post_verdict`), no relations to existing tables, string enums.** One hand-written partial unique index allows only one active scan per kind. The migration is generated **offline** with `prisma migrate diff` from `git show HEAD:prisma/schema.prisma`, using a dummy `DATABASE_URL`. It is additive only, and a pushed migration folder is immutable. | Separate Neon tables, as requested. Nothing touches the live database. |
| D12 | **Access.** `radarProcedure` and the page require a **verified** email that is in `RADAR_ALLOWED_EMAILS`, or whose domain is in `RADAR_ALLOWED_EMAIL_DOMAINS` (default `hydradb.com`). In production they also require the app-wide auth lock (`AUTH_DOMAIN_LOCK`). App-wide, when `ALLOWED_EMAIL_DOMAINS` is set, **sign-in** (session creation) is blocked for users outside the allowed domains and `ALLOWED_EMAILS`. Google gets the `hd` hint from `GOOGLE_HOSTED_DOMAIN`. The reviewed stricter controls are kept: `AUTH_DOMAIN_LOCK` (no password sign-up, unverified users denied, no SSO linking onto unverified password accounts, server-side `hd` check), `AUTH_SSO_ONLY`, and optional "Sign in with Vercel". | Only HydraDB staff see Radar. A password sign-up with a fake `@hydradb.com` address is never verified, and the lock stops it from becoming verified later. |
| D13 | **Costs are capped at four levels.** Each run has `maxItems` and `maxTotalChargeUsd`. Each scan has a budget that scales items down. Each month has a budget. Roles can be switched off and reps removed. | Pay-per-item actors. A misconfiguration must not become a large bill. |
| D14 | **No new npm dependencies; one LLM call site.** The Apify client is written with `fetch`. Slack uses the existing `@composio/core` 0.6.3 through `~/server/clients/composio`. HydraDB sync came later (section 10, built 2026-10-21). The only LLM use is the signal-quality judge (D16), on the app's existing owner-funded house model path (`ai` + `@ai-sdk/openai`, already dependencies). | Constraints from the request; D16 came later from the owner. |
| D16 | **Signal quality: only real buying signals count (owner, 2026-10-15: "comb through what is noise vs signal, post the signal").** Between "author resolved, ready" and tiering/publishing, every ready signal is judged `signal`, `noise` or `unjudged` (section 4.9): deterministic rules first, an LLM judge (`house/kimi-k3`) for what they leave open. Noise is stored as `excluded` / `noise_*` with a human-readable reason. Only `ready` + `qualityVerdict = signal` rows count toward tiers, CEO leads (trigger and corroboration), escalations and Slack. | Live data: 119 ready signals from 54 reps were mostly social noise (job-change congratulations, personal posts, ex-colleagues, vendor marketing), which made AWS and NetBird "Super". |

**Three CLAUDE.md conventions are overridden for this module:**
- `~/clients/auth/server` does not exist. Use `auth.api.getSession({ headers })` from `~/server/auth`.
- `prisma migrate dev` is forbidden. Use the offline `migrate diff` recipe in section 2.3.
- The storage split says knowledge content does not go into Neon. Radar deliberately keeps operational signal rows in Neon, including post and comment text clamped to 2000 characters, at the user's explicit request ("in neon we will need a different table"). HydraDB holds a mirror of that text (section 10), Neon stays the system of record. Do not "fix" this by moving the text out.

**Platform.**
- **Vercel.** The deployment runs on **Vercel Hobby**. The design fits Hobby: 300 s functions (the existing cron routes already use `maxDuration = 300`), once-a-day crons that fire anywhere within their hour, and QStash optional. Vercel's Hobby terms cover personal, non-commercial use; moving the project to Pro changes nothing in this design.
- **Apify.** The live test on 2026-10-13 ran on the **Free plan** and cost about $0.12. A paid plan is recommended before steady state: if the Free plan's actor run limits or usage credit are hit, starts fail with 402, which surfaces as `apify_plan_limit` in the scan notice.

---

## 1. Overview

### 1.1 Glossary

- **Competitor**: a row of `radar_competitor`. `RADAR_COMPETITORS` in `config.ts` is only the seed (insert-if-missing at the start of a scan); competitors are added, edited and paused in Settings → Competitors, and adding one starts a roster scan scoped to it (`docs/radar-competitors-plan.md`).
- **Rep**: a sales-facing person at a competitor. Tracked roles are AE (including Enterprise, Strategic and Senior AE), SDR/BDR, Sales leader (Sales Director, Head of Sales, VP Sales, CRO), Account Manager, Partnerships, Solutions/Sales Engineer and CEO/Founder. A rep's status is `active`, `departed`, `out_of_scope` or `excluded`.
- **Signal**: one rep action on one LinkedIn post. It is either a reaction (`reaction`, to the post or to a comment on it) or a comment (`comment`). It is identified by `(repId, kind, externalId)`.
- **Prospect**: the post author, meaning the person and their current company. Prospect companies are called **accounts**. A company-page post is stored but never makes its company a prospect (section 4.2, `company_page_post`).
- **CEO lead**: a competitor CEO engaged with a person at an account. It turns the account Super only once another rep of the same competitor is found engaging there too (section 4.8).
- **Dig**: the deeper Apify pull of one competitor's non-CEO reps that a new CEO lead triggers (section 4.8). Its rows are stored like baseline rows.
- **Technical author**: a post author whose title or headline matches the technical-persona rule (section 4.3). Only signals on technical authors' posts can become `ready`.
- **ICP buyer**: a technical author with a senior buyer title who is located in the US (section 4.4).
- **Tier**: Super, Hot, Warm or Cooled. It is computed per account over the 30 days before `asOf` (section 4.6).
- **asOf**: the `tiersAsOf` of the latest finalized activity scan (status `completed`, `partial` or `failed`; every finalize recomputes tiers). All windows, tiers, the feed cut-off and Slack tier labels use it.
- **Baseline**: signals from a rep's first successful run of a kind. They are stored but never posted one by one.
- **Tick**: `runRadarTick`, the idempotent maintenance pass covering reap, catch-up, start, poll, advance, finalize, lease recovery and publish (section 1.3).

### 1.2 Activity scan data flow

```
Vercel Cron GET /api/radar/scan   "0 14 * * *" (UTC = 7am PDT / 6am PST; Hobby: fires within the hour)
   [optional] QStash POST /api/radar/scan  CRON_TZ=America/Los_Angeles 0 7 * * *  (Upstash-Signature)
        │ Authorization: Bearer CRON_SECRET (exactly like /api/cron/trustclaw)
        ▼
startActivityScan({ trigger: "cron" | "qstash" })
        │   isRadarConfigured()? (APIFY_TOKEN) else skip "not_configured"
        │   PT weekday ∈ settings.scanDays? else skip "not_scan_day" ("skipped: not a scan day", nothing written)
        │   reapStaleScans → slotKey "activity:2026-10-14" (PT date: one scheduled scan a day, tolerant of Hobby drift)
        │   syncCompetitors → load ACTIVE reps (pinned, or role ∈ settings.monitoredRoles) + radar_rep_monitor
        │   → planActivityRuns (budget; per kind: baseline vs steady batches of settings.activityBatchSize)
        │   $transaction: INSERT radar_scan (slotKey UNIQUE; partial-unique "one active per kind")
        │                 + INSERT radar_apify_run rows status=pending (UNIQUE scanId,purpose,batchNo)
        │      └─ P2002 → 200 {status:"skipped"} (QStash + Vercel both fired / retry); nothing half-written
        │   200 {status:"started"} + after(startPendingRuns → runRadarTick)   ← every cron hit also ticks
        ▼
startPendingRuns ── per row: pending→starting (claim) ──► Apify POST /v2/acts/{owner~name}/runs
        │             ?timeout&maxItems&maxTotalChargeUsd[&webhooks=base64([{eventTypes, requestUrl:
        │              {NEXT_PUBLIC_APP_URL}/api/radar/apify-webhook, headersTemplate {"X-Radar-Webhook-Secret"},
        │              payloadTemplate {"radarRunId":"<row id>","apifyRunId":{{resource.id}},…}}])]
        │              (webhooks omitted when NEXT_PUBLIC_APP_URL is unset/localhost or the secret is unset)
        │           201 → starting→running (apifyRunId UNIQUE, apifyActId);  scan starting→running
        ▼
Apify runs: reactions | comments   input { profiles[≤50], maxItems: 10, postedLimit: "month" }
        │ ACTOR.RUN.SUCCEEDED | FAILED | TIMED_OUT | ABORTED
        ▼
/api/radar/apify-webhook (X-Radar-Webhook-Secret) ─► handleApifyWebhook (adopt id) ─► 200
        │                                     + after(processApifyRun → requestRadarTick(0, "webhook"))
        ▼
processApifyRun: claim running→processing (lockedBy token) → GET /v2/actor-runs/{id} (source of truth;
        │   actId checked) → page run.defaultDatasetId from processedOffset (500/page, offset += limit)
        │   → normalize (zod) → map item.query.profile → rep → upsert persons/companies
        │   → INSERT signals createManyAndReturn skipDuplicates on (repId, kind, externalId)
        │   → commit processedOffset per page; deadline 270 s → release + requestRadarTick(0, "resume")
        │   → run processed|failed
        ▼
advanceScan: no non-terminal runs left → running→enriching
        │   persons needing enrichment (not already excluded by headline) → enrich_authors runs
        │   (profile scraper { urls } ONLY, ≤50/run) → webhook/poll → processApifyRun → applyProfileEnrichment
        ▼
advanceScan: enrich runs terminal → CEO lead dig phase (activity scans, section 4.8), claimed once
        │   (radar_scan.digPlannedAt): resolvePendingSignals → syncCeoLeads → evaluateCeoLeads (stored
        │   signals) → queued leads: cooldown? → none_found; else planDigRuns (dig_reactions/dig_comments,
        │   { profiles, maxItems: 50, postedLimit: "3months" }, isBaseline) → leads queued→digging
        │   → dig runs terminal → enrich the dig's new authors, claimed once (digEnrichAt)
        ▼
advanceScan: every run terminal, both dig steps claimed → enriching→finalizing (lockedBy token)
        ▼
finalizeActivityScan: resolvePendingSignals (author relevance + exclusions)
        │   → upsert radar_rep_monitor per successful (rep, kind)
        │   → asOf=now; finalizeCeoLeads (complete digs: corroborated | none_found; expire) → recomputeTiers(asOf)
        │   → stamp publishableAt=asOf on ready non-baseline signals → scan completed|partial|failed
        │   → requestRadarTick(0, "finalize")  (self-dispatch: publishing gets a fresh 300 s)
        ▼
tick: publishEscalations → publishCeoLeadUpdates → publishPendingSignals (digest) → publishScanNotice
      (claimed + leased per message)
        ▼
Composio tools.execute("SLACK_SEND_MESSAGE", { userId: <sender's composioUserId>,
        arguments: { channel: settings.slackChannelId, blocks, fallback_text } })  → Slack #competitor-radar
```

### 1.3 The tick (reconcile, backstop, publish)

```
Triggers of runRadarTick (all idempotent, all overlap safely):
  • every Vercel cron hit (scan and roster routes run it in after(), after their own work)
  • after every Apify webhook: the webhook route's after() calls requestRadarTick({ delaySec: 0, reason: "webhook" })
  • "Sync now" (tRPC syncNow → requestRadarTick({ delaySec: 0, reason: "sync", pollAll: true }))
  • requestRadarTick({ delaySec: 0 }) after a finalize and after an ingest deadline (resume)
  • [QStash only] the 10-minute schedule "radar-tick" and delayed one-shot re-arms (delaySec > 0)
requestRadarTick: delaySec 0 → self-dispatch POST {NEXT_PUBLIC_APP_URL}/api/radar/tick with
  Authorization: Bearer CRON_SECRET and X-Radar-Tick-Depth (chain ≤ 4), awaiting the 202 for ≤ 5 s
  (the pattern /api/cron/trustclaw uses to dispatch /api/cron/trustclaw/execute).
  delaySec > 0 → QStash publish with Upstash-Not-Before when QStash is enabled, otherwise a no-op (false).
   ▼
/api/radar/tick ─► 202 + after(runRadarTick)      deadline = start + 270 s, each step checks time left
   1 reapStaleScans          active > 4 h: abort live Apify runs (rows stay running, lastPolledAt=null so
                             step 4 ingests their partial datasets); rows without apifyRunId → failed;
                             active > 5 h: force every non-terminal run failed ("reaped"), scan → finalizing
   2 catch-up                production only, cron/qstash-triggered ticks only, never pollAll:
                             today (PT) is a scan day, no activity scan for today's slot (or a legacy
                             am/pm slot of today) and now ≥ the 14:00 UTC cron + 75 min
                             (within 6 h) → startActivityScan(trigger "catchup"); same slot key, so a race
                             with a late Hobby cron is a harmless duplicate_slot
   3 startPendingRuns        scans with pending rows (crashed starter / 429 start retry)
   4 poll runs               running|starting rows with apifyRunId and apifyStatus READY|RUNNING (or null),
                             started ≥ RADAR_TIMING.runPollAfterMin (2) ago, lastPolledAt null or ≥ 10 min
                             ago (pollAll ignores lastPolledAt) → GET /v2/actor-runs/{id};
                             terminal → processApifyRun(source "tick"); past hard deadline → abort, keep row
   5 start reconcile         starting rows with no apifyRunId, lockedAt > 2 min → reconcileStart (3.3)
   6 stale processing        processing with lockedAt > 10 min → processApifyRun reclaims (resumes at offset)
   7 advanceScan             every active scan, including starting scans older than 15 min with no pending rows
   8 stale finalizing        lockedAt > 15 min → new token → finalize again (idempotent)
   9 lease recovery          expired publish / escalation / notice leases (section 3.9)
  9b signal quality          retry unjudged rows, run "Re-check signals"; verdict changes → CEO leads,
                             tiers (latest tiersAsOf), publish stamp (section 4.9); continues by self-dispatch
  10 publish                 only when settings.slackSenderUserId is set: publishEscalations,
                             publishPendingSignals, unsent scan notices (≤ 48 h old, includes roster digests)
  11 re-arm                  work remains → requestRadarTick({ delaySec: 600 }) (QStash only; without QStash
                             the next cron hit, webhook or Sync now continues)
```

Without QStash, the worst case is that a lost webhook is picked up by the next cron hit (up to a day later) or by Sync now. That is the "slower backstop" the owner accepted.

### 1.4 Weekly roster refresh and rep lifecycle

```
Vercel Cron GET /api/radar/roster  "0 13 * * 1" (Mon 6am PDT / 5am PST)  [QStash: CRON_TZ=… 0 6 * * 1]
   startRosterScan: slotKey "roster:2026-W42" → 4 runs PER ACTIVE COMPETITOR of harvestapi~linkedin-company-employees (batchNo = competitor index, skipped as budget_exceeded when the worst case is over RadarSettings.rosterBudgetUsd),
     all 10 competitor company URLs, companyBatchMode "all_at_once", profileScraperMode "Short ($4 per 1k)":
       roster_sales (functionIds ["25","4"]) | roster_leaders (seniorityLevelIds ["310","320"])
       | roster_solutions (jobTitles: Solutions/Sales Engineer, Solutions Architect, …)
   webhook/poll → processApifyRun → ingestRosterItems:
       new person, tracked title          → RadarRep active            + event joined
       existing active, role/title change → refresh role, isCeo       + role_changed / ceo_changed
       existing active, untracked title   → out_of_scope (not pinned)  + out_of_scope
       departed/out_of_scope, tracked     → active again               + joined
       excluded                           → refresh title only (never auto-reactivated)
   advanceScan running→enriching: only if EVERY roster run SUCCEEDED → re-check candidates =
       active reps not seen this scan (competitor had ≥1 rep seen, or pinned), never at a competitor
       a TRUNCATED roster run searched (section 3.12) → roster_recheck runs
       (profile scraper { urls: [rep.linkedinUrl] }) → applyRepRechecks:
         current company ≠ competitor            → departed (departedAt, departedToCompany) + departed
         still there, title tracked              → stays active (search miss)
         still there, title untracked, !pinned   → out_of_scope                             + out_of_scope
         not returned                            → recheckMisses += 1, stays active
   finalizeRosterScan → counts → requestRadarTick(0) → tick publishScanNotice = roster digest
     (this scan's events + manual events since the previous roster scan; resumable per part)
```

---
## 2. Data model (WP0)

### 2.1 Prisma models (append verbatim to `prisma/schema.prisma`)

These models were checked offline on 2026-10-13 (dummy `DATABASE_URL`, no connection): `prisma validate` passes, the block below is `prisma format` output, and `prisma migrate diff` from `HEAD`'s schema gives exactly 11 `CREATE TABLE "radar_…"` statements, 44 indexes (plus the hand-written partial index) and 15 foreign keys. (The block was refreshed for the CEO lead change; the migration folder had not been applied anywhere, so it was regenerated in place with the section 2.3 recipe.) It produces no `DROP` statements and no `ALTER` of an existing table.

```prisma
// ─── Competitor Deal Radar ──────────────────────────────────────────────────
// Operational tables for the sales team's competitor radar
// (docs/competitor-radar.md). Entirely separate from the TrustClaw tables:
// no relation leaves the radar_* set (RadarSettings.slackSenderUserId is a
// plain string, not a relation to User). Every kind/status column is a String;
// the allowed values are listed inline and exported as const tuples from
// src/server/radar/types.ts. Ids are cuids that never change, so a later
// HydraDB sync can use "radar_<table>_<id>" as stable source ids.

// Singleton (id = "singleton") holding everything the team tunes from the
// Radar UI: the Slack sender and channel, monitored roles and cost knobs.
// Read with getRadarSettings() (src/server/radar/settings.ts), which creates
// the row with these defaults on first use.
model RadarSettings {
  id                         String    @id @default("singleton")
  slackSenderUserId          String? // app User.id whose Composio Slack connection posts; null = publishing paused
  slackSenderEmail           String? // display only
  slackSenderSetAt           DateTime?
  slackChannelId             String    @default("C0C8Y2MECM8") // #competitor-radar
  slackChannelLabel          String    @default("#competitor-radar")
  monitoredRoles             String[]  @default(["ae", "sdr_bdr", "sales_leader", "account_manager", "partnerships", "solutions_engineer", "ceo_founder"]) // TrackedRole[]
  scanDays                   String[]  @default(["mon", "wed", "fri"]) // ScanDay[] (PT weekdays): scheduled activity scans (07:00 PT) run on these days only; manual scans run any day; migration 20261014090000
  activityMaxItemsPerProfile Int       @default(10) // reactions/comments actor maxItems (per profile)
  activityBatchSize          Int       @default(50) // profiles per activity run
  scanBudgetUsd              Float     @default(8) // worst-case spend per activity scan
  monthlyBudgetUsd           Float     @default(400) // month-to-date Apify spend ceiling
  enrichMaxPersonsPerScan    Int       @default(300)
  publishMaxAgeHours         Int       @default(72) // older publishable signals are skipped, not posted
  corroborationWindowDays    Int       @default(90) // CEO lead: a non-CEO rep of the same competitor engaged with someone at the company within this many days
  digMaxItemsPerProfile      Int       @default(50) // CEO lead dig: reactions/comments maxItems per rep
  digCooldownDays            Int       @default(30) // CEO lead dig: at most one dig per (competitor, company) in this many days
  maxDigsPerScan             Int       @default(5) // CEO lead digs (one competitor's reps each) per activity scan
  digBudgetUsd               Float     @default(3) // worst-case CEO lead dig spend per activity scan (also inside monthlyBudgetUsd)
  lastSlackOkAt              DateTime?
  lastSlackError             String? // e.g. "not_in_channel", "sender_unavailable", "unknown: timeout"
  lastSlackErrorAt           DateTime?
  updatedByEmail             String?
  createdAt                  DateTime  @default(now())
  updatedAt                  DateTime  @updatedAt

  @@map("radar_settings")
}

// A tracked competitor. Upserted by slug from src/server/radar/config.ts at
// the start of every scan. linkedinCompanyId is learned from roster results
// (currentPositions[].companyId) and is used to recognise competitor authors.
model RadarCompetitor {
  id                    String   @id @default(cuid())
  slug                  String   @unique // "onyx" | "pinecone" | "qdrant" | "weaviate" | "turbopuffer" | "zilliz" | "chroma" | "tigergraph" | "neo4j" | "memgraph"
  name                  String // display name, e.g. "Zilliz (Milvus)"
  linkedinUrl           String
  linkedinUniversalName String   @unique // company slug, e.g. "pinecone-io"
  linkedinCompanyId     String?  @unique // numeric LinkedIn company id, learned
  aliases               String[] // lower-case name aliases
  active                Boolean  @default(true)
  createdAt             DateTime @default(now())
  updatedAt             DateTime @updatedAt

  reps      RadarRep[]
  signals   RadarSignal[]
  repEvents RadarRepEvent[]
  ceoLeads  RadarCeoLead[]

  @@map("radar_competitor")
}

// A sales-facing person at a competitor. Created by the weekly roster refresh
// (status "active") or by "Add rep by LinkedIn URL" (active + pinned). Never
// deleted by lifecycle changes: they flip status and write a RadarRepEvent,
// and signals made while the rep was active stay valid after they leave. The
// one exception is an identity merge: a roster duplicate of a manually added
// rep is folded into the manual row (signals and events re-pointed).
// Only status "active" reps (pinned, or role in RadarSettings.monitoredRoles)
// are monitored by activity scans.
model RadarRep {
  id                 String    @id @default(cuid())
  competitorId       String
  linkedinUrl        String    @unique // EXACT url sent in profiles[]; echoed back as item.query.profile
  vanityUrl          String?   @unique // https://www.linkedin.com/in/<slug>, from item.actor.linkedinUrl (query stripped)
  linkedinProfileId  String?   @unique // employees item.id / activity item.actor.id
  name               String
  title              String? // current title at the competitor
  role               String? // TrackedRole: "ae" | "sdr_bdr" | "sales_leader" | "account_manager" | "partnerships" | "solutions_engineer" | "ceo_founder"; null only for pinned reps with an untracked title
  isCeo              Boolean   @default(false) // recomputed from title on every refresh
  status             String    @default("active") // "active" | "departed" | "out_of_scope" | "excluded"
  statusChangedAt    DateTime  @default(now())
  pinned             Boolean   @default(false) // manual add or restore: never auto-removed except "departed"
  location           String?
  firstSeenAt        DateTime  @default(now())
  lastSeenInRosterAt DateTime?
  recheckRequestedAt DateTime? // missing from this week's roster; profile re-check pending
  recheckMisses      Int       @default(0) // re-check runs that did not return the profile
  departedAt         DateTime?
  departedToCompany  String?
  signalsFromAt      DateTime? // set when the roster re-activates a rep (rejoined or moved competitor): earlier activity belongs to another employer or role and is excluded at ingest
  lastScannedAt      DateTime?
  lastSignalAt       DateTime? // newest ready signal (maintained by recomputeTiers)
  addedByEmail       String? // manual adds
  createdAt          DateTime  @default(now())
  updatedAt          DateTime  @updatedAt

  competitor RadarCompetitor   @relation(fields: [competitorId], references: [id], onDelete: Restrict)
  signals    RadarSignal[]
  monitors   RadarRepMonitor[]
  events     RadarRepEvent[]
  ceoLeads   RadarCeoLead[]

  @@index([competitorId, status])
  @@index([status, role])
  @@map("radar_rep")
}

// Audit trail of every rep lifecycle change, automatic or manual. Roster
// changes are posted to Slack in the roster digest (section 7.3).
model RadarRepEvent {
  id         String   @id @default(cuid())
  repId      String
  type       String // RepEventType: "joined" | "departed" | "role_changed" | "out_of_scope" | "excluded" | "restored" | "ceo_changed"
  fromValue  String? // previous status / role / title / "ceo" ...
  toValue    String? // new status / role / title / company joined ...
  at         DateTime @default(now())
  source     String // "auto" | "manual"
  actorEmail String? // manual changes
  scanId       String? // roster scan that produced an automatic change
  competitorId String? // the competitor the change is about, at the time (a move writes departed under the old one, joined under the new one)
  createdAt    DateTime @default(now())

  rep        RadarRep         @relation(fields: [repId], references: [id], onDelete: Restrict)
  competitor RadarCompetitor? @relation(fields: [competitorId], references: [id], onDelete: SetNull)

  @@index([repId, at(sort: Desc)])
  @@index([scanId])
  @@index([source, at])
  @@map("radar_rep_event")
}

// Baseline and freshness state per (rep, kind). A missing row, or a row with
// monitoredSince null, means the rep's next run of that kind is its baseline
// (stored and tiered, never posted one by one). Written only by
// finalizeActivityScan, from runs that SUCCEEDED.
model RadarRepMonitor {
  id             String    @id @default(cuid())
  repId          String
  kind           String // SignalKind: "reaction" | "comment"
  monitoredSince DateTime? // scan.startedAt of the first successful run (baseline done); reset to null whenever the rep becomes monitored again
  lastSuccessAt  DateTime? // scan.startedAt of the latest successful run
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt

  rep RadarRep @relation(fields: [repId], references: [id], onDelete: Cascade)

  @@unique([repId, kind])
  @@map("radar_rep_monitor")
}

// A post author (the prospect person). Classified from the post's author
// headline at first sight, then enriched once with the profile scraper
// (current company + title + location) and re-classified; re-enriched only
// after RADAR_ENRICH.ttlDays.
model RadarPerson {
  id                String    @id @default(cuid())
  personKey         String    @unique // "id:<post.author.id>" when present, else "pub:<publicIdentifier>"
  linkedinProfileId String?   @unique // post.author.id ("ACoAA...")
  publicIdentifier  String?
  linkedinUrl       String? // canonical https://www.linkedin.com/in/<publicIdentifier>
  name              String?
  headline          String? // post.author.info at first sight, refreshed by enrichment
  title             String? // current title from enrichment
  companyId         String?
  companyName       String? // raw current company name, kept even when unresolved
  location          String? // location.linkedinText
  website           String? // post.author.website at first sight, or the profile's website; classifyAuthorPersona founder rule
  isUsLocation      Boolean   @default(false)
  isTechnical       Boolean   @default(false) // signal eligibility (any seniority), classifyAuthorPersona
  personaReason     String? // e.g. "include:data engineer", "exclude:marketing", "founder_tech", "no_match"
  isIcpBuyer        Boolean   @default(false) // isTechnical && senior buyer title && US location
  icpLevel          String? // IcpBuyerLevel: "c_level" | "founder" | "vp" | "head" | "senior_ic" | "architect"
  enrichStatus      String    @default("pending") // "pending" | "enriched" | "no_company" | "not_found" | "failed" | "skipped"
  enrichAttempts    Int       @default(0)
  enrichRequestedAt DateTime?
  enrichedAt        DateTime?
  createdAt         DateTime  @default(now())
  updatedAt         DateTime  @updatedAt

  company RadarCompany? @relation(fields: [companyId], references: [id], onDelete: SetNull)
  signals RadarSignal[]

  @@index([enrichStatus, enrichAttempts])
  @@index([companyId])
  @@index([publicIdentifier])
  @@map("radar_person")
}

// A prospect company (the post author's current employer, or the company page
// that authored the post). Tier columns are a materialised view written by
// recomputeTiers at the end of every activity scan.
model RadarCompany {
  id                String    @id @default(cuid())
  name              String
  universalName     String?   @unique // LinkedIn company slug
  linkedinCompanyId String?   @unique // numeric LinkedIn company id
  nameKey           String?   @unique // normalised name, ONLY for companies known by name alone (search-URL companies)
  linkedinUrl       String?
  domain            String? // later from the GTM/CRM platform
  excludedAs        String? // "competitor" | "self" | "investor" - never tiered, signals excluded
  competitorId      String? // set when excludedAs = "competitor" (colleague detection)
  icpFit            Int? // 0-100, null = unknown (later sourced from the CRM)
  icpFitSource      String? // "manual" | "crm"
  icpFitUpdatedAt   DateTime?
  tier              String? // "super" | "hot" | "warm" | "cooled"; null = never had a ready signal
  previousTier      String?
  tierReason        String?
  tierComputedAt    DateTime?
  tierChangedAt     DateTime?
  signals30d        Int       @default(0)
  people30d         Int       @default(0)
  competitors30d    String[] // competitor display names, most active first
  icpBuyers30d      Int       @default(0)
  hasIcpBuyer       Boolean   @default(false) // any ready signal ever on an ICP buyer's post
  firstSignalAt     DateTime?
  lastSignalAt      DateTime? // max actedAt of ready signals
  alertedTier       String? // "hot" | "super" | null - highest tier CONFIRMED alerted (section 4.7)
  alertedAt         DateTime?
  alertPendingTier  String? // tier being alerted by the open claim
  alertClaimToken   String? // "esc_<cuid>" of the open escalation message; null = no open claim
  alertClaimedAt    DateTime? // lease start
  alertSendingAt    DateTime? // written immediately before the Composio call
  createdAt         DateTime  @default(now())
  updatedAt         DateTime  @updatedAt

  persons  RadarPerson[]
  signals  RadarSignal[]
  ceoLeads RadarCeoLead[]

  @@index([tier, lastSignalAt(sort: Desc)])
  @@index([lastSignalAt(sort: Desc)])
  @@index([alertClaimToken])
  @@map("radar_company")
}

// One rep action on one LinkedIn post: a reaction (to the post or to a comment
// on it) or a comment. Identity is (repId, kind, externalId) where externalId
// is the Apify item's own id (the reaction's activity id / the comment id).
// Inserted with createManyAndReturn({ skipDuplicates: true }): the rows that
// come back are exactly this scan's NEW signals.
model RadarSignal {
  id                String    @id @default(cuid())
  repId             String
  competitorId      String
  kind              String // "reaction" | "comment"
  externalId        String // item.id
  reactionType      String? // "like" | "celebrate" | "support" | "love" | "insightful" | "funny" | "unknown"
  reactionTarget    String? // "post" | "comment" (reactions only: "found X's comment on this funny" = comment)
  repIsCeo          Boolean   @default(false) // snapshot of rep.isCeo when ingested (CEO leads use this)
  postId            String? // item.postId, informational
  postUrl           String // sanitised post.linkedinUrl ?? post.shareLinkedinUrl ?? item.linkedinUrl
  actionUrl         String // sanitised item.linkedinUrl (comment permalink / reaction activity), else postUrl
  postText          String? // clamped to RADAR_TEXT_MAX
  commentText       String?
  postedAt          DateTime? // post.postedAt.date
  actedAt           DateTime // item.createdAt = when the rep acted; firstSeenAt when the item has no time
  actedAtExact      Boolean   @default(true) // false = actedAt fell back to firstSeenAt
  isBaseline        Boolean   @default(false) // from the (rep, kind) baseline run: stored, never posted individually
  authorType        String // "person" | "company"
  authorPersonId    String?
  authorName        String?
  authorHeadline    String?
  authorLinkedinUrl String? // sanitised
  companyId         String?
  status            String // "pending_enrichment" | "ready" | "excluded"
  excludedReason    String? // "non_technical_author" | "author_at_competitor" | "author_at_hydradb" | "unresolved_company" | "self_post" | "colleague" | "before_rep_joined" | "company_page_post"
  readyAt           DateTime?
  publishableAt     DateTime? // = tiersAsOf of the finalize that first saw it ready; null = not yet publishable
  firstSeenScanId   String
  firstSeenRunId    String?
  firstSeenAt       DateTime  @default(now())
  publishClaimToken String? // per-message claim "pub_<cuid>", or "skipped:stale"
  publishClaimedAt  DateTime? // lease start
  publishSendingAt  DateTime? // written immediately before the Composio call; set + unconfirmed = unknown outcome, never resent
  publishedAt       DateTime? // Composio answered successful:true
  publishSlackTs    String? // Slack message ts from the Composio response, when present
  createdAt         DateTime  @default(now())
  updatedAt         DateTime  @updatedAt

  rep           RadarRep        @relation(fields: [repId], references: [id], onDelete: Restrict)
  competitor    RadarCompetitor @relation(fields: [competitorId], references: [id], onDelete: Restrict)
  author        RadarPerson?    @relation(fields: [authorPersonId], references: [id], onDelete: SetNull)
  company       RadarCompany?   @relation(fields: [companyId], references: [id], onDelete: SetNull)
  firstSeenScan RadarScan       @relation(fields: [firstSeenScanId], references: [id], onDelete: Restrict)
  ceoLeads      RadarCeoLead[]

  @@unique([repId, kind, externalId])
  @@index([status, actedAt(sort: Desc)])
  @@index([companyId, actedAt(sort: Desc)])
  @@index([repId, actedAt(sort: Desc)])
  @@index([competitorId, actedAt(sort: Desc)])
  @@index([publishClaimToken, publishableAt])
  @@index([authorPersonId])
  @@index([firstSeenScanId])
  @@map("radar_signal")
}

// One scan: kind "activity" (once a day on RadarSettings.scanDays, or manual) or "roster" (weekly).
// A hand-written partial unique index (see the migration) allows at most one
// active scan per kind.
model RadarScan {
  id               String    @id @default(cuid())
  kind             String // "activity" | "roster"
  trigger          String // "cron" | "qstash" | "manual" | "catchup"
  slotKey          String    @unique // "activity:2026-10-14" (one per PT date; older rows "activity:<date>:am|pm") | "roster:2026-W42" | "<kind>:manual:<iso>"
  status           String    @default("starting") // "starting" | "running" | "enriching" | "finalizing" | "completed" | "partial" | "failed"
  statusChangedAt  DateTime  @default(now())
  requestedBy      String? // email for manual scans
  lockedBy         String? // finalize fencing token
  lockedAt         DateTime?
  startedAt        DateTime  @default(now())
  completedAt      DateTime? // when the scan reached a terminal status
  tiersAsOf        DateTime? // asOf used by recomputeTiers in this scan's finalize; getAsOf = latest of these
  repsPlanned      Int       @default(0)
  repsSkipped      Int       @default(0)
  runsTotal        Int       @default(0)
  runsFailed       Int       @default(0)
  itemsFetched     Int       @default(0)
  signalsInserted  Int       @default(0) // NEW signals (rows returned by createManyAndReturn)
  baselineSignals  Int       @default(0)
  signalsReady     Int       @default(0)
  signalsExcluded  Int       @default(0)
  personsEnriched  Int       @default(0)
  digsStarted      Int       @default(0) // CEO lead digs (one competitor's reps each) planned in this scan
  digSignals       Int       @default(0) // NEW signals found by CEO lead dig runs (stored like baseline rows, not in signalsInserted)
  digPlannedAt     DateTime? // CEO lead dig phase claimed (set once, even when nothing was dug)
  digEnrichAt      DateTime? // enrichment of the dig runs' new authors claimed (set once)
  signalsPublished Int       @default(0)
  escalations      Int       @default(0)
  repsJoined       Int       @default(0)
  repsDeparted     Int       @default(0)
  repsOutOfScope   Int       @default(0)
  costUsd          Float     @default(0)
  error            String? // e.g. "budget_exceeded", "no_reps", "apify_plan_limit", "start_failed: <msg>"
  noticeClaimToken String? // open claim for the scan notice ("ntc_<cuid>")
  noticeClaimedAt  DateTime? // lease start
  noticeSendingAt  DateTime? // written immediately before sending part noticeParts
  noticeParts      Int       @default(0) // notice parts confirmed sent (resume point)
  noticeSentAt     DateTime? // every part sent (or nothing to say): the notice is done
  createdAt        DateTime  @default(now())
  updatedAt        DateTime  @updatedAt

  runs    RadarApifyRun[]
  signals RadarSignal[]

  @@index([kind, status])
  @@index([kind, completedAt(sort: Desc)])
  @@index([kind, tiersAsOf(sort: Desc)])
  @@map("radar_scan")
}

// One Apify actor run. The row is inserted BEFORE the run is started, so a
// lost start response or a crashed starter can be reconciled; the webhook
// payload carries this row's id.
model RadarApifyRun {
  id              String    @id @default(cuid())
  scanId          String
  purpose         String // "reactions" | "comments" | "enrich_authors" | "roster_sales" | "roster_leaders" | "roster_solutions" | "roster_account_mgmt" | "roster_recheck" | "dig_reactions" | "dig_comments"
  batchNo         Int
  actorName       String // "harvestapi~linkedin-profile-reactions", ... (a RADAR_ACTORS value)
  input           Json // exact actor input sent (also used to reconcile an unknown start)
  repIds          String[] // reps covered (activity, roster_recheck)
  personIds       String[] // persons covered (enrich_authors)
  isBaseline      Boolean   @default(false)
  competitorId    String? // dig_* runs: the competitor whose reps are dug
  maxItems        Int?
  maxChargeUsd    Float?
  apifyRunId      String?   @unique
  apifyActId      String? // run.actId from the start response; processApifyRun checks it
  datasetId       String? // informational; processing always reads getActorRun().defaultDatasetId
  status          String    @default("pending") // "pending" | "starting" | "running" | "processing" | "processed" | "failed"
  apifyStatus     String? // "READY" | "RUNNING" | "SUCCEEDED" | "FAILED" | "TIMING-OUT" | "TIMED-OUT" | "ABORTING" | "ABORTED"
  attempts        Int       @default(0)
  lockedBy        String?
  lockedAt        DateTime?
  lastPolledAt    DateTime?
  startedAt       DateTime?
  finishedAt      DateTime?
  processedAt     DateTime?
  processedOffset Int       @default(0) // dataset offset already ingested (resume point)
  itemCount       Int       @default(0)
  insertedCount   Int       @default(0)
  totalAvailable  Int? // roster runs: search total reported by the actor (item._meta.pagination.totalElements); migration 20261014090000
  costUsd         Float?
  error           String? // "apify <STATUS>", "start_unknown", "apify_plan_limit", "actor_mismatch", "reaped", ...; a PROCESSED roster run with "apify_plan_limit" | "roster_truncated" is truncated
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt

  scan RadarScan @relation(fields: [scanId], references: [id], onDelete: Cascade)

  @@unique([scanId, purpose, batchNo])
  @@index([status, updatedAt])
  @@index([scanId, status])
  @@map("radar_apify_run")
}

// A CEO lead (docs/competitor-radar.md 4.8): a competitor's CEO reacted to or
// commented on a PERSON's post, and that person's company resolved to a
// prospect (not a competitor, HydraDB or an investor; not the CEO's own post
// or a colleague's). One row per (competitor, company), refreshed by later
// CEO engagements. A CEO engagement alone never makes the company Super: the
// lead is CORROBORATED when a non-CEO rep of the same competitor engaged with
// any person at the company within corroborationWindowDays (already-stored
// signals first, then a "dig": a deeper Apify pull of that competitor's
// reps). Every transition is a conditional update on the status read, so
// duplicate webhooks, ticks and concurrent advancers are safe.
//   queued -> digging -> corroborated | none_found      (dig in this scan)
//   queued -> corroborated                               (stored signal)
//   queued -> none_found                                 (cooldown, no reps)
//   none_found -> corroborated                           (a later scan)
//   corroborated -> none_found                           (rep engagements left the window)
//   queued | none_found | corroborated -> expired        (expiresAt passed)
//   expired -> queued                                    (a newer CEO engagement)
model RadarCeoLead {
  id                     String    @id @default(cuid())
  competitorId           String
  companyId              String
  ceoRepId               String // the CEO rep of the newest triggering engagement
  triggeringSignalId     String? // newest CEO signal that opened or refreshed the lead
  ceoActedAt             DateTime // actedAt of that signal; Super counts while it is inside the 30-day tier window
  status                 String    @default("queued") // CeoLeadStatus: "queued" | "digging" | "corroborated" | "none_found" | "expired"
  statusChangedAt        DateTime  @default(now())
  firstSeenAt            DateTime  @default(now()) // when this lead (or its latest reopening) was opened
  firstSeenScanId        String?
  lastEvaluatedAt        DateTime?
  expiresAt              DateTime // end of the watch: min(now + RADAR_CEO_LEADS.watchDays, ceoActedAt + 30 d), set on open/refresh/dig completion
  digScanId              String? // activity scan whose dig phase claimed this lead
  digRunIds              String[] // radar_apify_run ids of that dig (dig_reactions / dig_comments)
  digStartedAt           DateTime?
  digCompletedAt         DateTime?
  lastDigAt              DateTime? // survives reopening: digCooldownDays is measured from it
  digAttempts            Int       @default(0)
  digSkipReason          String? // DigSkipReason: "cooldown" | "max_digs" | "budget" | "monthly_budget" | "no_reps" | "dig_failed" | "competitor_recently_dug"
  repsChecked            Int       @default(0) // non-CEO reps whose activity was checked (stored signals cover every monitored rep; a dig covers the reps it pulled)
  corroboratingSignalIds String[] // radar_signal ids, newest first (max RADAR_CEO_LEADS.maxCorroboratingSignals)
  corroboratedAt         DateTime?
  tierReason             String? // e.g. "Pinecone CEO + AE Jane D. engaged here" (the Super reason)
  announcedStatus        String? // last status CONFIRMED posted to Slack ("digging" | "corroborated" | "none_found")
  announcePendingStatus  String? // status being announced by the open claim
  announceClaimToken     String? // "led_<cuid>" of the open Slack claim; null = no open claim
  announceClaimedAt      DateTime? // lease start
  announceSendingAt      DateTime? // written immediately before the Composio call
  createdAt              DateTime  @default(now())
  updatedAt              DateTime  @updatedAt

  competitor       RadarCompetitor @relation(fields: [competitorId], references: [id], onDelete: Restrict)
  company          RadarCompany    @relation(fields: [companyId], references: [id], onDelete: Cascade)
  ceoRep           RadarRep        @relation(fields: [ceoRepId], references: [id], onDelete: Restrict)
  triggeringSignal RadarSignal?    @relation(fields: [triggeringSignalId], references: [id], onDelete: SetNull)

  @@unique([competitorId, companyId])
  @@index([status, expiresAt])
  @@index([companyId])
  @@index([digScanId])
  @@index([announceClaimToken])
  @@map("radar_ceo_lead")
}
```

**Changes for "person posts only" and "CEO lead + dig" (regenerated in the same, never-applied migration):**
- New table `radar_ceo_lead` (section 4.8), unique on `(competitorId, companyId)`.
- `RadarSettings` gains `corroborationWindowDays` (90), `digMaxItemsPerProfile` (50), `digCooldownDays` (30), `maxDigsPerScan` (5) and `digBudgetUsd` (3).
- `RadarScan` gains `digsStarted`, `digSignals`, `digPlannedAt` and `digEnrichAt` (the two claimed dig steps of an activity scan).
- `RadarApifyRun` gains `competitorId` (dig runs) and the purposes `dig_reactions` / `dig_comments`.
- `RadarSignal.excludedReason` gains `company_page_post`; `repIsCeo` now feeds CEO leads instead of a CEO tier rule.

**Changes from v1:**
- New tables `radar_settings` (singleton) and `radar_rep_event`.
- `RadarSignal`:
  - identity is now `@@unique([repId, kind, externalId])`; `dedupeKey`, `sourceKey`, `postUrn` and `commentUrn` are dropped;
  - `actedAt` (non-null) replaces `occurredAt`;
  - `excludedReason` replaces `statusReason`;
  - the `unresolved` status is gone: an unresolved company is the exclusion reason `unresolved_company`;
  - `repIsCeo` is a snapshot of the rep at ingest;
  - the publishing claim is `publishClaimToken`, `publishClaimedAt`, `publishSendingAt`, `publishedAt` (confirmed) and `publishSlackTs`.
- `RadarPerson` gains `isTechnical`, `personaReason` and `isUsLocation`; `isIcpBuyer` now also requires `isTechnical`.
- `RadarRep`:
  - status is `active|departed|out_of_scope|excluded`;
  - new fields `pinned`, `vanityUrl`, `statusChangedAt`, `recheckRequestedAt` and `recheckMisses`;
  - `role` is nullable (pinned reps only);
  - `monitored` is dropped (Remove/Restore and `monitoredRoles` replace it);
  - `linkedinUrl` is the exact URL sent to the actors.
- `RadarCompany` gains `nameKey` (search-URL companies are keyed by normalized name, as FINDINGS requires), the `investor` exclusion and `competitorId`.
- `RadarRepMonitor` is keyed by `(repId, kind)` because there is a single actor source now. Reposts and the datadoping backup actor are dropped from v2.

### 2.2 Unique keys and what each one guarantees

| Key | Prevents |
|---|---|
| `radar_scan.slotKey` | A second scan for the same slot. The Vercel cron and the QStash schedule both fire, Hobby fires late, a retry follows a timeout, or the tick catch-up races the cron. All of them map to `activity:<PT date>` (one slot per PT date; rows from the old twice-a-day schedule used `activity:<PT date>:<am\|pm>`) or `roster:<ISO week, PT>`. |
| Partial unique `radar_scan(kind) WHERE status IN (active)` | Two active scans of the same kind at once (overlapping triggers, a manual scan during a scheduled one). It also closes the race between the check and the insert. |
| `radar_apify_run(scanId, purpose, batchNo)` | Duplicate run rows when planning is retried. The row is inserted before Apify is called (section 3.3). |
| `radar_apify_run.apifyRunId` | Two rows adopting the same Apify run. |
| `radar_signal(repId, kind, externalId)` | Storing the same rep action twice across scans or retries. `externalId` is the item's own id, unique per reaction or comment, so two reactions by one rep on one post (on the post and on a comment) are two signals, and a re-scan of the same reaction is a no-op. `skipDuplicates` compiles to `ON CONFLICT DO NOTHING`, so the rows `createManyAndReturn` returns are exactly the new ones. |
| `radar_person.personKey` / `linkedinProfileId` | Duplicate authors when concurrent runs ingest the same new author. Bulk `createMany skipDuplicates` relies on this. |
| `radar_company.universalName` / `linkedinCompanyId` / `nameKey` | Duplicate accounts. Company-authored posts carry `universalName`. Profile positions carry `companyLinkedinUrl`; when that is a `/search/` URL, the company is keyed by `nameKey` instead. |
| `radar_rep.linkedinUrl` / `vanityUrl` / `linkedinProfileId` | Duplicate reps across roster queries (one person can match the sales, leaders and solutions queries), across weeks, and between a roster rep (URN-style URL) and a manual add (vanity URL) once the vanity URL has been learned from activity items. |
| `radar_competitor.slug` / `linkedinUniversalName` | Lets the config sync be an upsert. |
| `radar_rep_monitor(repId, kind)` | Two baseline states for the same rep and kind. Finalize upserts it with `createMany skipDuplicates`, then `updateMany` sets `lastSuccessAt`. |
| `radar_ceo_lead(competitorId, companyId)` | Two leads for the same CEO-and-account pair when finalize and the dig phase (or two ticks) open a lead at once. `syncCeoLeads` inserts with `createMany skipDuplicates`; reopening and refreshing are conditional on the `status`/`ceoActedAt` read. |
| `radar_settings.id = "singleton"` | A second settings row. `getRadarSettings()` uses `upsert({ where: { id: "singleton" }, create: {}, update: {} })`. |

### 2.3 Migration (generated offline, never applied by hand)

```bash
SCRATCH=$(mktemp -d)                       # or the session scratchpad
git show HEAD:prisma/schema.prisma > "$SCRATCH/schema.prev.prisma"
# HEAD must not already contain the radar models (true on feat/competitor-radar before WP0 commits).
! grep -q '^model Radar' "$SCRATCH/schema.prev.prisma" \
  || { echo "HEAD already has radar models: diff from the last commit without them"; exit 1; }
M=prisma/migrations/20261013200000_competitor_radar
mkdir -p "$M"
# Dummy URL: prisma.config.ts reads env("DATABASE_URL"); migrate diff between two schema files never connects.
DATABASE_URL="postgresql://u:p@localhost:5432/x" npx prisma migrate diff \
  --from-schema "$SCRATCH/schema.prev.prisma" --to-schema prisma/schema.prisma \
  --script -o "$M/migration.sql"          # -o, never 2>&1 (the update banner goes to stderr)
cat >> "$M/migration.sql" <<'SQL'

-- Hand-written (Prisma cannot express partial unique indexes): at most one
-- ACTIVE scan per kind. startActivityScan/startRosterScan insert the scan row
-- and treat the P2002 from this index (or from slotKey) as "skip"; this closes
-- the check-then-insert race between Vercel cron, QStash, the tick catch-up
-- and manual triggers. Terminal statuses are outside the predicate.
CREATE UNIQUE INDEX IF NOT EXISTS "radar_scan_one_active_per_kind"
  ON "radar_scan" ("kind")
  WHERE "status" IN ('starting', 'running', 'enriching', 'finalizing');
SQL
# Sanity checks: additive only, exactly the eleven radar tables, partial index present.
test "$(grep -c 'CREATE TABLE "radar_' "$M/migration.sql")" -eq 11 \
  && ! grep -q 'DROP ' "$M/migration.sql" \
  && [ -z "$(grep '^ALTER TABLE' "$M/migration.sql" | grep -v '^ALTER TABLE "radar_')" ] \
  && grep -q 'radar_scan_one_active_per_kind' "$M/migration.sql" \
  || { echo "migration.sql is wrong - do not commit it"; exit 1; }
DATABASE_URL="postgresql://u:p@localhost:5432/x" npx prisma generate
```

Nobody runs this against a real database. `migrate diff --from-schema … --to-schema …` compares two files, and `prisma generate` only writes `src/generated/prisma`.

**Where it gets applied.** `vercel-build` runs `scripts/migrate-deploy.mjs`, which runs `prisma migrate deploy` on every Vercel build. Today the script never checks the environment, so a pushed branch's **preview** build would apply this migration to whatever database the Preview environment uses (the live Neon database unless per-preview Neon branching is set up). WP0 therefore gates the script:

```js
// scripts/migrate-deploy.mjs, before resolving the URL
if (process.env.VERCEL_ENV === "preview" && process.env.RUN_MIGRATIONS !== "true") {
  console.log("migrate-deploy: skipped on a preview build (set RUN_MIGRATIONS=true in the Preview env when it uses a Neon branch per preview)");
  process.exit(0);
}
```

Production builds and non-Vercel builds behave exactly as today. On a preview build without `RUN_MIGRATIONS=true`, migrations are skipped, so Radar pages on that preview fail until merge; nothing else changes.

**Immutability rule.** Once a migration folder has been pushed, it is never edited, because `migrate deploy` records it as applied and would never run the edit. A later schema fix gets a new `migrate diff`, from the then-current schema, in a new timestamped folder. Nobody runs `migrate dev`, `migrate deploy` or `db push` by hand.

---
## 3. Scan lifecycle and idempotency

### 3.1 State machines

```
radar_scan.status (both kinds)
  starting ──► running ──► enriching ──► finalizing ──► completed
     │  no rows     all purpose     all enrich /       ├─► partial   ≥1 run failed (any purpose)
     │  left        runs terminal   recheck runs       └─► failed    no activity/roster run processed
     │  "pending"                   terminal                         OK, budget_exceeded, no_reps
     │  (startPendingRuns OR advanceScan, whichever sees it first)
     ├── reapStaleScans, active > 4 h: abort live Apify runs (rows stay running → ingested by the poll)
     └── reapStaleScans, active > 5 h: every non-terminal run → failed "reaped";
                                       any active status → finalizing (new lock token) → finalize
  ("enriching" = author enrichment for activity scans, rep re-checks for roster scans. An activity
   scan then runs two more claimed steps before finalizing: the CEO lead dig (digPlannedAt) and the
   enrichment of the dig's new authors (digEnrichAt); section 4.8)
  The scan row and its run rows are inserted in one transaction, so a scan never exists without its rows.

radar_apify_run.status
  pending ─claim─► starting ─201─► running ─claim─► processing ─► processed   (Apify SUCCEEDED)
     ▲               │   │            ▲                  │    └──► failed     (FAILED/TIMED-OUT/ABORTED;
     └── 429 and ────┘   │            └─ release: Apify  │                     items still ingested)
         attempts < 3    │              not terminal,    │
         (or reconcile   │              ingest error or  │
          found no run)  │              deadline (offset │
                         │              kept) ───────────┘
                         ├─ 4xx other than 429, or 429 with attempts exhausted → failed (402/limit → "apify_plan_limit")
                         └─ 5xx, timeout, network (outcome unknown): stays starting, never re-POSTed;
                            webhook adopts apifyRunId; tick reconcileStart after 2 min (section 3.3)

radar_rep.status (section 3.12)
  (new) ─roster, tracked title─► active ◄──────────── restoreRep (manual) ──────────── excluded
                                   │  ▲                                                    ▲
                                   │  └─ roster again with tracked title (auto, "joined") │
          recheck: other company ──┼──► departed                                           │
          roster/recheck: untracked┼──► out_of_scope   (never for pinned reps)             │
          excludeRep (manual) ─────┴───────────────────────────────────────────────────────┘
  addRep (manual) → active + pinned.  Only "active" reps are monitored (and only if pinned or role ∈ monitoredRoles).
```

radar_ceo_lead.status (section 4.8)
  (new CEO engagement) ─► queued ─dig claimed─► digging ─finalize─► corroborated | none_found
                            │                                         (all dig runs failed: queued
                            │                                          again, at most 2 attempts)
                            ├── stored rep engagement ──────────────► corroborated
                            ├── cooldown / reps dug recently / no reps ► none_found
                            └── budget / per-scan limit: stays queued (digSkipReason) for the next scan
  none_found ── a later scan stores a rep engagement ──► corroborated
  corroborated ── every rep engagement older than corroborationWindowDays ──► none_found
  queued | none_found | corroborated ── expiresAt passed (≤ ceoActedAt + 30 d) ──► expired ── newer CEO engagement ──► queued

Every transition is an `updateMany` or `updateManyAndReturn` whose `where` includes the expected current status, plus the fencing token for locks. `count === 0` means another actor won, and the loser returns quietly. Active scan statuses are `starting|running|enriching|finalizing`. Terminal run statuses are `processed|failed`.

### 3.2 Triggers and slot keys

| Trigger | `trigger` value | slotKey | Notes |
|---|---|---|---|
| Vercel cron `0 14 * * *` (GET `/api/radar/scan`) | `cron` | `activitySlot(now)` = `activity:<PT date YYYY-MM-DD>` | 14:00 UTC is 07:00 PDT or 06:00 PST. Hobby can fire up to 59 min late; it is still the same PT date. Only on a PT weekday in `settings.scanDays`, otherwise `not_scan_day`. Rows from before this change used `activity:<date>:am\|pm`; a scheduled scan under either legacy key counts as that day's scan (`duplicate_slot`). |
| QStash schedule `CRON_TZ=America/Los_Angeles 0 7 * * *` (POST) | `qstash` | same `activitySlot(now)` | When QStash and Vercel both fire on one day, the second gets `duplicate_slot` or `scan_active`, and a 200. Same scan-day rule. |
| Tick catch-up | `catchup` | `activitySlot(now)` | Production only, cron- or QStash-triggered ticks only. It starts only on a scan day, when no activity scan exists for today's slot (or a legacy am/pm slot of today), `now ≥` the 14:00 UTC cron + 75 min, and now is within 6 h of it. |
| Manual (tRPC `runScanNow`, or bearer POST) | `manual` | `activity:manual:<ISO ms>` | Refused when the latest activity scan started less than 30 min ago (`too_soon`). |
| Roster cron `0 13 * * 1`, QStash `CRON_TZ=… 0 6 * * 1`, or catch-up | `cron` / `qstash` / `catchup` | `rosterSlot(now)` = `roster:<ISO week, PT>` | Catch-up only on Monday after 07:15 PT. |
| Roster manual | `manual` | `roster:manual:<ISO ms>` | |

`startActivityScan` checks, in order:
1. `isRadarConfigured()` (`APIFY_TOKEN` set). If not, skip with `not_configured` and the message "APIFY_TOKEN is not set: Radar scans are disabled".
1a. Automatic triggers (`cron`, `qstash`, `catchup`) only: if today's PT weekday is not in `settings.scanDays`, skip with `not_scan_day` and the message "skipped: not a scan day (Tuesday in PT; scheduled scans run Mon, Wed, Fri)." Nothing is written and no Apify run starts. If a scan already exists under today's legacy `activity:<date>:am|pm` key, skip with `duplicate_slot`. Manual scans skip this step.
2. `reapStaleScans`.
3. Automatic triggers (`cron`, `qstash`, `catchup`) only: skip with `recently_scanned` if any activity scan started within 90 min.
4. If month-to-date `sum(costUsd)` is at least `settings.monthlyBudgetUsd`, insert the scan directly as `failed` with `error='budget_exceeded'` (terminal, so it never holds the partial index; exactly one notice goes out per slot) and return skip `budget_exceeded`.
5. `syncCompetitors` (idempotent upserts).
6. Load monitored reps: `status='active' AND (pinned OR role IN settings.monitoredRoles)`, with their `radar_rep_monitor` rows. If there are none, insert the scan directly as `failed` (`error='no_reps'`) and return skip `no_reps`.
7. Plan (`planActivityRuns`, section 5 WP2).
8. In **one** `$transaction`, insert the scan row (`status='starting'`) and all its run rows (`createRunRows(tx, scanId, runs)`). On P2002, re-query by slotKey: if found, return `duplicate_slot`, otherwise `scan_active`. Do not depend on `meta.target`, which differs under driver adapters. Any other error rolls back both, so no scan is left without rows. The route returns 500, and the next trigger retries the same slot.
9. Return `started`. The caller runs `after(async () => { await startPendingRuns(scanId, { deadlineAt }); await runRadarTick({ deadlineAt, source }); })`. If `after()` dies, the next tick starts the pending rows (step 3) and `advanceScan` moves the scan out of `starting` (section 3.6).

### 3.3 Starting a run (`startRun`)

1. Claim: `updateManyAndReturn` where `id` and `status='pending'`, setting `status='starting'`, `attempts += 1` and `lockedAt=now`.
2. Build the webhook with `buildRadarWebhook({ radarRunId: row.id, attempt, requestUrl: radarRouteUrl("apify-webhook"), secret })` **only when `radarWebhooksEnabled()`**. That function is true when `NEXT_PUBLIC_APP_URL` is https with a public hostname and `RADAR_APIFY_WEBHOOK_SECRET` is set (section 5 WP0 `runtime.ts`). Otherwise pass `webhooks: []` and rely on tick polling, which is how local dev and the live smoke test work. The webhook's idempotencyKey is `radar-<rowId>-<attempt>`. Its payload embeds the row id, so a run whose 201 response was lost can still be matched to its row.
3. Call `startActorRun`, then handle the result:
   - **201**: update where `id`, `status='starting'` and `apifyRunId IS NULL`, setting `status='running'`, `apifyRunId`, `apifyActId = run.actId`, `datasetId`, `startedAt` and `apifyStatus`. If that matches nothing, re-read the row. If its `apifyRunId` equals ours, we are done. If it holds a **different** run (a webhook adopted another run for this row), ours is an orphan: `abortActorRun(ours)`, `getActorRun(ours)`, add its `usageTotalUsd` to the scan's `costUsd`, and log `[radar] orphan run aborted`.
   - **429 with `attempts < RADAR_TIMING.maxStartAttempts`**: set `status='pending'`, and the tick retries. A 429 is a definite rejection, so no run exists.
   - **402, or an error type mentioning a limit** (`actor-memory-limit-exceeded`, a free-run limit, a monthly usage limit): `status='failed'`, `error='apify_plan_limit'`. The scan notice says so explicitly (section 7.4).
   - A plan limit can also hit a run that started fine: the actor finishes `SUCCEEDED` with a `statusMessage` like "free user item limit exceeded" and an error row (`{ error: "Free users are limited to 10 items per run..." }`) instead of its items. `processApifyRun` detects this (`isApifyItemLimitText`), ingests whatever real items came back, and fails the run with `apify_plan_limit`. Persons that an enrichment run did not return keep their attempts, and re-check misses are not counted.
   - **Any other 4xx, or 429 with attempts exhausted**: `status='failed'` with the `error`.
   - **5xx, timeout or network error (outcome unknown)**: leave the row as `starting`. Never call start again from here: a gateway 502/504 or a lost response can arrive after Apify created and billed the run.
4. **`reconcileStart(runId)`** (tick step 5, for `starting` rows with no `apifyRunId` and `lockedAt` older than 2 min):
   - `listActorRuns(actorName, { limit: 25 })` (newest first). Keep runs with `startedAt ≥ lockedAt − 1 min` whose id is not already some row's `apifyRunId`. For each, call `getRunInput(id)` and deep-compare it with `row.input`. Each batch's input is unique (distinct profile and URL lists), so a match is exact.
   - **Match**: adopt it (same update as a 201).
   - **No match and `lockedAt` older than 10 min**: no run was ever created, so a retry is safe: `status='pending'` if `attempts < maxStartAttempts`, otherwise `failed` with `error='start_unknown'`.
   - A late webhook can still adopt a `start_unknown` row while its scan is active (section 3.4).
5. When `startPendingRuns` finishes, or stops at its deadline: `updateMany` the scan from `starting` to `running` where no row is `pending`. `advanceScan` performs the same transition, so a starter killed mid-loop cannot strand the scan.

### 3.4 Webhook delivery (`/api/radar/apify-webhook` → `handleApifyWebhook`)

1. If `RADAR_APIFY_WEBHOOK_SECRET` is unset, return 503. Read the secret from the `X-Radar-Webhook-Secret` header, which `headersTemplate` sets. Only when `RADAR_WEBHOOK_SECRET_TRANSPORT === "query"` (config fallback, section 8.2 step 9) read it from the `?s=` query parameter instead. Compare with timing-safe equality and return 401 on a mismatch.
2. Parse the body with `apifyWebhookPayloadSchema`, which restricts `radarRunId` to a cuid shape and `apifyRunId`/`datasetId` to `/^[A-Za-z0-9]{8,32}$/`. A malformed body gets **200** `{skipped:"bad_body"}`, because retrying would never succeed.
3. Look up the row by `radarRunId`, or by `apifyRunId` as a fallback. If none is found, return 200 `{skipped:"unknown_run"}`.
4. Adopt the Apify run: `updateMany` where `id`, `apifyRunId IS NULL`, and either `status='starting'` or (`status='failed' AND error='start_unknown'` while the scan is still `running`/`enriching`), setting `apifyRunId`, `datasetId` and `status='running'`.
5. If the row's `apifyRunId` differs from the payload's, return 200 `{skipped:"run_mismatch"}` and log it.
6. Return 200 `{accepted:true}`, then `after(async () => { await processApifyRun(row.id, { source: "webhook", deadlineAt }); await requestRadarTick({ delaySec: 0, reason: "webhook:" + row.id }); })`.

The payload's `status` and `datasetId` are never trusted. `processApifyRun` re-reads the run from Apify with our token, checks `run.actId`, and reads only `run.defaultDatasetId`.

### 3.5 Processing a run (`processApifyRun`)

`processApifyRun(radarRunId, { source, deadlineAt })`. `deadlineAt` is the invocation start + 270 s. Routes compute it, and the tick passes its own.

1. **Claim** with `updateManyAndReturn`. The `where` is `id`, `apifyRunId` not null, and either `status IN ('starting','running')` or (`status='processing' AND lockedAt < now-10min`). It sets `status='processing'`, `lockedBy=<uuid>`, `lockedAt=now` and `lastPolledAt=now`. If no row comes back, return `not_claimable`. **This is what makes duplicate and concurrent webhooks, and webhook-versus-tick races, safe: exactly one processor holds the row.**
2. **Check the run.** Call `getActorRun` (GET `/v2/actor-runs/{id}`). If `run.actId` differs from `row.apifyActId` (or, when that is null, from `resolveActorId(row.actorName)`), finish the row as `failed` with `error='actor_mismatch'` and ingest nothing. If the run is not terminal, release it (where `lockedBy=me`: `status='running'`, `apifyStatus`) and return `not_terminal`.
3. **Read the dataset.** Read `run.defaultDatasetId` (never the payload's or the row's `datasetId`) with `getDatasetItems`, starting at `row.processedOffset` with `limit = 500` and **without `clean=true`**. Advance with `offset += limit` (never by `items.length`), and stop when `offset >= total` (`X-Apify-Pagination-Total`), or on an empty page when `total` is null. **Ingest page by page.** After each page, in one `$transaction([...])` fenced by `lockedBy=me`:
   - set `processedOffset = offset + limit`;
   - increment the row's `itemCount` and `insertedCount`;
   - increment the scan's `itemsFetched`, `signalsInserted` and `baselineSignals`.

   A crash halfway through resumes at the last committed page. Every ingest function is idempotent per item, so a page re-read after a crash inserts nothing twice.
   - **Deadline.** Before each page, if `Date.now() > deadlineAt − 30 s`: release where `lockedBy=me` to `status='running'`, `lockedBy=null`, `lastPolledAt=null` (offset kept). Call `requestRadarTick({ delaySec: 0, reason: "resume:<runId>:<offset>" })` and return `not_terminal`. The next claim resumes at `processedOffset`.
4. **Dispatch on purpose:**

   | Purpose | Function (WP2) |
   |---|---|
   | `reactions`, `comments` | `ingestActivityItems` |
   | `enrich_authors` | `applyProfileEnrichment` |
   | `roster_sales`, `roster_leaders`, `roster_solutions` | `ingestRosterItems` |
   | `roster_recheck` | `applyRepRechecks` |

5. **Finish**, where `lockedBy=me`:
   - Set `status`: `processed` if Apify reported `SUCCEEDED`, otherwise `failed` with `error='apify <STATUS>'`. Partial data (including from runs we aborted) was still ingested.
   - Set `costUsd=usageTotalUsd`, `finishedAt` and `processedAt`, and clear `lockedBy`.
   - Atomically increment the scan's `costUsd`, and its `runsFailed` when the run failed.
   - For successful activity runs, set `radarRep.lastScannedAt` for every rep in `repIds`.
6. If any step throws, release where `lockedBy=me` back to `status='running'` (offset kept) and record `error`. The tick retries later, and the scan's 5 h ceiling bounds the retries.
7. Call `advanceScan(scanId, { deadlineAt })`.

### 3.6 Advancing and enrichment (`advanceScan`)

`advanceScan(scanId, { deadlineAt })` acts on the scan's current status:

- **`starting`**: if any run row is still `pending`, do nothing; a starter or tick step 3 owns them. Otherwise `updateMany` from `starting` to `running` where `status='starting'`, and continue with the `running` branch in the same call.
- **`running`**: if any run is still non-terminal, do nothing. Otherwise `updateMany` from `running` to `enriching`. Only the caller whose update returned `count = 1` continues:
  - **Activity scans:** select persons to enrich, up to `settings.enrichMaxPersonsPerScan`. A person qualifies when all of these hold:
    - `enrichStatus='pending'` and `enrichAttempts < 3`;
    - the person authored a `pending_enrichment` signal.

    Persons whose headline already failed the persona rule were never `pending_enrichment` (section 4.2), so no money is spent on them. This scan's persons come first, then the older backlog. Set `enrichRequestedAt`, then `planEnrichmentRuns` → `createRunRows` → `startPendingRuns`.
  - **Roster scans:** compute re-check candidates (section 3.12), then `planRecheckRuns`.
  - If nothing was planned, go straight to `finalizing` (next bullet).
- **`enriching`**: once no run is non-terminal, an **activity** scan first runs `advanceCeoLeadPhase` (section 4.8):
  1. `digPlannedAt IS NULL` → `planCeoLeadDigs`: resolve pending signals, open/refresh leads, corroborate from stored signals, then plan digs for the still-queued leads. One `$transaction` claims `digPlannedAt` (`where status='enriching' AND digPlannedAt IS NULL`), moves the dug leads `queued → digging`, inserts the dig run rows and records their ids on the leads; then `startPendingRuns`. Nothing to dig sets `digEnrichAt` too.
  2. `digEnrichAt IS NULL` (after the dig runs are terminal) → `planDigEnrichment`: enrich the dig's new authors with what is left of `enrichMaxPersonsPerScan`, claimed the same way.
  3. A failure in either step is logged and both stamps are set, so the scan is never stuck (the leads stay queued for the next scan).

  Then `updateMany` from `enriching` to `finalizing` with `lockedBy=<token>` and `lockedAt=now`. The winner calls `finalizeActivityScan` or `finalizeRosterScan`.
- **`finalizing`**: do nothing. The tick reclaims a stale lock.

### 3.7 Finalizing an activity scan

`finalizeActivityScan(scanId, lockToken, { deadlineAt })`:

1. `resolvePendingSignals({ now })` re-evaluates every `pending_enrichment` signal with `resolveSignalStatus` (section 4.2) and sets `readyAt` on rows that become ready.
2. Baseline and freshness, **per (rep, kind)**. For every activity run of this scan that is `processed` with `apifyStatus='SUCCEEDED'`, and for each rep in its `repIds`, call `markRepMonitorsSucceeded`: `createMany skipDuplicates` `{repId, kind, monitoredSince: scan.startedAt, lastSuccessAt: scan.startedAt}`, then `updateMany` `lastSuccessAt=scan.startedAt` on the existing rows. A failed run of one kind leaves only that kind's state untouched.
3. Set `asOf = new Date()`. Call `finalizeCeoLeads(scanId, asOf)` (section 4.8: open leads from CEO signals that became ready late, complete this scan's digs, re-check every watched lead, expire old ones; errors are logged, never thrown), then `recomputeTiers(asOf)` (section 4.6). This also runs for a scan that ends `failed`, so Cooled transitions keep happening.
4. Stamp publishability with `stampPublishable(asOf)`: `updateMany` signals where `status='ready'`, `isBaseline=false`, `publishableAt IS NULL`, `publishClaimToken IS NULL`, `publishedAt IS NULL` and `readyAt ≤ asOf`, setting `publishableAt=asOf`. Then count this scan's signals by status into `signalsReady` and `signalsExcluded`.
5. Where `lockedBy=token`, set the status (`completed`, `partial` or `failed`), `tiersAsOf=asOf` and `completedAt=now`, and clear `lockedBy`.
6. Publishing happens **after** the status update, outside the lock, in a fresh invocation: `requestRadarTick({ delaySec: 0, reason: "finalize:<scanId>" })`. If the self-dispatch fails (returns false), call the publish functions inline with the remaining `deadlineAt`. Every publish step claims its own rows, so concurrent ticks are safe. If anything throws, log it, and the next tick retries.

### 3.8 How a "new signal" is determined

- `ingestActivityItems` builds rows and calls `db.radarSignal.createManyAndReturn({ data, skipDuplicates: true, select: { id: true, status: true, isBaseline: true } })`. The rows returned are exactly the ones this call inserted, so they are this scan's new signals (`firstSeenScanId = scanId`). They feed `signalsInserted`, `baselineSignals` and the logs.
- Rows that conflict on `(repId, kind, externalId)` were seen in an earlier scan, or by an earlier attempt of this run, and are skipped. A reaction type change (like → celebrate) is still the same activity id and stays skipped.
- **Publish eligibility does not depend on which call inserted the row.** A signal is a publish candidate when all of these hold:
  - `status='ready'` and `qualityVerdict='signal'` (section 4.9: noise and unjudged rows are never posted one by one)
  - `isBaseline=false`, or `heldReleasedAt IS NOT NULL` (released by "Post held signals", section 4.9)
  - `publishableAt IS NOT NULL` (its tiers were finalized; section 3.7 step 4)
  - `publishClaimToken IS NULL AND publishedAt IS NULL`
- A ready signal from a scan that is still active is therefore never claimed, so the digest always describes tiers that exist and that the dashboard shows (it uses the same `tiersAsOf` as its cut-off).
- This rule covers several cases:
  - a crash after insert but before publishing;
  - a signal that only becomes ready in a later scan (late enrichment), which is still a new signal and is published after that scan's finalize;
  - a Composio or Slack outage, no sender configured, a killed function, an expired lease.
- **Age-out guard:** a candidate whose `publishableAt` is older than `settings.publishMaxAgeHours` (72) gets `publishClaimToken='skipped:stale'` and `publishClaimedAt=now`. It is not posted, which prevents a flood after a long outage or a late sender setup. It stays on the dashboard, and the settings card says how many were skipped.

### 3.9 Publishing claims (`publishPendingSignals`, `publishEscalations`, `publishScanNotice`)

**Transport.** Every message goes out through `sendRadarSlackMessage(sender, message)` (WP0 `src/server/clients/radar-slack.ts`). That function calls `getComposioForUser(sender.appUserId)` and then:

```ts
client.tools.execute("SLACK_SEND_MESSAGE", {
  userId: composioUserId,
  arguments: { channel: sender.channelId, blocks: message.blocks, fallback_text: message.fallbackText },
  dangerouslySkipVersionCheck: true,
}); // @composio/core 0.6.3: execute(slug: string, body: ToolExecuteParams, modifiers?) => Promise<{ data, error, successful, logId? }>
```

The sender is `{ appUserId: settings.slackSenderUserId, channelId: settings.slackChannelId }`. If `slackSenderUserId` is null, the publish step does nothing: no claims, and every candidate stays as it is. The dashboard warning reads "Slack publishing is paused: no sender. N signals waiting."

**Outcome classification** (`RadarSlackError.delivery`):

| Result | `delivery` | Meaning |
|---|---|---|
| `successful: true` | (resolves) | Delivered. `data.ts` (or `data.message.ts`) is kept as `publishSlackTs` when present. |
| `successful: false`, and `error` contains a known Slack error code (`SLACK_DEFINITE_ERRORS`: `channel_not_found`, `not_in_channel`, `is_archived`, `invalid_auth`, `not_authed`, `token_revoked`, `token_expired`, `account_inactive`, `missing_scope`, `no_permission`, `restricted_action`, `ratelimited`, `rate_limited`, `invalid_blocks`, `invalid_blocks_format`, `msg_too_long`, `no_text`, `invalid_arguments`) or a Composio "no connected account" message | `not_delivered` | Slack or Composio refused, and nothing was posted. |
| Thrown before any request: `getComposioForUser` threw (`TRPCError`), `ComposioNoAPIKeyError`, `ComposioConnectedAccountNotFoundError`, `ComposioToolNotFoundError`, `ComposioToolVersionRequiredError`, or a local validation failure (`invalid_local`) | `not_delivered` (code `sender_unavailable` or `invalid_local`) | Never reached Slack. |
| `successful: false` with an unrecognised error, any other thrown error (`ComposioToolExecutionError`, network), or our `sendTimeoutMs` (30 s) race timing out | `unknown` | Slack may have posted it. **Never re-sent automatically.** |

**Delivery contract.** Every Slack message goes through the same four durable states, and the rows that the message carries record which state it reached:

| State | Signal columns | Meaning | Recovery |
|---|---|---|---|
| claimed | `publishClaimToken='pub_<cuid>'`, `publishClaimedAt` (lease start) | Reserved by one publisher for one message | The lease expires after `RADAR_PUBLISH.leaseMinutes` (5). With `publishSendingAt IS NULL` the message was provably never sent, so the tick clears the token and `publishClaimedAt`, and the rows are retried. |
| sending | + `publishSendingAt` | Written immediately before the Composio call | Still unpublished after the lease means an **unknown outcome**: never re-sent, counted as `unconfirmedSlack` on the settings card, and logged. |
| published | + `publishedAt`, `publishSlackTs` | Composio returned `successful: true` | Done |
| released | token, claimedAt, sendingAt back to null | The send was definitely not delivered (`not_delivered`) | Retried by a **later** run, never in the same run |

So each signal is sent **at most once**. A signal that was never sent, or definitely not delivered, is retried until it posts or ages out, and the only possible loss (an unknown outcome) is visible.

**Signals:**

```
publishPendingSignals({ now, deadlineAt })
  settings = getRadarSettings(); if !settings.slackSenderUserId → return { paused: true, ... }
  stale: updateMany(candidates with publishableAt < now - publishMaxAgeHours) set publishClaimToken='skipped:stale', publishClaimedAt=now
  candidates = findMany(status ready, isBaseline false, publishableAt not null, publishClaimToken null, publishedAt null,
                        orderBy publishableAt asc, readyAt asc, take RADAR_PUBLISH.maxSignalsPerRun)
  meta.tierCounts and per-company tiers come from radar_company (the tiers of the latest tiersAsOf)
  messages = buildDigestMessages(group(candidates), meta)          -- pure; nothing claimed yet
  for each message, while sent < maxMessagesPerRun and Date.now() < deadlineAt - 30 s:
     token   = "pub_" + cuid()                                     -- one token per message
     claimed = updateManyAndReturn(where id IN msg.signalIds AND publishClaimToken IS NULL AND publishedAt IS NULL,
                                   data { publishClaimToken: token, publishClaimedAt: now })
     if claimed is empty: continue                                 -- another publisher took them
     if claimed ⊂ msg: msg = buildDigestMessages(group(claimed), meta)[0]   -- a subset always fits one message
     $transaction: n = updateMany(publishClaimToken = token AND publishSendingAt IS NULL) set publishSendingAt = now
                   if n.count !== claimed.length: throw LeaseLost  -- tick reset part of the claim: roll back, skip
     try { ts } = sendRadarSlackMessage(sender, msg)
       ok      → confirm: updateMany(publishClaimToken = token) set publishedAt = now, publishSlackTs = ts
                 in its OWN try, retried 3× (250 ms, 1 s, 4 s); on final failure log and leave the rows
                 "sending" (they look unknown and are never resent, which is correct: they were delivered)
                 settings.lastSlackOkAt = now, lastSlackError = null
       error.delivery "not_delivered":
                 release: updateMany(publishClaimToken = token AND publishedAt IS NULL)
                          set publishClaimToken = null, publishClaimedAt = null, publishSendingAt = null
                 settings.lastSlackError = code, lastSlackErrorAt = now; STOP the loop (no retry this run)
       error.delivery "unknown" → keep the rows as they are (sending, unpublished);
                 settings.lastSlackError = "unknown: <code>"; log; STOP the loop
     wait ≥ minIntervalMs before the next message
  scan.signalsPublished += published count (per the signals' firstSeenScanId)
```

- Two racing publishers (two ticks, or a tick and an inline finalize publish) get disjoint sets. PostgreSQL re-checks `publishClaimToken IS NULL` after waiting on the row lock, so the second `UPDATE` skips rows the first one claimed.
- The lease reset and the sending marker exclude each other. The reset requires `publishSendingAt IS NULL`, the marker requires the token that the reset clears, and both run under row locks. A publisher paused past its lease finds `n.count` short, rolls back, and does not send.
- **Lease recovery** (tick step 9): `updateMany(publishClaimToken startsWith 'pub_', publishSendingAt IS NULL, publishedAt IS NULL, publishClaimedAt < now − leaseMinutes)` sets `publishClaimToken=null` and `publishClaimedAt=null`. Rows that have `publishSendingAt`, are unpublished and are older than the lease are the only ambiguous ones. They are reported (`countUnconfirmedSlack`) and never reset. Ops query: `"publishSendingAt" IS NOT NULL AND "publishedAt" IS NULL AND "publishSendingAt" < now() - interval '5 minutes'`.

**Escalations** use the same states on `radar_company`. `alertedTier` changes **only** on confirmation, so nothing ever needs to be reverted:

- **Candidates:** `excludedAs IS NULL AND alertClaimToken IS NULL AND escalationTarget(tier, alertedTier) != null` (section 4.7). Messages are built first (`buildEscalationMessages`, ≤ 15 companies each), then each message is claimed, marked and sent on its own.
- **Claim per company:** `updateMany where id AND tier=<t> AND alertClaimToken IS NULL AND alertedTier <is current value>`, setting `alertPendingTier=t`, `alertClaimToken=token` and `alertClaimedAt=now`. Rebuild the message from the companies actually claimed.
- **Sending marker:** `updateMany(alertClaimToken=token AND alertSendingAt IS NULL) set alertSendingAt=now`, in a transaction that checks the count, as for signals.
- **Outcomes:**
  - **ok:** for each pending tier `t`, `updateMany(alertClaimToken=token AND alertPendingTier=t)` sets `alertedTier=t`, `alertedAt=now` and clears `alertPendingTier`, `alertClaimToken`, `alertClaimedAt` and `alertSendingAt`.
  - **not_delivered:** clear the pending fields where `alertClaimToken=token`, then stop.
  - **unknown:** leave the claim, then stop.
- **Lease recovery** (after `leaseMinutes`):
  - A claim with `alertSendingAt IS NULL` is cleared; it was never sent, so it is re-evaluated against the current tier.
  - A claim with `alertSendingAt` set is treated as delivered (at most once): `alertedTier=alertPendingTier`, `alertedAt=alertSendingAt`, pending fields cleared, logged as `[radar] escalation delivery unknown`.
- A concurrent `recomputeTiers` may cool the company while a claim is open. Confirmation still records what was sent, and the next recompute's Cooled sweep clears `alertedTier` again.

**Scan notices** are a list of message parts. Activity scans have one part. Roster digests (`buildRosterMessages`) may have several. Parts are sent in order and resumed by part:

1. **Claim:** `updateMany where id AND noticeSentAt IS NULL AND noticeClaimToken IS NULL` sets `noticeClaimToken='ntc_<cuid>'` and `noticeClaimedAt=now`.
2. **Build the parts.** If there are none, set `noticeSentAt=now` and `noticeClaimToken=null`, then stop.
3. **Send each part `i ≥ noticeParts`:**
   1. Mark `noticeSendingAt=now` where `noticeClaimToken=token AND noticeSendingAt IS NULL`; the count must be 1.
   2. Send.
   3. **ok:** set `noticeParts=i+1` and `noticeSendingAt=null`.
   4. **not_delivered:** release (`noticeClaimToken`, `noticeClaimedAt` and `noticeSendingAt` back to null, `noticeParts` kept) and stop.
   5. **unknown:** leave it and stop.
4. **After the last part:** set `noticeSentAt=now` and `noticeClaimToken=null`.

- **Lease recovery:**
  - `noticeSendingAt IS NULL`: release the claim. The tick resumes from `noticeParts`.
  - `noticeSendingAt` set: count that part as sent (`noticeParts += 1`, at most once), then clear `noticeSendingAt` and the claim.
- Tick step 10 retries notices with `noticeSentAt IS NULL` on terminal scans that are at most `noticeMaxAgeHours` (48) old.
- Parts must be deterministic for a given scan. They are built from the scan row, the scan's `RadarRepEvent` rows, and manual events with `at` before `completedAt`, so a resumed part `i` is the same message that would have been part `i`.

**Deadlines.** Each publish function takes `deadlineAt` and stops claiming new messages when less than 30 s remain. Unclaimed work waits for the next tick.

**Test message.** `sendSlackTest` (tRPC) calls `sendRadarSlackMessage` directly with a one-section message ("Competitor Radar test from {email}, {time PT}"). It claims nothing and updates `lastSlackOkAt` or `lastSlackError`. It is a deliberate user action, so the user sees an error toast with the code; it is never retried automatically.

### 3.10 Failure matrix

| Scenario | What happens |
|---|---|
| Duplicate webhook delivery | The second delivery finds the row `processed`. The claim count is 0, and it returns `not_claimable`. |
| Two deliveries at the same moment | Only one `UPDATE … WHERE status IN (...)` succeeds. The other gets `not_claimable`. |
| Webhook never arrives (or webhooks are off) | The next tick polls the run (`GET /v2/actor-runs/{id}`) once it is at least 2 min old and processes it. Without QStash, the next tick comes from the next cron hit, another run's webhook, or Sync now. |
| Webhook arrives before our 201 update | `handleApifyWebhook` adopts `apifyRunId` from the payload's `radarRunId`. `startRun`'s later conditional update is a no-op. |
| Start POST times out or returns 5xx | The row stays `starting` and is never re-POSTed from `startRun`. A webhook adopts the run. After 2 min the tick reconciles it by matching the INPUT record. With no match after 10 min, the row is retried safely (or failed as `start_unknown`). |
| Start returns 402 or a plan-limit error | The row is `failed` with `error='apify_plan_limit'`, and the scan notice says so (section 7.4). |
| Vercel cron and QStash both fire for one slot | Same `slotKey`: `duplicate_slot` (or `scan_active`), and a 200. |
| Hobby fires the cron 59 min late | It is still the same PT date slot, so the scan starts normally. If the catch-up started it first, the cron gets `duplicate_slot`. |
| The cron fires on a day that is not a scan day | `not_scan_day`, a 200 with "skipped: not a scan day …". No scan row, no Apify run, no Slack notice; the tick still reconciles and publishes. Catch-up does not start one either. |
| Scan route dies after inserting | Impossible by construction: the scan row and its run rows are one transaction. If `after()` dies, the next tick starts the pending rows. |
| Starter killed after its last POST | `advanceScan` treats `starting` with no pending rows as `running`. Tick step 7 also visits `starting` scans older than 15 min. |
| Processor crashes or hits its deadline mid-ingest | Deadline: the row is released with `processedOffset` kept, and a self-dispatched tick resumes it. Crash: the row stays `processing`; after 10 min the stale claim is reclaimed and resumes at `processedOffset`. Re-read items are skipped by the unique key. |
| Self-dispatch chain runs away | `X-Radar-Tick-Depth` is checked; above `RADAR_TIMING.maxTickChain` (4), `requestRadarTick` refuses and logs. The tick never self-dispatches just because work remains (only QStash delayed re-arms do). |
| Finalizer crashes | `finalizing` is stale after 15 min. The tick sets a new token and finalizes again. Each step is idempotent, and the old token can no longer write status. |
| Function killed while sending to Slack | Claims without a sending marker expire after 5 min and are retried. A message killed mid-call is the only unknown outcome. It is not re-sent and is counted on the settings card. |
| No Slack sender set | Nothing is claimed. Signals keep `publishableAt` and wait. The dashboard shows "Slack publishing is paused". After the sender is set, the next tick publishes everything still within `publishMaxAgeHours`. |
| Sender's Slack connection revoked, or sender not in the channel | Composio returns `successful:false` with `invalid_auth`, `token_revoked` or `not_in_channel`, so the result is `not_delivered`. The claim is released, `lastSlackError` is shown on the dashboard, and each later run tries again (one message, then stop). |
| Composio timeout or 5xx | Unknown outcome: no re-send, and the rows are counted as unconfirmed. |
| Partial Apify failure (one batch FAILED or TIMED-OUT) | Whatever items the batch produced are ingested. The scan ends `partial` and a notice lists the failed batches. Only that kind's baseline state for those reps is affected. |
| Missed or failed scan | The next scan's actors return each rep's most recent `maxItems` items on posts from the last month (`postedLimit: "month"`). The unique key drops everything already stored. Anything beyond `maxItems` per rep in the gap is lost; this is documented and accepted. |
| Stuck scan (Apify hangs) | After 4 h, `reapStaleScans` aborts the live runs, and the poll ingests whatever they produced. After 5 h, anything still non-terminal is failed as `reaped` and the scan is finalized. |
| A roster run fails | No departure or out-of-scope re-checks happen that week, so nobody is falsely removed. Additions and title changes seen in the successful runs still apply. |
| A roster run is truncated (Apify free plan: the employees actor returns at most 25 items per run, logs "Free users are limited up to 25 items per run" and still SUCCEEDS) | The run stays `processed` with `error='apify_plan_limit'` (or `roster_truncated` when the cause is unknown) and `totalAvailable`; the people it returned are added. Its competitors get no missing-rep re-checks that week, the scan ends `partial`, and the roster digest and the Reps view say "Roster incomplete: Apify returned N of M people (free plan caps this search at 25 per run). Upgrade Apify to load the full roster." |
| Profile re-check does not return a rep | `recheckMisses += 1`. The rep stays active and the Reps view shows "unconfirmed". |
| Deterministic ingest bug | Each tick logs the error on the run row until the 5 h ceiling fails the run. The scan goes `partial` and the notice includes the error. |

### 3.11 Activity ingest details (WP2 `ingest.ts`, called by `processApifyRun`)

`ingestActivityItems(ctx, { purpose, repIds, items, isBaseline })`. `isBaseline` comes from the run row; batches are planned homogeneous per kind and baseline state.

1. **Normalize** each item with `normalizeActivityItem(purpose, raw)` (WP1). Count skipped items by reason: `invalid_item`, `no_external_id`, `no_post_url`, `no_author`.
2. **Map to a rep**, among the run's `repIds` (one `findMany`). Use `norm.queryProfile` (`item.query.profile`) with an **exact** string match on `RadarRep.linkedinUrl`, then `normalizeProfileUrl(norm.queryProfile) === normalizeProfileUrl(rep.linkedinUrl)` as a fallback. If no rep matches, skip the item as `unmapped`. Learn missing rep fields in one batched update per page: `vanityUrl` from `norm.actorVanityUrl` and `linkedinProfileId` from `norm.actorId`, each only when null and not used by another rep.
3. **Authors.**
   - Persons: `createMany skipDuplicates` on `personKey` with `name`, `headline` (`post.author.info`), `linkedinUrl` and `publicIdentifier`. New persons are classified right away from their headline with `classifyAuthorPersona({ title: null, headline, companyName: null })`, which sets `isTechnical` and `personaReason`. A headline that hits a **hard exclusion** sets `enrichStatus='skipped'`, so the person is never enriched. Then `findMany` by key to get ids.
   - Companies: `upsertCompanies` (section 4.2).
   - Load known reps once per page (`linkedinProfileId`/`vanityUrl` → `{ repId, competitorId }`) for the `self_post`, `colleague` and `author_at_competitor` checks.
4. **Build each signal row** with `buildSignalRow` (WP1, pure):
   - `externalId = item.id` and `repIsCeo = rep.isCeo`;
   - `isBaseline` is the run's `isBaseline`, and `firstSeenAt = ctx.now`;
   - `actedAt = norm.actedAt ?? ctx.now`, with `actedAtExact = norm.actedAt != null`, clamped to at most `ctx.now`;
   - every `*Url` column is `safeLinkedinUrl(...)` output (section 4.1);
   - `status` and `excludedReason` come from `resolveSignalStatus` (section 4.2). A person whose `enrichedAt` is older than `RADAR_ENRICH.ttlDays` is reset to `enrichStatus='pending'` first;
   - `readyAt = ctx.now` when the status is ready.
5. **Insert** with `createManyAndReturn skipDuplicates` (section 3.8).

`applyProfileEnrichment(ctx, { personIds, items, runSucceeded })`. The run's `input.urls[i]` was built from person `personIds[i]`. Map each item back by `originalQuery` when it equals or contains one of the sent URLs, then by `publicIdentifier`, then by `id`.
- **Item found:**
  1. Normalize it (`normalizeProfileItem`) and take `currentPosition[0]`, falling back to the first `experience` entry with no `endDate`.
  2. Upsert the company with `upsertCompanies`. A `companyLinkedinUrl` that is a `/search/` URL becomes a `nameKey` company.
  3. Set `title`, `headline`, `companyId`, `companyName`, `location` and `isUsLocation`.
  4. Re-run `classifyAuthorPersona` with the title, and `classifyIcpBuyer`.
  5. Set `enrichStatus='enriched'` (or `'no_company'` when there is no current position) and `enrichedAt=now`.
  6. If the person row was keyed `pub:` and the profile id already exists on another row, merge: re-point `radar_signal.authorPersonId` to the surviving row inside a transaction, then delete the `pub:` row.
- **Item not found:** `enrichAttempts += 1`. At 3 attempts, set `enrichStatus` to `'failed'` if the run failed, or `'not_found'` if it succeeded.

### 3.12 Roster refresh and rep lifecycle specifics (WP2 `roster.ts`, `lifecycle.ts`)

- **Plan:** `planRosterRuns(competitorUrls)` creates four runs (`roster_sales`, `roster_leaders`, `roster_solutions`, `roster_account_mgmt`; the last one queries the Account Manager / Technical Account Manager / Customer Success Manager titles so roster coverage matches the `account_manager` role rule), each covering every active competitor's company URL in one `all_at_once` batch (section 5 WP0 `RADAR_ROSTER`).
- **`ingestRosterItems(ctx, { items })`**, one dataset page at a time with a bounded number of round trips:
  1. `normalizeRosterItem(raw)` (WP1). Pick the first `currentPositions` entry whose company matches a competitor (`matchCompetitor` by `companyId`, then the `companyLinkedinUrl` slug, then a name alias). Items with no match are skipped (`skippedNoCompetitor`). Learn the competitor's `linkedinCompanyId` when it is null.
  2. Compute `role = classifyTrackedRole(title)` and `isCeo = isCeoTitle(title)`.
  3. One `findMany` for the page: reps whose `linkedinUrl` or `linkedinProfileId` is in the page's sets, plus manually added reps whose `linkedinProfileId` is still null. A roster member that matches neither URL nor id is matched to such a manual rep when the competitor and the real name agree (exactly one candidate, name not just the URL slug), so a manual add is not duplicated under the member's URN URL.
  4. Apply `decideRosterObservation(existing, observed)` (pure, WP2 `lifecycle.ts`), which returns the rep update and the events:

     | Existing rep | Observed role | Result | Events |
     |---|---|---|---|
     | none | tracked | create `active` (`firstSeenAt=now`) | `joined` (toValue = role) |
     | none | null | skip (`skippedNotTracked`) | none |
     | `active` | tracked | refresh `title`, `role`, `isCeo`, `lastSeenInRosterAt`; clear `recheckRequestedAt` | `role_changed` (role differs), `ceo_changed` (isCeo differs) |
     | `active`, not pinned | null | `out_of_scope` | `out_of_scope` (fromValue = old role, toValue = title) |
     | `active`, pinned | null | refresh title, stay active | `role_changed` if role → null |
     | `departed` or `out_of_scope` | tracked | `active`, clear `departedAt` | `joined` (fromValue = old status) |
     | `departed` or `out_of_scope` | null | refresh title only | none |
     | `excluded` | any | refresh title and `lastSeenInRosterAt` only; **never reactivated** | none |

     Every transition back to `active` (and every move to another competitor) resets the rep's `radar_rep_monitor.monitoredSince` to null in the same transaction (the next run is a baseline, so the backlog is never posted one by one) and sets `RadarRep.signalsFromAt=now`: ingest excludes activity acted before it (`before_rep_joined`), because it belonged to another employer or role. A move writes `departed` under the old competitor and `joined` under the new one (`RadarRepEvent.competitorId`).

     New reps go in one `createMany({ skipDuplicates: true })`. Updates run in `$transaction` batches of 50. Events go in one `radarRepEvent.createMany` per page with `source: "auto"` and `scanId`.
- **Re-check candidates.** These are computed when the scan leaves `running`, and only if every roster run is `processed` with `SUCCEEDED`; otherwise no removals happen that week. A candidate is an `active` rep where:
  - `lastSeenInRosterAt` is earlier than `scan.startedAt` or null; and
  - its competitor had at least one rep seen in this scan (a guard against an empty search result), or the rep is `pinned` (pinned reps are usually not in the roster query, so they are re-checked every week); and
  - its competitor was not searched by a **truncated** roster run (`roster-truncation.ts`). A SUCCEEDED roster run is truncated when it returned fewer people than `maxItems` AND an item's `_meta.pagination.totalElements` is larger than what it returned, OR it returned exactly `RADAR_ROSTER.freePlanItemCap` (25), OR its statusMessage, an error row or (read only for a short run with no other evidence) its run log mentions the free-plan limit. People missing from a truncated search are not missing from the roster. When a truncated run's `input.companies` cannot be mapped to competitors, no re-checks happen that week.

  Take the oldest `recheckRequestedAt` first, up to `RADAR_ROSTER.recheckMaxPerScan` (200), set `recheckRequestedAt=now`, and plan `roster_recheck` runs of 50 URLs: `{ urls: [rep.linkedinUrl] }` (one field only).
- **`applyRepRechecks(ctx, { repIds, items, runSucceeded })`.** Map items back by `originalQuery` (exact normalized URL equality, never a substring), then by `id` and `publicIdentifier`; one item is assigned to at most one rep. The rep learns `linkedinProfileId` and `vanityUrl` from its profile when they are free; when the member id is already held by an unpinned roster duplicate of a pinned manual rep, the duplicate is folded into the manual rep (signals and events re-pointed, the duplicate row deleted). For each rep, `decideRecheckOutcome(rep, profile)` (pure):
  - The current position is at the rep's competitor and the title is tracked: the rep stays active. Set `lastSeenInRosterAt=now`, clear `recheckRequestedAt` and `recheckMisses`, refresh the title, role and `isCeo` (with `role_changed`/`ceo_changed` events).
  - The current position is at the competitor and the title is not tracked: if not pinned, set `out_of_scope` with an `out_of_scope` event; if pinned, stay active and refresh the title.
  - No current position at the competitor: set `departed`, `departedAt=now` and `departedToCompany = currentPosition[0]?.companyName ?? null`, with a `departed` event (toValue = the new company).
  - Not returned: `recheckMisses += 1`, and the rep stays active (shown as "unconfirmed" in the Reps view). Nobody is removed without positive evidence.
- **Manual actions** go through `applyManualRepAction` (WP2 `rep-actions.ts`), which uses the same event writer:
  - `exclude`: allowed from any status. Sets `excluded` with an `excluded` event (`source: "manual"`, `actorEmail`, toValue = the optional reason).
  - `restore`: allowed from `excluded`, `out_of_scope` or `departed`. Sets `active` with a `restored` event and resets the rep's baseline state. Restoring from `out_of_scope` also sets `pinned=true`, so the next roster run does not remove the rep again. A restored `departed` rep is still re-checked weekly and departs again if their company is still different.
  - `add`: normalize the URL to `https://www.linkedin.com/in/<slug>` (only `/in/` URLs pass `isSafeLinkedinSlug`). If a rep with that `linkedinUrl` or `vanityUrl` exists, return `CONFLICT`, unless it is `excluded`, in which case it is restored. Otherwise create it `active` and `pinned` with the given competitor, `name` (or the slug), `title`, `role = classifyTrackedRole(title)` and `addedByEmail`, plus a `joined` event (`source: "manual"`). The rep's first scan is its baseline.
- **Only `active` reps are monitored**, and only if `pinned` or `role ∈ settings.monitoredRoles`. Switching a role off in Settings stops scanning it from the next scan without changing any rep's status; switching it back on resets those reps' baseline state. Independently, a (rep, kind) whose `lastSuccessAt` is older than `RADAR_ACTIVITY.rebaselineAfterDays` (7) is planned as a baseline. Signals stay valid whatever the rep's later status, because tiering never filters on rep status.
- **`finalizeRosterScan`:** count `repsJoined`, `repsDeparted` and `repsOutOfScope` from this scan's events, set the status and `completedAt`, then `requestRadarTick({ delaySec: 0, reason: "finalize:<scanId>" })` (inline fallback as for activity scans). The tick's `publishScanNotice` sends the roster digest (section 7.3).

---
## 4. Classification and tiering (WP1, pure)

### 4.1 Normalization rules (from the live output shapes)

**Reaction item** (`harvestapi~linkedin-profile-reactions`):

| Field | Source |
|---|---|
| `externalId` | `item.id`, the reaction's own activity id (unique per reaction). It must match `/^[A-Za-z0-9:_-]{1,100}$/`, else the item is skipped as `no_external_id`. |
| `reactionType` | `parseReactionType(item.action)` using `REACTION_VERBS`: "likes this" → `like`, "loves this" → `love`, "celebrates this" → `celebrate`, "supports this" → `support`, "finds this insightful" → `insightful`, "finds this funny" → `funny`, otherwise `unknown`. |
| `reactionTarget` | `"comment"` when `item.action` matches `/comment on this/i` (e.g. "found <X>'s comment on this funny"), else `"post"`. Both are separate signals with different `externalId`s. |
| `actedAt` | `parseIsoDate(item.createdAt) ?? fromMs(item.createdAtTimestamp)`. This is the reaction time, later than `post.postedAt`. |
| `postedAt` | `parseIsoDate(post.postedAt.date) ?? fromMs(post.postedAt.timestamp)` |
| `postUrl` | `safeLinkedinUrl(post.linkedinUrl) ?? safeLinkedinUrl(post.shareLinkedinUrl) ?? safeLinkedinUrl(item.linkedinUrl)`. If none passes, skip as `no_post_url`. |
| `actionUrl` | `safeLinkedinUrl(item.linkedinUrl) ?? postUrl` |
| `postId` | `item.postId` (informational) |
| `postText` | `clampText(post.content, RADAR_TEXT_MAX)` |
| `queryProfile` | `item.query.profile`, the exact URL we sent; used for rep mapping |
| `actorId`, `actorVanityUrl` | `actor.id`; `stripQuery(safeLinkedinUrl(actor.linkedinUrl))`, accepted only when the path is `/in/<slug>` with `isSafeLinkedinSlug(slug)` |

**Comment item** (`harvestapi~linkedin-profile-comments`): the same fields, except:
- `externalId = item.id` is the comment id;
- `commentText = clampText(item.commentary, RADAR_TEXT_MAX)`;
- `actionUrl = safeLinkedinUrl(item.linkedinUrl)`, the `feed/update/urn:li:activity:<postId>?commentUrn=…` permalink, else `postUrl`;
- `reactionType` and `reactionTarget` are null.

**Author** (both kinds, `post.author`):
- `type === "company"`, or any other or missing type whose `universalName`/`linkedinUrl` names a company page: a company (page) author, with `CompanyRef = { name: author.name, universalName: author.universalName ?? companySlugFromUrl(author.linkedinUrl), linkedinCompanyId: null, linkedinUrl: canonicalCompanyUrl(slug) }`. There is no person; the signal is excluded as `company_page_post` (D7).
- Any other non-`profile` type (showcase page, group, missing type without a company page) is skipped as `no_author`, even when it has a `publicIdentifier`: only `type === "profile"` is a person.
- `type === "profile"`: a person, with:
  - `linkedinProfileId = author.id ?? author.profileId`;
  - `publicIdentifier`;
  - `name`;
  - `headline = author.info`;
  - `linkedinUrl = canonicalProfileUrl(publicIdentifier)` when the slug is safe;
  - `website` (kept in memory only, as a hint for `TECH_CONTEXT`).

  `personKey = "id:" + linkedinProfileId`, or `"pub:" + publicIdentifier`. An author with neither is skipped as `no_author`.

**Roster item** (`harvestapi~linkedin-company-employees`, Short mode): `{ id, firstName, lastName, linkedinUrl, location.linkedinText, currentPositions[] }`.
- `linkedinUrl` is **URN-style** (`https://www.linkedin.com/in/ACwAA…`), not a vanity slug. It is stored **as returned** (query string stripped) in `RadarRep.linkedinUrl` and sent verbatim in `profiles[]`.
- There is no headline in Short mode.
- A rep may have several `currentPositions` at the same company (for example after a promotion). Take the **first** one at a competitor.
- `name = [firstName, lastName].join(" ")`.

**Profile item** (`harvestapi~linkedin-profile-scraper`): `{ id, firstName, lastName, headline, linkedinUrl, publicIdentifier?, location.linkedinText, currentPosition[{ position?, companyName, companyLinkedinUrl }], experience[{ position, companyName, companyLinkedinUrl, endDate }], originalQuery }`.
- `companyLinkedinUrl` can be a **search URL** (`/search/results/all/?keywords=…`). Treat it as no company URL and key the company by `normalizeCompanyName(companyName)` (lower-case; strip punctuation, "inc", "llc", "ltd", "gmbh"; collapse whitespace).

**URL safety** (`safeLinkedinUrl(raw)`): parse with `new URL`. Require `https:` and the host `www.linkedin.com` or `linkedin.com`. Drop username and password. Re-serialise, so `<`, `>`, `|`, quotes and whitespace are percent-encoded. Return null otherwise. Profile and company URLs are only ever built from slugs that pass `isSafeLinkedinSlug` (`/^[A-Za-z0-9\-_%.]{1,100}$/`). Every `*Url` column stores sanitised output, and every UI `href` and Slack link uses those columns only.

**Profile URL normalization** (`normalizeProfileUrl`, used for rep matching and `addRep`): `https://www.linkedin.com/in/<slug>`. The rule lower-cases the host, strips the query, the hash and any trailing slash, and keeps the slug's case. URN-style slugs are case-sensitive.

**Text:** `postText`, `commentText` and `headline` are trimmed and clamped to `RADAR_TEXT_MAX` (2000).

### 4.2 Signal status resolution (`resolveSignalStatus`, pure, `exclusions.ts`)

Inputs (`SignalStatusInput`):
- `selfPost`: the author is the acting rep. The author's `linkedinProfileId` equals `rep.linkedinProfileId`, or its canonical profile URL equals `rep.vanityUrl`, or it equals the item's `actorVanityUrl`.
- `repCompetitorId`
- `authorRepCompetitorId`: when the author is any known `RadarRep` (matched by `linkedinProfileId` or `vanityUrl`, whatever their status), that rep's `competitorId`, else null.
- `authorType`: `"person" | "company"`.
- `person`: `{ enrichStatus, isTechnical, headlineExcluded }` or null. `headlineExcluded` means the headline hit a hard exclusion before enrichment, which is persisted as `enrichStatus = "skipped"`.
- `company`: `{ id, excludedAs, competitorId }` or null.

Rules, in order (the first match wins):

```
0  actedBeforeRepJoined                            → excluded / before_rep_joined
1  selfPost                                        → excluded / self_post
2  authorRepCompetitorId == repCompetitorId        → excluded / colleague
3  authorRepCompetitorId != null                   → excluded / author_at_competitor
4  authorType == "company":
     !countCompanyPagePosts                        → excluded / company_page_post   (the default: person posts only)
     company == null                               → excluded / unresolved_company
     company.excludedAs == competitor:
         company.competitorId == repCompetitorId   → excluded / colleague   (the rep's own employer's page)
         else                                      → excluded / author_at_competitor
     company.excludedAs == self                    → excluded / author_at_hydradb
     company.excludedAs == investor                → excluded / non_technical_author
     else                                          → ready
5  person:
     person.headlineExcluded                       → excluded / non_technical_author   (no enrichment spent)
     enrichStatus == pending                       → pending_enrichment / null
     enrichStatus in (failed, not_found, no_company) → excluded / unresolved_company
     company == null                               → excluded / unresolved_company
     company.excludedAs == competitor:
         company.competitorId == repCompetitorId   → excluded / colleague
         else                                      → excluded / author_at_competitor
     company.excludedAs == self                    → excluded / author_at_hydradb
     company.excludedAs == investor                → excluded / non_technical_author
     !person.isTechnical                           → excluded / non_technical_author
     else                                          → ready
```

- `excluded` is final for that row. Excluded signals are stored, never tiered, never published, and shown in the feed only with "Show excluded" (with the reason as a badge).
- **Person posts only.** `countCompanyPagePosts` comes from `RADAR_SIGNAL_RULES` in `config.ts` (default `false`; `SignalStatusInput.countCompanyPagePosts` overrides it in tests). A company-page post (Apify `post.author.type = "company"`) is stored with `companyId` set to the page's company, but it counts toward no tier, no CEO lead and no alert. Set the flag to `true` to restore the old behaviour (company pages tiered like the rows below rule 4).
- **Company identity** (`companyRefKey`) is the first of these that exists:
  - `un:<universalName lower>`;
  - `id:<linkedinCompanyId>`;
  - `name:<normalizeCompanyName(name)>`, used for search-URL and name-only companies;
  - otherwise null, which means unresolved.
- **Upsert** (`upsertCompanies`, WP2): `createMany skipDuplicates` on the three unique columns, then `findMany` with `OR` on them. Missing `universalName` or `linkedinCompanyId` values are filled in on an existing row.
- **`excludedAs`** is set at upsert by `classifyCompany(ref, competitors)`:
  - `"competitor"` when `matchCompetitor` matches (`competitorId` is set too);
  - `"self"` when `isSelfCompany` is true (`RADAR_SELF_COMPANY`);
  - `"investor"` when `isInvestorCompany` is true (`RADAR_INVESTOR_COMPANIES`: explicit slugs, plus the name pattern `/\b(ventures?|venture partners|capital|vc|fund|investments?)\b/i`);
  - null otherwise.

  `matchCompetitor` tries `linkedinCompanyId`, then `universalName`, then an exact lower-case alias. Alias matching is used only when the ref has neither a slug nor an id, because "Chroma" is ambiguous.

### 4.3 Author relevance: technical persona (`classifyAuthorPersona`, `persona.ts`)

`classifyAuthorPersona({ title, headline, companyName, website? }) → { isTechnical: boolean; reason: string; headlineExcluded: boolean }`.

Text: `full = normalizeTitle([title, headline].filter(Boolean).join(" | "))`, which lower-cases, collapses whitespace and turns "&" into "and". The keyword rules run on `t` = `full` with the employer removed from every "|" segment (" at …" / " @ …" up to the next "|"): in the live smoke test "Solutions Lead at <Something> AI" was counted technical only because of the company name. The founder rule's tech context still sees `full`. Rules, in order:

1. `AUTHOR_HARD_EXCLUDE` matches `t` → `{ isTechnical: false, reason: "exclude:<match>" }`. **Exclusion wins over inclusion.** Covers:
   - marketing, growth, brand, demand gen, content marketing, communications, PR;
   - sales, account executive, AE, SDR/BDR, business development, revenue, partnerships, sales engineer, solutions engineer, pre-sales;
   - recruiter, recruiting, talent, HR, human resources, people ops/partner;
   - finance, CFO, accountant;
   - investor, angel, venture, VC, general/managing/venture/operating partner, fund;
   - creator, influencer, content creator, podcast host, keynote speaker;
   - coach, mentor;
   - assistant, executive assistant, EA, chief of staff.

   `headlineExcluded = (title == null)` here: the decision was made from the headline alone, before enrichment.
2. `AUTHOR_TECH_INCLUDE` matches `t` → `{ true, "include:<match>" }`. Covers:
   - engineer, engineering, developer, software, programmer;
   - data (engineer, scientist, platform, architect), analytics engineer;
   - ML, machine learning, AI, artificial intelligence, LLM, GenAI, MLOps;
   - platform, infrastructure, infra, cloud, SRE, site reliability, DevOps, DevEx;
   - architect, research scientist, researcher, CTO, CIO, CDO, CAIO, chief technology/technical/data/AI/information officer;
   - VP/Head/Director of engineering/data/AI/platform, technical founder, tech lead, staff/principal/distinguished.
3. `AUTHOR_SOFT_EXCLUDE` matches (consultant, advisor, freelancer) → `{ false, "soft_exclude:<match>" }`. This rule runs after the include list, so "Data engineering consultant" is technical.
4. `FOUNDER_EXEC` (`founder|co-founder|ceo|owner|president|chief executive`) **and** `TECH_CONTEXT` (`ai|ml|data|developer|devtools|dev tools|infrastructure|database|vector|llm|genai|agents?|platform|cloud|saas|software|open source|api|security|robotics`), matched in `t`, `companyName` or the `website` host → `{ true, "founder_tech" }`.
5. Otherwise → `{ false, "no_match" }`.

Required table-driven tests, using synthetic titles:

| Input | Result |
|---|---|
| "Senior Data Engineer" | technical |
| "VP Marketing" | excluded |
| "Founder & CEO at Acme AI" (synthetic) | technical, and buyer (`founder`) when in the US |
| "Venture Capitalist \| AI content creator" | excluded |
| "Solutions Engineer at ExampleVendor" | excluded (sales) |
| "Talent Partner, Engineering" | excluded (exclusion wins) |
| "Data engineering consultant" | technical |
| "CEO at Example Bakery" | not technical (`no_match`) |
| "Staff Software Engineer" | technical |
| "Head of Growth" | excluded |

### 4.4 ICP buyer (`classifyIcpBuyer`, person level, `persona.ts`)

`classifyIcpBuyer({ title, headline, isTechnical, isUsLocation }) → { level: IcpBuyerLevel | null; isIcpBuyer: boolean }`.

- `level` is the first match in `ICP_BUYER_RULES` on `normalizeTitle(title ?? headline)`:
  - `c_level`: CTO, CIO, CDO, CAIO, CEO, or chief technology/technical/information/data/digital/AI/innovation/architecture/science officer;
  - `founder`: founder or co-founder;
  - `vp`: VP, SVP, EVP or vice president … engineering, technology, AI, ML, data, platform, infrastructure, architecture, R&D, research or software;
  - `head`: Head of AI, Head of AI Platform, Head of ML, Head of Engineering, Head of AI Innovation, AI Factory Lead, or Director … AI Innovation;
  - `senior_ic`: staff, principal or distinguished … engineer or scientist;
  - `architect`: enterprise, chief or principal architect.
- `isIcpBuyer = isTechnical && level != null && isUsLocation`. An unknown location counts as false.
- `isUsLocation(text)` tests `US_LOCATION_PATTERNS`: "United States", ", US", "USA", "U.S.", any of the 50 state names or postal abbreviations after a comma, "Washington DC", and the metro labels "San Francisco Bay Area", "Greater Seattle Area", "New York City Metropolitan Area", "Greater Boston", "Greater Chicago Area", "Los Angeles Metropolitan Area", "Austin, Texas Metropolitan Area" and "Dallas-Fort Worth Metroplex".

**Company ICP filter** (`isIcpQualifiedCompany`): if `icpFit` is set, the company qualifies when `icpFit >= 60`. If `icpFit` is null, it qualifies when `hasIcpBuyer`. The dashboard's "ICP fit only" toggle and the feed both use this filter.

### 4.5 Tracked rep roles (`classifyTrackedRole`, `isCeoTitle`, `roles.ts`)

Lower-case the title, collapse whitespace and turn "&" into "and". Then:
1. `CEO_FOUNDER_PATTERN` (`ceo|chief executive|co-?founder|founder`) → `ceo_founder`, unless `CEO_ADJACENT_EXCLUDE` matches (titles that only mention the CEO or founder: "Chief of Staff to the CEO", "EA to CEO & Founder", "Advisor to the CEO", "Deputy CEO", "Chief Executive Assistant", "Founder's Associate", "Former CEO"). It is checked first, because "Founder & Head of Sales" is a founder.
2. `REP_ROLE_EXCLUDE` matches → null. Covers intern, recruiter, talent acquisition, sales ops, revenue operations, rev ops, enablement, HR (human resources), assistant and chief of staff.
3. `REP_ROLE_SOFT_EXCLUDE` (marketing, people, talent, hr, finance, legal) → null only when the title has no sales anchor (`REP_ROLE_SALES_ANCHOR`: account executive, ae, sales, sdr, bdr, business development, account manager, gtm, go-to-market). So "Account Executive, Legal Tech" and "VP Sales & Marketing" stay tracked and "Head of Revenue Marketing" does not.
4. Otherwise the first match in `TRACKED_ROLE_RULES` wins (sales leaders also include "sales lead", "GTM lead", "commercial lead"; AEs also "enterprise sales", "sales rep(resentative)"). No match → null.

| Role | Label | Pattern (normative in `config.ts`) |
|---|---|---|
| `sales_leader` | Sales leader | `cro`, `chief (revenue\|sales\|commercial\|business\|customer) officer`, `(vp\|svp\|evp\|vice president) … (sales\|revenue\|gtm\|go-to-market\|commercial\|business development)`, `rvp\|avp\|regional/area vice president`, `sales director`, `director (of )?(sales\|enterprise sales\|commercial\|revenue\|business development)`, `head of (sales\|revenue\|gtm\|go-to-market\|commercial\|business development)` |
| `solutions_engineer` | Solutions/Sales Engineer | `(solutions?\|sales\|pre-?sales\|customer\|field) (engineer\|engineering\|architect\|consultant)` |
| `partnerships` | Partnerships | `partnerships?\|alliances?\|channel (sales\|manager\|partner)\|partner (manager\|development\|sales\|success\|lead)` |
| `sdr_bdr` | SDR/BDR | `sdr\|bdr\|sales development\|business development rep(resentative)?\|account development\|founding bdr` |
| `ae` | AE | `(enterprise\|strategic\|senior\|sr\.?\|major\|named\|global\|commercial\|mid-?market)? ?(account executive\|ae\|sales executive\|account director)`, `business development (manager\|executive\|lead\|director)`, `sales manager` |
| `account_manager` | Account Manager | `account manager\|technical account manager\|customer success manager` |
| `ceo_founder` | CEO/Founder | step 1 |

- `isCeoTitle(title)` matches `/\b(ceo|chief executive( officer)?)\b/` and not `CEO_ADJACENT_EXCLUDE` (a founder is not automatically a CEO). `RadarRep.isCeo` is recomputed on every roster observation and re-check, and copied to `RadarSignal.repIsCeo` at ingest, so only signals made while the rep was CEO open CEO leads (section 4.8).
- Live titles that must classify correctly:
  - "Strategic Account Executive" and "Senior Enterprise Account Executive" → `ae`;
  - "Head of Global Sales" and "Director of Commercial Sales & Business Development" → `sales_leader`;
  - "Account Executive" → `ae`;
  - "Founding BDR" → `sdr_bdr`.

### 4.6 Tier algorithm

```ts
// Pure (tiers.ts). `signals` = all READY signals of ONE company with firstSeenAt <= asOf.
// `ceoLeads` = that company's CORROBORATED CEO leads (section 4.8).
function computeCompanyTier(signals, asOf, ceoLeads = []): CompanyTierResult {
  const start = asOf - 30 days
  const recent = signals.filter(s => s.actedAt > start && s.actedAt <= asOf)   // (start, asOf]
  const lead = ceoLeads.filter(l => l.ceoActedAt in (start, asOf]).newest()
  if (recent.length === 0 && !lead) return { tier: "cooled", tierReason: "No competitor activity in 30 days",
                                    signals30d: 0, people30d: 0, competitors30d: [], icpBuyers30d: 0 }
  const byComp = groupBy(recent, s => s.competitorId)          // name kept per group
  const peopleOf = c => distinct(byComp[c].map(s => s.authorPersonId).filter(notNull)).size
  const competitors = keys(byComp).sort(by signal count desc, then name)
  const best = competitors.max(peopleOf)                       // tie → more signals, then name
  let tier
  if (competitors.length >= 2 || lead)           tier = "super"   // no "CEO engaged" rule any more
  else if (peopleOf(best) >= 2)                  tier = "hot"
  else                                           tier = "warm"
  const why = []
  if (competitors.length >= 2) why.push(`${competitors.length} competitors`)
  if (lead)                    why.push(lead.reason)   // "Pinecone CEO + AE Jane D. engaged here"
  if (why.length === 0)        why.push(`${nameOf(best)} reached ${n} ${n===1?"person":"people"}`)  // n = peopleOf(best)
  return { tier, tierReason: why.join(" · "),
           signals30d: recent.length,
           people30d: distinct(recent.authorPersonId non-null).size,
           competitors30d: [...competitors.map(nameOf), lead's competitor if missing],
           icpBuyers30d: distinct(recent where authorIsIcpBuyer).authorPersonId.size }
}
```

- **A competitor CEO's signal is tiered like any other signal** (it is one engagement on one person, subject to the technical-author rule). It no longer makes a company Super by itself; a **corroborated CEO lead** does, while the CEO's engagement (`ceoActedAt`) is inside the 30-day window. A lead corroborated by signals excluded only as `non_technical_author` still makes Super, even with no ready signal in the window.
- Company-page posts are excluded by default (section 4.2). With `countCompanyPagePosts` on they have `authorPersonId = null`: they count toward signals, toward the number of distinct competitors (Super) and toward Warm, but **not** toward people reached (Hot).
- The window starts exclusively. A signal exactly 30 days old is excluded; one 30 days minus 1 ms old is included.
- Only `ready` signals are tiered, and those already passed the author relevance rule.
- A rep's later status does not matter: signals made while a rep was active stay valid after they depart.

`recomputeTiers(asOf)` (WP2 `tiering.ts`, DB) runs **once per activity scan, in finalize**, and nowhere else:
1. Load ready signals with `firstSeenAt ≤ asOf AND actedAt > asOf-30d`, joined with the competitor name and `author.isIcpBuyer`, and group them by `companyId`. Load the `corroborated` CEO leads with `ceoActedAt` in the window, grouped the same way.
2. Every company that currently has `tier IS NOT NULL` but is not in those sets gets the Cooled result.
3. Aggregate across all ready signals with `firstSeenAt ≤ asOf`:
   - `lastSignalAt` and `firstSignalAt` per company, from `groupBy companyId` with `_max`/`_min` of `actedAt`;
   - `hasIcpBuyer`;
   - the rep's `lastSignalAt`, from `groupBy repId`.
4. Write only the rows that changed, in `$transaction` batches of 100. When the tier changes, set `previousTier=<old>` and `tierChangedAt=asOf`. Always set `tierComputedAt=asOf`.
5. **Alert dedupe reset:** `alertedTier = alertedTierAfterRecompute({ tier, alertedTier, alertedAt, asOf })` (section 4.7). Then run one unconditional sweep every time: `updateMany(tier='cooled' AND alertedTier IS NOT NULL) set alertedTier=null`.

### 4.7 Escalation rule

`TIER_RANK = { cooled: 0, warm: 1, hot: 2, super: 3 }` and `tierRank(null) = -1`.

```
escalationTarget(tier, alertedTier) =
  tier ∈ {hot, super} && tierRank(tier) > tierRank(alertedTier) ? tier : null

alertedTierAfterRecompute({ tier, alertedTier, alertedAt, asOf }) =
  tier == "cooled"                                                          → null
  alertedTier != null && tierRank(tier) < tierRank(alertedTier)
    && alertedAt != null && asOf - alertedAt > RADAR_TIER_RULES.windowDays  → null
  otherwise                                                                 → alertedTier
```

- **Alerts fire on:** none → Hot, none → Super, and Hot → Super.
- **No alert for:** Hot → Warm → Hot within the alert's 30-day window, or Super → Hot.
- **After Cooled,** `alertedTier` is reset, so a later return to Hot alerts again.
- **When `alertedTier` is written:** only by a confirmed escalation message, or by a lease that expired after the send began (section 3.9).
- **Order:** escalations go out before the digest in the same tick, as their own messages (section 7.2).
- **Baseline:** baseline scans do send escalations.
- **CEO leads:** a lead's corroboration is a normal none/Hot → Super escalation through this path (deduped by `alertedTier`), with the lead's reason ("Pinecone CEO + AE Jane D. engaged here") as `tierReason`.

### 4.8 CEO lead + dig (`ceo-leads.ts`, `planDigRuns` in `plan.ts`)

**Why.** In the live test every CEO like became Super, e.g. Pinecone's CEO liking a viral Chainalysis company-page news post. A CEO's engagement is a hint; the deal signal is the CEO **plus** a rep of the same competitor working the same account.

**Lead trigger** (`isCeoLeadTrigger`, pure). A signal opens or refreshes the lead for `(signal.competitorId, signal.companyId)` when all hold:
- `repIsCeo` (the rep was the competitor's CEO when the signal was ingested);
- the author is a **person** (`authorType = "person"`, `authorPersonId` set) and the company is resolved (`companyId` set);
- the row counts: `status = ready` **and** `qualityVerdict = signal` (section 4.9). Every exclusion (non-technical author, self post, colleague, competitor or HydraDB author, unresolved, company page, before the rep joined, `noise_*`), `pending_enrichment` and a row not (yet) judged signal never count. (Before D16 a CEO like on a non-technical author's post also opened a lead; it no longer does.) A lead whose triggering engagement stops counting (judged noise, e.g. by a re-check) is re-pointed at the pair's newest counted CEO engagement in the window, or expired (`retireUncountedCeoLeads`, run by the dig phase, finalize and the tick's quality step);
- the company's `excludedAs` is null (not a competitor, HydraDB or an investor; investors are excluded as `non_technical_author`, so the company is checked too);
- `actedAt` is inside the 30-day tier window (`RADAR_TIER_RULES.windowDays`): an older CEO engagement can no longer make the company Super.

**Watch** (`leadExpiresAt`). A lead is watched until `expiresAt = min(now + RADAR_CEO_LEADS.watchDays, ceoActedAt + 30 d)`, i.e. never past the end of the CEO engagement's tier window. `recomputeTiers` counts a corroborated lead only while `ceoActedAt` is inside that window, so a lead is evaluated, corroborated and announced exactly while it can make the company Super. `liveLeadWhere` (`expiresAt > now` and `ceoActedAt` inside the window) is the one filter used by evaluation, the dig phase and Slack; `expireCeoLeads` expires anything outside it.

**Corroboration** (`countsForCeoLead`, then per lead). Any signal with `competitorId = lead.competitorId`, `companyId = lead.companyId`, `repIsCeo = false`, `repId ≠ lead.ceoRepId`, a person author, `actedAt` in `(now − corroborationWindowDays, now]` (90 days), that counts (`ready` + `qualityVerdict = signal`, section 4.9). Excluded rows of any reason, noise and unjudged rows never corroborate.

**Pseudo-code** (every write is `updateMany` conditional on the status read):

```
syncCeoLeads(now, scanId):                                   // dig phase AND finalize
  for each (competitor, company) → newest trigger t:
    no lead            → createMany skipDuplicates { status: queued, ceoRepId, triggeringSignalId: t.id,
                          ceoActedAt: t.actedAt, firstSeenAt: now, expiresAt: leadExpiresAt(t.actedAt, now) }
    lead.expired && t newer → reopen as queued (fresh watch, dig fields cleared, lastDigAt KEPT)
    t newer             → refresh trigger + ceoActedAt; expiresAt = leadExpiresAt(t.actedAt, now); status unchanged

evaluateCeoLeads(now, settings, finalizingScanId?):
  leads = queued|none_found|corroborated matching liveLeadWhere(now), plus digging whose dig scan is finalizing or terminal
  for each lead:
    matches = corroborating signals (above, window counted back from now), newest first
    matches, not yet corroborated → corroborated { corroboratingSignalIds (≤ 20), tierReason "<Comp> CEO + <Role> <First L.> engaged here",
                              repsChecked, corroboratedAt; digCompletedAt when digging }
    matches, corroborated → refresh corroboratingSignalIds and tierReason (status unchanged)
    no matches, corroborated → none_found (lapsed: every rep engagement left the window; tierReason, corroboratingSignalIds,
                              corroboratedAt cleared) — no longer Super, watched like any none_found lead
    digging, a dig run completed (processed, or failed AFTER storing items: itemCount > 0, e.g. timed out or
              plan-limited mid-read) → none_found { repsChecked = reps those runs pulled, digCompletedAt,
              expiresAt = leadExpiresAt(ceoActedAt, now); lastDigAt kept }
    digging, every dig run failed before producing any item → queued again (digSkipReason dig_failed, lastDigAt cleared)
                                    while digAttempts < 2, else none_found / dig_failed
    otherwise → lastEvaluatedAt = now (none_found stays watched, no further dig spend)

planCeoLeadDigs(scanId):                                     // activity scan, enriching, all runs terminal
  resolvePendingSignals; syncCeoLeads; evaluateCeoLeads       // (a) stored signals first, no spend
  queued = queued leads matching liveLeadWhere, oldest first
  lastDigAt within digCooldownDays → none_found / cooldown (stored check only)
  group the rest by competitor (oldest lead first)
  drop reps covered by a dig run that produced data within min(RADAR_CEO_LEADS.competitorDigCooldownDays (14),
    digCooldownDays), for ANY lead of the competitor; no rep left → none_found / competitor_recently_dug
  plan = planDigRuns(groups, budget = min(digBudgetUsd, monthlyBudgetUsd − month-to-date),
                     perProfile = digMaxItemsPerProfile, maxDigs = maxDigsPerScan, batchSize = activityBatchSize)
  $transaction: claim scan.digPlannedAt; leads of dug competitors queued → digging
                { digScanId, digStartedAt, lastDigAt = now, digAttempts + 1 }; createRunRows; lead.digRunIds
  skipped: no_reps → none_found; max_digs | budget | monthly_budget → stay queued with digSkipReason
  startPendingRuns                                            // (b) the dig

finalizeCeoLeads(scanId, asOf): syncCeoLeads; evaluateCeoLeads(finalizingScanId = scanId); expire leads outside liveLeadWhere
recomputeTiers(asOf): corroborated leads with ceoActedAt in the window → Super (section 4.6); the lead's CEO and
  corroborating actedAt also count toward the company's firstSignalAt/lastSignalAt, so an account that is Super only
  through a lead (all its engagements excluded as non_technical_author) is still listed in the dashboard windows
```

**The dig.** `planDigRuns` (pure) plans one dig per competitor: its **active, monitored (pinned or role in `monitoredRoles`), non-CEO reps** of an active competitor, in `compareRepPriority` order, kept while the sum of the dig runs' Apify charge caps (`maxChargeUsd`: items × price × 1.1 headroom, rounded up to the cent per run) fits the budget that all digs of the scan share, so `digBudgetUsd` (and the monthly remainder) is a true worst case. Batches grow by 10 (like activity runs) until the whole dig phase fits `RADAR_ACTIVITY.maxConcurrentRuns` (20); digs that still do not fit wait as `max_digs`. Runs are `dig_reactions` / `dig_comments` on the normal reactions/comments actors with `{ profiles, maxItems: digMaxItemsPerProfile, postedLimit: "3months" }`, `isBaseline: true`, `competitorId` set, `maxItems`/`maxTotalChargeUsd` as for activity runs, and batch numbers per purpose across the scan. One dig covers every queued lead of that competitor. `processApifyRun` ingests them through `ingestActivityItems` (same dedupe on `(repId, kind, externalId)`): new rows are **baseline rows**, stored and tiered but never posted one by one, and counted in `radar_scan.digSignals` (not `signalsInserted`/`baselineSignals`). A dig item acted **after** the rep's last successful regular run for that kind (this scan's start when this scan's regular run succeeded, else the monitor's `lastSuccessAt`) is skipped (`digIngestCutoffs`): it is new activity that the next regular run posts normally, and storing it first as baseline would make that run drop it as a duplicate. Reps still baselining get no cutoff. Dig runs never touch `radar_rep_monitor` or `lastScannedAt`. The dig's new authors are enriched by the scan's second enrichment step (the remaining `enrichMaxPersonsPerScan`, batches of 10), and finalize re-evaluates.

**Limits** (`RadarSettings`, editable in Settings → CEO leads and digs): `corroborationWindowDays` 90, `digMaxItemsPerProfile` 50, `digCooldownDays` 30 per (competitor, company), `maxDigsPerScan` 5 (competitor pulls), `digBudgetUsd` $3 per scan (worst case of the runs' charge caps, inside `monthlyBudgetUsd`; dig runs bill to the scan's `costUsd`). Fixed parts are `RADAR_CEO_LEADS` in `config.ts` (`watchDays` 30, `digPostedLimit`, `maxDigAttempts` 2, `maxCorroboratingSignals` 20, `competitorDigCooldownDays` 14: a rep dug for one lead is not dug again for another lead of the same competitor within 14 days, or `digCooldownDays` if shorter).

**Outcomes.**
- Corroborated → the company is Super on this finalize, with the lead's reason; the escalation alert goes out through `publishEscalations` (deduped by `alertedTier`).
- Not corroborated → `none_found`. It stays a lead, is re-checked against new stored signals on every scan until `expiresAt` (at most 30 days after the CEO engagement, moved by a newer CEO engagement) without further dig spend, and flips to corroborated → Super as soon as a rep engagement appears.
- A corroborated lead is re-checked on every scan too: once its newest rep engagement is older than `corroborationWindowDays`, it goes back to `none_found` and the company is no longer Super through it (a newer CEO engagement alone does not keep it Super).
- Super through 2+ competitors and Hot are unchanged.

**Idempotency.** Leads are unique on `(competitorId, companyId)` and created with `skipDuplicates`; every transition is conditional on the status (or `ceoActedAt`) read; the dig phase and the dig enrichment are claimed once per scan (`digPlannedAt`, `digEnrichAt`) in the same transaction as their run rows; dig runs go through the normal run claims, so a duplicate webhook is processed once; Slack announcements use the claim/lease protocol (section 7.6).

### 4.9 Signal quality: noise vs signal (D16)

**Where.** Between "author resolved, ready" and tiering/publishing:
- `finalizeActivityScan` runs `runQualityStage({ scope: pending })` right after `resolvePendingSignals`, before CEO leads, `recomputeTiers` and `stampPublishable`;
- the CEO-lead dig phase (`planCeoLeadDigs`) runs it before `syncCeoLeads`, so a noise CEO like never costs a dig;
- the tick's step 9b (`runQualityMaintenance`) retries `unjudged` rows that are due (`qualityRetryAt` null or past) and runs "Re-check signals", then (when any verdict flipped) refreshes CEO leads (`finalizeCeoLeads(null, now)`), recomputes tiers as of the latest `tiersAsOf` and stamps rows that newly count (`stampNewlyCounted`). It is skipped while an activity scan is finalizing, and continues in a self-dispatched tick when it ran out of time or hit its call cap. With no scan, run or re-check active, the tick re-arms itself (`qualityRearmDelaySec`, reason `quality-retry`) for unjudged rows that are due now (10 min) or whose retry falls within a day, unless no model is configured or the 24 h budget is spent.

**Verdict columns** (`radar_signal`): `qualityVerdict` (`signal` | `noise` | `unjudged`; null = not checked yet), `qualityReason` (human-readable), `qualityStrength` (1–3 for signal), `qualitySource` (`rule` | `llm`), `qualityCheckedAt`, `qualityRetryAt` (unjudged rows are not retried before it). A `noise` row becomes `status = excluded` with `excludedReason = noise_<kind>`; `signal` and `unjudged` rows stay `ready`. Writes are guarded to `ready` or `noise_*` rows, so a final exclusion (non-technical author, colleague, …) is never touched. **Counted** = `COUNTED_SIGNAL_WHERE` = `status ready AND qualityVerdict signal`: the only rows used by `recomputeTiers` (tiers, rep `lastSignalAt`), CEO lead triggers and corroboration, the publish candidate rule (3.8), the KPI tiles, the competitor bars and the reps' 30-day counts.

**1. Deterministic rules** (`quality-rules.ts`, pure; keyword lists in `config.ts`, `QUALITY_*`). Inputs: the post text, the rep's comment, the author's enriched title (else the headline's first segment, employer stripped), company, headline and `RadarPerson.pastCompanies`. First match wins:

| # | Rule | Result |
|---|---|---|
| 0 | The post or comment addresses the classifier (`QUALITY_INJECTION_PATTERN`: an embedded `{"verdict": …}`, "ignore previous instructions", …): fail closed, the judge never sees it | `noise_suspicious` |
| 1 | Author's company is a competing AI-memory vendor (`QUALITY_MEMORY_VENDOR_COMPANIES`: cognee, mem0, zep, letta, …) | `noise_vendor` |
| 2 | Ex-colleague: an **ended** experience entry at the rep's competitor (`pastCompanies`, stored by enrichment from the profile's `experience[]` with an end date; matched by `companies.pastCompanyKeyMatches`, legal forms like Corp/B.V. ignored on both sides), an `ex-<Competitor>` / `former <Competitor>` headline, or a post that names the competitor as the author's past employer in the first person (`QUALITY_EX_EMPLOYER_POST_TEMPLATE`: "my last day at <C>", "my time at <C>", "leaving <C>", "after N years at <C>"; "after 3 years **with** <C> in production" is a customer, not an alum) | `noise_ex_colleague` |
| 3 | Title never buys (`QUALITY_NON_BUYER_TITLE_PATTERN`: writer, a bare author, professor, back-office/business analyst, pricing manager/analyst, price architecture, strategic accounts, regional president, partner manager, solution consultant, client director, customer success manager (not "customer success engineering"), field engineering, head of programming, devrel, …) | `noise_non_buyer` |
| 4 | Author works at a platform vendor/partner (`QUALITY_VENDOR_COMPANIES`: IBM, Intel, SAP, ClickHouse, Snowflake, Databricks, AWS, …): noise unless a technical **leader** posts something that is not marketing/job/award (then the judge decides) | `noise_vendor` |
| 5 | Influencer: book launch / newsletter post; a creator headline (Top Voice, podcast host, 50k followers) only on a non-leader's non-work post | `noise_influencer` |
| 6 | Job change, skipped for a funding round or launch. **Farewell** ("my last day", "farewell", "I'm leaving") → noise; a leader also announcing the next role with more than a congrats/emoji comment → judge (hint `ex_employee_possible`). **Joining** (person-and-role phrasings: "starting a new position as", "I joined X as", "I'm joining", "first week as", "the new Head of AI at", "next chapter at"; not "joining the stage/panel", not "a new chapter for our team") + an AI/data/engineering **leader** role → **signal**, strength 2 (3 for c-level): a buying-timing trigger. The role named in the post ("as VP Engineering at Acme") wins over the enriched title (stale after a move). A bare CIO/CDO at an investment firm → judge. Anyone else joining → noise, or the judge when the post is about work. A work anniversary (not a work post) → noise. A promotion (not "promoted to production") by an IC on a non-work post → noise; a leader's or a work post's → judge. Multi-language basics (it/es/pt/de/fr). | `signal` / `noise_job_change` |
| 7 | Award / recognition / certification by an IC on a non-work post (a leader's, or a team's work win like "we won the hackathon with a RAG agent" → judge) | `noise_award` |
| 8 | Personal / off-topic (sports, Olympics, charity, voting, memorials, anniversaries, family, "Bring your parents to work", "my success story", …) unless the post is about work: a launch, ≥ 3 work topics (`QUALITY_PERSONAL_ESCAPE_MIN_HITS`), or ≥ 1 for a leader. Personal phrases are removed before counting work topics ("in memory of" is not "memory"). | `noise_personal` |
| 9 | The comment is a congratulation (≤ 10 words; congrats/congratulazioni/felicidades/parabéns/glückwunsch/félicitations, 🎉), the post is not about work, and the author is not a leader | `noise_congrats` |
| 10 | The comment is generic: emoji only, a laughing quip (≤ 6 words), or ≤ 4 words all from the praise list ("Love this!", "Great post 🔥"), the post is not about work, and the author is not a leader | `noise_generic_comment` |
| — | Otherwise | undecided → judge |

"About work" = a funding round / launch (`QUALITY_FUNDING_LAUNCH_PATTERN`) or at least 2 distinct work topics (`QUALITY_TECH_TOPIC_PATTERN`): a short "Congrats!" on an AI startup's Series A goes to the judge, not to noise.

**Leader titles** (`leaderKind`): Head/VP/Director/Chief of AI, data, ML, engineering, architecture, platform, …; CTO/CIO/CDO/CAIO. A role with a non-technical function word (sales, account, marketing, partner, customer, finance, investment, diversity, operations, …) is a leader only in the tight form where the tech word follows the level directly ("VP Engineering & Operations" yes; "VP Sales, Data Platform", "Director of Sales Engineering", "Chief Investment Officer" no). A bare CIO/CDO at a company named like a fund (capital, fund, ventures, …) is ambiguous → judge.

**2. LLM judge** (`quality-judge.ts`, `quality-model.ts`). The undecided rows of one post by one author are judged **once** (key `post:<postId>|<authorPersonId>`, else the post URL). The prompt carries every undecided action on the post by that author, including rows outside the current chunk or already judged (siblings). The verdict is cached in `radar_post_verdict` (unique on the pair) with `actions`, a fingerprint of the comments and CEO actions it was made from. A later comment or CEO action that is not in the fingerprint gets the post re-judged once, and the new verdict applies to every row of the post (a CEO's "Great to have you and the Shell team!" after an AE's like that was judged noise). More likes never re-judge. A pass **claims** the cache row (`claimToken`, `claimedAt`; a claim older than `claimStaleMs` (2 min) is stale) before calling, so concurrent ticks never judge the same post twice; a post another pass is judging is left for the next pass. Model: `RADAR_QUALITY.modelId = "house/kimi-k3"` through `resolveHouseModel` (`agent/resolve-model.ts`): `MOONSHOT_API_KEY` → native `kimi-k3`, else `OPENROUTER_API_KEY` → `moonshotai/kimi-k3`; called with the AI SDK's `generateText` (`maxOutputTokens` 1500, room for reasoning tokens, `maxRetries` 0, abort on timeout). The system prompt carries `HYDRADB_ICP_SUMMARY` and treats scraped text as data; the prompt has the author's title/headline/company/location, a 1200-char post excerpt, each rep's role, action and comment, and the rules' hints. The answer must be exactly `{"verdict":"signal"|"noise","reason":"≤12 words","strength":1|2|3}` (zod; a fenced block or a `<think>` preamble is tolerated; anything else is "unreadable"). Limits: 25 s per call, 4 concurrent, 150 calls per pass, and a spend cap of `maxCostUsdPerScan` ($1) summed over the **spend ledger** `radar_judge_call` in the trailing 24 h (activity scans run at most daily, so this is the per-scan cap; re-checks share it). Every call writes a ledger row with its worst case (prompt + 1500 output tokens, about $0.007) **before** it starts (`reserved`), visible to concurrent passes, and settles it afterwards with its outcome (`ok`, `bad_output` at its token usage, `timeout` at the worst case, `call_failed` at the prompt estimate, `skipped` at 0). 3 consecutive failures trip a **breaker** that holds for the rest of the pass and pauses the model for every pass for `judgePauseMinutes` (15; `radar_settings.qualityJudgePausedUntil`). A post whose call failed or whose answer was unreadable is retried after 1 h, 6 h, then given up after `maxJudgeAttempts` (3): it stays `unjudged` ("Judge could not decide"), never posted, until a new comment or CEO action on it. The parser requires strength 1–3 for `signal` (a numeric string is accepted) and ignores the strength of `noise` (0, null or missing are fine). Judge errors are logged once per pass as sanitized classes ("APICallError 401 x3"), never messages. Cost is estimated from token usage at `inputUsdPerMTok` $1.00 / `outputUsdPerMTok` $4.00 (a conservative kimi-k3 estimate; the provider bills the owner): a call is ~900 input tokens plus ~60 answer tokens (about $0.0012), or up to ~$0.003 if the model reasons for ~500 tokens, so a scan with 100 undecided posts costs about $0.12–0.30, and a full re-check of the 119 production rows (fewer distinct posts, many decided by the rules) stays well under $0.40. A pass stops starting calls `passReserveMs` (45 s) + the usual 30 s before its caller's deadline.

**Fallback.** No key, a failure, a timeout, an unreadable answer, the breaker, the spend cap: the rows are written `unjudged` with the reason ("No judge model configured", "Judge call failed", "Judge answer unreadable", "Judge unavailable", "Judge retry scheduled", "Judge budget reached", "Judge could not decide") and `qualityRetryAt`, and they count for nothing: no tier, no lead, no Slack. A row that already has a **judge's** verdict keeps it (stale but real) rather than flipping to unjudged. Rows the pass did not reach (deadline, call cap) keep what they have and are not marked checked; the pass reports `remaining` and a continuation picks them up. The dashboard lists unjudged rows under **Unjudged**. The tick retries them when due and posts the ones that become signal. A row with no author (neither person nor company) is a final `noise_no_author`.

**3. Re-check signals** (Settings → Signal quality; `recheckSignals` mutation → `requestQualityRecheck` sets `RadarSettings.qualityRecheckRequestedAt`, then a self-dispatched tick, or `after()` inline when no public URL). Every `ready` or `noise_*` row with `qualityCheckedAt < requestedAt` is judged again in id-ordered chunks of 100, resumable across ticks; when none is left, `qualityRecheckCompletedAt` is stamped, CEO leads are refreshed and tiers recomputed. Idempotent: rules are pure and LLM verdicts come from the cache, so pressing it twice yields the same verdicts and no new judge calls; a request while one is running changes nothing (`alreadyActive`, no new tick). A noise row the rules no longer flag returns to `ready`. **Posting:** rows already in Slack are never re-posted (the publish claim is untouched, and the publisher's claim re-checks the verdict); non-baseline rows that newly count, were never made publishable and became ready within the publisher's `publishMaxAgeHours` get `publishableAt = now` and go through the normal digest. A `skipped:stale` claim and an earlier `publishableAt` are kept: the publisher's age-out applies. **Baseline rows stay held.**

**4. Post held signals** (`postHeldSignals` mutation, confirm dialog). Baseline rows (a rep's first run, CEO-lead digs) that count, were never posted or claimed and were acted on within 30 days get `heldReleasedAt = publishableAt = now`; the publish candidate rule admits them, and the normal claim protocol posts each at most once.

**5. Slack.** Each digest line gets `Strength ●●○ Solid · <reason>` (`qualityLine`). CEO-lead updates (7.6) are posted only at a **result** (`corroborated` or `none_found`), never at `queued`/`digging`, and only while the lead's triggering engagement counts.

**CEO leads and verdicts.** `retireUncountedCeoLeads` re-points or expires a lead only when its trigger is definitively out (excluded, deleted, not a CEO engagement). A trigger that is not judged yet (null) or `unjudged` (judge down, over budget, out of time) leaves the lead alone; it cannot be posted or make Super meanwhile. An expired-for-noise lead is marked `digSkipReason = trigger_noise`, and `syncCeoLeads` reopens it when a CEO engagement of the pair (even the same one) counts again. `evaluateCeoLeads` never corroborates a lead whose trigger is out, and `recomputeTiers` counts a corroborated lead only while its trigger counts.

**Past-employer backfill.** `RadarPerson.pastCompaniesAt` records when `pastCompanies` was captured. Authors enriched before it existed (null) whose ready signals are inside the tier window are re-enriched once, in the activity scan's spare enrichment slots (never ahead of a pending author, within `enrichMaxPersonsPerScan`, ~$4 per 1,000 profiles). The re-enrichment resets their ready rows' verdict to null so the quality stage re-runs the rules before the next tiers (cached judge verdicts are reused). A backfill that finds no profile is not tried again.

**6. Dashboard.** The feed has four filters (`getFeed` `filter`): **Signals** (default; counted rows with the verdict badge, strength and reason), **Unjudged**, **Noise** (every `noise_*` row with its reason, to audit) and **Excluded** (the other exclusions). Rows show `Held` (unreleased baseline) and `Posted`. Settings → **Signal quality** shows the counts, the judge model and its 24 h spend against the cap, the re-check progress, "Re-check signals" and "Post held signals (N)".

**Migration** `20261015090000_radar_signal_quality` (additive, generated offline from origin/main's schema): seven nullable columns on `radar_signal` (`qualityVerdict`, `qualityReason`, `qualityStrength`, `qualitySource`, `qualityCheckedAt`, `qualityRetryAt`, `heldReleasedAt`) + index `(status, qualityVerdict)`; `radar_person.pastCompanies TEXT[] DEFAULT '{}'` and `pastCompaniesAt`; five nullable columns on `radar_settings` (`qualityRecheckRequestedAt`, `qualityRecheckRequestedBy`, `qualityRecheckCompletedAt`, `heldSignalsReleasedAt`, `qualityJudgePausedUntil`); the new tables `radar_post_verdict` (unique `(postKey, authorPersonId)`, index `judgedAt`; `actions`, `attempts`, `lastAttemptAt`, `claimToken`, `claimedAt`) and `radar_judge_call` (the spend ledger, index `createdAt`). Existing rows start with `qualityVerdict = null`: they count for nothing until judged (the first tick after deploy judges them; press "Re-check signals" to also re-run the rules over everything). `pastCompanies` fills as authors are enriched and backfilled; until then the ex-colleague rule uses the headline and the post's own words, and a farewell post is never a leader-joining signal.

**Tests.** `quality-rules.test.ts` (every production example the owner classified, as synthetic fixtures), `quality-judge.test.ts` (parsing, timeout/failure fallback, concurrency, call and spend caps, breaker), `quality.test.ts` (AWS-like and NetBird-like cases never Super, real signals still Super and judged once per post, re-check idempotency and resumption, final exclusions untouched, cost cap, provider failure then retry, held signals), `pipeline.test.ts` (end to end: rule noise, LLM noise judged once per post, no model → unjudged → next tick judges and posts).

---
## 5. Work packages and file contracts

**Ordering.** WP0 merges first, because every other package needs the schema, `prisma generate`, the env vars, `config.ts` and `types.ts`. WP0 should take about an hour. WP1 to WP5 code against the signatures below from the start and can run in parallel.

**Files are strictly disjoint.** A package creates or edits only the files listed under it. **Every cross-package import is one of the exported signatures written in this section; nothing else may be imported across packages.** The only existing files that change:

| Package | Existing files edited |
|---|---|
| WP0 | `prisma/schema.prisma` (append), `src/env.ts`, `.env.example`, `src/server/clients/qstash.ts` (additions only), `scripts/migrate-deploy.mjs`, `vercel.json` |
| WP1 | none |
| WP2 | none |
| WP3 | `src/server/api/trpc.ts` (append `radarProcedure`), `src/server/api/root.ts` (register `radar`) |
| WP4 | `src/app/(authenticated)/dashboard/_components/dashboard-navbar.tsx` |
| WP5 | `src/server/auth.ts`, `src/app/login/page.tsx`, `src/app/login/_components/login-page.tsx`, `src/app/(authenticated)/dashboard/layout.tsx`, `README.md` (env table), `CLAUDE.md` (the Better Auth bullet only) |

**Dependency graph** (an arrow means "imports from"):

```
WP1 ──► WP0 (config, types)
WP2 ──► WP0 (config, types, runtime, settings, apify, radar-slack, qstash), WP1 (pure functions)
WP3 ──► WP0 (config, types, runtime, settings, radar-slack), WP2 (orchestration), WP5 (access)
WP4 ──► WP0 (config, types), WP3 (.schema.ts inputs, RouterOutputs["radar"]), WP5 (radarAccessDecision; canSeeRadar prop from layout)
WP5 ──► WP0 (env only)
```

**Shared rules:**
- `src/server/radar/config.ts` and `src/server/radar/types.ts` must stay **client-safe**: no `~/env`, no `~/server/clients/*`, no Node APIs. The UI imports labels and constants from them.
- Every other `src/server/radar/*` file, plus `src/server/clients/apify.ts` and `src/server/clients/radar-slack.ts`, starts with `import "server-only";`. Precedent: `src/clients/trpc/server.ts`. Vitest already aliases `server-only` to `tests/stubs/server-only.ts`.
- **No `any` or `unknown` in the code we write.** Untrusted JSON is typed as `JsonValue` and parsed with zod. The Composio response's `data` (declared `Record<string, unknown>` by the SDK) is parsed with zod at once and never passed on as `unknown`.
- No `console.log`. Use `console.info`, `console.warn` or `console.error` with the `[radar]` prefix. Never log tokens, `CRON_SECRET`, the webhook secret or Composio API keys.
- Server time formatting uses `moment-timezone` (labels such as "Oct 13, 7:00 AM PT" are computed on the server). Client code uses `~/lib/dayjs`.
- Tests sit next to their source as `*.test.ts` (vitest, node environment). They mock `~/server/clients/db`, `~/env`, `fetch` and `~/server/clients/composio` as the repo conventions describe. **Test fixtures are synthetic**: names, URLs and ids are invented (for example `Jordan Example`, `https://www.linkedin.com/in/jordan-example-0001`, `https://www.linkedin.com/company/example-ai`). Do not copy anything from the live test output.

### WP0 — Foundation

**Files:**
- `prisma/schema.prisma` (append section 2.1)
- `prisma/migrations/20261013200000_competitor_radar/migration.sql` (section 2.3)
- `src/env.ts`
- `.env.example`
- `vercel.json`
- `scripts/migrate-deploy.mjs` (preview gate, section 2.3)
- `src/server/radar/config.ts`
- `src/server/radar/types.ts`
- `src/server/radar/runtime.ts`, with `runtime.test.ts`
- `src/server/radar/settings.ts`
- `src/server/clients/apify.ts`, with `apify.test.ts`
- `src/server/clients/radar-slack.ts`, with `radar-slack.test.ts`
- `src/server/clients/qstash.ts` (additions only), with `qstash.radar.test.ts`

**`src/env.ts`.** Add each of these to `server:` as an **optional** variable with a comment block, and to `runtimeEnv`, following the QStash pattern:

```ts
APIFY_TOKEN: z.string().optional(),                 // Radar is off (fails closed) without it
RADAR_APIFY_WEBHOOK_SECRET: z.string().min(32).optional(), // webhooks off (polling only) without it
RADAR_ALLOWED_EMAIL_DOMAINS: z.string().optional(), // csv; default "hydradb.com" applied in access.ts
RADAR_ALLOWED_EMAILS: z.string().optional(),        // csv exact addresses
GOOGLE_HOSTED_DOMAIN: z.string().optional(),        // Google `hd` hint, e.g. "hydradb.com"
// Stricter auth controls from the reviewed design (WP5), all optional:
AUTH_DOMAIN_LOCK: z.enum(["true", "false"]).optional(),
AUTH_SSO_ONLY: z.enum(["true", "false"]).optional(),
SSO_VERCEL_CLIENT_ID: z.string().optional(),
SSO_VERCEL_CLIENT_SECRET: z.string().optional(),
```

`RUN_MIGRATIONS` is read from `process.env` by `scripts/migrate-deploy.mjs` only; it is not added to `env.ts`. Every other Radar tunable lives in `RadarSettings` (UI) or `config.ts` (code).

**`.env.example`.** Add a commented "Competitor Radar" block that documents each variable above, with the same wording as section 6.

**`vercel.json`.** Keep the existing crons and add three:

```json
{
  "crons": [
    { "path": "/api/cron/trustclaw", "schedule": "0 0 * * *" },
    { "path": "/api/voice/keepalive", "schedule": "0 0 * * *" },
    { "path": "/api/radar/scan", "schedule": "0 14 * * *" },
    { "path": "/api/radar/roster", "schedule": "0 13 * * 1" }
  ]
}
```

Vercel cron schedules are UTC. On Hobby each runs once a day at most and can fire **anywhere within its hour**. The slot key (section 3.2) absorbs that drift. Vercel sends `Authorization: Bearer $CRON_SECRET` on these GETs.

**`src/server/radar/types.ts`** (client-safe; imports `zod` only):

```ts
import { z } from "zod";

export type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue };

export const SIGNAL_KINDS = ["reaction", "comment"] as const;                 export type SignalKind = (typeof SIGNAL_KINDS)[number];
export const REACTION_TYPES = ["like", "celebrate", "support", "love", "insightful", "funny", "unknown"] as const;
export type ReactionType = (typeof REACTION_TYPES)[number];
export const REACTION_TARGETS = ["post", "comment"] as const;                 export type ReactionTarget = (typeof REACTION_TARGETS)[number];
export const SIGNAL_STATUSES = ["pending_enrichment", "ready", "excluded"] as const;
export type SignalStatus = (typeof SIGNAL_STATUSES)[number];
export const EXCLUDED_REASONS = ["non_technical_author", "author_at_competitor", "author_at_hydradb",
  "unresolved_company", "self_post", "colleague", "before_rep_joined"] as const;
export type ExcludedReason = (typeof EXCLUDED_REASONS)[number];
export const TIERS = ["super", "hot", "warm", "cooled"] as const;           export type Tier = (typeof TIERS)[number];
export const RADAR_WINDOWS = ["24h", "7d", "30d", "all"] as const;          export type RadarWindow = (typeof RADAR_WINDOWS)[number];
export const radarWindowSchema = z.enum(RADAR_WINDOWS);
export const SCAN_KINDS = ["activity", "roster"] as const;                  export type ScanKind = (typeof SCAN_KINDS)[number];
export const SCAN_TRIGGERS = ["cron", "qstash", "manual", "catchup"] as const; export type ScanTrigger = (typeof SCAN_TRIGGERS)[number];
export const SCAN_STATUSES = ["starting", "running", "enriching", "finalizing", "completed", "partial", "failed"] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];
export const ACTIVE_SCAN_STATUSES = ["starting", "running", "enriching", "finalizing"] as const;
export const RUN_PURPOSES = ["reactions", "comments", "enrich_authors",
  "roster_sales", "roster_leaders", "roster_solutions", "roster_account_mgmt", "roster_recheck"] as const;
export type RunPurpose = (typeof RUN_PURPOSES)[number];
export const ACTIVITY_PURPOSES = ["reactions", "comments"] as const;        export type ActivityPurpose = (typeof ACTIVITY_PURPOSES)[number];
export const ROSTER_PURPOSES = ["roster_sales", "roster_leaders", "roster_solutions", "roster_account_mgmt"] as const;
export type RosterPurpose = (typeof ROSTER_PURPOSES)[number];
export const RUN_STATUSES = ["pending", "starting", "running", "processing", "processed", "failed"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const TERMINAL_RUN_STATUSES = ["processed", "failed"] as const;
export const TRACKED_ROLES = ["ae", "sdr_bdr", "sales_leader", "account_manager", "partnerships",
  "solutions_engineer", "ceo_founder"] as const;
export type TrackedRole = (typeof TRACKED_ROLES)[number];
export const trackedRoleSchema = z.enum(TRACKED_ROLES);
export const REP_STATUSES = ["active", "departed", "out_of_scope", "excluded"] as const;
export type RepStatus = (typeof REP_STATUSES)[number];
export const REP_EVENT_TYPES = ["joined", "departed", "role_changed", "out_of_scope", "excluded", "restored", "ceo_changed"] as const;
export type RepEventType = (typeof REP_EVENT_TYPES)[number];
export const REP_EVENT_SOURCES = ["auto", "manual"] as const;               export type RepEventSource = (typeof REP_EVENT_SOURCES)[number];
export const ENRICH_STATUSES = ["pending", "enriched", "no_company", "not_found", "failed", "skipped"] as const;
export type EnrichStatus = (typeof ENRICH_STATUSES)[number];
export const ICP_BUYER_LEVELS = ["c_level", "founder", "vp", "head", "senior_ic", "architect"] as const;
export type IcpBuyerLevel = (typeof ICP_BUYER_LEVELS)[number];
export const COMPANY_EXCLUSIONS = ["competitor", "self", "investor"] as const;
export type CompanyExclusion = (typeof COMPANY_EXCLUSIONS)[number];
export const PURPOSE_KIND: Record<ActivityPurpose, SignalKind> = { reactions: "reaction", comments: "comment" };
export const TICK_SOURCES = ["cron", "qstash", "webhook", "sync", "self", "manual"] as const;
export type TickSource = (typeof TICK_SOURCES)[number];

// ---- Apify wire schemas (shapes verified live 2026-10-13): objects .passthrough(), non-identity fields .nullish() ----
const authorSchema = z.object({ id: z.string().nullish(), profileId: z.string().nullish(),
  type: z.string().nullish(), name: z.string().nullish(), publicIdentifier: z.string().nullish(),
  universalName: z.string().nullish(), linkedinUrl: z.string().nullish(), info: z.string().nullish(),
  website: z.string().nullish() }).passthrough();
const postSchema = z.object({ id: z.string().nullish(), linkedinUrl: z.string().nullish(),
  shareLinkedinUrl: z.string().nullish(), content: z.string().nullish(), author: authorSchema.nullish(),
  postedAt: z.object({ timestamp: z.number().nullish(), date: z.string().nullish() }).passthrough().nullish(),
}).passthrough();
const actorSchema = z.object({ id: z.string().nullish(), linkedinUrl: z.string().nullish(),
  name: z.string().nullish(), position: z.string().nullish() }).passthrough();
const querySchema = z.object({ profile: z.string().nullish() }).passthrough();
export const apifyReactionItemSchema = z.object({ id: z.string(), action: z.string().nullish(),
  linkedinUrl: z.string().nullish(), createdAt: z.string().nullish(), createdAtTimestamp: z.number().nullish(),
  postId: z.string().nullish(), actor: actorSchema.nullish(), post: postSchema.nullish(),
  query: querySchema.nullish() }).passthrough();
export const apifyCommentItemSchema = z.object({ id: z.string(), linkedinUrl: z.string().nullish(),
  commentary: z.string().nullish(), createdAt: z.string().nullish(), createdAtTimestamp: z.number().nullish(),
  postId: z.string().nullish(), actor: actorSchema.nullish(), post: postSchema.nullish(),
  query: querySchema.nullish() }).passthrough();
const rosterPositionSchema = z.object({ title: z.string().nullish(), companyName: z.string().nullish(),
  companyId: z.union([z.string(), z.number()]).nullish(), companyLinkedinUrl: z.string().nullish(),
  current: z.boolean().nullish() }).passthrough();
export const apifyEmployeeItemSchema = z.object({ id: z.string().nullish(), firstName: z.string().nullish(),
  lastName: z.string().nullish(), linkedinUrl: z.string().nullish(),
  location: z.object({ linkedinText: z.string().nullish() }).passthrough().nullish(),
  currentPositions: z.array(rosterPositionSchema).nullish() }).passthrough();
const profilePositionSchema = z.object({ position: z.string().nullish(), companyName: z.string().nullish(),
  companyLinkedinUrl: z.string().nullish(),
  endDate: z.union([z.string(), z.object({ text: z.string().nullish() }).passthrough()]).nullish() }).passthrough();
export const apifyProfileItemSchema = z.object({ id: z.string().nullish(), firstName: z.string().nullish(),
  lastName: z.string().nullish(), headline: z.string().nullish(), linkedinUrl: z.string().nullish(),
  publicIdentifier: z.string().nullish(),
  location: z.object({ linkedinText: z.string().nullish() }).passthrough().nullish(),
  currentPosition: z.array(profilePositionSchema).nullish(), experience: z.array(profilePositionSchema).nullish(),
  originalQuery: z.union([z.string(), z.record(z.string(), z.string())]).nullish() }).passthrough();
const apifyIdSchema = z.string().regex(/^[A-Za-z0-9]{8,32}$/);
export const apifyWebhookPayloadSchema = z.object({ radarRunId: z.string().regex(/^[a-z0-9]{20,32}$/).nullish(),
  apifyRunId: apifyIdSchema.nullish(), status: z.string().max(32).nullish(), datasetId: apifyIdSchema.nullish(),
  eventType: z.string().max(64).nullish() });
export type ApifyWebhookPayload = z.infer<typeof apifyWebhookPayloadSchema>;

// ---- Normalized shapes (produced by WP1 normalize.ts) ----
export type CompanyRef = { name: string | null; universalName: string | null;
  linkedinCompanyId: string | null; linkedinUrl: string | null };
export type PersonAuthorRef = { type: "person"; personKey: string; linkedinProfileId: string | null;
  publicIdentifier: string | null; name: string | null; headline: string | null; linkedinUrl: string | null;
  website: string | null };
export type CompanyAuthorRef = { type: "company"; company: CompanyRef };
export type AuthorRef = PersonAuthorRef | CompanyAuthorRef;
export type NormalizedActivity = {
  kind: SignalKind; externalId: string; queryProfile: string | null;
  actorId: string | null; actorVanityUrl: string | null;
  reactionType: ReactionType | null; reactionTarget: ReactionTarget | null;
  postId: string | null; postUrl: string; actionUrl: string;
  postText: string | null; commentText: string | null;
  postedAt: Date | null; actedAt: Date | null; author: AuthorRef };
export type NormalizedRosterMember = { linkedinUrl: string; linkedinProfileId: string | null; name: string;
  location: string | null;
  positions: Array<{ title: string | null; company: CompanyRef }> };   // currentPositions, in item order
export type NormalizedProfile = { linkedinProfileId: string | null; publicIdentifier: string | null;
  linkedinUrl: string | null; originalQuery: string | null; name: string | null; headline: string | null;
  currentPositions: Array<{ title: string | null; company: CompanyRef }>;   // currentPosition[], else experience without endDate
  location: string | null };
export type NormalizeResult<T> = { ok: true; value: T } | { ok: false; reason: string };
```

**`src/server/radar/config.ts`** (client-safe constants; the values are normative and **meant to be edited**):

```ts
import type { IcpBuyerLevel, RadarWindow, ReactionType, SignalKind, Tier, TrackedRole, ExcludedReason,
  RepStatus, RepEventType } from "./types";

export type CompetitorConfig = { slug: string; name: string; linkedinUrl: string; universalName: string; aliases: readonly string[] };
export const RADAR_COMPETITORS: readonly CompetitorConfig[] = [
  { slug: "onyx",        name: "Onyx",            universalName: "onyx-dot-app", linkedinUrl: "https://www.linkedin.com/company/onyx-dot-app", aliases: ["onyx", "onyx ai", "danswer"] },
  { slug: "pinecone",    name: "Pinecone",        universalName: "pinecone-io",  linkedinUrl: "https://www.linkedin.com/company/pinecone-io",  aliases: ["pinecone", "pinecone systems"] },
  { slug: "qdrant",      name: "Qdrant",          universalName: "qdrant",       linkedinUrl: "https://www.linkedin.com/company/qdrant",       aliases: ["qdrant"] },
  { slug: "weaviate",    name: "Weaviate",        universalName: "weaviate-io",  linkedinUrl: "https://www.linkedin.com/company/weaviate-io",  aliases: ["weaviate", "semi technologies"] },
  { slug: "turbopuffer", name: "Turbopuffer",     universalName: "turbopuffer",  linkedinUrl: "https://www.linkedin.com/company/turbopuffer",  aliases: ["turbopuffer"] },
  { slug: "zilliz",      name: "Zilliz (Milvus)", universalName: "zilliz",       linkedinUrl: "https://www.linkedin.com/company/zilliz",       aliases: ["zilliz", "milvus"] },
  { slug: "chroma",      name: "Chroma",          universalName: "trychroma",    linkedinUrl: "https://www.linkedin.com/company/trychroma",    aliases: ["chroma", "chromadb"] }, // NOT /company/chroma
  { slug: "tigergraph",  name: "TigerGraph",      universalName: "tigergraph",   linkedinUrl: "https://www.linkedin.com/company/tigergraph",   aliases: ["tigergraph"] },
  { slug: "neo4j",       name: "Neo4j",           universalName: "neo4j",        linkedinUrl: "https://www.linkedin.com/company/neo4j",        aliases: ["neo4j"] },
  { slug: "memgraph",    name: "Memgraph",        universalName: "memgraph",     linkedinUrl: "https://www.linkedin.com/company/memgraph",     aliases: ["memgraph"] },
];
// Verify HydraDB's LinkedIn slug on first run (runbook) and add it here.
export const RADAR_SELF_COMPANY = { name: "HydraDB", universalNames: ["hydradb"], aliases: ["hydradb", "hydra db"] } as const;
export const RADAR_INVESTOR_COMPANIES = {
  universalNames: [] as readonly string[],     // add known investor company slugs here
  namePattern: /\b(ventures?|venture partners|capital|vc|fund|investments?)\b/i,
} as const;

// Apify actors ("owner~name", used in /v2/acts/{owner~name}/runs).
export const RADAR_ACTORS = {
  reactions: "harvestapi~linkedin-profile-reactions",
  comments: "harvestapi~linkedin-profile-comments",
  employees: "harvestapi~linkedin-company-employees",
  profiles: "harvestapi~linkedin-profile-scraper",
} as const;
export type RadarActorName = (typeof RADAR_ACTORS)[keyof typeof RADAR_ACTORS];
// Pay-per-event prices verified live 2026-10-13 (per item returned).
export const RADAR_PRICES_USD = { reaction: 0.002, comment: 0.002, profile: 0.004, employee: 0.004 } as const;

export const RADAR_ACTIVITY = {
  postedLimit: "month",           // filters by the POST's date; bounds cost (FINDINGS)
  minPerProfile: 3, maxBatchSize: 100, maxConcurrentRuns: 20, runTimeoutSecs: 1800,
  chargeHeadroom: 1.1, datasetPageSize: 500,
  rebaselineAfterDays: 10,        // > the longest gap between scan days (one scan day a week = 7 d) plus drift
  // per-profile maxItems and batch size come from RadarSettings (defaults 10 and 50)
} as const;
// Profile-scraper batches are capped at 10 URLs: on the free Apify plan the actor returns one
// error row ("Free users are limited to 10 items per run") instead of any profile for larger runs
// (live smoke test 2026-10-13). Price is per profile, so this costs the same on every plan.
export const RADAR_PROFILE_SCRAPER_BATCH = 10;
export const RADAR_ENRICH = { batchSize: RADAR_PROFILE_SCRAPER_BATCH, maxAttempts: 3, ttlDays: 180, runTimeoutSecs: 1800 } as const;
// harvestapi~linkedin-profile-scraper takes ONE of urls | queries | publicIdentifiers | profileIds.
// Passing two (e.g. urls + queries) returned every profile twice in the live test: send { urls } ONLY.
export const RADAR_ROSTER = {
  profileScraperMode: "Short ($4 per 1k)", companyBatchMode: "all_at_once", runTimeoutSecs: 3600,
  queries: {
    roster_sales:     { functionIds: ["25", "4"], maxItems: 600 },          // Sales, Business Development
    roster_leaders:   { seniorityLevelIds: ["310", "320"], maxItems: 150 },  // CXO, Owner/Partner
    roster_solutions: { jobTitles: ["Solutions Engineer", "Sales Engineer", "Solutions Architect",
                        "Solutions Consultant", "Customer Engineer", "Field Engineer", "Pre-Sales Engineer"], maxItems: 200 },
  },
  recheckMaxPerScan: 200, recheckBatchSize: RADAR_PROFILE_SCRAPER_BATCH, bulkNoticeThreshold: 40,
  freePlanItemCap: 25, logMaxChars: 200_000,
} as const;

export const RADAR_TIMING = {
  timeZone: "America/Los_Angeles",
  vercelScanCronHourUtc: 14, scanHourPt: 7, vercelRosterCron: { weekdayUtc: 1, hourUtc: 13 },
  catchUpAfterMin: 75, catchUpWithinHours: 6, recentScanSkipMin: 90, manualMinIntervalMin: 30,
  processingStaleMin: 10, finalizeStaleMin: 15, maxStartAttempts: 3,
  startReconcileAfterMin: 2, startReconcileGiveUpMin: 10, startingScanStaleMin: 15,
  scanMaxAgeHours: 4, scanForceFinalizeHours: 5, runPollAfterMin: 2, runPollEveryMin: 10, runHardDeadlineGraceMin: 15,
  invocationBudgetMs: 270_000, deadlineReserveMs: 30_000, tickRearmSec: 600, noticeMaxAgeHours: 48,
  maxTickChain: 4, selfDispatchAckTimeoutMs: 5_000,
} as const;
// Created by ensureRadarSchedules() ONLY when QStash is configured (idempotent by scheduleId).
export const RADAR_QSTASH_SCHEDULES = [
  { scheduleId: "radar-activity-scan", route: "scan",   cron: "CRON_TZ=America/Los_Angeles 0 7 * * *" },   // daily; the route skips non-scan days
  { scheduleId: "radar-roster-weekly", route: "roster", cron: "CRON_TZ=America/Los_Angeles 0 6 * * 1" },
  { scheduleId: "radar-tick",          route: "tick",   cron: "*/10 * * * *" },
] as const;
export const RADAR_WEBHOOK_SECRET_TRANSPORT: "header" | "query" = "header";   // "query" only if headersTemplate is ignored (runbook)

export const RADAR_SLACK_DEFAULT_CHANNEL = { id: "C0C8Y2MECM8", label: "#competitor-radar" } as const;
export const RADAR_PUBLISH = { maxSignalsPerRun: 300, maxSignalsPerCompany: 8, targetBlocks: 45,
  maxMessageChars: 3800, maxMessagesPerRun: 8, minIntervalMs: 1100, excerptChars: 140,
  maxEscalationsPerMessage: 15, leaseMinutes: 5, confirmRetryDelaysMs: [250, 1000, 4000], sendTimeoutMs: 30_000 } as const;

export const RADAR_TIER_RULES = { windowDays: 30, superMinCompetitors: 2, hotMinPeoplePerCompetitor: 2 } as const;
export const TIER_RANK: Record<Tier, number> = { cooled: 0, warm: 1, hot: 2, super: 3 };
export const TIER_LABELS: Record<Tier, string> = { super: "Super", hot: "Hot", warm: "Warm", cooled: "Cooled" };
export const TIER_RULE_TEXT: Record<Tier, string> = {
  super: "Reps from 2 or more competitors engaged with technical people at the company, or a competitor's CEO engaged with someone there in the last 30 days AND another rep from that competitor engaged with someone there recently (90 days by default).",
  hot: "Reps from one competitor engaged with 2 or more technical people at the company.",
  warm: "One competitor engaged with one technical person.",
  cooled: "No competitor activity in 30 days. Listed under All time only." };
export const TIER_SHORT_RULE: Record<Tier, string> = { super: "2+ competitors, or a CEO lead confirmed by a rep",
  hot: "One competitor, 2+ people reached", warm: "One competitor, one person", cooled: "No activity in 30 days" };
export const RADAR_WINDOW_HOURS: Record<RadarWindow, number | null> = { "24h": 24, "7d": 168, "30d": 720, all: null };
export const RADAR_WINDOW_LABELS: Record<RadarWindow, { button: string; label: string; lead: string }> = {
  "24h": { button: "24 hours", label: "last 24 hours", lead: "In the last 24 hours" },
  "7d":  { button: "7 days",   label: "last 7 days",   lead: "In the last 7 days" },
  "30d": { button: "30 days",  label: "last 30 days",  lead: "In the last 30 days" },
  all:   { button: "All time", label: "all time",      lead: "Across all scans" } };
export const RADAR_DEFAULT_WINDOW: RadarWindow = "7d";   // not 24h: a Monday scan covers ~72h since Friday
export const ICP_FIT_THRESHOLD = 60;
export const RADAR_TEXT_MAX = 2000;

// ---- Rep roles (section 4.5). Titles are lower-cased, whitespace-collapsed, "&" → "and" before matching. ----
export const TRACKED_ROLE_LABELS: Record<TrackedRole, string> = { ae: "AE", sdr_bdr: "SDR/BDR",
  sales_leader: "Sales leader", account_manager: "Account Manager", partnerships: "Partnerships",
  solutions_engineer: "Solutions/Sales Engineer", ceo_founder: "CEO/Founder" };
export const REP_ROLE_PRIORITY: readonly TrackedRole[] = ["ceo_founder", "sales_leader", "ae", "solutions_engineer",
  "partnerships", "account_manager", "sdr_bdr"];
export const CEO_FOUNDER_PATTERN = /\b(ceo|chief executive( officer)?|co-?founder|founder)\b/;
export const CEO_PATTERN = /\b(ceo|chief executive( officer)?)\b/;
export const REP_ROLE_EXCLUDE = /\b(intern|recruit(er|ing)?|talent|sales ?ops|sales operations|revenue operations|rev ?ops|enablement|marketing|people|human resources|hr|finance|legal|assistant|chief of staff)\b/;
export const TRACKED_ROLE_RULES: ReadonlyArray<{ role: TrackedRole; pattern: RegExp }> = [
  { role: "sales_leader", pattern: /\b(cro|chief (revenue|sales|commercial|business|customer) officer|(vp|svp|evp|vice president)\b[^|]*\b(sales|revenue|gtm|go-to-market|commercial|business development)|rvp|avp|regional vice president|area vice president|regional director|sales director|director,? (of )?(\w+ )?(sales|enterprise sales|commercial|revenue|business development)|head of (\w+ )?(sales|revenue|gtm|go-to-market|commercial|business development))\b/ },
  { role: "solutions_engineer", pattern: /\b(solutions?|sales|pre-?sales|customer|field) (engineer|engineering|architect|consultant)\b/ },
  { role: "partnerships", pattern: /\b(partnerships?|alliances?|channel (sales|manager|partner)|partner (manager|development|sales|success|lead))\b/ },
  { role: "sdr_bdr", pattern: /\b(sdr|bdr|sales development|business development rep(resentative)?|account development)\b/ },
  { role: "ae", pattern: /\b(account executive|ae|sales executive|account director|sales manager|business development (manager|executive|lead|director))\b/ },
  { role: "account_manager", pattern: /\b(account manager|technical account manager|customer success manager)\b/ },
];

// ---- Author relevance (section 4.3). Exclusion wins over inclusion. ----
export const AUTHOR_HARD_EXCLUDE = /\b(marketing|marketer|growth|brand|demand gen(eration)?|content marketing|communications|pr|public relations|sales|account executive|ae|sdr|bdr|business development|revenue|cro|cmo|gtm|go-to-market|partnerships?|sales engineer(ing)?|solutions? engineer(ing)?|pre-?sales|recruit(er|ing|ment)?|talent|hr|human resources|people (ops|operations|partner)|finance|cfo|accountant|investor|angel|venture|vc|(general|managing|venture|operating) partner|fund|creator|influencer|content creator|podcast(er| host)?|keynote speaker|coach|mentor|assistant|executive assistant|ea|chief of staff)\b/;
export const AUTHOR_TECH_INCLUDE = /\b(engineer(ing)?|eng|developer|software|programmer|data|database|dba|dbre|analytics engineer|ml|machine learning|ai|artificial intelligence|llm|genai|mlops|platform|infrastructure|infra|cloud|sre|site reliability|devops|devex|architect(ure)?|research scientist|researcher|scientist|cto|cio|cdo|caio|chief (technology|technical|data|ai|information) officer|tech lead|technical founder)\b/;
export const AUTHOR_SOFT_EXCLUDE = /\b(consultant|consulting|advisor|adviser|freelanc(e|er))\b/;
export const FOUNDER_EXEC_PATTERN = /\b(co-?founder|founder|ceo|owner|president|chief executive)\b/;
export const TECH_CONTEXT_PATTERN = /\b(ai|ml|data|developer|devtools|dev tools|infrastructure|database|vector|llm|genai|agents?|platform|cloud|saas|software|open source|api|security|robotics)\b/;

// ---- ICP buyer (section 4.4) ----
export const ICP_BUYER_RULES: ReadonlyArray<{ level: IcpBuyerLevel; pattern: RegExp }> = [
  { level: "c_level", pattern: /\b(cto|cio|cdo|caio|ceo|chief (technology|technical|information|data|digital|ai|artificial intelligence|innovation|architecture|science|scientific) officer|chief (architect|scientist))\b/ },
  { level: "founder", pattern: /\b(co-?founder|founder)\b/ },
  { level: "vp", pattern: /\b(vp|svp|evp|vice president)\b[^|]*\b(engineering|technology|ai|artificial intelligence|ml|machine learning|data|platform|infrastructure|architecture|r&d|r and d|research|software)\b/ },
  { level: "head", pattern: /\b(head of (ai|artificial intelligence|genai|generative ai|ml|machine learning)( (platform|innovation|engineering|infrastructure))?|head of (ai )?innovation|head of engineering|ai factory lead|director,? (of )?(ai|artificial intelligence) innovation)\b/ },
  { level: "senior_ic", pattern: /\b(staff|principal|distinguished)\b[^|]*\b(engineer|scientist)\b/ },
  { level: "architect", pattern: /\b(enterprise|chief|principal) architect\b/ },
];
export const US_LOCATION_PATTERNS: readonly RegExp[] = [ /\bunited states\b/i, /\busa\b/i, /\bu\.s\.a?\.?\b/i, /,\s*us$/i,
  /,\s*(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|district of columbia)\b/i,
  /,\s*(A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\b/,
  /\b(san francisco bay area|greater seattle area|new york city metropolitan area|greater boston|greater chicago area|los angeles metropolitan area|austin, texas metropolitan area|dallas-fort worth metroplex|washington dc)\b/i ];

// ---- Actions and labels ----
export const REACTION_VERBS: ReadonlyArray<{ type: ReactionType; pattern: RegExp }> = [
  { type: "celebrate", pattern: /\bcelebrates?\b/i }, { type: "support", pattern: /\bsupports?\b/i },
  { type: "love", pattern: /\bloves?\b/i }, { type: "insightful", pattern: /\binsightful\b/i },
  { type: "funny", pattern: /\bfunny\b/i }, { type: "like", pattern: /\blikes?\b/i } ];
export const ACTION_LABELS = { reaction: { like: "Liked", celebrate: "Celebrated", support: "Supported", love: "Loved",
  insightful: "Found insightful", funny: "Found funny", unknown: "Reacted" }, comment: "Commented" } as const;
export function actionLabel(kind: SignalKind, reactionType: ReactionType | null, target: "post" | "comment" | null): string;
//  comment → "Commented"; reaction → ACTION_LABELS.reaction[type ?? "unknown"] + (target === "comment" ? " a comment" : "")
export const EXCLUDED_REASON_LABELS: Record<ExcludedReason, string> = {
  non_technical_author: "Non-technical author", author_at_competitor: "Author at a competitor",
  author_at_hydradb: "Author at HydraDB", unresolved_company: "Company unknown",
  self_post: "Rep's own post", colleague: "Rep's colleague" };
export const REP_STATUS_LABELS: Record<RepStatus, string> = { active: "Active", departed: "Departed",
  out_of_scope: "Out of scope", excluded: "Removed" };
export const REP_EVENT_LABELS: Record<RepEventType, string> = { joined: "Joined", departed: "Departed",
  role_changed: "Role changed", out_of_scope: "Out of scope", excluded: "Removed", restored: "Restored",
  ceo_changed: "CEO status changed" };
```

**`src/server/radar/runtime.ts`** (server-only, with `runtime.test.ts`):

```ts
export type RadarRoute = "scan" | "roster" | "tick" | "apify-webhook";
export function isRadarConfigured(): boolean;           // !!env.APIFY_TOKEN
export const RADAR_NOT_CONFIGURED_MESSAGE: string;      // "APIFY_TOKEN is not set: Radar scans are disabled."
export function radarBaseUrl(): string | null;          // env.NEXT_PUBLIC_APP_URL without trailing "/", null when unset
export function isPublicHttpsUrl(url: string | null): boolean;
//  https: and hostname not localhost, 127.0.0.1, [::1], *.local, *.test, *.localhost, or a private IPv4 range
export function radarWebhooksEnabled(): boolean;        // isPublicHttpsUrl(radarBaseUrl()) && !!env.RADAR_APIFY_WEBHOOK_SECRET
export function radarRouteUrl(route: RadarRoute): string;   // `${radarBaseUrl()}/api/radar/${route}`; throws when base is null
export function radarDashboardUrl(p?: { company?: string; window?: RadarWindow; view?: "accounts" | "reps" | "settings" }): string;
export function radarQstashEnabled(): boolean;
//  isQstashEnabled() && isPublicHttpsUrl(radarBaseUrl()) && (!!QSTASH_CURRENT_SIGNING_KEY || !!QSTASH_NEXT_SIGNING_KEY)
export function radarCatchUpAllowed(): boolean;         // env.NODE_ENV === "production" && isPublicHttpsUrl(radarBaseUrl())
export function invocationDeadline(startedAtMs: number): number;   // startedAtMs + RADAR_TIMING.invocationBudgetMs
```

**`src/server/radar/settings.ts`** (server-only):

```ts
import type { RadarSettings } from "~/generated/prisma/client";
export type RadarSettingsRow = RadarSettings;
export async function getRadarSettings(): Promise<RadarSettingsRow>;
//  db.radarSettings.upsert({ where: { id: "singleton" }, create: {}, update: {} }); schema defaults apply
export function monitoredRolesOf(s: RadarSettingsRow): TrackedRole[];   // filters unknown strings out via trackedRoleSchema
export function scanDaysOf(s: Pick<RadarSettingsRow, "scanDays">): ScanDay[];   // valid, deduped, Mon..Sun order; empty → default Mon/Wed/Fri
export async function recordSlackOutcome(o: { ok: true } | { ok: false; code: string }): Promise<void>;
//  ok → lastSlackOkAt=now, lastSlackError=null; else lastSlackError=code, lastSlackErrorAt=now
```

**`src/server/clients/apify.ts`** (`fetch`-based, following the `hydradb.ts` pattern, with every response checked by zod):

```ts
export const APIFY_BASE = "https://api.apify.com/v2";
export const APIFY_RUN_STATUSES = ["READY", "RUNNING", "SUCCEEDED", "FAILED", "TIMING-OUT", "TIMED-OUT", "ABORTING", "ABORTED"] as const;
export type ApifyRunStatus = (typeof APIFY_RUN_STATUSES)[number];
export const APIFY_TERMINAL_STATUSES: ReadonlySet<ApifyRunStatus>;   // SUCCEEDED FAILED TIMED-OUT ABORTED
export class ApifyError extends Error {
  constructor(message: string, readonly status: number | null, readonly retryable: boolean,
              readonly errorType: string | null) }
// status null = network/timeout (outcome unknown for starts); retryable = 429 | 5xx | null (GETs only).
// errorType = Apify's error.type when present. message = `Apify ${method} ${pathWithoutQuery} failed (${status})`
// + Apify's error.message; it NEVER contains the query string (webhooks= carries the secret), the token or the init.
export function isApifyPlanLimitError(e: ApifyError): boolean;   // 402, or errorType/message mentions a limit
export type ApifyRun = { id: string; actId: string; status: ApifyRunStatus; defaultDatasetId: string;
  startedAt: string; finishedAt: string | null; statusMessage: string | null; usageTotalUsd: number | null };
export type ApifyAdHocWebhook = { eventTypes: string[]; requestUrl: string; payloadTemplate: string;
  headersTemplate?: string; idempotencyKey: string; description: string };
export function buildRadarWebhook(a: { radarRunId: string; attempt: number; requestUrl: string; secret: string;
  transport: "header" | "query" }): ApifyAdHocWebhook;
//  eventTypes: ["ACTOR.RUN.SUCCEEDED","ACTOR.RUN.FAILED","ACTOR.RUN.TIMED_OUT","ACTOR.RUN.ABORTED"]
//  payloadTemplate: `{"radarRunId":"${id}","apifyRunId":{{resource.id}},"status":{{resource.status}},"datasetId":{{resource.defaultDatasetId}},"eventType":{{eventType}}}`
//  transport "header": headersTemplate = JSON.stringify({ "X-Radar-Webhook-Secret": secret })
//  transport "query":  requestUrl + "?s=" + encodeURIComponent(secret), no headersTemplate
//  idempotencyKey `radar-${id}-${attempt}`
export async function startActorRun(a: { actorName: RadarActorName; input: Record<string, JsonValue>;
  webhooks: ApifyAdHocWebhook[]; timeoutSecs: number; maxItems?: number; maxTotalChargeUsd?: number }): Promise<ApifyRun>;
//  POST /acts/{encodeURIComponent(actorName)}/runs?timeout&maxItems&maxTotalChargeUsd[&webhooks=encodeURIComponent(base64(JSON))]
//  `webhooks` omitted entirely when the array is empty. No internal retry (start is not idempotent); 30 s timeout.
export async function getActorRun(runId: string): Promise<ApifyRun>;      // GET /actor-runs/{id}; 429/5xx retried ×3 (500 ms → ×2, jitter)
export async function abortActorRun(runId: string): Promise<void>;        // POST /actor-runs/{id}/abort; 400/404 = already done → ok
export async function listActorRuns(actorName: RadarActorName, o: { limit: number }):
  Promise<Array<{ id: string; actId: string; status: ApifyRunStatus; startedAt: string }>>;  // GET /acts/{name}/runs?desc=true&limit
export async function getRunInput(runId: string): Promise<JsonValue | null>;  // GET /actor-runs/{id}/key-value-store/records/INPUT; 404 → null
export async function resolveActorId(actorName: RadarActorName): Promise<string>;  // GET /acts/{name} → data.id, cached per process
export async function getDatasetItems(datasetId: string, o: { offset: number; limit: number }):
  Promise<{ items: JsonValue[]; total: number | null }>;
//  ?offset&limit&format=json (NO clean=true: with clean/skipEmpty a page can be short while more remain);
//  total from X-Apify-Pagination-Total; 60 s timeout. The caller advances offset += limit and stops at offset >= total.
```

Every id placed in a path (`actorName`, `runId`, `datasetId`) goes through `encodeURIComponent`, so `harvestapi~linkedin-profile-reactions` stays intact. Auth is always the `Authorization: Bearer ${APIFY_TOKEN}` header, never `?token=`. Every function throws `ApifyError(RADAR_NOT_CONFIGURED_MESSAGE, null, false, "not_configured")` when the token is missing.

Tests cover:
- the shape of the `webhooks` query parameter (base64 JSON, including `headersTemplate`), and its absence when no webhooks are passed;
- error classification (`status`, `retryable`, `errorType`, and `isApifyPlanLimitError` for 402 and `actor-memory-limit-exceeded`);
- a thrown start error's message does not contain the secret or the query string;
- 429 retry on GET, and no retry on start;
- a short page followed by more items is read completely with `offset += limit`;
- the zod rejection path.

**`src/server/clients/radar-slack.ts`** (server-only; the Slack transport through Composio, per override 1):

```ts
export type SlackText = { type: "plain_text" | "mrkdwn"; text: string; emoji?: boolean; verbatim?: boolean }; // every mrkdwn block is verbatim: scraped text is never auto-linked
export type SlackBlock =
  | { type: "header"; text: { type: "plain_text"; text: string; emoji?: boolean } }
  | { type: "section"; text: SlackText; block_id?: string }
  | { type: "context"; elements: SlackText[] }
  | { type: "divider" };
export type SlackMessage = { fallbackText: string; blocks: SlackBlock[] };
export const SLACK_LIMITS = { maxBlocks: 50, maxMessageChars: 4000, sectionText: 3000, headerText: 150,
  contextElements: 10, fallbackText: 300 } as const;
export function messageCharCount(m: SlackMessage): number;   // sum of every text field in blocks + fallbackText
export function validateSlackMessage(m: SlackMessage): string | null;   // first violated SLACK_LIMITS rule, else null
export type SlackDelivery = "not_delivered" | "unknown";
export class RadarSlackError extends Error {
  constructor(message: string, readonly code: string, readonly delivery: SlackDelivery) }
export const SLACK_DEFINITE_ERRORS: ReadonlySet<string>;   // section 3.9 list
export function classifyComposioFailure(error: string | null): { code: string; delivery: SlackDelivery };
//  first SLACK_DEFINITE_ERRORS member contained in `error` → not_delivered; /no connected account|connection not found/i
//  → { "sender_unavailable", not_delivered }; otherwise { "unrecognised", unknown }
export type RadarSlackSender = { appUserId: string; channelId: string };
export async function sendRadarSlackMessage(sender: RadarSlackSender, m: SlackMessage,
  o?: { timeoutMs?: number }): Promise<{ ts: string | null }>;
//  1 validateSlackMessage → RadarSlackError("invalid_local", not_delivered)
//  2 getComposioForUser(sender.appUserId); a throw → RadarSlackError("sender_unavailable", not_delivered)
//  3 Promise.race([ client.tools.execute("SLACK_SEND_MESSAGE", { userId: composioUserId,
//        arguments: { channel: sender.channelId, blocks: m.blocks, fallback_text: m.fallbackText },
//        dangerouslySkipVersionCheck: true }), timeout(o?.timeoutMs ?? RADAR_PUBLISH.sendTimeoutMs) ])
//     thrown ComposioNoAPIKeyError | ComposioConnectedAccountNotFoundError | ComposioToolNotFoundError
//       | ComposioToolVersionRequiredError → not_delivered ("sender_unavailable" / "composio_<name>")
//     any other throw, or the timeout → RadarSlackError(code "network"|"timeout"|"composio_error", unknown)
//  4 successful === true → { ts: zod-parsed data.ts ?? data.message.ts ?? null }
//    successful === false → throw RadarSlackError(classifyComposioFailure(error))
//  Never retries. Never logs the message body or the Composio key; logs [radar] slack <code> <delivery>.
export async function checkSlackConnection(appUserId: string): Promise<{ connected: boolean; reason: string | null }>;
//  getComposioForUser → client.connectedAccounts.list({ userIds: [composioUserId], toolkitSlugs: ["slack"] })
//  → connected when any item has status "ACTIVE"; reason "no_instance" | "no_connection" | "composio_error"
```

Tests mock `~/server/clients/composio` and cover:
- the exact `execute` arguments (slug, `userId`, `channel`, `blocks` array, `fallback_text`, `dangerouslySkipVersionCheck: true`), with no `markdown_text`;
- `successful: true` returns the `ts`;
- `successful: false` with `not_in_channel` gives `not_delivered`, and with an unrecognised error gives `unknown`;
- a thrown `ComposioConnectedAccountNotFoundError` gives `not_delivered`; a thrown generic error or the timeout gives `unknown`;
- a message with 51 blocks or more than 4000 chars throws `invalid_local` without calling Composio;
- `checkSlackConnection` handles active, none and error.

**`src/server/clients/qstash.ts` additions** (existing functions unchanged; used only when QStash is configured):

```ts
export async function upsertQstashSchedule(a: { scheduleId: string; destination: string; cron: string;
  body?: string; retries?: number }): Promise<{ scheduleId: string }>;
//  POST ${QSTASH_BASE}/schedules/${encodeURIComponent(destination)} with Authorization, Content-Type: application/json,
//  Upstash-Cron, Upstash-Schedule-Id (=> upsert), Upstash-Retries (default 3). Throws on !ok.
export async function getQstashSchedule(scheduleId: string):
  Promise<{ scheduleId: string; destination: string; cron: string; isPaused: boolean } | null>;   // 404 → null
export async function publishQstashMessage(a: { destination: string; body: string; notBefore?: Date;
  deduplicationId?: string; retries?: number }): Promise<{ messageId: string } | null>;
//  POST ${QSTASH_BASE}/publish/${encodeURIComponent(destination)} with Upstash-Not-Before (unix seconds),
//  Upstash-Deduplication-Id, Upstash-Retries (default 3); 10 s timeout. null (logged) on failure or !isQstashEnabled().
```

### WP1 — Core pure logic and tests

All WP1 files live under `src/server/radar/`. They are **pure**: no db, no env, no fetch. They import only `zod`, `./types`, `./config` and each other, plus `moment-timezone` in `slack-format.ts`. Each file starts with `import "server-only";` except where noted.

**Files:**
- `linkedin.ts`, `normalize.ts`, `signal-rows.ts`, `roles.ts`, `persona.ts`, `companies.ts`, `exclusions.ts`, `tiers.ts` and `slack-format.ts`
- tests: `linkedin.test.ts`, `normalize.test.ts`, `signal-rows.test.ts`, `roles.test.ts`, `persona.test.ts`, `companies.test.ts`, `exclusions.test.ts`, `tiers.test.ts` and `slack-format.test.ts`
- `__fixtures__/{reaction,reaction-on-comment,comment,company-author,employee,profile,profile-search-url}.json`. These are **synthetic** items that follow the shapes in section 4.1 exactly, with invented names, slugs, ids and URLs.

```ts
// linkedin.ts
export function safeLinkedinUrl(raw: string | null | undefined): string | null;        // https + (www.)linkedin.com only, re-serialised; else null
export function stripQuery(url: string | null): string | null;                         // drops ?query and #hash
export function isSafeLinkedinSlug(s: string | null | undefined): boolean;             // /^[A-Za-z0-9\-_%.]{1,100}$/
export function profileSlugFromUrl(url: string | null | undefined): string | null;     // /in/<slug>, only if isSafeLinkedinSlug
export function normalizeProfileUrl(url: string | null | undefined): string | null;    // https://www.linkedin.com/in/<slug> (section 4.1)
export function canonicalProfileUrl(publicIdentifier: string): string;                 // throws unless isSafeLinkedinSlug
export function companySlugFromUrl(url: string | null | undefined): string | null;     // /company/<slug>; null for /search/ or unsafe
export function isLinkedinSearchUrl(url: string | null | undefined): boolean;
export function canonicalCompanyUrl(universalName: string): string;                    // throws unless isSafeLinkedinSlug
export function normalizeCompanyName(name: string | null | undefined): string | null;  // section 4.1
export function parseReactionType(action: string | null | undefined): ReactionType;
export function parseReactionTarget(action: string | null | undefined): ReactionTarget; // /comment on this/i → "comment"
export function clampText(s: string | null | undefined, max: number): string | null;
export function parseApifyDate(iso: string | null | undefined, ms?: number | null): Date | null;  // ISO first, then ms; null if invalid
export function isValidExternalId(id: string): boolean;                                 // /^[A-Za-z0-9:_-]{1,100}$/

// normalize.ts
export function normalizeReactionItem(raw: JsonValue): NormalizeResult<NormalizedActivity>;
export function normalizeCommentItem(raw: JsonValue): NormalizeResult<NormalizedActivity>;
export function normalizeActivityItem(purpose: ActivityPurpose, raw: JsonValue): NormalizeResult<NormalizedActivity>;
export function normalizeRosterItem(raw: JsonValue): NormalizeResult<NormalizedRosterMember>;   // employees actor
export function normalizeProfileItem(raw: JsonValue): NormalizeResult<NormalizedProfile>;       // profile scraper
//  failure reasons: "invalid_item" | "no_external_id" | "no_post_url" | "no_author" | "no_linkedin_url"

// signal-rows.ts  ("normalize items → rows")
export type SignalRowContext = { scanId: string; runId: string; now: Date; isBaseline: boolean;
  rep: { id: string; competitorId: string; isCeo: boolean };
  authorPersonId: string | null; companyId: string | null;
  status: SignalStatus; excludedReason: ExcludedReason | null };
export type SignalRowInput = {   // exactly the radar_signal columns WP2 passes to createManyAndReturn
  repId: string; competitorId: string; kind: SignalKind; externalId: string;
  reactionType: ReactionType | null; reactionTarget: ReactionTarget | null; repIsCeo: boolean;
  postId: string | null; postUrl: string; actionUrl: string; postText: string | null; commentText: string | null;
  postedAt: Date | null; actedAt: Date; actedAtExact: boolean; isBaseline: boolean;
  authorType: "person" | "company"; authorPersonId: string | null; authorName: string | null;
  authorHeadline: string | null; authorLinkedinUrl: string | null; companyId: string | null;
  status: SignalStatus; excludedReason: ExcludedReason | null; readyAt: Date | null;
  firstSeenScanId: string; firstSeenRunId: string; firstSeenAt: Date };
export function buildSignalRow(n: NormalizedActivity, c: SignalRowContext): SignalRowInput;
//  actedAt = min(n.actedAt ?? c.now, c.now); actedAtExact = n.actedAt != null; readyAt = status === "ready" ? c.now : null
export function personSeedFromAuthor(a: PersonAuthorRef): { personKey: string; linkedinProfileId: string | null;
  publicIdentifier: string | null; linkedinUrl: string | null; name: string | null; headline: string | null };
export function personEnrichUrl(p: { publicIdentifier: string | null; linkedinUrl: string | null }): string | null;
//  canonicalProfileUrl(publicIdentifier) when safe, else normalizeProfileUrl(linkedinUrl)

// roles.ts
export function normalizeTitle(t: string | null | undefined): string;   // lower-case, collapse whitespace, "&" → "and"
export function classifyTrackedRole(title: string | null | undefined): TrackedRole | null;   // section 4.5
export function isCeoTitle(title: string | null | undefined): boolean;                       // CEO_PATTERN

// persona.ts
export type PersonaResult = { isTechnical: boolean; reason: string; headlineExcluded: boolean };
export function classifyAuthorPersona(a: { title: string | null; headline: string | null;
  companyName: string | null; website?: string | null }): PersonaResult;                     // section 4.3
export function classifyIcpBuyer(a: { title: string | null; headline: string | null; isTechnical: boolean;
  isUsLocation: boolean }): { level: IcpBuyerLevel | null; isIcpBuyer: boolean };              // section 4.4
export function isUsLocation(text: string | null | undefined): boolean;
export function isIcpQualifiedCompany(c: { icpFit: number | null; hasIcpBuyer: boolean }): boolean;

// companies.ts
export type CompetitorMatcher = { id: string; slug: string; name: string; universalName: string;
  linkedinCompanyId: string | null; aliases: readonly string[] };
export function companyRefKey(ref: CompanyRef): string | null;           // "un:" | "id:" | "name:" | null (section 4.2)
export function companyRefFromPosition(p: { companyName: string | null; companyId?: string | number | null;
  companyLinkedinUrl: string | null }): CompanyRef;                       // search URL → name-only ref
export function matchCompetitor(ref: CompanyRef | null, competitors: readonly CompetitorMatcher[]): CompetitorMatcher | null;
export function isSelfCompany(ref: CompanyRef | null): boolean;
export function isInvestorCompany(ref: CompanyRef | null): boolean;
export function classifyCompany(ref: CompanyRef, competitors: readonly CompetitorMatcher[]):
  { excludedAs: CompanyExclusion | null; competitorId: string | null };

// exclusions.ts
export type SignalStatusInput = { selfPost: boolean; repCompetitorId: string; authorRepCompetitorId: string | null;
  authorType: "person" | "company";
  person: { enrichStatus: EnrichStatus; isTechnical: boolean; headlineExcluded: boolean } | null;
  company: { id: string; excludedAs: CompanyExclusion | null; competitorId: string | null } | null };
export function resolveSignalStatus(i: SignalStatusInput): { status: SignalStatus; excludedReason: ExcludedReason | null };
export function isSelfPost(a: { author: AuthorRef; rep: { linkedinProfileId: string | null; vanityUrl: string | null };
  actorVanityUrl: string | null }): boolean;

// tiers.ts
export type TierSignal = { companyId: string; competitorId: string; competitorName: string;
  authorPersonId: string | null; authorIsIcpBuyer: boolean; actedAt: Date };
export type TierCeoLead = { competitorName: string; ceoActedAt: Date; reason: string };   // corroborated leads
export type CompanyTierResult = { tier: Tier; tierReason: string; signals30d: number; people30d: number;
  competitors30d: string[]; icpBuyers30d: number };
export function tierWindowStart(asOf: Date): Date;
export function inTierWindow(actedAt: Date, asOf: Date): boolean;
export function computeCompanyTier(signals: readonly TierSignal[], asOf: Date,
  ceoLeads?: readonly TierCeoLead[]): CompanyTierResult;
export function tierRank(t: Tier | null): number;
export function escalationTarget(tier: Tier | null, alertedTier: Tier | null): "hot" | "super" | null;
export function alertedTierAfterRecompute(a: { tier: Tier; alertedTier: Tier | null; alertedAt: Date | null;
  asOf: Date }): Tier | null;

// slack-format.ts  (Block Kit builders, section 7; imports SlackMessage/SlackBlock/SLACK_LIMITS types from
//                   ~/server/clients/radar-slack — type-only import, plus the SLACK_LIMITS constant)
export type DigestSignal = { id: string; actionLabel: string; actionUrl: string; repName: string; repRoleLabel: string;
  competitorName: string; personName: string | null; personTitle: string | null; personIsIcpBuyer: boolean;
  authorIsCompany: boolean; text: string | null };
export type DigestCompany = { companyId: string; name: string; tier: Tier; tierReason: string; dashboardUrl: string; signals: DigestSignal[] };
export type DigestMeta = { scanLabel: string; dashboardUrl: string; totalSignals: number;
  tierCounts: { super: number; hot: number; warm: number } };
export function buildDigestMessages(companies: readonly DigestCompany[], meta: DigestMeta): Array<{ message: SlackMessage; signalIds: string[] }>;
export type EscalationItem = { companyId: string; name: string; fromTier: Tier | null; toTier: "hot" | "super";
  tierReason: string; people30d: number; signals30d: number; competitors30d: string[]; icpFit: number | null; dashboardUrl: string };
export function buildEscalationMessages(items: readonly EscalationItem[], meta: { dashboardUrl: string }): Array<{ message: SlackMessage; companyIds: string[] }>;
export type RosterChangeItem = { type: RepEventType; name: string; roleLabel: string | null; competitorName: string;
  linkedinUrl: string; fromValue: string | null; toValue: string | null; source: RepEventSource; actorEmail: string | null };
export function buildRosterMessages(i: { changes: readonly RosterChangeItem[];
  activeByCompetitor: ReadonlyArray<{ name: string; active: number }>; runsFailed: number; scanLabel: string;
  dashboardUrl: string }): SlackMessage[];
export type ScanNotice = { kind: ScanKind; status: ScanStatus; scanLabel: string; runsTotal: number; runsFailed: number;
  failedRuns: string[]; planLimitRuns: number; baselineSignals: number; baselineReps: number; signalsExcluded: number;
  error: string | null; nextScanLabel: string | null; dashboardUrl: string; costUsd: number };
export function buildScanNoticeMessage(n: ScanNotice): SlackMessage | null;   // null → nothing worth saying
export function buildTestMessage(a: { email: string; atLabel: string; dashboardUrl: string }): SlackMessage;
export function escapeMrkdwn(s: string): string;                              // & < >
export function slackLink(url: string | null, label: string): string;
//  `<url|label>` with the label escaped, only when url is non-null and contains no `<`, `>`, `|` or whitespace;
//  otherwise the escaped label alone (no link). URLs come only from sanitised *Url columns.
export function formatPtLabel(d: Date): string;                               // "Oct 13, 7:00 AM PT" (moment-timezone)
```

`slack-format.ts` is the only WP1 file that imports from WP0's `radar-slack.ts`, and it imports only the types and `SLACK_LIMITS`. All builders guarantee `validateSlackMessage(m) === null`: at most `RADAR_PUBLISH.targetBlocks` (45) blocks, `messageCharCount ≤ RADAR_PUBLISH.maxMessageChars` (3800), and sections at most 3000 characters. They chunk into more messages otherwise.

### WP2 — Orchestration, publishing and tests

All WP2 files are under `src/server/radar/` and are server-only. They use `db` from `~/server/clients/db`.

**Files:**
- `scan.ts`, `scan-slots.ts`, `plan.ts`, `runs.ts`, `ingest.ts`, `enrich.ts`, `roster.ts`, `lifecycle.ts`, `rep-actions.ts`, `advance.ts`, `finalize.ts`, `tiering.ts`, `tick.ts`, `dispatch.ts`, `publish.ts`, `schedules.ts`
- tests: `scan.test.ts`, `scan-slots.test.ts`, `plan.test.ts`, `runs.test.ts`, `ingest.test.ts`, `enrich.test.ts`, `roster.test.ts`, `lifecycle.test.ts`, `rep-actions.test.ts`, `advance.test.ts`, `finalize.test.ts`, `tiering.test.ts`, `tick.test.ts`, `dispatch.test.ts`, `publish.test.ts`, `schedules.test.ts`

```ts
// scan-slots.ts (pure)
export function activitySlot(now: Date): { slotKey: string; label: string };      // "activity:2026-10-14", "Oct 14 scan"
export function legacyActivitySlotKeys(now: Date): string[];                        // ["activity:<PT date>:am", "activity:<PT date>:pm"]
export function scanDayOf(now: Date): ScanDay;                                     // PT weekday code, "mon".."sun"
export function isScanDay(now: Date, scanDays: readonly ScanDay[]): boolean;
export function rosterSlot(now: Date): { slotKey: string; label: string };        // "roster:2026-W42" (ISO week in PT)
export function activitySlotCronAt(now: Date): Date;     // the 14:00 UTC cron instant of now's PT date
export function nextScheduledScanAt(now: Date, o: { qstash: boolean; scanDays: readonly ScanDay[] }): Date;  // next 14:00 UTC on a scan day; with QStash the earlier of 07:00 PT and 14:00 UTC (07:00 PDT exactly, about 06:00 PST)
export function nextScanLabel(now: Date, o: { qstash: boolean; scanDays: readonly ScanDay[] }): string;      // "about Wed, Oct 14, 7 AM PT (may start up to an hour late)"; no "about" only for the exact QStash 07:00 PDT call

// scan.ts
export type StartSkipReason = "not_configured" | "not_scan_day" | "duplicate_slot" | "scan_active" | "recently_scanned"
  | "too_soon" | "no_reps" | "budget_exceeded";
export type StartScanResult = { status: "started"; scanId: string; runsPlanned: number }
  | { status: "skipped"; reason: StartSkipReason; message: string; scanId?: string };
export async function syncCompetitors(): Promise<void>;            // upsert RADAR_COMPETITORS by slug
export async function reapStaleScans(now: Date): Promise<string[]>;   // two-stage: 4 h abort, 5 h force-finalize
export async function startActivityScan(o: { trigger: ScanTrigger; requestedBy?: string; now?: Date }): Promise<StartScanResult>;
export async function startRosterScan(o: { trigger: ScanTrigger; requestedBy?: string; now?: Date }): Promise<StartScanResult>;
//  Both insert the scan row and its run rows in one $transaction (section 3.2 step 8).

// plan.ts (pure)
export type RepMonitorState = { monitoredSince: Date | null; lastSuccessAt: Date | null };
export type PlannableRep = { id: string; linkedinUrl: string; role: TrackedRole | null; pinned: boolean;
  lastSignalAt: Date | null; monitors: Partial<Record<SignalKind, RepMonitorState>> };
export type PlannedRun = { purpose: RunPurpose; batchNo: number; actorName: RadarActorName;
  input: Record<string, JsonValue>; repIds: string[]; personIds: string[]; isBaseline: boolean;
  maxItems: number; maxChargeUsd: number; timeoutSecs: number };
export function planActivityRuns(reps: readonly PlannableRep[], o: { budgetUsd: number; perProfile: number;
  batchSize: number }): { runs: PlannedRun[]; repsPlanned: number; repsSkipped: number; estimatedUsd: number };
export function planEnrichmentRuns(persons: ReadonlyArray<{ id: string; url: string }>, firstBatchNo: number): PlannedRun[];
export function planRosterRuns(competitorUrls: readonly string[]): PlannedRun[];
export function planRecheckRuns(reps: ReadonlyArray<{ id: string; linkedinUrl: string }>, firstBatchNo: number): PlannedRun[];

// runs.ts
export type Deadline = { deadlineAt: number };   // epoch ms; work stops claiming when < RADAR_TIMING.deadlineReserveMs remain
export type ProcessRunOutcome = "processed" | "failed" | "not_terminal" | "not_claimable" | "not_found";
export async function createRunRows(tx: Prisma.TransactionClient, scanId: string, runs: readonly PlannedRun[]): Promise<number>;
export async function startRun(runId: string): Promise<"running" | "failed" | "pending" | "unknown" | "skipped">;
export async function startPendingRuns(scanId: string, o: Deadline): Promise<{ started: number; failed: number; unknown: number }>;
export async function reconcileStart(runId: string, now: Date): Promise<"adopted" | "pending" | "failed" | "waiting">;
export type WebhookResult = { accepted: true; radarRunId: string }
  | { accepted: false; reason: "unknown_run" | "run_mismatch" };
export async function handleApifyWebhook(p: ApifyWebhookPayload): Promise<WebhookResult>;
export async function processApifyRun(radarRunId: string, o: { source: "webhook" | "tick" } & Deadline): Promise<ProcessRunOutcome>;

// ingest.ts
export type IngestCtx = { scanId: string; runId: string; now: Date };
export async function loadCompetitorMatchers(): Promise<CompetitorMatcher[]>;
export async function upsertCompanies(refs: readonly CompanyRef[], competitors: readonly CompetitorMatcher[]):
  Promise<Map<string, { id: string; excludedAs: CompanyExclusion | null; competitorId: string | null }>>;   // keyed by companyRefKey
export type ActivityIngestResult = { parsed: number; skipped: Record<string, number>; inserted: number;
  insertedBaseline: number; insertedByStatus: Record<SignalStatus, number> };
export async function ingestActivityItems(ctx: IngestCtx, a: { purpose: ActivityPurpose; repIds: readonly string[];
  items: readonly JsonValue[]; isBaseline: boolean }): Promise<ActivityIngestResult>;
export async function resolvePendingSignals(a: { now: Date; personIds?: readonly string[] }):
  Promise<{ ready: number; excluded: number; stillPending: number }>;
export async function markRepMonitorsSucceeded(a: { repIds: readonly string[]; kind: SignalKind; at: Date }): Promise<void>;

// enrich.ts
export async function selectPersonsToEnrich(scanId: string, limit: number): Promise<Array<{ id: string; url: string }>>;
export async function applyProfileEnrichment(ctx: IngestCtx, a: { personIds: readonly string[]; urls: readonly string[];
  items: readonly JsonValue[]; runSucceeded: boolean }): Promise<{ enriched: number; noCompany: number; notFound: number; merged: number }>;

// lifecycle.ts (pure)
export type RepSnapshot = { id: string; competitorId: string; status: RepStatus; role: TrackedRole | null; isCeo: boolean;
  pinned: boolean; title: string | null };
export type RepObservation = { title: string | null; role: TrackedRole | null; isCeo: boolean };
export type PlannedRepEvent = { type: RepEventType; fromValue: string | null; toValue: string | null };
export type RepDecision = { update: { status?: RepStatus; role?: TrackedRole | null; isCeo?: boolean; title?: string | null;
  departedAt?: Date | null; departedToCompany?: string | null; pinned?: boolean }; events: PlannedRepEvent[] };
export function decideRosterObservation(existing: RepSnapshot | null, observed: RepObservation): RepDecision | null;  // null = skip (section 3.12)
export function decideRecheckOutcome(rep: RepSnapshot, profile: { atCompetitor: boolean; title: string | null;
  currentCompanyName: string | null } | null, now: Date): RepDecision & { missed: boolean };

// roster.ts
export async function ingestRosterItems(ctx: IngestCtx, a: { items: readonly JsonValue[] }):
  Promise<{ upserted: number; joined: number; outOfScope: number; roleChanged: number; skippedNotTracked: number; skippedNoCompetitor: number }>;
export async function selectRecheckCandidates(scanId: string, now: Date): Promise<Array<{ id: string; linkedinUrl: string }>>;
export async function applyRepRechecks(ctx: IngestCtx, a: { repIds: readonly string[]; items: readonly JsonValue[];
  runSucceeded: boolean }): Promise<{ stillActive: number; departed: number; outOfScope: number; missed: number }>;
export async function writeRepEvents(tx: Prisma.TransactionClient, repId: string, events: readonly PlannedRepEvent[],
  meta: { source: RepEventSource; actorEmail: string | null; scanId: string | null; at: Date }): Promise<void>;

// rep-actions.ts (manual overrides, called by WP3 procedures)
export type ManualRepAction =
  | { kind: "exclude"; repId: string; reason: string | null }
  | { kind: "restore"; repId: string }
  | { kind: "add"; linkedinUrl: string; competitorSlug: string; name: string | null; title: string | null };
export type ManualRepResult = { ok: true; repId: string; status: RepStatus }
  | { ok: false; code: "NOT_FOUND" | "CONFLICT" | "BAD_REQUEST"; message: string };
export async function applyManualRepAction(a: ManualRepAction, actorEmail: string): Promise<ManualRepResult>;

// advance.ts
export async function advanceScan(scanId: string, o: Deadline): Promise<ScanStatus | null>;   // handles starting|running|enriching

// finalize.ts
export async function finalizeActivityScan(scanId: string, lockToken: string, o: Deadline): Promise<void>;
export async function finalizeRosterScan(scanId: string, lockToken: string, o: Deadline): Promise<void>;
export async function reclaimStaleFinalize(scanId: string, now: Date): Promise<string | null>;  // new token or null
export async function forceFinalize(scanId: string, now: Date): Promise<string | null>;         // reaper stage 2

// tiering.ts
export async function recomputeTiers(asOf: Date): Promise<{ companiesUpdated: number; tierChanges: number; cooled: number }>;
export async function stampPublishable(asOf: Date): Promise<number>;   // section 3.7 step 4

// dispatch.ts
export async function requestRadarTick(a: { delaySec: number; reason: string; depth?: number; pollAll?: boolean }): Promise<boolean>;
//  delaySec 0: refuses (false + log) when (depth ?? 0) >= RADAR_TIMING.maxTickChain or radarBaseUrl() is null.
//    fetch(radarRouteUrl("tick"), { method: "POST", headers: { Authorization: `Bearer ${env.CRON_SECRET}`,
//      "Content-Type": "application/json", "X-Radar-Tick-Depth": String((depth ?? 0) + 1) },
//      body: JSON.stringify({ source: "self", reason, pollAll: !!pollAll }), signal: AbortSignal.timeout(5000) })
//    → true on 2xx. Same pattern as /api/cron/trustclaw → /execute.
//  delaySec > 0: radarQstashEnabled() ? publishQstashMessage({ destination: radarRouteUrl("tick"),
//      body: '{"source":"qstash"}', notBefore: now + delaySec, deduplicationId: `radar-tick:${floor((now+delaySec)/600 s)}` }) !== null
//    : false (no-op without QStash).
export const radarTickBodySchema: z.ZodType<{ source: TickSource; reason?: string; pollAll?: boolean }>;

// tick.ts
export type TickReport = { reapedScans: string[]; startedScans: string[]; startedRuns: number; polledRuns: number;
  processedRuns: number; failedRuns: number; reclaimedFinalize: number; leasesRecovered: number; published: number;
  publishPaused: boolean; rearmed: boolean; elapsedMs: number };
export async function runRadarTick(o: Deadline & { source: TickSource; now?: Date; pollAll?: boolean; depth?: number }): Promise<TickReport>;
//  catch-up only when source ∈ {cron, qstash} && radarCatchUpAllowed() && !pollAll
export async function recoverExpiredLeases(now: Date): Promise<{ signals: number; escalations: number; notices: number; unknown: number }>;

// publish.ts
export type PublishStepResult = { paused: boolean; claimed: number; published: number; released: number; unknown: number };
export async function publishEscalations(o: { now: Date } & Deadline): Promise<PublishStepResult>;
export async function publishPendingSignals(o: { now: Date } & Deadline): Promise<PublishStepResult & { skippedStale: number }>;
export async function publishScanNotice(scanId: string, o: Deadline): Promise<"sent" | "nothing" | "partial" | "not_claimable" | "paused">;
export async function countUnconfirmedSlack(now: Date): Promise<number>;   // signals sending + unpublished past the lease
export async function countWaitingSignals(): Promise<number>;              // publish candidates (section 3.8)
export async function sendSlackTestMessage(a: { email: string }): Promise<{ ok: true } | { ok: false; code: string; delivery: SlackDelivery }>;
//  uses getRadarSettings() sender; { ok:false, code:"no_sender" } when unset; records the outcome via recordSlackOutcome

// schedules.ts (QStash only)
export type RadarScheduleStatus = { scheduleId: string; destination: string; cron: string };
export async function ensureRadarSchedules(): Promise<{ enabled: boolean; schedules: RadarScheduleStatus[] }>;
//  { enabled: false, schedules: [] } unless radarQstashEnabled(). Otherwise, for each RADAR_QSTASH_SCHEDULES entry:
//  getQstashSchedule(id); upsertQstashSchedule only when missing, paused, or destination/cron differ from
//  { radarRouteUrl(route), cron } (body '{"source":"qstash"}', retries 3). Idempotent by Upstash-Schedule-Id.
export type RadarScheduleHealth = RadarScheduleStatus & { expectedDestination: string; installed: boolean;
  destinationMismatch: boolean; isPaused: boolean };
export async function getRadarScheduleHealth(): Promise<RadarScheduleHealth[] | null>;   // null when QStash is off
```

**`planActivityRuns` algorithm** (deterministic):
1. `per = settings.activityMaxItemsPerProfile` (default 10) for both kinds.
2. `cost = reps × 2 × per × 0.002`.
3. If `cost > budget`, set `per = max(RADAR_ACTIVITY.minPerProfile, floor(per × budget / cost))`.
4. If it is still over budget, sort reps by `REP_ROLE_PRIORITY` (pinned reps first, null role last), then `lastSignalAt` descending (nulls last), then `id`, and keep the first `floor(budget / perRepCost)`. The rest are `repsSkipped`, and the notice shows them.
5. For each kind, split the kept reps into **baseline** (no monitor row, or `monitoredSince` null) and **steady**. Batches are homogeneous per (kind, group), so a run row's `isBaseline` describes every rep in it.
6. Batch size is `clamp(settings.activityBatchSize, 10, RADAR_ACTIVITY.maxBatchSize)`, raised when needed to keep the run count within `maxConcurrentRuns` (20).
7. Per run: `maxItems = profiles × per` and `maxChargeUsd = round2(maxItems × 0.002 × 1.1)`.

**Actor inputs** (exact keys, verified against each actor's input schema on 2026-10-13):

| Purpose | Actor | Input |
|---|---|---|
| `reactions` | `harvestapi~linkedin-profile-reactions` | `{ profiles: rep.linkedinUrl[], maxItems: per, postedLimit: "month" }` |
| `comments` | `harvestapi~linkedin-profile-comments` | `{ profiles: rep.linkedinUrl[], maxItems: per, postedLimit: "month" }` |
| `enrich_authors` | `harvestapi~linkedin-profile-scraper` | `{ urls: personEnrichUrl[] }`: **only** `urls`, never also `queries`/`publicIdentifiers`/`profileIds` (passing two fields returned every profile twice). Batches of 50. |
| `roster_recheck` | `harvestapi~linkedin-profile-scraper` | `{ urls: rep.linkedinUrl[] }` (only `urls`), batches of 10 |
| `roster_sales` | `harvestapi~linkedin-company-employees` | `{ companies: competitorUrls, functionIds: ["25","4"], maxItems: 600, profileScraperMode: "Short ($4 per 1k)", companyBatchMode: "all_at_once" }` |
| `roster_leaders` | same | `{ companies, seniorityLevelIds: ["310","320"], maxItems: 150, profileScraperMode, companyBatchMode }` |
| `roster_solutions` | same | `{ companies, jobTitles: RADAR_ROSTER.queries.roster_solutions.jobTitles, maxItems: 200, profileScraperMode, companyBatchMode }` |

`all_at_once` handles up to 20 companies per run, and we have 10. Each roster run's `maxChargeUsd` is `round2(maxItems × 0.004 × 1.1)`. Rosters are small: the live test returned 10 sales people for one competitor.

### WP3 — HTTP routes and tRPC API

**Files:**
- `src/app/api/radar/scan/route.ts`
- `src/app/api/radar/roster/route.ts`
- `src/app/api/radar/tick/route.ts`
- `src/app/api/radar/apify-webhook/route.ts`
- `src/server/radar/route-auth.ts` (+ `route-auth.test.ts`)
- `src/server/api/trpc.ts` (append `radarProcedure`)
- `src/server/api/root.ts` (register `radar`)
- `src/server/api/routers/radar/`:
  - `index.ts`, `query-helpers.ts` (+ `query-helpers.test.ts`)
  - each procedure as `<name>.ts`, plus `<name>.schema.ts` where it has an input: `getSummary`, `getAccounts`, `getFeed`, `getCeoLeads`, `getReps`, `getRepEvents`, `getSettings`, `runScanNow`, `runRosterRefreshNow`, `syncNow`, `setCompanyIcpFit`, `updateSettings`, `setSlackSender`, `sendSlackTest`, `excludeRep`, `restoreRep`, `addRep`

```ts
// route-auth.ts
export function safeEqual(a: string, b: string): boolean;     // timingSafeEqual on equal-length buffers
export type MachineAuth = { ok: true; via: "bearer" | "qstash" | "dev" } | { ok: false; response: Response };
export function authorizeCronRequest(req: Request): MachineAuth;
//  EXACTLY the /api/cron/trustclaw check: NODE_ENV=development → ok "dev"; CRON_SECRET missing → 503
//  "Server misconfigured: CRON_SECRET missing"; Authorization !== `Bearer ${CRON_SECRET}` (safeEqual) → 401.
export async function authorizeMachinePost(req: Request, rawBody: string, route: Exclude<RadarRoute, "apify-webhook">): Promise<MachineAuth>;
//  authorizeCronRequest ok → ok. Else, if an Upstash-Signature header is present and verifyQstashSignature(sig,
//  rawBody, radarRouteUrl(route)) → ok "qstash". Else 401. A rejected signature logs
//  `[radar] qstash signature rejected route=<route> expected=<radarRouteUrl(route)>` (never the signature or body).
export function authorizeApifyWebhook(req: Request): { ok: true } | { ok: false; response: Response };
//  503 when RADAR_APIFY_WEBHOOK_SECRET is unset; header X-Radar-Webhook-Secret (or ?s= when
//  RADAR_WEBHOOK_SECRET_TRANSPORT === "query") compared with safeEqual; 401 on mismatch.
```

**Routes.** Every route file sets `export const maxDuration = 300;` and `export const dynamic = "force-dynamic";`, and computes `deadlineAt = invocationDeadline(Date.now())` as its first statement.

| Route | Method | Auth | Behaviour |
|---|---|---|---|
| `/api/radar/scan` | **GET** (Vercel cron) | `authorizeCronRequest` | `startActivityScan({ trigger: "cron" })`, then 200 with the `StartScanResult`. Then `after(async () => { if (started) await startPendingRuns(scanId, { deadlineAt }); await runRadarTick({ deadlineAt, source: "cron" }); await ensureRadarSchedules(); })`. Skips (including `not_configured`) are 200. 500 only when the scan transaction failed, in which case nothing was written. |
| `/api/radar/scan` | POST | `authorizeMachinePost(…, "scan")` (QStash signature or bearer) | Same as GET, with `trigger` `qstash` (signature) or `manual` (bearer, e.g. curl). Skips are 200, so QStash does not retry. |
| `/api/radar/roster` | GET (cron) / POST | same as `/scan` | `startRosterScan`, then the same `after()` chain |
| `/api/radar/tick` | POST | `authorizeMachinePost(…, "tick")` (self-dispatch bearer, QStash, or dev) | Parse the body with `radarTickBodySchema` (an empty body counts as `{ source: "qstash" }` when signed). Read `X-Radar-Tick-Depth`. Return **202** `{ accepted: true }`, then `after(() => runRadarTick({ deadlineAt, source, pollAll, depth }))`. `pollAll` is honoured only for bearer or dev auth. |
| `/api/radar/tick` | GET | `authorizeCronRequest` | Manual or ops trigger: 202, then `after(runRadarTick({ source: "manual" }))` |
| `/api/radar/apify-webhook` | POST | `authorizeApifyWebhook` | Section 3.4. 200 `{ accepted: true, radarRunId }`, then `after(async () => { await processApifyRun(id, { source: "webhook", deadlineAt }); await requestRadarTick({ delaySec: 0, reason: "webhook:" + id }); })`. A bad body, unknown run or mismatch gets 200 `{ skipped }`. It responds well within Apify's timeout. |

**`trpc.ts` addition** (WP3 owns the edit; the gate function comes from WP5):

```ts
import { isRadarUser } from "~/server/radar/access";
export const radarProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!isRadarUser(ctx.session.user)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Radar is limited to verified HydraDB accounts." });
  }
  return next({ ctx });
});
```

There is no separate admin tier in v2. Every allowed user can do every Radar action, and every manual rep change records `actorEmail`. Register `radar: radarRouter` in `root.ts`.

**`query-helpers.ts`:**

```ts
export async function getAsOf(): Promise<{ asOf: Date | null; scanId: string | null }>;
//  latest activity scan with tiersAsOf not null (completed, partial or failed), ordered by tiersAsOf desc.
export function windowStart(asOf: Date, window: RadarWindow): Date | null;             // null for "all"
export function icpCompanyWhere(icpOnly: boolean): Prisma.RadarCompanyWhereInput;
//  icpOnly → { OR: [{ icpFit: { gte: ICP_FIT_THRESHOLD } }, { icpFit: null, hasIcpBuyer: true }] } else {}
export function feedSignalWhere(a: { asOf: Date; window: RadarWindow; icpOnly: boolean; companyId?: string;
  competitorSlug?: string; includeExcluded?: boolean }): Prisma.RadarSignalWhereInput;
//  status "ready" (or "excluded" too when includeExcluded), firstSeenAt ≤ asOf, actedAt > windowStart,
//  ready rows additionally require company: { excludedAs: null, ...icpCompanyWhere }
export function monitoredRepWhere(roles: readonly TrackedRole[]): Prisma.RadarRepWhereInput;
//  { status: "active", OR: [{ pinned: true }, { role: { in: roles } }] }
```

**Procedures.** All use `radarProcedure`. Inputs are zod schemas in the `.schema.ts` files, which WP4 imports for forms. Outputs are inferred, and the shapes below are the contract the UI relies on (`RouterOutputs["radar"][…]`).

| Procedure | Type | Input | Output / behaviour |
|---|---|---|---|
| `getSummary` | query | `{ window: radarWindowSchema.default(RADAR_DEFAULT_WINDOW), icpOnly: z.boolean().default(false) }` | See below |
| `getAccounts` | query | same as `getSummary` | `{ asOf: Date \| null; groups: Record<Tier, AccountRow[]>; truncated: Record<Tier, boolean> }`. Accounts with `excludedAs` null, `tier` not null, `lastSignalAt > windowStart` and the ICP filter. `cooled` is empty unless the window is `all`. Sorted by `lastSignalAt` desc, then `icpFit` desc (nulls last), 200 per tier. |
| `getFeed` | infinite query | `{ window, icpOnly, includeExcluded: z.boolean().default(false), companyId: z.string().optional(), competitorSlug: z.string().optional(), cursor: z.string().optional(), limit: z.number().int().min(1).max(100).default(50) }` | `{ asOf: Date \| null; items: FeedItem[]; nextCursor: string \| undefined }`. Ordered by `actedAt` desc, then `id` desc, with the cursor on `id` (`take limit+1`). |
| `getReps` | query | `{ competitorSlug: z.string().optional(), status: z.enum(["active","departed","out_of_scope","excluded","all"]).default("active") }` | `{ competitors: Array<{ id; slug; name; linkedinUrl; activeReps: number; monitoredReps: number; reps: RepRow[] }>; monitoredRoles: TrackedRole[]; lastRoster: { completedAt: Date \| null; status: ScanStatus; repsJoined: number; repsDeparted: number; repsOutOfScope: number } \| null }`. Reps are sorted by `REP_ROLE_PRIORITY`, then name. |
| `getRepEvents` | infinite query | `{ repId: z.string().optional(), cursor: z.string().optional(), limit: z.number().int().min(1).max(100).default(50) }` | `{ items: Array<{ id; repId; repName; competitorName; type: RepEventType; fromValue; toValue; at: Date; source: RepEventSource; actorEmail: string \| null }>; nextCursor }`, newest first |
| `getCeoLeads` | query | `{ includeExpired: z.boolean().default(false), limit: z.number().int().min(1).max(100).default(20) }` | `{ items: Array<{ id; status: CeoLeadStatus; competitorName; ceo: { name; linkedinUrl }; ceoAction: { label; url; postUrl } \| null; author: { name; title; linkedinUrl } \| null; company: { id; name; linkedinUrl; tier }; repsChecked; skipReason: DigSkipReason \| null; firstSeenAt; ceoActedAt; expiresAt; lastEvaluatedAt; digStartedAt; digCompletedAt; corroboratedAt; tierReason; engagements: Array<{ id; label; url; postUrl; actedAt; rep: { name; roleLabel; linkedinUrl }; personName; personLinkedinUrl }> }>; corroborationWindowDays }`, digging first, then confirmed, queued, none found (section 4.8) |
| `getSettings` | query | none | See below |
| `runScanNow` | mutation | `z.object({})` | `StartScanResult`. Throws `PRECONDITION_FAILED` with `RADAR_NOT_CONFIGURED_MESSAGE` when `!isRadarConfigured()`. Calls `startActivityScan({ trigger: "manual", requestedBy: email })`, then `requestRadarTick({ delaySec: 0, reason: "manual-scan" })`; the tick starts the pending runs in a fresh function. Skips are returned, not thrown, and shown as an info toast. |
| `runRosterRefreshNow` | mutation | `z.object({})` | `StartScanResult` from `startRosterScan({ trigger: "manual" })`, then `requestRadarTick` |
| `syncNow` | mutation | `z.object({})` | `{ dispatched: boolean }` from `requestRadarTick({ delaySec: 0, reason: "sync", pollAll: true })`. The UI says "Syncing: runs are being checked" or, when `false`, "Couldn't start a sync (NEXT_PUBLIC_APP_URL unreachable)". |
| `setCompanyIcpFit` | mutation | `{ companyId: z.string(), icpFit: z.number().int().min(0).max(100).nullable() }` | `{ id; icpFit }`. Sets `icpFitSource="manual"` and `icpFitUpdatedAt`. `NOT_FOUND` for a missing company. |
| `updateSettings` | mutation | `updateSettingsInput` = `z.object({ slackChannelId: z.string().regex(/^[CG][A-Z0-9]{8,12}$/), slackChannelLabel: z.string().min(1).max(80), monitoredRoles: z.array(trackedRoleSchema).min(1), scanDays: z.array(scanDaySchema).min(1).max(7) (no duplicates; all 7 = daily), activityMaxItemsPerProfile: z.number().int().min(1).max(50), activityBatchSize: z.number().int().min(10).max(100), scanBudgetUsd: z.number().min(0.5).max(100), monthlyBudgetUsd: z.number().min(1).max(2000), enrichMaxPersonsPerScan: z.number().int().min(0).max(1000), publishMaxAgeHours: z.number().int().min(1).max(336), corroborationWindowDays: z.number().int().min(7).max(365), digMaxItemsPerProfile: z.number().int().min(5).max(200), digCooldownDays: z.number().int().min(0).max(365), maxDigsPerScan: z.number().int().min(0).max(20), digBudgetUsd: z.number().min(0).max(50) }).partial()` | The updated settings row (same shape as `getSettings().settings`). Sets `updatedByEmail`. |
| `setSlackSender` | mutation | `{ enabled: z.boolean() }` | `enabled: true` calls `checkSlackConnection(ctx.session.user.id)`. If not connected, it throws `PRECONDITION_FAILED` "Connect Slack in Toolkits first". Otherwise it sets `slackSenderUserId = me`, `slackSenderEmail` and `slackSenderSetAt`, so a user can only make **themselves** the sender. `enabled: false` clears the sender (any Radar user may pause publishing). Returns `{ senderEmail: string \| null }`. |
| `sendSlackTest` | mutation | `z.object({})` | `sendSlackTestMessage({ email })`. Throws `PRECONDITION_FAILED` "No Slack sender set" for `no_sender`, otherwise `BAD_REQUEST` with the Slack/Composio code (e.g. `not_in_channel`: "The sender isn't in #competitor-radar. Invite them to the channel."). Returns `{ ok: true }`. |
| `excludeRep` | mutation | `{ repId: z.string(), reason: z.string().max(200).optional() }` | `applyManualRepAction({ kind: "exclude", … }, email)`, with `ok: false` mapped to the `TRPCError` code. Returns `{ repId; status }`. |
| `restoreRep` | mutation | `{ repId: z.string() }` | `applyManualRepAction({ kind: "restore" }, email)` |
| `addRep` | mutation | `addRepInput` = `{ linkedinUrl: z.string().url().max(300), competitorSlug: z.enum(RADAR_COMPETITORS slugs), name: z.string().max(120).optional(), title: z.string().max(200).optional() }` | `applyManualRepAction({ kind: "add", … }, email)` |

`getSummary` output:

```ts
{ asOf: Date | null; asOfLabel: string | null;
  configured: { apify: boolean; webhooks: boolean; qstash: boolean; message: string | null };  // message = RADAR_NOT_CONFIGURED_MESSAGE when !apify
  lastScan: { id: string; status: ScanStatus; trigger: ScanTrigger; startedAt: Date; completedAt: Date | null;
              signalsInserted: number; signalsPublished: number; runsFailed: number } | null;
  activeScan: { id: string; kind: ScanKind; status: ScanStatus; startedAt: Date } | null;
  nextScanAt: Date; nextScanLabel: string;
  tiers: { super: number; hot: number; warm: number; cooled: number | null };   // cooled only for "all"
  signals: number;
  byCompetitor: Array<{ competitorId: string; slug: string; name: string; signals: number; companies: number }>;
  slack: { status: "ok" | "no_sender" | "error"; senderEmail: string | null; channelLabel: string;
           lastError: string | null; lastErrorAt: Date | null; waitingSignals: number; unconfirmed: number } }
```

- `slack.status` is `"no_sender"` when no sender is set, and `"error"` when `lastErrorAt` is later than `lastSlackOkAt`. **The dashboard shows a warning banner whenever the status is not `"ok"`** (WP4 `slack-status-banner.tsx`).
- Tier counts are a `groupBy tier` over the companies that match the `getAccounts` filter. `signals` is a `count` over `feedSignalWhere`. `byCompetitor` is a `groupBy competitorId` count plus a `groupBy [competitorId, companyId]`, sorted by signals desc, then name.

`getSettings` output:

```ts
{ settings: { slackChannelId: string; slackChannelLabel: string; monitoredRoles: TrackedRole[]; scanDays: ScanDay[];
              activityMaxItemsPerProfile: number; activityBatchSize: number; scanBudgetUsd: number;
              monthlyBudgetUsd: number; enrichMaxPersonsPerScan: number; publishMaxAgeHours: number;
              updatedByEmail: string | null; updatedAt: Date };
  slack: { senderEmail: string | null; senderIsMe: boolean; senderSetAt: Date | null;
           myConnection: { connected: boolean; reason: string | null };   // checkSlackConnection(me)
           lastOkAt: Date | null; lastError: string | null; lastErrorAt: Date | null;
           waitingSignals: number; unconfirmed: number; skippedStale30d: number };
  scheduling: { vercelCrons: Array<{ path: string; schedule: string; label: string }>;   // static, mirrors vercel.json
                qstash: RadarScheduleHealth[] | null;                                    // null when QStash is off
                nextScanAt: Date; nextScanLabel: string };                               // next scheduled scan on a scan day, PT
  configured: { apify: boolean; webhookSecret: boolean; webhooks: boolean; baseUrl: string | null; qstash: boolean };
  monthToDateUsd: number }
```

Row types:

```ts
// Every linkedinUrl / actionUrl / postUrl below is a sanitised column value (section 4.1) or null; never raw item data.
type AccountRow = { id: string; name: string; linkedinUrl: string | null; tier: Tier; tierReason: string;
  competitors30d: string[]; people30d: number; signals30d: number; lastSignalAt: Date | null;
  icpFit: number | null; hasIcpBuyer: boolean };
type FeedItem = { id: string; actedAt: Date; actedAtExact: boolean; kind: SignalKind; actionLabel: string;
  actionUrl: string; postUrl: string; isBaseline: boolean; status: "ready" | "excluded";
  excludedReason: ExcludedReason | null;
  company: { id: string; name: string; tier: Tier | null; icpFit: number | null } | null;
  rep: { id: string; name: string; roleLabel: string | null; competitorName: string; linkedinUrl: string };
  person: { id: string | null; name: string | null; title: string | null; linkedinUrl: string | null;
            isIcpBuyer: boolean; isCompanyPage: boolean };
  text: string | null };                                       // commentText ?? postText, ≤ 280 chars
type RepRow = { id: string; name: string; title: string | null; role: TrackedRole | null; roleLabel: string | null;
  isCeo: boolean; status: RepStatus; pinned: boolean; monitored: boolean;   // monitored = active && (pinned || role ∈ monitoredRoles)
  linkedinUrl: string; vanityUrl: string | null; lastSignalAt: Date | null; signals30d: number;
  lastScannedAt: Date | null; firstSeenAt: Date; statusChangedAt: Date; departedAt: Date | null;
  departedToCompany: string | null; recheckMisses: number };
```

### WP4 — UI (`/dashboard/radar`)

All paths are under `src/app/(authenticated)/dashboard/`.

**Existing file edited: `_components/dashboard-navbar.tsx`.**
- Add the prop `canSeeRadar: boolean`. WP5's `layout.tsx` passes it.
- Add `isRadar = pathname.startsWith("/dashboard/radar")`.
- Add a Tooltip, Button and Link to `/dashboard/radar`, with the lucide `Radar` icon and the label "Radar", between Toolkits and Settings. Render it **only when `canSeeRadar`**, and use the active class `bg-primary/15 text-primary`.
- **Mobile rule.** The header already holds the mobile Menu, the brand, Chat, Toolkits, Settings, the terminal toggle, ThemeToggle and Logout, all at `h-10 w-10` with `justify-between`. A fifth tab would overflow at 375 px. Below `sm`, wrap `<TrustClawBrand>` and `<ThemeToggle />` each in `<div className="hidden sm:flex">`. At `sm` and up nothing changes.
- **Acceptance:** with `canSeeRadar=true`, `/dashboard` and `/dashboard/radar` have no horizontal overflow at 375 px (`document.documentElement.scrollWidth <= 375`).

**New files** in `radar/`, one component per file, each with a `.skeleton.tsx` sibling where it has a loading state. Use shadcn primitives and lucide icons only, with theme tokens only (no raw colours), mobile-first.

| File | Responsibility |
|---|---|
| `page.tsx` | Async RSC. Reads `searchParams` (`view`, `window`, `icp`, `company`). Gets the session (`auth.api.getSession({ headers: await headers() })`) and `radarAccessDecision(session?.user ?? null)` (WP5). `reason === "auth_lock_off"` → render `<RadarLockedNotice/>`. Any other denial → `notFound()`. Otherwise prefetch (`Promise.all`) `getSummary`, `getAccounts` and `getFeed` (`prefetchInfinite`) for `view=accounts`, `getReps` for `view=reps`, or `getSettings` for `view=settings`, then render `<HydrateClient><RadarPageClient /></HydrateClient>`. |
| `loading.tsx` | `<RadarPageSkeleton />` |
| `_components/use-radar-params.ts` | Hook. Parses and writes the URL state `{ view: "accounts"\|"reps"\|"settings", window: RadarWindow, icpOnly: boolean, companyId: string \| null, showExcluded: boolean }` with `useSearchParams` and `router.replace(…, { scroll: false })` |
| `_components/radar-page-client.tsx` | `"use client"` shell: `max-w-6xl` container, `RadarHeader`, `SlackStatusBanner`, `NotConfiguredBanner`, view `Tabs` (Accounts / Reps / Settings), each view in `<ErrorBoundary>` |
| `_components/radar-page.skeleton.tsx` | Page skeleton |
| `_components/radar-locked-notice.tsx` | `EmptyState`: "Radar needs the HydraDB sign-in lock. An admin must set AUTH_DOMAIN_LOCK=true (runbook step 4)." |
| `_components/not-configured-banner.tsx` | Shown when `configured.apify` is false: `Alert` with `configured.message` |
| `_components/slack-status-banner.tsx` | `Alert` (warning tokens) when `slack.status !== "ok"`. `no_sender`: "Slack publishing is paused: nobody is set as the sender. {N} signals waiting." with a link to Settings. `error`: "Slack delivery failed ({lastError}, {fromNow}). Signals will be retried on the next run." Adds "{unconfirmed} may not have reached Slack" when that is above 0. |
| `_components/radar-header.tsx` | Title "Competitor Deal Radar" and the takeaway sentence: `"{lead}, {S} super and {H} hot accounts showed competitor rep activity. Chase those first."`, `"{lead}, no super or hot accounts. {W} warm accounts to watch."` or `"{lead}, no competitor activity on tracked accounts."`. Shows "Last scan {asOfLabel}", "Next {nextScanLabel}", a scanning badge (`Spinner`) when `activeScan`, `<SyncNowButton/>` and `<RunScanButton/>`. |
| `_components/run-scan-button.tsx` | `runScanNow.mutateAsync`: `showSuccessToast` when started, an info toast with `message` when skipped, `trpcToastOnError`; invalidates `radar` |
| `_components/sync-now-button.tsx` | `syncNow.mutateAsync` with the lucide `RefreshCw` icon; a toast; invalidates `radar.getSummary` after 5 s |
| `_components/window-tabs.tsx` | Segmented `Tabs`: 24 hours / 7 days / 30 days / All time |
| `_components/icp-toggle.tsx` | `Switch` + `Label` "ICP fit only", with the tooltip "Companies with ICP fit 60+, or (no score yet) where a US technical buyer was engaged" |
| `_components/kpi-tiles.tsx` (+ skeleton), `kpi-tile.tsx` | 2 columns on mobile, 4 at `md`: Super, Hot and Warm accounts, and Signals (`tabular-nums`) |
| `_components/tier-pill.tsx` | `{ tier }` tinted pill: Super `bg-destructive/15 text-destructive`, Hot `bg-chart-4/15 text-chart-4`, Warm `bg-muted text-muted-foreground`, Cooled dashed border |
| `_components/tier-rules-card.tsx` | "How tiers work": the four `TIER_RULE_TEXT` rows, plus "Only engagement on posts written by technical people counts (engineers, data, ML/AI, platform, architects, CTOs, technical founders). Company-page posts never count." and a note on CEO leads. |
| `_components/ceo-leads-card.tsx` (+ skeleton), `ceo-lead-item.tsx`, `ceo-lead-status-badge.tsx` | Signals tab, under the activity/tier-rules row: `getCeoLeads` (`{ limit: 20 }`, prefetched). One row per lead: account (button → feed filter) with its tier pill, status badge (Queued, Digging, Confirmed, No rep found), reps checked; "{CEO}, {Competitor} CEO {liked} a post by {Name, Title}" with LinkedIn links; a status line (dig skip reason, the Super reason, or "No … rep engagement in 90 days. Watching until …"); the corroborating engagements (rep + role, action link, post author). Empty state "No CEO leads". |
| `_components/ceo-lead-settings-card.tsx` | Settings tab, "CEO leads and digs": `corroborationWindowDays`, `digMaxItemsPerProfile`, `digCooldownDays`, `maxDigsPerScan`, `digBudgetUsd` (same form pattern as the scan settings card). |
| `_components/competitor-activity-card.tsx` (+ skeleton) | Horizontal bars per competitor (`bg-primary`, width = signals/max), labelled "N signals · M companies", with an empty state |
| `_components/accounts-section.tsx` (+ skeleton) | `getAccounts`: one `TierAccountsTable` per tier (Cooled only under All time). Empty text: "No {tier} accounts in the {label}." |
| `_components/tier-accounts-table.tsx` | Columns: Company (a button that sets `companyId` and scrolls to the feed), Why, Competitors 30d (`hidden md:table-cell`), People reached, Signals 30d (`hidden md:table-cell`), Last activity (`dayjs(lastSignalAt).fromNow()`, with the absolute time as `title`), ICP fit |
| `_components/icp-fit-cell.tsx` | `Popover` with a form per CLAUDE.md: `useForm({ resolver: zodResolver(setCompanyIcpFitInput.pick({ icpFit: true })) })` with the shadcn `Form` primitives, importing from `~/server/api/routers/radar/setCompanyIcpFit.schema`. A clear button submits `icpFit: null`. |
| `_components/signal-feed.tsx` (+ skeleton) | `getFeed.useInfiniteQuery` with "Load more", a `CompanyFilterChip` and a "Show excluded" `Switch` (`showExcluded`). Note: "{Signals for X \| Every like and comment on a technical author's post}, {label}, newest first." |
| `_components/signal-feed-row.tsx` | Columns: When (`actedAt`, with "≈" when `!actedAtExact`); Company; Tier (`hidden md:table-cell`); Competitor rep "Name, Competitor RoleLabel"; Action (an external link to `actionUrl`); Engaged with "Name, Title" with an "ICP" `Badge` when `isIcpBuyer`, or "Company page"; an excluded-reason `Badge` (`EXCLUDED_REASON_LABELS`) when `status === "excluded"`; Post or comment (`hidden lg:table-cell`, `line-clamp-2`). Render a link only when the value starts with `https://www.linkedin.com/` or `https://linkedin.com/`. |
| `_components/company-filter-chip.tsx` | "{name} ×" `Badge` button that clears `companyId` |
| `_components/reps-view.tsx` (+ skeleton) | `getReps`: status `Tabs` (Active / Departed / Out of scope / Removed / All), a competitor `Select`, `<AddRepDialog/>`, then one `CompetitorRepsTable` per competitor, then `<RepEventsCard/>` |
| `_components/competitor-reps-table.tsx` | Card header "{Competitor} · N active · M monitored". Columns: Name (LinkedIn link, vanity URL preferred), Role (`Badge`; CEO destructive), Title (`hidden md:table-cell`), Status (+ "Pinned" and "Unconfirmed" when `recheckMisses > 0`), Monitored (read-only check), Last signal, Signals 30d, Actions (`RepActionsMenu`) |
| `_components/rep-actions-menu.tsx` | `DropdownMenu`: "Remove from Radar" (an `AlertDialog` confirm with an optional reason, calling `excludeRep`) for non-excluded reps; "Restore" (`restoreRep`) for excluded, departed and out_of_scope reps; "History" (opens `RepEventsSheet`) |
| `_components/add-rep-dialog.tsx` | `Dialog` with a form using `addRepInput` from `addRep.schema`: LinkedIn URL, competitor `Select`, optional name and title. Toasts, then invalidates `radar.getReps`. |
| `_components/rep-events-card.tsx` (+ skeleton) | "Recent roster changes": `getRepEvents` (all reps), with "Load more" |
| `_components/rep-events-sheet.tsx` | `Sheet` with one rep's `getRepEvents({ repId })` timeline (`REP_EVENT_LABELS`, from → to, auto/manual by email) |
| `_components/settings-view.tsx` (+ skeleton) | `getSettings`: `SlackSenderCard`, `MonitoredRolesCard`, `ScanSettingsCard`, `SchedulingCard` |
| `_components/slack-sender-card.tsx` | Shows the sender ("Posting as {email}" or "No sender: publishing paused") and the channel label and id. A `Switch` "Post to Slack from my connected Slack account" calls `setSlackSender({ enabled })`; it is disabled with "Connect Slack in Toolkits first" (a link to `/dashboard/toolkits`) when `myConnection.connected` is false. "Send test message" calls `sendSlackTest`. Also shows the last success or error, the waiting, unconfirmed and stale-skipped counts, and a small form for `slackChannelId`/`slackChannelLabel` (`updateSettingsInput.pick`). |
| `_components/monitored-roles-card.tsx` | One `Checkbox` per `TRACKED_ROLES` (`TRACKED_ROLE_LABELS`), saved with `updateSettings({ monitoredRoles })`, with the hint "Unchecked roles stay in the roster but are not scanned. Pinned reps are always scanned." |
| `_components/scan-days-card.tsx` | "Scan days": Mon–Sun toggle buttons (`aria-pressed`) saved with `updateSettings({ scanDays })` (optimistic; the last day on cannot be switched off), "Next scheduled scan: {scheduling.nextScanLabel}" in PT, and the note "Run scan now works on any day." |
| `_components/scan-settings-card.tsx` | Form (`updateSettingsInput.pick({...})`) for per-profile items, batch size, scan and monthly budgets, enrich cap and publish max age. Shows the month-to-date spend. |
| `_components/scheduling-card.tsx` | Lists the Vercel crons with their PT meaning ("Hobby: may start up to an hour late") and the QStash schedule health when on, plus the webhook mode ("Webhooks on" or "Polling only: {reason}") |
| `_components/radar-empty-state.tsx` | Before the first completed scan: `EmptyState` with the `Radar` icon, "No completed scan yet", plus hints "Set a Slack sender", "Refresh roster now" and "Run first scan" |

**Conventions:**
- `getSummary` uses `refetchInterval: activeScan ? 30_000 : false` and `refetchOnMount: "always"`.
- Mutations use `mutateAsync`, `trpcToastOnError` and `utils.radar.invalidate()` (or the narrower invalidations above).
- Prop types come from `RouterOutputs["radar"][…]`. Labels and constants come from `~/server/radar/config` and `~/server/radar/types` (both client-safe).
- Client dates use `~/lib/dayjs`; never `moment`.

### WP5 — Auth: gate helpers, sign-in enforcement, Radar access

**Files:**
- `src/server/auth-gate.ts` (+ `auth-gate.test.ts`): pure helpers
- `src/server/radar/access.ts` (+ `access.test.ts`): the Radar gate
- `src/server/auth.ts`
- `src/app/login/page.tsx`, `src/app/login/_components/login-page.tsx`, `src/app/login/_components/vercel-icon.tsx`
- `src/app/(authenticated)/dashboard/layout.tsx` (computes `canSeeRadar` and passes it to the navbar)
- `README.md` (env table rows), `CLAUDE.md` (the Better Auth bullet about `SIGNUP_RESTRICTED` / `ALLOWED_EMAIL_DOMAINS` only)

**Behaviour change (owner decision, override 7).** When `ALLOWED_EMAIL_DOMAINS` is set, **sign-in** (session creation) is now also blocked for users outside `ALLOWED_EMAIL_DOMAINS` and `ALLOWED_EMAILS`, on every path (password, username, Google, Vercel). Before this, the variable only gated sign-up under `SIGNUP_RESTRICTED`. Off-domain users who signed up earlier with an invite code can no longer sign in. With `ALLOWED_EMAIL_DOMAINS`, `AUTH_DOMAIN_LOCK`, `AUTH_SSO_ONLY`, `GOOGLE_HOSTED_DOMAIN` and `SSO_VERCEL_*` all unset, behaviour is exactly today's. README and CLAUDE.md are updated to say so.

```ts
// auth-gate.ts (pure; no env access — callers pass values in)
export function parseCsvList(v: string | undefined): string[];                 // trim, lower-case, dedupe, drop empty
export type EmailGate = { domains: readonly string[]; emails: readonly string[] };
export function emailDomain(email: string): string | null;
export function isEmailAllowed(email: string, gate: EmailGate): boolean;       // exact email OR domain match, case-insensitive
export function isSignInGateActive(gate: EmailGate): boolean;                  // gate.domains.length > 0  (override 7)
export function isDomainLockActive(a: { flag: string | undefined; gate: EmailGate }): boolean;
//  flag === "true" && gate.domains.length > 0   (flag set with no domains → false + startup warning)
export const PASSWORD_AUTH_PATHS: readonly string[];                           // ["/sign-in/email","/sign-in/username","/sign-up/email"]
export function isPasswordAuthPath(path: string | null | undefined): boolean;
export type GateCode = "sso_only" | "domain_not_allowed" | "signup_restricted" | "unverified_email" | "link_blocked";
export type GateDecision = { allowed: true } | { allowed: false; code: GateCode };
export function decideSignUp(a: { email: string; emailVerified: boolean; path: string | null; inviteCodeValid: boolean;
  signupRestricted: boolean; ssoOnly: boolean; lock: boolean; gate: EmailGate }): GateDecision;
export function decideSignIn(a: { email: string | null; emailVerified: boolean; path: string | null;
  ssoOnly: boolean; gateActive: boolean; lock: boolean; gate: EmailGate }): GateDecision;
//  ssoOnly && password path → sso_only; gateActive && !isEmailAllowed → domain_not_allowed;
//  lock && !emailVerified → unverified_email; else allowed
export function decideAccountLink(a: { providerId: string; userHasCredentialAccount: boolean;
  userEmailVerified: boolean; lock: boolean }): GateDecision;
export function googleEmailVerified(a: { emailVerifiedClaim: boolean | undefined; hd: string | undefined;
  email: string; lock: boolean; gate: EmailGate }): boolean;
//  lock off → !!emailVerifiedClaim. Lock on → !!emailVerifiedClaim && (hd ∈ gate.domains || email ∈ gate.emails).
export function sessionHookResult(d: GateDecision, path: string | null):
  { kind: "allow" } | { kind: "throw"; message: string } | { kind: "deny_silently" };
export function gateMessage(code: GateCode, a: { domainsLabel: string; restrictionMessage: string }): string;
```

```ts
// src/server/radar/access.ts (server-only; reads ~/env)
export type RadarUserLike = { email: string; emailVerified: boolean };
export type RadarAccessConfig = { domains: readonly string[]; emails: readonly string[];
  requireVerified: boolean; requireAuthLock: boolean; authLockOn: boolean };
export type RadarAccessDecision = { allowed: true }
  | { allowed: false; reason: "no_user" | "email_not_allowed" | "unverified" | "auth_lock_off" };
export function decideRadarAccess(user: RadarUserLike | null | undefined, cfg: RadarAccessConfig): RadarAccessDecision;  // pure
//  !user → no_user; !(email ∈ cfg.emails || emailDomain ∈ cfg.domains) → email_not_allowed;
//  cfg.requireVerified && !user.emailVerified → unverified; cfg.requireAuthLock && !cfg.authLockOn → auth_lock_off
export function radarAccessConfigFromEnv(): RadarAccessConfig;
//  domains = parseCsvList(RADAR_ALLOWED_EMAIL_DOMAINS ?? "hydradb.com"); emails = parseCsvList(RADAR_ALLOWED_EMAILS);
//  requireVerified = NODE_ENV !== "development"; requireAuthLock = NODE_ENV === "production";
//  authLockOn = isDomainLockActive({ flag: AUTH_DOMAIN_LOCK, gate: { domains: parseCsvList(ALLOWED_EMAIL_DOMAINS), emails: parseCsvList(ALLOWED_EMAILS) } })
export function radarAccessDecision(user: RadarUserLike | null | undefined): RadarAccessDecision;  // decideRadarAccess(user, radarAccessConfigFromEnv())
export function isRadarUser(user: RadarUserLike | null | undefined): boolean;   // radarAccessDecision(user).allowed
```

- **Access rule (D12).** The email must be in `RADAR_ALLOWED_EMAILS` (an exact list) or its domain must be in `RADAR_ALLOWED_EMAIL_DOMAINS` (default `hydradb.com`). In both cases `emailVerified === true` is required outside development. The doc's stricter rule wins here over override 7's unverified exact-email path, because an unverified address proves nothing.
- **Production also requires `AUTH_DOMAIN_LOCK`.** Password sign-up does not verify email (`requireEmailVerification: false`, and there is no email provider), so anyone can register `victim@hydradb.com` with a password. When the real person later signs in with Google, Better Auth 1.4.18 links Google to that existing user and sets `emailVerified=true`, which would hand the attacker's password a verified account. The lock closes this: no password sign-up, no linking onto unverified password accounts, and unverified users denied.
- **In development** verification and the lock are not required, so the local smoke test can use a password account on `localhost`.

**Rules** (`auth.ts` hooks):

| Rule | Condition | Effect |
|---|---|---|
| Legacy sign-up gate | `SIGNUP_RESTRICTED="true"`, lock off | Unchanged: sign-up is allowed for `ALLOWED_EMAIL_DOMAINS`, `ALLOWED_EMAILS` or a valid invite code |
| **Sign-in gate (override 7)** | `ALLOWED_EMAIL_DOMAINS` non-empty | Every sign-in path requires `isEmailAllowed` (`domain_not_allowed`). Implemented in `databaseHooks.session.create.before`. |
| SSO only | `AUTH_SSO_ONLY="true"` **and** at least one SSO provider configured (otherwise warn and ignore it, so nobody is locked out) | Password paths are rejected with `sso_only` |
| Lock: sign-up | `AUTH_DOMAIN_LOCK=true` and domains set | `/sign-up/email` is rejected with `sso_only` for every email. SSO sign-up requires `isEmailAllowed` and the provider-reported `emailVerified`, and the invite code does not bypass it. |
| Lock: sign-in | lock on | The sign-in gate, plus `user.emailVerified` (`unverified_email`) |
| Lock: linking | lock on | `decideAccountLink`: linking a non-`credential` provider onto a user that has a `credential` account and `emailVerified=false` is refused (`link_blocked`) |
| Google `hd` hint | `GOOGLE_HOSTED_DOMAIN` set, Google configured | `socialProviders.google.hd = env.GOOGLE_HOSTED_DOMAIN`. Better Auth 1.4.18's Google provider passes `hd` to the authorization URL (`@better-auth/core` `social-providers/google.mjs`: `hd: options.hd`). This is only an account-chooser hint. |
| Google `hd` check | lock on, Google configured | `mapProfileToUser: (p) => ({ emailVerified: googleEmailVerified({ emailVerifiedClaim: p.email_verified, hd: p.hd, email: p.email, lock, gate }) })`. `...userMap` is spread last in `google.mjs`, so this overrides the claim, and a consumer Google account on an allowed address arrives unverified. |
| Live sessions | gate or lock turned on | Existing sessions are **not** re-checked on use (with `updateAge` of 1 day, Better Auth extends them on use), so turning the gate on includes a **required** off-domain session purge (runbook step 4). |

**`auth.ts` changes:**
- Move the list parsing to `auth-gate.ts`. Keep `signupRestrictionMessage()` exported, with unchanged output.
- At module scope: `gate`, `gateActive = isSignInGateActive(gate)`, `lock = isDomainLockActive({ flag: env.AUTH_DOMAIN_LOCK, gate })` and `ssoOnly`.
- `socialProviders.google`: add `hd` when `GOOGLE_HOSTED_DOMAIN` is set, and `mapProfileToUser` only when `lock`. Add `socialProviders.vercel` when `SSO_VERCEL_CLIENT_ID` and `SSO_VERCEL_CLIENT_SECRET` are set: `{ clientId, clientSecret, scope: ["openid", "email", "profile"] }`, with the callback `/api/auth/callback/vercel`.
- `databaseHooks.user.create.before` → `decideSignUp`.
- `databaseHooks.account.create.before`: first, **only when `lock`** and `providerId !== "credential"`, run `decideAccountLink` and throw `APIError("FORBIDDEN")` when it denies. Then encrypt the tokens as today.
- New `databaseHooks.session.create.before: async (session, ctx)`. It does nothing unless `gateActive || lock || ssoOnly`. Otherwise:
  1. Load the user's `email` and `emailVerified`.
  2. Call `decideSignIn`, then map the result with `sessionHookResult`. On a password path, **throw** `APIError("FORBIDDEN", { message })`. On any other path (the OAuth callback), **return `false`**, which becomes `/login?error=unable_to_create_session`.
  3. Messages: "Sign-in is limited to @<domains> accounts.", "Password sign-in is disabled. Use Google or Vercel." and "Verify your email by signing in with Google first."

**`layout.tsx` change.** Make it `async`. Call `auth.api.getSession({ headers: await headers() }).catch(() => null)` and render `<DashboardNavbar canSeeRadar={isRadarUser(session?.user ?? null)} />`. That prop is the navbar contract with WP4.

**Login page:**
- `page.tsx` passes `vercelEnabled`, `ssoOnly` (with the register tab hidden under the lock as well) and `allowedDomainsLabel`.
- `login-page.tsx` adds "Continue with Vercel". It hides password UI in `ssoOnly` mode.
- `authErrorMessage` maps `domain`, `sso`, `restricted`, `unable_to_create_session` and `unable_to_link_account` to "Sign-in is limited to {allowedDomainsLabel} accounts."

**Tests.**

`auth-gate.test.ts` covers:
- every branch of `decideSignUp`, `decideSignIn`, `decideAccountLink`, `googleEmailVerified` and `sessionHookResult`;
- **compatibility**: with everything unset, an off-domain user signs in;
- with only `SIGNUP_RESTRICTED` + an invite code (no domains), the invite code still bypasses sign-up and sign-in is unchecked;
- `ALLOWED_EMAIL_DOMAINS=hydradb.com`: an off-domain Google or password sign-in is denied (`domain_not_allowed`), an `ALLOWED_EMAILS` exception is allowed, and matching is case-insensitive;
- lock on: `/sign-up/email` is rejected; an unverified password sign-in is denied; OAuth denial maps to `deny_silently` and password denial to `throw`; `link_blocked` applies;
- `googleEmailVerified`: matching `hd` → true; consumer account → false;
- `AUTH_DOMAIN_LOCK=true` with no domains → inactive.

`access.test.ts` covers:
- the default domain `hydradb.com`;
- a verified `@hydradb.com` user → allowed;
- an unverified `@hydradb.com` user → `unverified`, and in development → allowed;
- an `RADAR_ALLOWED_EMAILS` address on another domain, verified → allowed, unverified → `unverified`;
- an off-domain user → `email_not_allowed`;
- production with the lock off → `auth_lock_off`;
- null user → `no_user`.

---
## 6. Environment variables

WP0 adds the new variables to `src/env.ts`, all as **optional** server variables, and documents them in `.env.example`. Everything else that the team tunes lives in `RadarSettings` and is edited in the Radar UI. Code-level constants live in `config.ts`.

| Name | New? | Default | Purpose |
|---|---|---|---|
| `APIFY_TOKEN` | new | — | Apify API token, sent as a Bearer header. **Without it, Radar fails closed**: scans skip with `not_configured`, `runScanNow` throws `PRECONDITION_FAILED` "APIFY_TOKEN is not set: Radar scans are disabled.", and the dashboard shows that message. |
| `RADAR_APIFY_WEBHOOK_SECRET` | new | — | Shared secret Apify sends in `X-Radar-Webhook-Secret` (via `headersTemplate`). Generate it with `openssl rand -hex 32` (at least 32 characters). Without it, or when `NEXT_PUBLIC_APP_URL` is not public https, webhooks are off and Radar polls. The webhook route returns 503 when it is unset. |
| `RADAR_ALLOWED_EMAIL_DOMAINS` | new | `hydradb.com` | Domains allowed into Radar (csv). A verified email is still required. |
| `RADAR_ALLOWED_EMAILS` | new | — | Exact extra addresses allowed into Radar (csv). A verified email is still required. |
| `GOOGLE_HOSTED_DOMAIN` | new | — | Google `hd` hint (for example `hydradb.com`) passed to Better Auth's Google provider |
| `AUTH_DOMAIN_LOCK` | new (reviewed design) | `false` | `true` disables password sign-up, denies unverified users, blocks SSO linking onto unverified password accounts and checks Google's `hd` claim on the server. **Required for Radar in production.** It is ignored when `ALLOWED_EMAIL_DOMAINS` is empty. |
| `AUTH_SSO_ONLY` | new (reviewed design) | `false` | Turns off password sign-in and sign-up. It is ignored when no SSO provider is configured. |
| `SSO_VERCEL_CLIENT_ID`, `SSO_VERCEL_CLIENT_SECRET` | new (reviewed design) | — | Enable "Sign in with Vercel". This does not follow Google Workspace offboarding (section 8.2 step 4). |
| `NEXT_PUBLIC_APP_URL` | existing | dev: `http://localhost:$PORT` | The base for the Apify webhook URL, the self-dispatched tick, QStash destinations and Slack links. When it is unset or localhost, webhooks are skipped and Radar polls. |
| `CRON_SECRET` | existing, required | — | Authenticates the Vercel cron GETs, the self-dispatched tick POST and manual curl triggers |
| `COMPOSIO_API_KEY` | existing | — | The shared Composio key. A user's own key in Settings wins. Either way, the Slack sender needs a `ComposioClawInstance` and an active Slack connection made in Toolkits. |
| `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` | existing, **optional** | — | When the token and at least one signing key are set (and the base URL is public), `ensureRadarSchedules()` adds the exact-time schedules and the 10-minute tick, and signed POSTs are verified with `verifyQstashSignature`. Radar works fully without them. |
| `ALLOWED_EMAIL_DOMAINS`, `ALLOWED_EMAILS` | existing, **meaning extended** | — | They still gate sign-up under `SIGNUP_RESTRICTED`. **New:** when `ALLOWED_EMAIL_DOMAINS` is set, sign-in is blocked for users outside these lists (override 7), and the lists are also the ones `AUTH_DOMAIN_LOCK` uses. Set `ALLOWED_EMAIL_DOMAINS=hydradb.com`. |
| `RUN_MIGRATIONS` | new, Vercel Preview env only | — | `true` lets a preview build run `prisma migrate deploy` (only when Preview uses a Neon branch per preview). It is read by `scripts/migrate-deploy.mjs`, not by `env.ts`. |

Removed from the v1 design: `RADAR_SLACK_WEBHOOK_URL` (replaced by Composio and `RadarSettings`), `RADAR_PUBLIC_BASE_URL` and `RADAR_DEV_USE_PUBLIC_WEBHOOKS` (replaced by `NEXT_PUBLIC_APP_URL`), `RADAR_ADMIN_EMAILS` (no admin tier), `RADAR_REQUIRE_VERIFIED_EMAIL` (development never requires verification; production always does), the budgets (now `RadarSettings`), `RADAR_TRACK_REPOSTS` and `RADAR_REACTIONS_ACTOR` (reposts and the backup actor were dropped), and `GOOGLE_WORKSPACE_DOMAIN` (renamed `GOOGLE_HOSTED_DOMAIN`).

---

## 7. Slack messages (Block Kit, sent through Composio)

**General rules:**
- Every message is `{ fallbackText, blocks }`, sent as the `SLACK_SEND_MESSAGE` arguments `{ channel: settings.slackChannelId, blocks, fallback_text }`. It never also sends `markdown_text`.
- Builders keep each message within **45 blocks** (the hard limit is 50) and **3800 characters** in total (the owner's limit is about 4000), with sections at most 3000 characters, headers at most 150 and `fallback_text` at most 300. Anything larger is chunked into more messages, and each message is claimed and confirmed on its own (section 3.9).
- All user text goes through `escapeMrkdwn`, and links go through `slackLink`. That function renders only sanitised `*Url` column values and falls back to the bare label for anything containing `<`, `>`, `|` or whitespace, so scraped data can never inject `<!channel>` or foreign links.
- Tier emoji: `:red_circle:` Super, `:large_orange_circle:` Hot, `:white_circle:` Warm.
- Messages are sent one at a time, at least 1.1 s apart and at most 8 per run. After a `not_delivered` or `unknown` result the run stops sending, and the next run continues.
- Tier labels and counts come from `radar_company` as of the latest `tiersAsOf`, which is the dashboard's clock too.
- The messages post as the configured sender's Slack user (Composio acts on that user's connection), so the sender must be a member of `#competitor-radar`.

### 7.1 Signal digest (after each activity scan, and on later ticks)

Signals are grouped by company. Companies are ordered by tier rank (descending), then by the number of new signals (descending), then by name.

| Part | Content |
|---|---|
| `fallback_text` | `Competitor Radar: 12 new signals across 7 accounts (2 Super, 1 Hot)` |
| Block 1 (header) | `Competitor Radar · 12 new signals`, with ` (2/3)` appended on continuation messages |
| Block 2 (context) | `Oct 14 scan · 2 Super · 1 Hot · 4 Warm · <dashboard\|Open Radar>` |
| Then | One section per company |

Example section (synthetic):

```
:red_circle: *<{dash}?company={id}|Example AI>* · Super · 3 competitors · Pinecone CEO + AE Jane D. engaged here
• <actionUrl|Commented> · Jordan E. (Pinecone AE) → Priya X., VP Engineering ★
   _"Great write-up on recall drift at 50M vectors…"_
   Strength ●●● Strong · VP Engineering on vector recall at scale
• <actionUrl|Liked> · Marcus Y. (Weaviate Solutions/Sales Engineer) → Priya X., VP Engineering ★
   Strength ●●○ Solid · Technical buyer on a retrieval post
• +3 more on <{dash}?company={id}|Radar>
```

- Only signals judged `signal` are posted (section 4.9); the `Strength` line carries the verdict's strength and reason.

- `★` marks an ICP buyer. A company author is shown as "Example AI (company page)". "Liked a comment" is shown for `reactionTarget = "comment"`.
- Each signal line is at most about 320 characters, with the excerpt cut to 140. At most 8 signals are listed per company, and the rest become "+N more"; those still count as published.
- A section that would go over 3000 characters is split into a continuation section. A new message starts when the next company would exceed 45 blocks or 3800 characters.

### 7.2 Escalation alert (sent before the digest)

| Part | Content |
|---|---|
| `fallback_text` | `Escalation: Example AI is now Super`, or with N > 1: `Escalations: 3 accounts moved up` |
| Header | `:rotating_light: Account escalated` |
| One section per company | `*<link\|Example AI>*  Warm → *Super*` / `3 competitors · Pinecone CEO + AE Jane D. engaged here` / `People reached (30d): 4 · Signals (30d): 6 · Competitors: Pinecone, Weaviate, Qdrant · ICP fit: 88` (`–` when null) |
| Context | `<dashboard\|Open Radar>` |

At most 15 companies per message.

### 7.3 Roster digest (the roster scan's notice; also carries manual changes)

| Part | Content |
|---|---|
| `fallback_text` | `Roster refresh: +5 joined, −2 departed, 1 out of scope` |
| Header | `Roster refresh · +5 · −2 · 1 out of scope` |
| One section per competitor with changes | `*Pinecone*  +2: <url\|Jane Example> (AE), <url\|Sam Example> (SDR/BDR)` / `−1: <url\|John Example> (AE) → now at Example Corp` / `Out of scope: <url\|Ana Example> (now "Marketing Manager")` / `Role: <url\|Lee Example> AE → Sales leader` / `CEO: <url\|Kim Example> is now CEO` |
| Manual changes section (when any happened since the last roster scan whose digest was built and sent: `error` null and `noticeSentAt` set, so a week skipped for budget rolls into the next digest) | `Manual: <url\|Jo Example> removed by thomas@… ("not sales")`, `<url\|Max Example> added (pinned) by …`, `<url\|Ray Example> restored by …` |
| Context | Active and monitored totals per competitor, then `Open Radar → Reps` |

- **Bulk mode** applies when more than 40 reps joined, as on the first load. It replaces the joined lists with one line, for example `Loaded 143 reps: Neo4j 41 · Pinecone 22 · …`. Departures and out-of-scope changes are still listed.
- If any roster run failed, add: `:warning: 1 of 3 roster runs failed - departures and role checks were not evaluated this week.`

### 7.4 Scan notice (each part sent at most once per scan, leased and resumed by part; section 3.9)

`buildScanNoticeMessage` returns `null` (nothing is sent) for a `completed` activity scan with no baseline signals.

| Case | Message |
|---|---|
| `failed` | `:x: Radar scan failed (Oct 14 scan): <error or "all 6 Apify runs failed">. Next scan about Fri, Oct 16, 7 AM PT.` |
| `partial` | `:warning: Radar scan partial: 2 of 6 Apify runs failed (comments #2 TIMED-OUT, reactions #1 FAILED). Signals from the other runs were published.` |
| Baseline | `:information_source: Baseline loaded for 143 reps: 1,210 earlier signals stored on the dashboard (not posted individually).` |
| `budget_exceeded` | `:money_with_wings: Radar scan skipped: Apify spend this month $402 ≥ budget $400 (Radar Settings).` |
| Plan limit (`planLimitRuns > 0`, any status) | Adds `:no_entry: 3 Apify runs were refused by the Apify plan (402 / usage or run limit). Upgrade the Apify plan; this is not a scraper failure.` |

Every notice ends with a context block containing the scan cost, the number of excluded signals ("412 engagements ignored: non-technical authors or competitors"), and a link to Radar.

### 7.6 CEO leads (between the escalations and the digest)

`publishCeoLeadUpdates` posts one message (chunked like the others, at most 15 leads per message) for every lead whose `status` is a **result**, `corroborated` or `none_found`, and differs from `announcedStatus`, inside its watch, and only while its triggering CEO engagement counts (`ready` + judged `signal`, section 4.9). Queued and digging leads are not posted (D16). Claim/lease protocol as for escalations: `announceClaimToken` (`led_…`) + `announcePendingStatus` → `announceSendingAt` → send → `announcedStatus` set **only** on confirmation; a not-delivered send is released; lease recovery clears a claim without a marker and counts one with a marker as sent.

| Status | Line |
|---|---|
| `digging` ("lead found") | `:mag: *<link\|Acme>* · Pinecone CEO Edo L. <url\|Liked> → Priya S., Staff ML Engineer` / `Lead found: digging into Pinecone's reps for engagement there.` |
| `corroborated` | `:red_circle: *<link\|Acme>* · *Super* · Pinecone CEO + AE Jane D. engaged here` / the CEO line / up to 3 `• <url\|Commented> · Jane D. (Pinecone AE) → Sam S.` |
| `none_found` | the CEO line / `No Pinecone rep engagement there in 90 days (14 reps checked). Watching until Nov 12.` (`; dug recently, stored engagement only` on a cooldown; `; Pinecone's reps were dug recently, stored engagement only` when the competitor's reps were dug for another lead) |

Header `:mag: CEO leads`; context "A competitor CEO engaged with someone at these accounts. Super needs another rep of the same competitor there too." The `digging` line is no longer sent: the first message is the outcome. The Super escalation for a corroborated lead is the normal section 7.2 alert.

### 7.5 Test message

`buildTestMessage`: a header `Competitor Radar test`, plus the section `Sent by {email} at {Oct 13, 7:00 AM PT}. If you can read this, Radar can post to {channelLabel}.` and a link to Radar.

---

## 8. Cost controls and runbook

### 8.1 Cost controls

Prices were verified live on 2026-10-13: reactions and comments cost $0.002 per item, the employees actor $0.004 per profile (Short mode, `all_at_once`, so no per-company start fee), and the profile scraper $0.004 per profile. The whole live test cost about $0.12.

| Layer | Mechanism |
|---|---|
| Per run | `maxItems` (`profiles × perProfile`) and `maxTotalChargeUsd = maxItems × price × 1.1`. `postedLimit: "month"` filters by the post's date. |
| Per scan | `settings.scanBudgetUsd` (default $8). `planActivityRuns` scales per-profile items down to 3, then drops the lowest-priority reps (`repsSkipped`, shown in the notice). |
| Per month | `settings.monthlyBudgetUsd` (default $400), checked against `Σ radar_scan.costUsd` (Apify's real `usageTotalUsd`). Over budget, scans are skipped and a notice goes out. |
| Enrichment | Once per person, cached for 180 days, at most 3 attempts, at most `settings.enrichMaxPersonsPerScan` (300) per scan. **Authors whose headline already fails the persona rule are never enriched.** |
| Roster | Weekly, 3 runs with `maxItems` 600/150/200. Re-checks: at most 200 profiles a week. |
| CEO lead digs | Only for a **new** lead with no stored rep engagement. `settings.digBudgetUsd` ($3) per scan, shared by all digs and also capped by what is left of the monthly budget; `maxDigsPerScan` (5) competitor pulls per scan; `digCooldownDays` (30) per (competitor, company), and a rep dug for one lead is not dug again for another lead of the same competitor within 14 days (`RADAR_CEO_LEADS.competitorDigCooldownDays`); `digMaxItemsPerProfile` (50) × 2 kinds × $0.002 = $0.20 per rep, and the budget is checked against the runs' charge caps (+10% headroom, rounded up per run), so $3 covers 13 reps. At most 20 dig runs start at once. Leads that do not fit wait (queued) for the next scan. Dig runs carry `maxItems`/`maxTotalChargeUsd` like activity runs. |
| Operator | Switch roles off (`monitoredRoles`), remove reps, lower the per-profile items. |

**Estimate for 150 monitored reps** (rosters are small, so this is generous):

| Item | Worst case |
|---|---|
| Per activity scan | 150 × 2 kinds × 10 items × $0.002 = **$6.00** (within the $8 scan budget) |
| Per month, activity | default Mon/Wed/Fri: 3 × 4.3 weeks × $6 ≈ $78 (all seven scan days: 30 × $6 = $180) |
| Per month, roster | about (300 profiles + 50 re-checks) × $0.004 × 4.3 weeks ≈ $6 |
| Per month, enrichment | about 100 new technical-looking authors a day × $0.004 × 30 ≈ $12 |

That is about $100 a month on the default Mon/Wed/Fri and about $200 with all seven scan days, so the $400 monthly budget leaves ample headroom. Duplicates are billed (the actors return the latest `maxItems` per profile each run, and dedupe happens on our side), so lowering per-profile items is the main lever.

### 8.2 Runbook

0. **Platform.** Vercel Hobby works (section 0). Apify: the Free plan worked for the live test. Upgrade to a paid plan if scan notices show `apify_plan_limit`.
1. **Apify.** Copy the account token into `APIFY_TOKEN` (Vercel production env). Set `RADAR_APIFY_WEBHOOK_SECRET=$(openssl rand -hex 32)`. Confirm `NEXT_PUBLIC_APP_URL` is the production https origin. Otherwise webhooks are skipped and Radar polls on cron hits and Sync now.
2. **Auth and access.** Set `ALLOWED_EMAIL_DOMAINS=hydradb.com`, `GOOGLE_HOSTED_DOMAIN=hydradb.com` and optionally `RADAR_ALLOWED_EMAILS`.
3. **Migration.** Merge to main. The production `vercel-build` runs `prisma migrate deploy`, which applies `20261013200000_competitor_radar`. Preview builds skip migrations unless `RUN_MIGRATIONS=true`. Never edit a pushed migration folder. Nothing is run by hand.
4. **Sign-in lock** (WP5), in this order:
   1. Add `https://<prod>/api/auth/callback/google` to the Google OAuth client.
   2. Optional: create a "Sign in with Vercel" app with the redirect `https://<prod>/api/auth/callback/vercel`, then set `SSO_VERCEL_CLIENT_ID` and `SSO_VERCEL_CLIENT_SECRET`.
   3. **Clean up unverifiable password accounts (required, before the lock).** In the Neon console:
      ```sql
      SELECT u.id, u.email, u."createdAt" FROM "user" u
      JOIN account a ON a."userId" = u.id AND a."providerId" = 'credential'
      WHERE u."emailVerified" = false AND split_part(lower(u.email), '@', 2) = 'hydradb.com';
      ```
      Delete any you do not recognise, together with their sessions and accounts. For real colleagues, delete only their `credential` account row; their next Google sign-in then links cleanly and verifies them.
   4. Set `AUTH_DOMAIN_LOCK=true` and deploy. (Setting `ALLOWED_EMAIL_DOMAINS` in step 2 already blocks off-domain sign-ins.)
   5. **Purge off-domain sessions (required).** Sessions are extended on use and would otherwise never end:
      ```sql
      DELETE FROM session WHERE "userId" IN (
        SELECT id FROM "user" WHERE split_part(lower(email), '@', 2) <> 'hydradb.com'
          AND lower(email) NOT IN (/* ALLOWED_EMAILS, lower-cased */ ''));
      ```
   6. Sign in once with Google (this verifies your email). Only then, optionally, set `AUTH_SSO_ONLY=true`.
   7. **Offboarding (ongoing):** suspend the person's Workspace account **and** run `DELETE FROM session WHERE "userId" = '<id>'; DELETE FROM account WHERE "userId" = '<id>' AND "providerId" = 'vercel';`. If the person was the Slack sender, set a new sender.
5. **Slack sender.**
   1. In `/dashboard/toolkits`, connect Slack (Composio).
   2. In Slack, join `#competitor-radar` (channel id `C0C8Y2MECM8`).
   3. In `/dashboard/radar` → Settings, turn on "Post to Slack from my connected Slack account".
   4. Click **Send test message** and confirm it arrived. `not_in_channel` means you must join the channel first.
6. **Schedules.** Vercel crons are in `vercel.json` and need nothing else. Optional, with QStash: set `QSTASH_TOKEN` and a signing key. The next cron hit calls `ensureRadarSchedules()`. Check Settings → Scheduling for "radar-activity-scan", "radar-roster-weekly" and "radar-tick". Also check HydraDB's LinkedIn slug and add it to `RADAR_SELF_COMPANY` if it differs from `hydradb`.
7. **First roster load.** Reps → **Refresh roster now**. Wait 5 to 20 min (or click Sync now) for the roster digest. Then review the Reps view: remove anyone irrelevant, add missing reps by URL, and untick roles you do not want scanned.
8. **First scan.** **Run scan now**. This is the baseline for every (rep, kind). Expect escalation alerts and a single "Baseline loaded" notice.
9. **Verify the webhook header (one time).**
   - In the Apify console, open the first run's webhook dispatch and confirm it returned 200. Radar logs `[radar] webhook accepted` for it.
   - If dispatches show 401, Apify did not send `headersTemplate`. In that case set `RADAR_WEBHOOK_SECRET_TRANSPORT = "query"` in `config.ts`, which sends the secret as `?s=` on the request URL (it is then visible in Apify's webhook log), and redeploy.
   - Until this is fixed, polling still processes every run.
10. **Steady state.** Activity scans run once a day at about 7am PT on the scan days (default Mon/Wed/Fri, Settings → Scan days; the Vercel cron fires at 7am PDT / 6am PST and may start up to an hour late; with QStash they run at 7am exactly in summer, while in winter the 6am PST cron still runs first and the 7am QStash call is skipped as `duplicate_slot`). Run scan now works on any day. The roster refreshes on Mondays. Every cron hit, webhook and Sync now also reconciles and publishes.
11. **Manual triggers without the UI:**
    ```bash
    curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://<prod>/api/radar/scan
    curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://<prod>/api/radar/roster
    curl -X POST -H "Authorization: Bearer $CRON_SECRET" -H "Content-Type: application/json" \
         -d '{"source":"manual","pollAll":true}' https://<prod>/api/radar/tick
    ```
12. **Local development and the live smoke test.**
    - Use a **separate** `APIFY_TOKEN` and a **non-production** `DATABASE_URL` (a Neon dev branch) in `.env.local`. Never use production values pulled with `vercel env pull`.
    - In development `NEXT_PUBLIC_APP_URL` is `http://localhost:<PORT>`, so webhooks are skipped automatically and runs are polled.
    - Route auth is skipped in development (the same as `/api/cron/trustclaw`), and the catch-up never runs outside production, so nothing starts a billed scan by itself.
    - Smoke test: sign in on localhost (no verification is needed in development) → Settings → set yourself as sender (with a Slack test channel id) → Reps → Add rep by URL (one test profile) → Run scan now → click **Sync now** every minute until the scan completes → check the feed and Slack.
    - Scripted live smoke test without the UI or Slack: `scripts/radar-smoke.ts` (header has the command). It refuses any non-local `DATABASE_URL` (use `npx prisma dev`), runs a capped Pinecone roster refresh, two activity scans for 4 reps in polling mode, prints the Slack Block Kit payloads instead of sending them, and checks dedupe. About $0.25 of Apify credit.
13. **CEO leads.** Signals tab → **CEO leads** lists every open lead: the competitor CEO and the post they engaged with, the account, the status (Queued, Digging, Confirmed, No rep found), reps checked, and the confirming rep engagements with links. Tune the limits in Settings → **CEO leads and digs** (`maxDigsPerScan = 0` turns digs off; leads are still confirmed from stored signals). A lead stuck in **Digging** belongs to a scan that has not finalized; it completes when that scan finalizes or is reaped. To re-dig a pair before its cooldown ends, lower `digCooldownDays` (it also shortens the 14-day per-rep re-dig guard). A lead whose rep engagements all aged out of `corroborationWindowDays` goes back to "No rep found" and its account stops being Super through it. Company-page posts show as "Company page post" under "Show excluded"; set `RADAR_SIGNAL_RULES.countCompanyPagePosts = true` in `config.ts` only if they should count again.
14. **Troubleshooting:**

    | Symptom | Where to look |
    |---|---|
    | "Slack publishing is paused" | No sender. Settings → Slack sender. |
    | "Slack delivery failed (not_in_channel / invalid_auth / sender_unavailable)" | The sender must join the channel, or reconnect Slack in Toolkits, or the sender's agent instance is missing. Signals retry on the next run. |
    | "N may not have reached Slack" | Unknown outcome (Composio timeout or error). Rows have `publishSendingAt` set and `publishedAt` null. They are never re-sent; check the channel by hand. |
    | Stuck scan | `radar_scan` with an active status. The tick aborts its runs after 4 h and force-finalizes after 5 h. Click Sync now to tick immediately. |
    | Failing runs | `radar_apify_run.error` (`apify_plan_limit` = upgrade Apify; `actor_mismatch` = wrong actor adopted), `apifyStatus`, and the Apify console |
    | A CEO like did not make an account Super | Expected (section 4.8): it opens a CEO lead. Super needs another rep of that competitor engaging there within 90 days. The lead's status and `digSkipReason` say what happened. |
    | Signals look wrong (too many or too few) | The feed with "Show excluded" shows `excludedReason` per signal. Edit `AUTHOR_HARD_EXCLUDE` or `AUTHOR_TECH_INCLUDE` in `config.ts`. |
    | A good rep was marked departed or out of scope | Reps → Restore (out_of_scope restores as pinned). The event history shows why. |

---

## 9. Test plan (vitest, node environment, synthetic fixtures only)

| File (package) | Key cases |
|---|---|
| `runtime.test.ts` (WP0) | `isPublicHttpsUrl` rejects localhost, 127.0.0.1, `*.local`, private IPv4 and http. `radarWebhooksEnabled` is false without the secret or with a localhost base. `radarQstashEnabled` needs the token, a signing key and a public base. |
| `apify.test.ts` (WP0) | Section 5 WP0 list. Webhook `headersTemplate` JSON carries the secret, and the `query` transport puts it in `requestUrl` with no header. `encodeURIComponent("harvestapi~linkedin-profile-reactions")` path. |
| `radar-slack.test.ts` (WP0) | Section 5 WP0 list: the exact `execute` call, the success `ts`, `not_delivered` versus `unknown` classification, `invalid_local` without a call, timeout → `unknown`, and `checkSlackConnection`. |
| `qstash.radar.test.ts` (WP0) | Schedule upsert headers (`Upstash-Cron`, `Upstash-Schedule-Id`), `getQstashSchedule` 404 → null, and `publishQstashMessage` returns null when disabled. |
| `linkedin.test.ts` (WP1) | `safeLinkedinUrl`: a URL containing `>` is re-encoded or rejected; non-LinkedIn hosts, `http:` and `javascript:` → null; credentials are dropped. `isSafeLinkedinSlug` rejects `a>b`, spaces and over-long slugs. Search URL → `isLinkedinSearchUrl` and a null slug. `normalizeProfileUrl` keeps URN-style slug case and strips the query and trailing slash. Every reaction verb, plus "found X's comment on this funny" → `funny` + `comment`. `parseApifyDate` (ISO, ms, invalid). |
| `normalize.test.ts` (WP1) | Each synthetic fixture becomes the expected normalized value. Reaction: `externalId = item.id`, `actedAt = createdAt` (later than `postedAt`), `queryProfile` echoed, `actorVanityUrl` with the query stripped. Comment: `commentText` from `commentary`. Company author (`type: "company"`). Missing id → `no_external_id`. No usable URL → `no_post_url`. Employee: URN-style `linkedinUrl` kept, first current position used, two positions at one company. Profile: `currentPosition` first, `experience` without `endDate` as the fallback, search-URL company → name-only ref, `originalQuery` string or object. |
| `signal-rows.test.ts` (WP1) | `buildSignalRow` copies `repIsCeo`, clamps `actedAt` to `now`, falls back to `now` with `actedAtExact=false`, sets `readyAt` only for ready rows, and maps every column. `personEnrichUrl` prefers the canonical slug URL. |
| `roles.test.ts` (WP1) | Table-driven: "Strategic Account Executive", "Senior Enterprise Account Executive" and "Account Executive" → `ae`; "Head of Global Sales" and "Director of Commercial Sales & Business Development" → `sales_leader`; "Founding BDR" → `sdr_bdr`; "VP of Sales" and "CRO" → `sales_leader`; "Sales Engineer" and "Solutions Architect" → `solutions_engineer`; "Founder & CEO" → `ceo_founder` with `isCeoTitle` true; "Co-Founder" → `ceo_founder` with `isCeoTitle` false; "Sales Operations Manager", "Recruiter" and "VP Engineering" → null. |
| `persona.test.ts` (WP1) | The section 4.3 table. Exclusion beats inclusion ("Talent Partner, Engineering"). Soft exclude versus include ("Data engineering consultant" is technical, "Management consultant" is not). `founder_tech` through the company name or website. `headlineExcluded` only when the title is null. ICP levels (Staff Engineer, Principal Engineer, Head of AI Platform, VP Engineering, Enterprise Architect, Head of AI Innovation, CTO, Founder); `isIcpBuyer` false when not technical or not in the US. `isUsLocation` for "San Francisco Bay Area", "Austin, Texas, United States", "Seattle, WA", and false for "London, England, United Kingdom". |
| `companies.test.ts` (WP1) | `companyRefKey` (`un:`/`id:`/`name:`/null). `matchCompetitor` by id, by slug, and by alias only without a slug; "Chroma" with the slug `chroma` does not match `trychroma`. `isSelfCompany`. `isInvestorCompany` by name pattern and explicit slug. `classifyCompany` returns `competitorId`. |
| `exclusions.test.ts` (WP1) | `company_page_post` for every company author by default (`before_rep_joined` still first); with `countCompanyPagePosts` on, every `resolveSignalStatus` branch and the order between them: `self_post` beats everything; `colleague` (known rep of the same competitor, or the rep's own company page); `author_at_competitor`; `author_at_hydradb`; investor → `non_technical_author`; `unresolved_company` (no company, enrich failed or not found, no current company); a headline-excluded person → `non_technical_author` without enrichment; pending → `pending_enrichment`; a technical person at a normal company → `ready`. |
| `tiers.test.ts` (WP1) | **No CEO rule**: a CEO signal alone is Warm; a corroborated CEO lead in the window makes Super with its reason (also with no ready signal), outside the window it does not. Two competitors → super. One competitor with 2 people → hot. One competitor with 2 signals on 1 person → warm. Company-page posts do not count as people. **30-day edge** on `actedAt`: exactly 30 d is excluded, 30 d − 1 ms is included. Cooled. `tierReason` strings. The escalation matrix and `alertedTierAfterRecompute`. |
| `slack-format.test.ts` (WP1) | Every built message passes `validateSlackMessage` (≤ 45 blocks, ≤ 3800 chars, sections ≤ 3000, header ≤ 150, fallback ≤ 300), including a 300-signal digest and a 150-change roster digest. Chunking keeps `signalIds` per message, and a subset of a message's signals builds a single message. "+N more". Escaping. `slackLink` with `>` or `|` → bare label. Roster bulk mode, manual-changes section, failed-run warning. `buildScanNoticeMessage` is null for a clean completed scan and adds the plan-limit line. |
| `scan-slots.test.ts` (WP2) | `activitySlot` at 14:00 and 14:59 UTC in PDT and PST → the PT date; QStash 07:00 PT gives the same key as the Vercel cron; across both DST changes. PT weekday (not UTC) decides the scan day. `rosterSlot` ISO week in PT. `nextScheduledScanAt` / `nextScanLabel` with and without QStash, on scan days only, across both DST changes. |
| `scan.test.ts` (WP2) | `not_configured` with the exact message. P2002 → `duplicate_slot` versus `scan_active`. Scan and run rows are written in one transaction: a failure in `createRunRows` leaves no scan row. `recently_scanned` for automatic triggers only. `too_soon`. `budget_exceeded` and `no_reps` write terminal `failed` rows. Only `active` reps with a pinned flag or a monitored role are planned. Reaper: 4 h aborts runs; 5 h fails non-terminal runs as `reaped`. |
| `plan.test.ts` (WP2) | Budget scaling, then reps truncated by role priority (pinned first). Baseline and steady batches per kind. Exact actor inputs: reactions/comments `{ profiles, maxItems, postedLimit: "month" }`; enrich and recheck `{ urls }` **only** (no other key); employees `{ companies, functionIds | seniorityLevelIds | jobTitles, maxItems, profileScraperMode: "Short ($4 per 1k)", companyBatchMode: "all_at_once" }`. `maxItems`/`maxChargeUsd` math. |
| `runs.test.ts` (WP2, mocked db and apify) | A claim count of 0 → `not_claimable` (duplicate webhook). Two concurrent `processApifyRun` → one processes. Non-terminal → released. Webhook adoption. Mismatch rejected. `actId` mismatch → `actor_mismatch`. Dataset read from `run.defaultDatasetId`. 4xx start → failed; 402 → `apify_plan_limit`. **502 or timeout on start → stays `starting`, no second POST.** 429 → pending. `reconcileStart` matching INPUT → adopted. Orphan run aborted and costed. **Deadline** → release with the offset kept, and `requestRadarTick` called with `delaySec: 0`. Webhooks omitted when `radarWebhooksEnabled()` is false. |
| `ingest.test.ts` (WP2, mocked db) | **Dedupe across scans**: the second ingest of the same items inserts 0, and the returned rows are exactly the new ones. **Two reactions by one rep on one post** (post and comment, different `id`) → 2 signals. Item → rep via the exact `query.profile`, then the normalized fallback; unknown → `unmapped`. `vanityUrl` and `linkedinProfileId` are learned. A headline-excluded new person gets `enrichStatus='skipped'` and an excluded signal. Baseline flag from the run. Unsafe URLs → null. |
| `enrich.test.ts` (WP2) | `selectPersonsToEnrich` skips `skipped` persons. Mapping back by `originalQuery`, then `publicIdentifier`/`id`. A search-URL company → `nameKey` company. Persona and ICP re-classified with the title. `pub:` merge. Attempts → `not_found`/`failed`. |
| `lifecycle.test.ts` (WP2, pure) | Every row of the section 3.12 table: new tracked → joined; active untracked not pinned → out_of_scope; pinned stays active; departed and tracked → joined; excluded is never reactivated; role change → `role_changed`; isCeo flip → `ceo_changed`. `decideRecheckOutcome`: other company → departed with `departedToCompany`; same company with an untracked title → out_of_scope (pinned: stays); not returned → `missed`. |
| `roster.test.ts` (WP2, mocked db) | One `findMany` per page, `createMany` for new reps, batched updates, events written with `scanId` and `source: "auto"`. Re-check candidates only when every roster run SUCCEEDED, only for competitors with ≥ 1 rep seen (pinned reps always), and capped at 200. |
| `rep-actions.test.ts` (WP2) | exclude/restore/add with events (`source: "manual"`, `actorEmail`). Restoring from out_of_scope sets `pinned`. `add` of an existing excluded rep restores it; an existing active rep → `CONFLICT`; a non-`/in/` URL → `BAD_REQUEST`. |
| `advance.test.ts` / `finalize.test.ts` (WP2) | Only one winner for `running→enriching`. `starting` with no pending rows → `running` and continues. Nothing to enrich → straight to finalize. Monitors set per (rep, kind) only for successful runs. A `failed` scan still recomputes and records `tiersAsOf`. `publishableAt` is stamped after the recompute. A stale token cannot complete. Finalize self-dispatches a tick and publishes inline only when the dispatch fails. Roster finalize counts events. |
| `tiering.test.ts` (WP2) | Only changed rows are written. `previousTier`/`tierChangedAt` set on change. The Cooled sweep clears `alertedTier`. Windows use `actedAt`. `stampPublishable` stamps only ready, non-baseline, unclaimed rows. |
| `dispatch.test.ts` (WP2) | `delaySec: 0` → POST to `/api/radar/tick` with the `Bearer CRON_SECRET`, `X-Radar-Tick-Depth` and `pollAll` body; refused at depth 4 and without a base URL; a 5 s timeout → false. `delaySec > 0` without QStash → false, with no fetch; with QStash → `publishQstashMessage` with `notBefore` and the 10-minute dedup id. |
| `publish.test.ts` (WP2, mocked db and radar-slack) | **No sender → nothing is claimed (paused)**, and signals stay candidates. Two concurrent publishers claim disjoint sets. A ready signal from an active scan (no `publishableAt`) is not claimed. One claim per message; `publishSendingAt` is written before the call. **Lease**: a claim with no sending marker older than 5 min is reset and re-sent by a later run; one with a marker is never reset. A publisher that lost its lease does not send. **`unknown` (timeout or generic throw) → not released and never re-sent; the loop stops.** **`not_delivered` → released, the loop stops, and there is no second send in the same run; the next run sends it.** Success then a confirm DB error → confirm retried and ids never released. Each message is confirmed separately. Stale → `skipped:stale`. Baseline signals are never claimed. Escalations: `alertedTier` changes only on success. Notices: a multi-part roster digest failing on part 2 resumes at part 2. `recordSlackOutcome` is called. |
| `tick.test.ts` (WP2) | Catch-up only for cron/qstash sources, only in production, only ≥ 75 min after the slot's cron hour and within 6 h, never with `pollAll`, and not when the slot already has a scan. `pollAll` polls every non-terminal run older than 2 min regardless of `lastPolledAt`. Stale processing and finalize are reclaimed. Lease recovery for all three. Publishing is skipped (`publishPaused`) without a sender. Re-arm uses QStash only. The deadline is respected. |
| `schedules.test.ts` (WP2) | `ensureRadarSchedules` returns `{ enabled: false }` without QStash or signing keys or with a localhost base. It upserts only missing, paused or mismatched schedules (idempotent on the second call). The cron strings are exact; an installed `0 7,15` activity schedule is replaced in place by `0 7`. `getRadarScheduleHealth` flags a mismatch. |
| `route-auth.test.ts` (WP3) | `authorizeCronRequest` matches the trustclaw route: dev → ok, missing `CRON_SECRET` → 503, bad bearer → 401. QStash is verified with the exact route URL; a rejection logs the expected URL, never the signature. Webhook secret: 503 when unset, 401 when wrong, header versus `query` transport. |
| `query-helpers.test.ts` (WP3) | `getAsOf` returns the latest `tiersAsOf`, including from a failed scan. `windowStart` for each window, counting back from `asOf`. `feedSignalWhere` uses `actedAt`, and `includeExcluded` widens the statuses. `monitoredRepWhere` shape. ICP where-clause shape. |
| `ceo-leads.test.ts` (CEO lead + dig, end to end) | A person-post CEO like opens a lead, not Super; the dig (exact inputs, `isBaseline`, competitor) finds nothing → `none_found`, Warm, dig rows stored but never posted, dig author enriched; a later scan's regular rep engagement → corroborated → Super + exactly one alert, no new dig. A company-page post opens no lead and counts nowhere. A stored rep signal excluded as `non_technical_author` corroborates without a dig → Super + one alert. The cooldown blocks a second dig. `maxDigsPerScan` leaves the second competitor's lead queued for the next scan; the dig budget trims reps. A dig run's duplicate webhook is processed once, and "digging" is announced while the dig runs. |
| `pipeline.test.ts` | Person authors only (enrichment included); a company-page post is excluded, untiered and never posted. |
| `auth-gate.test.ts`, `access.test.ts` (WP5) | Section 5 WP5 lists |

Run `pnpm test` and `pnpm check`. UI components need no unit tests in v1. Verify the page by hand at 375 px (no horizontal overflow on `/dashboard` and `/dashboard/radar` with the Radar tab visible) and on desktop, in three states: empty, after a roster load, and after a scan. Also verify that the Slack warning banner appears with no sender set.

---

## 10. HydraDB layer (built 2026-10-21) and CRM (later)

- **What lives where.** Neon holds the operational state: rows, claims and tiers. HydraDB holds a searchable mirror of all of it in one shared collection, `hydraRadarCollection()` (`<HYDRADB_COLLECTION>_radar`), never per user, because Radar is the team's dataset. `src/server/radar/hydra-sync.ts` ingests, as `app_knowledge` with stable ids `radar_<entity>_<rowId>` and `upsert`:
  - competitors, reps (`radar_rep_<id>`), rep events, persons (`radar_person_<id>`), companies (`radar_company_<id>`);
  - signals (`radar_signal_<id>`) with the post text, the comment text, the author and the judge's verdict and reason;
  - CEO leads, actions (`radar_action_<id>`, including draft subject and body, note text, touch text) and scans.

  `src/server/radar/hydra-documents.ts` renders each row as prose that names the rep, competitor, author and account, so HydraDB's graph links them, plus a few `additional_metadata` tags (`entity`, `competitor`, `company`, `tier`, `status`, `kind`, …) for exact filters.
- **When.** Tick step `hydra-sync` runs after publish on every tick (cron, webhook, Sync now, self-dispatch) under a lease on `radar_settings` (`hydraSyncLockedAt/By`, 10 min), by a `(updatedAt, id)` watermark per entity (`createdAt` for the immutable rep events) stored in `hydraSyncCursors`. It is time-budgeted and requests a fresh tick when rows remain; the first run after deploy backfills everything from empty cursors. Rows HydraDB rejects are logged and skipped; rows it does not confirm stop the pass and are retried. `scheduleRadarHydraSync()` runs a 20 s pass in `after()` from `createAction`, from a confirmed send and from an ICP-fit edit so what a user just did is searchable at once. `hydraSyncedAt` / `hydraSyncError` show in Settings → Memory (HydraDB).
- **Who reads it.** The agent's `radar_search` tool (Radar users, HydraDB configured) runs a hybrid query on the collection with an optional `entity` filter; the draft request tells the agent to use it for an account's history. The actor's own instance also gets an `app_activity` line per Radar action (`recordActivityForUser`), so "what did I do in Radar" is answerable from personal memory too.
- **CRM.** `RadarCompany.icpFit`, `icpFitSource` and `domain` are the integration points. A CRM sync sets `icpFitSource="crm"`. Tiering does not change.
- **Slack threads.** `publishSlackTs` makes it possible to thread later updates about the same company under the original message.
- **HydraSpace.** The agent can later read Radar through new tRPC procedures or HydraDB search. Nothing in v1 assumes an agent consumer.
