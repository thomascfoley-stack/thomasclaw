# Radar: growable competitor list, categories, agent-driven adds

Plan, 2026-10-26. Extends `docs/competitor-radar.md` (the build spec) and
`docs/radar-redesign-plan.md`. Nothing here changes tiers, signals, actions or
the publish protocol.

## 0. What exists today, and what blocks the ask

- `RadarCompetitor` is already a table (slug, name, LinkedIn URL, universal
  name, learned numeric id, aliases, active). Reps, signals, CEO leads and
  Hydra documents all hang off it by id. The data model is fine.
- The list is **owned by code**: `RADAR_COMPETITORS` in
  `src/server/radar/config.ts`. `syncCompetitors()` (`scan.ts`) upserts the
  ten entries at the start of every scan and **deactivates every row whose
  slug is not in the file**. A competitor added any other way is switched off
  at the next scan. This is the one real blocker.
- Ten other places read the static list instead of the table: `addRep.schema`,
  `getReps` (ordering), `rep-actions` (slug check), `scan.ts`, the test
  fixtures, and four client components (`add-rep-dialog`, `filter-bar`,
  `queue-list`, `reps-view`).
- Finding people already works and already covers the roles asked for. The
  weekly roster refresh runs the Apify `linkedin-company-employees` actor
  with four queries: sales + business development functions, CXO/owner
  seniority, solutions titles (Solutions Engineer, Sales Engineer, **Solutions
  Architect**, Solutions Consultant, Customer/Field/Pre-Sales Engineer), and
  account-management titles. `classifyTrackedRole` maps titles to AE, SDR/BDR,
  sales leader, account manager, partnerships, solutions engineer and
  CEO/founder. Roster changes post to Slack as the roster digest.
- The roster scan is **one batch for all competitors** (`companyBatchMode:
  "all_at_once"`, one `maxItems` per query across every company). That is the
  scaling constraint, see 4.

## 1. Decisions

| # | Decision | Why |
|---|----------|-----|
| C1 | **The table is the source of truth; the config file becomes a seed.** `syncCompetitors` becomes `seedCompetitors`: insert-if-missing, never update, never deactivate. Every reader of `RADAR_COMPETITORS` moves to the table (one `getCompetitors` query, prefetched on the Radar page). | Adding a competitor must survive the next scan. The seed keeps fresh installs working. |
| C2 | **Adding a competitor is a Radar write (R2): one row, then a roster scan scoped to that competitor.** No Slack send, no approval. The scan is what "finds the AEs, CEOs and SAs". | Reuses the proven Apify roster pipeline instead of a second scraper. The result lands in the Reps view and the roster digest like any weekly refresh. |
| C3 | **The agent does not scrape LinkedIn.** It gets `radar_add_competitor` (name, LinkedIn company URL, aliases, categories) and `radar_competitors` (list). It may use its web tools to find the company URL, but people discovery is the roster scan, server-side, budgeted, logged in `radar_apify_run`. | Model-driven LinkedIn scraping from chat is slow, unbudgeted, ToS-fragile and would bypass the rep lifecycle (events, dedupe, departures). The actor already returns exactly the roles wanted. |
| C4 | **Categories are a table, not a free-text tag.** `RadarCategory { slug, label, description, color }`, many-to-many with competitors. Create on the fly from the competitor dialog or the agent. | Filters (queue, feed, reps), reason chips ("Graph DB competitor"), Hydra metadata and the Slack digest all need a stable id, and the same label must not be spelled three ways. |
| C5 | **Competitors are paused, never deleted.** `active=false` stops roster and activity scans; reps, signals and history stay. | `onDelete: Restrict` everywhere already; signals made while a competitor was tracked stay valid. |
| C6 | **Roster scans become per-competitor runs with a per-competitor cap.** | With 25 competitors a shared `maxItems: 600` for "all sales people" truncates the big ones and starves the new one. Per-company runs also make the scoped scan in C2 the same code path as the weekly one. |

## 2. Data model

```prisma
model RadarCompetitor {
  // existing columns unchanged, plus:
  source          String   @default("seed")   // "seed" | "manual" | "agent"
  addedByEmail    String?
  notes           String?                     // free text shown in the dialog
  pausedAt        DateTime?
  pausedByEmail   String?
  rosterRefreshedAt DateTime?                 // last roster scan that included it
  repCountCache   Int      @default(0)        // active reps, maintained by the roster
  categories      RadarCategory[]             // implicit m:n (radar_competitor_category)
}

model RadarCategory {
  id          String   @id @default(cuid())
  slug        String   @unique                // "memory-company", "graph-database"
  label       String                          // "Memory Company"
  description String?
  color       String?                         // one of the chart-1..5 tokens, picked in the UI
  createdByEmail String?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  competitors RadarCompetitor[]
  @@map("radar_category")
}

model RadarScan     { competitorIds String[] @default([]) } // roster scans: which competitors this scan covered ("all" = every active one at start)
```

Migration: `npx prisma migrate dev --name radar_competitor_categories`. The
seed step runs on the first tick after deploy and back-fills `source="seed"`
for the ten existing rows (they already exist; nothing else changes).

Hydra mirror: `competitorDocument` gains the categories in its text and a
`categories: [slug]` metadata tag; a category edit bumps `updatedAt` on every
competitor in it so the watermark sync picks the change up. No new entity.

## 3. Server

### 3.1 `server/radar/competitors.ts` (new, replaces `syncCompetitors`)

- `seedCompetitors()`: `createMany({ skipDuplicates })` from the config file.
- `parseCompanyUrl(raw)`: accepts `linkedin.com/company/<slug>` with or
  without scheme/www/trailing path; returns the canonical URL and universal
  name, or null. Same safety rules as `linkedin.ts`.
- `addCompetitor({ name, linkedinUrl, aliases, categorySlugs, notes, source, actorEmail })`:
  unique on `linkedinUniversalName` and `slug` (slug derived from the name,
  suffixed on collision). An existing paused row with the same universal name
  is **resumed**, not duplicated (returns `{ kind: "resumed" }`). Writes an
  `app_activity` record, then calls `startRosterScan({ competitorIds: [id],
  trigger: "manual" | "agent" })`.
- `setCompetitorActive(id, active, actorEmail)`: pause/resume. Resuming resets
  nothing; the next weekly roster includes it. Pausing leaves reps `active`
  but the activity planner already filters by `competitor.active`.
- `updateCompetitor(id, { name?, aliases?, notes?, categorySlugs? })`.
- Category CRUD: `upsertCategory`, `deleteCategory` (detaches, never fails on
  use).

### 3.2 Roster scan scoped to a set of competitors (`scan.ts`, `plan.ts`, `roster.ts`)

- `startRosterScan` takes `competitorIds?`; default = every active one. Slot
  key stays `roster:<ISO week>` for the weekly run; a scoped run uses
  `roster:<slug>:<date>` so it never collides with or blocks the weekly one.
  `scan_active` still refuses two roster scans at once (shared reps).
- `planRosterRuns` emits the four query runs **per competitor** (C6). Caps
  move to per-company values in `RADAR_ROSTER.queries` (sales 300, leaders
  60, solutions 100, account mgmt 100). Worst case per competitor ≈ 560
  items × $0.004 ≈ $2.25; typical for a 200-person vendor is well under $1.
  `maxChargeUsd` is computed per run as today, and the sum is checked against
  `monthlyBudgetUsd` before the scan starts (new: `roster_budget` skip reason).
- `roster.ts` must scope "active rep not seen in this scan" to
  `scan.competitorIds`. Today the guard is "the competitor had at least one
  rep seen, or the rep is pinned"; the pinned branch would queue re-checks for
  every pinned rep of competitors that were not in a scoped scan. One-line
  filter plus a test.
- `truncatedCompetitorIds` / the truncation banner already work per
  competitor and keep working.

### 3.3 tRPC (`routers/radar/`)

`getCompetitors` (ordered: active first, then by name; includes categories,
active/monitored rep counts, `rosterRefreshedAt`, last roster truncation),
`addCompetitor`, `updateCompetitor`, `setCompetitorActive`,
`refreshCompetitorRoster` (scoped scan, `too_soon` under 24 h unless forced),
`getCategories`, `upsertCategory`, `deleteCategory`. `addRep.schema` and
`rep-actions` validate the competitor against the table (async refine via a
`competitorId` instead of a slug). `getQueue`, `getFeed`, `getReps` accept
`categorySlug` and resolve it to competitor ids server-side (`query-helpers.ts`
`windowScope` stays untouched).

### 3.4 Agent tools (`agent/tools/radar/`)

- `radar_competitors`: list with categories, rep counts and roster state.
  Read; on in incognito like the other reads.
- `radar_add_competitor({ name, linkedinCompanyUrl, aliases?, categories?, notes? })`:
  calls `addCompetitor` with `source: "agent"`, returns `{ competitorId,
  rosterScanId | skipReason }`. Not available in incognito. When the user
  gives only a name, the agent is told (system prompt) to find the LinkedIn
  company URL with its web tools and to confirm the slug with the user when
  there is more than one plausible page; the roster scan returning zero
  employees is reported back as "wrong page?".
- `radar_set_category({ competitor, categories })` folds into
  `radar_add_competitor`'s update mode (same tool, `competitorId` given).
- System prompt: one paragraph. The Radar conversation per account already
  exists; competitor management runs in the user's normal chat.

## 4. UI

- **Settings → Competitors card** (new, above Monitored roles): table of
  competitors with category chips, active/monitored reps, last roster, a
  per-row menu (Refresh roster, Pause/Resume, Edit) and **Add competitor**
  (dialog: LinkedIn company URL, name auto-filled from the slug, aliases,
  categories combobox with create-on-type, notes). Truncation and scan state
  reuse `roster-truncation-banner` and `scan-status-line`.
- **Categories** are managed inline in that combobox plus a small
  "Manage categories" sheet (rename, color, delete).
- **Filter bar**: the competitor select reads `getCompetitors`; a Category
  select is added (`?category=` in `use-radar-params.ts`). Reason chips get
  the category of the most active competitor ("Graph DB competitor active").
- **Reps view**: grouped by competitor as today, category chip in the card
  title, paused competitors collapsed at the bottom.
- Mobile: the competitors table collapses to stacked cards under `md`.

## 5. Slack and Hydra

- The roster digest gains a line per newly added competitor ("Added Vespa
  (Vector Database): 14 reps found, 3 CEOs/founders").
- No new Slack sends; adding a competitor is R2.
- `hydra_search` / `radar_search` find competitors by category through the
  document text and the `categories` tag.

## 6. Phases

| Phase | Scope | Size |
|-------|-------|------|
| A | C1 + C5: schema (competitor columns, scan.competitorIds), seed, `getCompetitors`, the ten readers, add/pause/edit procedures, scoped roster scan with the `roster.ts` scoping fix, Settings → Competitors card, dialog. **Shipped 2026-10-26.** | 2 days |
| B | C4: category table, CRUD, combobox, filters, reason chip, Hydra metadata, digest line. **Shipped 2026-10-26** (the roster digest line for a newly added competitor is still open). | 1 day |
| C | C3 + C6: agent tools + prompt, per-competitor roster runs and caps, roster budget check. **Shipped 2026-10-26.** | 1 day |

A ships alone and is useful alone. B and C are independent of each other.

## 7. Open questions (defaults in bold)

1. Should "Solution Architect" people be a distinct role from solutions
   engineer, for the Monitored roles toggle? **No, same role**; the titles
   already match.
2. Developer advocates / DevRel at competitors are excluded today (not
   sales-facing). Track them? **Not now**; one `TRACKED_ROLE_RULES` entry
   if wanted later.
3. Can any Radar user add competitors, or only the owner? **Any Radar user**,
   with `addedByEmail` and the activity record for audit.
4. Weekly roster cost ceiling with N competitors: at $2.25 worst case each, 25
   competitors is ≈ $56/week against `monthlyBudgetUsd` 400. **Add a
   `rosterBudgetUsd` setting (default 60) and skip the scan with
   `roster_budget` when exceeded**, same as activity scans.
