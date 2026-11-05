# The HydraDB SDR

The SDR is its own feature in thomasclaw, built like Competitor Radar. It replaces the four SDR scheduled prompt jobs (`docs/sdr-tasks.md`), which ran as ordinary scheduled tasks with the Monaco and Linear MCP servers. Monaco still does all the sending. Linear still holds the leads. The SDR picks people, enrols them in Monaco and keeps Linear current. Thomas approves nothing.

This build implements decision O10 (`docs/assistant-mode-plan.md`, section 14.2b). SDR runs are not Assistant runs and not ordinary scheduled tasks, so Assistant mode's gate never reaches them and the Assistant keeps its floors with no exception.

## What makes it safe to run unattended

An unattended run that reads prospects' replies and can message prospects holds all three legs of the lethal trifecta. These controls bound it, and code enforces each one:

- **The lanes are code, not an agent.** Each lane is a TypeScript function that calls a fixed list of operations. A model is used in one place only: the reply watch asks a house model to sort one reply into one of four kinds. The model gets no tools, and code maps each kind to a fixed action.
- **Fixed tools per lane.** `SDR_LANE_CONFIG` in `src/server/sdr/config.ts` lists by name the Monaco MCP tools and Linear operations each lane may call. The Monaco client (`monaco.ts`) and the Linear client (`linear.ts`) refuse anything else before it leaves the process.
  - Neither client has a generic call method.
  - Enrolment is allowed only into the lane's configured campaign.
  - `update_sequence` is allowed only for the lane's actions: `enqueue` for the outbound lanes, `stop` for the watch.
  - `upsert_contact` can only set `do_not_contact: true` on an existing contact, by id.
  - Linear stage moves can only add and remove "Outreach stage" labels. Notes are new comments. Descriptions are never edited and relations are never added.
  - The lane list (`SDR_LANE_MONACO_TOOLS`) contains no send, SQL, merge, delete, campaign, template or step tool. The campaign tools the command center uses (`SDR_OPERATOR_MONACO_TOOLS`, below) are a separate type that `SdrLaneConfig.monacoTools` cannot even name.
- **Untrusted text stays data.**
  - Linear card text and Monaco notes are matched with fixed patterns and never reach a model.
  - A prospect's reply reaches the model only inside a fenced `<prospect_reply>` block. The system prompt calls that block data. Any tag that could close the fence is neutralised.
  - Opt-outs are caught by rules before the model is asked, so a model that is missing, over budget or manipulated cannot miss one.
  - The model's one-line summary is stripped of links and dashes before it goes into a Linear note.
- **No general agent surface.** The SDR uses no memory, knowledge, Gmail, Composio, browser or the user's MCP servers.
- **Caps in code.** The runner enforces, by default:
  - 15 LinkedIn enrolments a day and 5 a run;
  - the email ramp of 20, 30, 40 and 50 a day from Nov 9, Nov 16 and Nov 23, and 10 a run.

  The command center can change these per lane (below), but only inside the ceilings in `SDR_LIMITS` (`config.ts`: at most 25 a run and 100 a day, among others). `resolveLaneSettings` (`lane-settings.ts`) clamps every stored value to them before a run starts, so no setting can take a lane past what the code allows. Today's count is the larger of the SDR's own ledger and Monaco's own total, so enrolments made by hand or by the old jobs still count. If Monaco does not report a total, the run fails rather than guessing.
- **A content-free ledger** (`sdr_ledger`) holds one row per enrolment, stage move, opt-out, note, reply read, daily report and campaign action from the command center. Each row holds ids, codes and dates only. Its unique key (for example `enrol:<campaign>:<contact>`) stops a retried or overlapping run from enrolling a person twice, moving a card twice or posting the report twice.
- **Enrolment follows Radar's publish protocol.**
  1. Claim a ledger row per person.
  2. Make one `enroll_contacts_in_campaign` call. Its audience name is unique per run, and Monaco rejects a duplicate name.
  3. Read every person back, waiting while Monaco enrols asynchronously.
  4. Enqueue only the sequences the SDR created.

  An outcome that cannot be read back stays `unknown`. Later runs re-read it and never enrol that person again.
- **do_not_contact and opt-outs are checked before any enrolment.** Monaco's filters exclude do_not_contact, the screening rechecks it, and the SDR's own opt-out ledger rows block a person even if Monaco's flag is cleared later.
- **The Monaco key must act as Thomas.** Preflight calls `get_me` and blocks the run unless it returns the configured Monaco user (`01a07e48-...`).

## Layout

| Where | What |
|---|---|
| `src/server/sdr/` | config, access, caps, screening, clients (`monaco.ts`, `linear.ts`, `transport.ts`), ledger (`store.ts`, `store-db.ts`), enrolment (`enrol.ts`), the lanes (`lanes/`), runner, scheduling (`slots.ts`, `schedule.ts`, `cron-schedule.ts`), per-lane settings (`lane-settings.ts`, `lane-settings-db.ts`), campaigns from the command center (`campaigns.ts`), reply reader (`reply.ts`, `reply-model.ts`) |
| `src/server/api/routers/sdr/` | the command center's procedures, all on `sdrProcedure` |
| `src/app/(authenticated)/dashboard/sdr/` | the command center page |
| `src/app/api/sdr/run` | one lane run: QStash schedules (signed) or the cron bearer (backstop, Run now) |
| `src/app/api/sdr/sweep` | the backstop: the daily Vercel cron, the worker's timer or a manual bearer call |
| `prisma/migrations/20261104120000_sdr` | `sdr_settings`, `sdr_lane`, `sdr_run`, `sdr_ledger`, the run-status CHECK constraint, and the four lanes seeded paused |
| `prisma/migrations/20261104150000_sdr_granular_settings` | per-lane settings columns on `sdr_lane`, campaign names, the email ramp and the competitor list on `sdr_settings` |

## Lanes

| Lane | Schedule (PT, weekdays) | What it does | Monaco tools | Linear |
|---|---|---|---|---|
| SDR 1, daily email outbound | `10,40 6-8 * * 1-5` | Picks up to 10 a run from Monaco under the day's ramp cap, screens them and enrols them in "Thomas Email Daily". Screening drops personal and university domains, notes that rule out email, competitors, a second person at an account, and accounts contacted in the last 30 days. | get_me, list_contacts, list_sequences, enroll_contacts_in_campaign, update_sequence (enqueue) | none |
| SDR 3, Tier 2 LinkedIn outbound | `0,30 6-8 * * 1-5` | Pages the operator's Direct and To contact cards, oldest first, and screens up to 36. It passes over warm intros, Tier 1, reserved companies and cards with a recent SDR note. For the rest it checks the Monaco account: owner, status, open opportunity, active sequence, and contact in the last 90 days. It picks a target title, enrols up to 5 a run (15 a day) in "Agent Native LinkedIn - Thomas", and writes an "SDR enrolled" or "SDR skipped" note on each screened card. | get_me, list_contacts, list_accounts, list_opportunities, list_sequences, enroll_contacts_in_campaign, update_sequence (enqueue) | viewer, list_to_contact_cards, comment |
| SDR 5, reply and meeting watch | `15 7-19 * * 1-5` | Moves a card from To contact to Contacted once the connection request went out. Moves it to Interested on a booked meeting or a positive reply, and notes other replies. On an opt-out it sets do_not_contact, stops the sequence and notes the card. Email-lane replies are checked for opt-outs too. | get_me, get_contact, list_sequences, list_meetings, get_messages, upsert_contact (do_not_contact only), update_sequence (stop) | viewer, find_card, comment, set_stage |
| SDR 4, daily report | `45 9 * * 1-5` | Builds Monaco's counts for both campaigns, the To contact count, today's stage moves and each lane's health. Posts "SDR daily <date>" once as a project status update: On track when every unpaused lane ran clean, At risk otherwise. | get_me, list_sequences | viewer, count_to_contact_cards, post_project_update |

SDR 2 (named competitors) waits for the avatar accounts and has no lane.

The schedules, caps and titles above are the defaults. Each lane card's **Settings** sheet can change them for that lane: the schedule (a window of every 15, 20, 30 or 60 minutes between two hours, or one time a day, on weekdays or every day, or a hand-typed five-field cron, all in Pacific time), the per-run and per-day caps, the account cooldown, the number of cards screened a run (SDR 3), the look-back (SDR 5), the title filters (both passes for SDR 1, exact and equivalent titles for SDR 3), the auto-pause threshold and the token budget. An empty field is the code default; `sdr_lane` stores null for it. Settings also holds the email ramp (steps of date and cap), the reserved and competitor company lists and the ids. A changed schedule re-arms the lane's QStash schedule after the save.

## Campaigns

The **Campaigns** tab reads Monaco's active and paused campaigns, templates and senders live (`campaigns.ts`, `listCampaignsView`) and shows which campaign each outbound lane enrols into. From it the owner can:

- **Use for SDR 1 / SDR 3** (`assignCampaign`, after a confirm): the lane enrols into that campaign from its next run. The server reads the campaign's template and refuses a LinkedIn template for the email lane and the reverse; the email lane also takes the template id, which its daily count is keyed on.
- **Pause / Resume** (`setCampaignStatus`): the only statuses the SDR ever sets. Completing or archiving a campaign is terminal and never offered.
- **New campaign** (`launchCampaign`): Monaco creates an empty seed audience named after the campaign (it needs at least one), then the campaign on the chosen template with every send routed to the operator (`distribution.mode: percentage`, 100% to `monacoUserId`), on autopilot at the given daily rate or supervised when none is given, then sets it active or paused as asked, and points a lane at it when asked. Nobody is enrolled until a lane runs. The ledger row `campaign:create:<name>` is claimed before the first Monaco call, so a second click cannot create it twice (Monaco keeps names unique as well).

These are command-center actions, each one click by the owner through an operator client whose tools (`SDR_OPERATOR_MONACO_TOOLS`: `list_campaigns`, `get_campaign`, `list_sequence_templates`, `get_sequence_template`, `list_users`, `create_audience`, `create_campaign`, `update_campaign`) no lane can name, under the same key and `get_me` identity check as a run. A lane run never creates, changes or pauses a campaign; it enrols into the one its settings name, and that is all.

## Runs, reports and controls

- **One run is one function.** It never spans segments. It has a 270 s budget and stops starting screening work 75 s before its deadline, so enrolment, read-back and notes still fit. Cards it did not reach are picked up by the next slot.
- **The run's status is derived from what happened.**
  - `blocked`: a control or precondition stopped it. Examples: a missing key, Monaco or Linear unreachable, the wrong Monaco identity, the token budget, a pause mid-run.
  - `failed`: a step errored.
  - `succeeded`: neither happened.

  `sdr_run` has a CHECK constraint: `succeeded` can carry no error and no blocked reason, `failed` must name its error, and `blocked` must name its reason. So nothing can show a failed or blocked run as succeeded. A run whose function was killed is closed as failed by the next sweep.
- **Pauses.** There is one switch for the whole SDR and one per lane. Lanes start paused. A pause stops scheduled and backstop runs, and stops a running scheduled run before its next batch of writes. Manual runs (Run now) ignore pauses so a canary can run with the lane still paused; they never ignore the kill switch.
- **Kill switch.** `SDR_ENABLED` must be exactly `true`. Without it the page and procedures are not found, both routes skip, and no run starts.
- **Auto-pause.** A lane pauses itself after 3 failed runs in a row. Blocked runs don't count: they resume on their own once the cause clears.
- **Token budget.** Each lane has a per-run budget, 1.2M tokens by default: the old prompt-job outbound run's cost, which is its calibration point. A model call is refused up front if its estimate would cross the budget, and the run ends blocked. Only the reply watch calls a model. Its normal use is a few thousand tokens per reply read.
- **Run report.** Each run row holds counts, short lines (who was enrolled or skipped and why), errors and tokens used. The command center shows them under Runs.

## Keys

- **Where they live.** The Monaco and Linear keys are entered in the command center (Settings) and stored in `sdr_settings` encrypted with `enc:v1` (`src/server/clients/crypto.ts`).
- **How they are used.** They are decrypted only inside a run, for its transport. They are never returned to the client, logged or put in a prompt.
- **Monaco.** The Monaco key goes to Monaco's MCP endpoint (`https://mcp.monaco.com`, editable) as a bearer. It must be created under Thomas's own Monaco login; preflight checks that.
- **Linear.** The Linear key is a personal API key sent to `https://api.linear.app/graphql`.

## Scheduling

Production (Vercel Hobby with QStash):

- Each lane has a QStash schedule `sdr-<lane>` with `CRON_TZ=America/Los_Angeles <cron>`. It targets `POST /api/sdr/run` with the body `{lane}`, so daylight saving time is QStash's to handle.
- A fire maps to its PT slot (`2026-11-04T06:10`), and `sdr_run` is unique per lane and slot, so a retried or duplicate delivery runs nothing twice.
- The daily Vercel cron hits `GET /api/sdr/sweep` at 14:00 UTC as the backstop. It closes stale runs, runs each unpaused lane's missed slot from today once (within the lane's catch-up window), and installs or repairs the QStash schedules.
- The sweep creates no schedules until `SDR_ENABLED` is on. Schedules for paused lanes still fire, and the route returns without a run row.

Self-hosted without QStash, the worker (`src/workers/agent/index.ts`) runs the same sweep every 5 minutes. That makes it the scheduler, with up to 5 minutes of delay.

## Setup (owner, once)

1. Deploy, so the migration creates the tables with all four lanes paused.
2. In Vercel production, set `SDR_ENABLED=true` and `SDR_ALLOWED_EMAILS=thomas@hydradb.com`. Confirm `CRON_SECRET`, `ENCRYPTION_KEY` and the QStash keys are set (they already are for the other features). Redeploy.
3. Open `/dashboard/sdr`, then Settings:
   1. Paste a Monaco API key made under Thomas's Monaco login.
   2. Paste a Linear personal API key from the account that owns the cards (thomas@hydradb.com).
   3. Press **Check now**. Both lines must be green, and Monaco must say "Connected as thomas@hydradb.com".
4. Under Campaigns, check that SDR 1 and SDR 3 point at the right campaigns (or pick them by name there). Under Settings, check the reserved-company and competitor lists against the project guide and `docs/sdr-tasks.md`.

## Canary run plan, per lane

Run each step from the lane's card. A dry run reads everything and writes nothing (no Monaco write, no Linear write, no ledger row). Compare each dry run with what the old job would do. A live canary writes for real under the same caps and takes a smaller per-run limit.

**SDR 4, daily report** (lowest risk: one Linear post)
1. Dry run. The report must show the Monaco counts for both campaigns, the To contact count and each lane's line. Compare the counts with the old job's "SDR daily" post for the same day.
2. Live run on a day the old report has not posted yet, or accept two posts that day.
   - Expect: one "SDR daily <date>" project update.
   - Pass when: the update is in Linear and its numbers match Monaco.
   - A second live run that day must say "already posted".

**SDR 5, reply and meeting watch**
1. Dry run while the old SDR 5 still runs. The report lists "Would move ... to contacted/interested" and "Would opt out ...". Every line must match a card the old job moved, or should have moved, in the last two days.
2. Pause the old SDR 5 job. Live run.
   - Pass when: the notes and stage labels on the named cards match the report, `sdr_ledger` has `stage`, `reply` and `opt_out` rows for them, and a second live run reports "No changes."

**SDR 1, daily email outbound**
1. Dry run. "Would enrol" lists up to 10 people, all with work emails, the right titles and different accounts. Check the passed-over counts by reason.
2. Live canary with a limit of 1 at a time the old SDR 1 is not running (outside 6:10 to 8:40 AM PT, or with the old job paused).
   - Expect: one Monaco audience "Email Daily <date> <time> <run>".
   - Pass when: that person has a sequence reading Queued on template `01a19d93-9430-...`, and a `queued` enrol row is in the ledger.
3. Live run with a limit of 2. Confirm today's count shows 3 of the day's cap. Then run a dry run to confirm the cap math.

**SDR 3, Tier 2 LinkedIn outbound**
1. Dry run. Read the passed-over and skipped counts.
   - The skip reasons should look like the old canary (for example 32 skipped and 4 enrolled of 36 screened).
   - If "no Monaco account" is most of the skips, card titles do not match Monaco account names. Fix the names before going live, because each skip parks the card for 30 days.
2. Live canary with a limit of 1, with the old SDR 3 paused.
   - Pass when: one sequence is Queued in "Agent Native LinkedIn - Thomas", the card has "SDR enrolled <date>: ...", and each screened card has its "SDR skipped" note.

A lane passes its canary when its live run is `succeeded`, the writes it reports are in Monaco and Linear, the ledger has a row per write, and a repeat run does not repeat any write.

## Migration from the prompt jobs (owner)

The owner's account has four SDR scheduled tasks ("SDR 1 of 5", "SDR 3 of 5", "SDR 4 of 5", "SDR 5 of 5") and two MCP servers (Monaco, Linear). Move one lane at a time, and pause an old job only after its new lane passed the canary:

1. Finish Setup above. Every new lane is still paused.
2. For each lane in the canary order (SDR 4, SDR 5, SDR 1, SDR 3):
   1. Run the dry run.
   2. Pause the old scheduled task in Settings, Scheduled tasks.
   3. Run the live canary.
   4. If it passes, turn the new lane on with its switch.
   5. If it fails, turn the old task back on and leave the new lane paused.
3. Watch one full weekday:
   - every unpaused lane runs at its slots (Runs tab);
   - the 9:45 report is On track;
   - the Monaco and Linear numbers match the run reports.
4. Then delete the four old scheduled tasks and remove the Monaco and Linear MCP servers from the owner's account (Settings, MCP servers). Revoke their keys in Monaco and Linear if no other task uses them; the SDR has its own.
5. Only after step 4 may Assistant mode's M1 step 4 (the ordinary-chat gate) land for the owner (assistant plan 10.12).

During steps 2 and 3 both systems may run. The caps still hold because each new lane counts Monaco's total for the day, not only its own enrolments. Monaco's active-sequence rule blocks a second enrolment of the same person.

## Not verified yet

- **Nothing has run against live Monaco or Linear.** The Monaco response shapes come from read-only calls on 2026-11-03 (`list_sequences`, `list_contacts`, `list_accounts`, `list_opportunities`, `list_meetings`, `get_messages`, `get_me`). The shapes of `enroll_contacts_in_campaign`, `update_sequence` and `get_contact` are parsed leniently. The canary is the first live check.
- **The Linear GraphQL documents are written against Linear's public schema but not run.** These are the issue filter with `sort`, `issueUpdate` with `addedLabelIds`/`removedLabelIds`, and `projectUpdateCreate` with `health`. Check connections and the dry runs exercise every read.
- **Whether Monaco's MCP endpoint is `https://mcp.monaco.com` or a sub-path.** The URL is a setting; the owner's existing Monaco MCP server row has the working one.
