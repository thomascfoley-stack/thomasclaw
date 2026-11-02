# Panel Report: Review of the Automated SDR Build Spec (CLAUDE.md)

Six reviewers, three rounds of mediation. 62 items agreed and 18 still split. No split is about direction. Each one is about wording, one severity level, or one extra safeguard.

## 1. Verdict

The spec's core decision is right and the panel keeps it. Plain code runs every weekday, Monaco stays the system of record, and AI is used only behind checks. As written, though, it is not buildable. It contradicts itself in at least seven places and still tells the coding agent to "build exactly as written" (N1-02). Its email path goes through campaigns that cannot be tied to thomas@hydradb.app, and it tells the builder to switch campaigns to autopilot (F-02, F-04). It needs a corrected v2 spec that writes in the decisions below. After that, the realistic path is about 1 to 3 weeks of reduced new outbound before sending is fully back. The biggest risk is not in the build at all. About 620 queued and paused sequences, plus 115 Needs Review sequences, are already sitting in Monaco, and the queued and paused ones are being released on Monaco's own schedule today. Nobody checked any of them against pacing, lanes or customers. They have to be paused by hand this weekend (F-01, T-01).

## 2. Where it fails as written (most severe first)

### Critical

1. **The old backlog is sending right now (F-01).**
   - Scenario: Jitesh reconnects LinkedIn on Monday, and 436 unchecked notes, messages and InMails start going out at Monaco's pace. Several land at the same startup on the same day, and one goes to a contact at Gorgias, a customer.
   - Fix: this weekend a person pauses Thomas's, Jitesh's and Aditya's campaigns and confirms with list_tasks that nothing is still scheduled. The coded queue audit decides later what, if anything, resumes (D-03).

2. **Campaign email cannot be tied to the .app mailbox (F-02).**
   - Scenario: Random Email goes to autopilot as L283 says. Its 15 sequences release from whichever mailbox Monaco picks while the code also sends to the same people. Some get two first touches, and some get them from .com. That is the Jack Moffitt incident at scale.
   - Fix: all email goes only through send_message tied to the .app mailbox_id. Nobody is ever enrolled into a campaign that has an email step. The evidence answers Q5, so Thomas does not need to.

3. **§5's autopilot switch releases everyone's Needs Review backlog (F-04).**
   - Scenario: a helper that "switches supervised campaigns to autopilot" releases hundreds of stale, off-lane messages from the 1,953 Needs Review sequences across the company, under Thomas's and Nishkarsh's names.
   - Fix: no autopilot at all. The code may touch only a fixed list of campaign IDs, and a test proves it refuses any other. Preflight stops if any other campaign changes mode.

4. **Placeholder or blank copy can reach prospects (F-03, wording still split).**
   - Scenario: the worker loses its login after writing 8 of 20 InMails. The other 12 sit in Needs Review reading "hi Roland, placeholder, per-person copy is set on each sequence." with the subject "quick note", until someone clicks approve all.
   - Fix: the code releases each sequence only after it has read back every step and found no leftover template text. Half-finished batches are cleaned up automatically.

5. **A timeout or re-run emails the same person twice (F-05).**
   - Scenario: the network times out on person 17 after Monaco has already sent. The client retries, and the person gets two identical cold emails 2 seconds apart.
   - Fix: write a "sending" record before every Monaco write and never retry automatically. A send in doubt is marked "unknown" and settled by reading Monaco record by record. An unknown first touch is never re-sent. Add a lock per person.

6. **Known customers are not marked as customers in Monaco (F-06).**
   - Scenario: a Gorgias engineer shows up in Track A. Monaco says PROSPECTING, owned by Thomas, and the name-only customer list misses the lookalike account, so the Oct 27 incident repeats.
   - Fix: keep a config customer list by account ID and domain covering each customer's whole family. Count closed-won and plg_customer deals as customers. Do a one-time Monaco cleanup (T-03) and run a nightly check that Monaco still agrees.

7. **The job cannot log in unattended, and failed reads count as "no match" (F-08).**
   - Scenario: the PLG tracker read fails, the lane check sees an empty list and passes, and Thomas cold-emails Nishkarsh's PLG contacts.
   - Fix: use a stored Monaco key created by Thomas and confirmed with get_me on every run. Prove stored access works for every source in build step 2. Treat any read error as a HOLD. Alert 14 days before any key expires.

8. **Linear's 35-day cleanup hands non-repliers to Loops (F-09).**
   - Scenario: on Nov 26 (Thanksgiving), about 100 OSS contributors who never replied land on the Loops newsletter. That includes EU contributors, bounced addresses, Neo4j staff and Jascha Wanger, who is marked Do Not Contact.
   - Fix: add a Linear end state that the cleanup and the Loops trigger ignore, tested before Nov 20 (T-04). Extend V-19, and run lost_guard daily from go-live.

9. **The one-company-per-day check cannot see scheduled sends or other senders' sends (F-07, severity still split).**
   - Scenario: on Monday Jitesh's campaign picks Priya at Acme and Monaco pushes her note to Wednesday. On Tuesday the email track picks Raj at Acme, and both land on Wednesday.
   - Fix: while any first touch at a company group is still unsent, nobody new at that company gets one. Write a company-day reservation before enrolling. Check every HydraDB sender with live reads (D-11).

### High

1. **The old assistant keeps sending, and the spec turns on sending before reply watching (F-16).**
   - Scenario: a forgotten assistant routine fires at 9:00 and enrolls people the new system just contacted, possibly from .com or with cal.com in a first touch.
   - Fix: revoke its write access and delete its schedules this weekend, including whatever sends from agent@hydradb.com. Nothing new sends until reply watching, send reconciliation and the kill switch are live.

2. **Follow-ups go to people who already replied (F-11).**
   - Scenario: three OSS contacts reply over the weekend, one saying "please stop". Monday's 6:00 follow-ups go out before the 7:00 reply check.
   - Fix: check that person's replies live right before each follow-up. Run reply_watch hourly, every day. Hold the follow-up if the read fails.

3. **LinkedIn replies are treated as "not checked" (F-12).**
   - Scenario: a founder writes "not a fit, thanks" to Jitesh, and three days later gets "worth 20 min this week?".
   - Fix: read LinkedIn messages per contact and match them to the right sender. Pause a sender's later steps until reading their replies is proven.

4. **send_message bypasses Monaco's own safeguards (F-14).**
   - Scenario: a pinned-email recipient has no Monaco sequence, so Do Not Contact, the cooldowns and stop-on-meeting never apply. "Send, then stop" also marks the sequence "failed".
   - Fix: do live per-person checks before each send, and let the code handle stops and meetings itself. Drop "enroll, then stop" for email.

5. **Reports and pacing built on Monaco's delayed SQL copy (F-13).**
   - Scenario: the 6:30 report shows 0 sent when 38 went out, because tied sends never reach the summary tables.
   - Fix: our own send record (the ledger) is the authority. Any send decision uses only the ledger plus live per-record reads. SQL is used only to find candidates and show trends, counted in PT days.

6. **The mailbox health check gives false alarms (F-15).**
   - Scenario: at 6 AM Monday the last inbound email was Friday, so every follow-up is held and an alert fires, and Thomas learns to ignore it.
   - Fix: measure health with signals the system creates. Each send should appear in Monaco within 5 to 10 minutes, and a daily test email to .app should appear within 30 minutes.

7. **Wrong "same person" and "same company" keys (F-17).**
   - Scenario: a GEODIS VP gets an InMail on one account and a GEODIS engineer gets an email on a duplicate account the same morning.
   - Fix: build a bounded company group linked by shared domain (both directions), LinkedIn company URL, name or parent map. Identify each person by every identity they have.

8. **Polluted domain lists on Monaco accounts (F-18).**
   - Scenario: an indie developer at underdog-dev.com is matched to Instagram and told Instagram is his company.
   - Fix: accept a domain match only on clean accounts where the employer agrees. Take {company} from the agreed employer name, and hold ambiguous matches.

9. **The open-deal check matches nothing, and some groups have no exclusion (F-20).**
   - Scenario: a company in a Discovery deal with Himanshu, or a new HydraDB hire, gets Thomas's cold email.
   - Fix: block every open deal stage, plg_customer and closed-won; hydradb domains and repo contributors; investors, advisors and partners; anyone who met HydraDB in the last 120 days; and customer families.

10. **Monaco owners contradict the lane decisions (F-19, wording on the Neo4j lane split).**
    - Scenario: a Mercor engineer surfaces, Monaco says the owner is Thomas, and Himanshu's account gets a cold pitch.
    - Fix: decide per sender who may contact whom, from config lists by ID and domain that override Monaco. An unowned account is not free while another rep's unfinished sequence sits on it.

11. **Employees of the vendors whose repos we mine get pitched (N1-06).**
    - Scenario: a Qdrant engineer with a private GitHub membership gets the first touch, then "nearest neighbors alone stop being enough".
    - Fix: keep a config list of every source repo's owning company and domains, and drop matches on employer, email or merge rights on every track.

12. **AI-written text is barely checked (F-22).**
    - Scenario: "Saw your merged PR cleaning up the mess in Qdrant's sparse vector code" passes V-16, though the PR was never merged and the line insults the project.
    - Fix: the code fills a fixed sentence and the AI may only shorten a title (D-09). Add a tone and claims check (V-21). If the hook fails, send the approved copy with no hook.

13. **The Neo4j wording breaks rule 4.6 (F-23).**
    - Scenario: a VP Eng at a Neo4j customer forwards "fixes the scale, speed and cost problems" to Neo4j.
    - Fix: Thomas picks one fixed Neo4j sentence. The AI never writes Neo4j copy, and any sentence that mentions Neo4j must match it word for word.

14. **The sign-off rule pushes the builder toward signing Thomas's name on colleagues' messages (F-10).**
    - Scenario: held LinkedIn copy gets "fixed" with "thomas" at the bottom of Jitesh's and Aditya's messages.
    - Fix: set a sign-off per campaign, step and sender in the copy book. A first-name mismatch is a hold.

15. **Internal notes leak into templates, and contact writes damage records (F-26).**
    - Scenario: a Signal step 1 goes out reading "{first}, Source: treg, https://github.com/..., score 72".
    - Fix: the code never writes Notes, and no template may merge notes or the AI field (checked in CI). upsert_contact is used only to create contacts, and existing contacts are left alone.

16. **Editing a live template can overwrite per-person copy (N1-04).**
    - Scenario: someone fixes the InMail template while 72 InMails are queued, and all 72 VPs get the template text, or "placeholder".
    - Fix: the code never edits templates. Test once how Monaco handles template changes. A person edits templates only after the backlog is stopped.

17. **A third automated sender emails GitHub developers every morning (N1-05).**
    - Scenario: the same developer gets the morning automation's "backed by jeff dean" pitch and Thomas's canon days apart, under the same subject.
    - Fix: list every HydraDB sending identity in config, and match only on the .app mailbox_id and our own thread IDs. Thomas confirms who runs that stream.

18. **The "one first touch per person ever" database rule locks people out (F-25).**
    - Scenario: Shubham's hook fails, the retry the next day breaks the rule, and a scarce clean lead is lost without anyone noticing.
    - Fix: enforce uniqueness only on live states, keyed on the cross-system person key. First claim wins.

19. **Identity and employer checks rarely run (F-27, wording split).**
    - Scenario: "gerg.mricz@firecrawl.dev" bounces on .app, or a contributor's new employer gets "still thinking about your Qdrant PR".
    - Fix: an identity gate, a second source agreeing on the employer, an email-pattern check (V-22), and no role addresses.

20. **Monaco's limits are per campaign, not per seat (F-21, numbers split).**
    - Scenario: LinkedIn restricts Thomas's seat for overuse, and the channel carrying more than half of current volume goes dark for days.
    - Fix: per-seat, per-channel budgets in code, a cap on work queued but not yet sent, and a weekly invite ceiling.

21. **Time zones, the clock change and holidays (F-28).**
    - Scenario: a job set for 13:00 UTC runs at 5:00 AM PST from Nov 2, before treg finishes, and 50 cold emails go out on Thanksgiving.
    - Fix: schedule in PT, add a watchdog for runs that never started, and add a holiday calendar.

### Medium and low (compressed)

- **Follow-up subjects (F-29):** the follow-up subject rule can't be met through send_message. Fix: subject rules per channel and per "new thread or reply", with no fake "Re:" on InMail.
- **Matching by subject (F-30):** another sender uses the same subject, so filter by .app mailbox_id and thread IDs, never by subject.
- **Dash and number checks (F-31):** run the checks on cleaned text. Product names with digits (Neo4j, S3, k8s) are allowed.
- **Signal steps and follow-up angles (F-32):** Signal steps 2 and 3 break rule 4.3, there is no Memgraph angle, and the bolt-on angle contradicts the first touch.
- **Alert fatigue (F-33):** alerts that fire on standing conditions. Fix: an incident table, three tiers, and routing to the person who can fix it.
- **Overlapping jobs and spend (F-34):** jobs can overlap, and the $50 treg cap resets with every retry. Fix: one worker, locks, and a spend ledger by PT day.
- **Note length (F-37):** the 300-character note limit is wrong for free LinkedIn seats, which allow 200.
- **Link checks (F-24, split):** V-02 and V-03 hold good copy or pass bad links. Fix: compare whole link tokens.
- **Mailbox ramp (F-35, severity split):** the .app mailbox has no ramp, no slow-down on bounces and no opt-out.
- **Colleagues' LinkedIn seats (F-36, severity split):** Jitesh's and Aditya's personal accounts are at risk of restriction.
- **Open questions (T-15, low):** confirm the remaining open questions in one pass.

## 3. The consensus design path, in build order

1. **Contain this weekend, by hand.** Pause the backlog campaigns, and exclude the 115 Needs Review sequences created before go-live in Thomas's campaigns (F-01, T-01). Revoke the old assistant's write access and delete its schedules (F-16). Jitesh does not reconnect LinkedIn until his backlog is paused.
2. **Write a v2 spec before any build starts.** It records the panel's decisions and Thomas's one-time calls, removes §5's approval list and §8 item 5, and replaces §13 with step order D-05. Precedence: Thomas's dated decisions, then the rules file, then spec text. Linear guides never control the code. Anything still ambiguous becomes a failing test or a stop, never the builder's choice (N1-02).
3. **The coding agent gets a read-only Monaco key only.** Template edits and Monaco settings are made by a person. Queue pauses and excludes ship as a reviewed job (N1-01).
4. **Runtime.** Plain code on a PT-aware scheduler, one always-on worker, Postgres (never SQLite on a CI runner), a lock per job and per person, a watchdog, a secrets store, and a permanent dry-run mode (D-06, F-28, F-34).
5. **One rules and copy file.** Thomas approves one rendered PR. Approvals are stored as data, and no code path ever waits on a person. Live templates are hashed on every run to catch edits (D-07).
6. **Rebuilt checks and a closed list of allowed Monaco writes.** The client refuses anything not listed: no audience edits, no autopilot or rule-setting writes, and it resumes only what the system itself paused (D-08).
7. **Send ledger and history backfill.** The database owns intent, Monaco owns what happened, and Linear owns the stage. A person's edit beats the code. Before the first send, load every past HydraDB touch and every inbound message (D-02, F-13, T-07).
8. **Identity and eligibility.** A bounded company group, a person key across systems, config customer and lane lists that override Monaco, and any read error treated as a hold that escalates instead of piling up quietly (D-10, F-17, F-18, F-19, F-20, F-06, N1-06, F-27).
9. **How messages leave Monaco.** Every campaign stays supervised, and the code is the approver. Email goes only through send_message tied to .app. For LinkedIn and InMail, the code enrolls, writes every step, reads every step back, validates, then releases that one sequence. Later LinkedIn steps are guarded hourly. Needs Review stays empty (D-01, F-03).
10. **Reply and meeting detection around the clock**, on email and LinkedIn, matched to the right sender. Only narrow, rule-based actions are permanent (D-13, F-11, F-12).
11. **Safety controls.** A kill switch that also pauses Monaco campaigns and fails safe when the system is down or blind (D-04). Daily queue audit (D-03). Company pacing across every sender (D-11). Per-seat budgets (D-12). Every HOLD has a fixed automatic outcome (D-14). Monaco's own rules set as a second layer (D-15). Linear writes guarded, with lost_guard running daily (D-20).
12. **Alerts.** An external heartbeat, alerts that do not go through Monaco, routing to whoever can fix the problem, and technical faults that clear themselves (D-17, F-33).
13. **Ship the read-only slice first.** Preflight, sourcing, eligibility, reply_watch, reconciliation, backfill and a live report. It runs 3 weekdays in shadow mode. Thomas gets one 20-minute review of the cases where it disagreed with his judgment (D-05).
14. **Live-org proofs.** Using a dedicated test campaign and HydraDB-controlled recipients, prove:
    - release by code works with no approval in the Monaco UI
    - send_message replies land in the original .app thread
    - Thomas's key can write to Jitesh's and Aditya's sequences
    - pausing a sequence really stops its LinkedIn steps
    - how template changes affect existing sequences
    - the Linear end state skips Loops

    (D-01, N1-04, T-15)
15. **One-time Monaco cleanup and a final queue audit** (T-03, D-15).
16. **Turn sending on one channel at a time.** Tied email first, then Thomas's LinkedIn and InMail, then Jitesh's and Aditya's campaigns. Each starts at 5 a day for 2 days, then 20, then 50, and email follows its own ramp (D-05, T-12, F-35).
17. **Volume.** 50 is a ceiling, and the report shows the supply gap. More volume comes only from one-time levers: Track B by email first, then guarded account creation, then account-first sourcing (D-16, N1-08, T-08).
18. **The only recurring human tasks** are reconnecting a seat, renewing a key, buying treg or InMail capacity, and Monaco data cleanup. Each has a named owner and a runbook (D-19).

## 4. One-time calls Thomas must make

**This weekend**

1. **Stop the old backlog by hand rather than release it?** Panel answer: yes. Pause the queued and paused work in your, Jitesh's and Aditya's campaigns (theirs with their OK). Exclude all 115 pre-go-live Needs Review sequences. Ask Jitesh not to reconnect yet. Ask Nishkarsh to dismiss or keep the four July 22 campaigns. (T-01)
2. **Revoke the old assistant's access and delete its schedules?** Panel answer: yes. Accept 1 to 3 weeks of lower new outbound. (F-16)
3. **Who runs the morning GitHub email stream from agent@hydradb.com and nishkarsh@hydradb.app?** Pick one:
   - It's an old assistant routine: disconnect it.
   - It's Nishkarsh's: agree a repo split and share one "touched ever" list.

   Also decide once whether agent@hydradb.com stays connected to your Monaco user. (N1-05)

**Before the build**

4. **Run under your own Monaco key, with a named engineer who gets the technical alerts?** Panel answer: yes. Technical alerts go to a Slack channel the engineer watches. Act-today alerts go to you by Slack DM. The daily report is one email from a system address. (T-02)
5. **Does the system own Jitesh's and Aditya's Agent Native campaigns end to end?** Panel answer: yes, with their written OK. (T-09)
6. **Sign the copy book once?** Panel answer: yes. Approve one rendered PR covering:
   - the Oct 28 2:47 PM canon everywhere
   - an optional hook, with canon sent if the hook fails
   - one fixed Neo4j sentence
   - two follow-up variants ("with hook" and "no hook")
   - an opt-out line whose wording you pick, plus a one-time check with counsel on the postal address question
   - a cap of 3 first touches per source repo per week, and skipping each repo's top 20 contributors
   - at most 3 people per company per 14 days

   (T-05, N1-07, D-11, F-35)
7. **Approve a closed list of product claims?** Panel answer:
   - Keep 30x/90% only if you can explain how it was measured, and consider "up to".
   - Keep "backed by Jeff Dean" only if it is accurate and you are cleared to use his name in cold outreach.
   - Ban "agent native teams get real efficiency gains", "we've opened up the code since" and "96%".

   (T-06)
8. **One automated cold first touch per person ever, across every HydraDB sender?** Panel answer: yes, where "touched" means a message actually went out. (T-07)
9. **Who goes on the Loops OSS list?** Panel answer: only people who replied positively or asked for updates. Make the Linear change before Nov 20 and test it on one card. (T-04)
10. **Approve a one-time Monaco cleanup of rule settings, customer statuses, owners and polluted domains, in order?** Panel answer: yes. (T-03)
11. **What does "50 a day" count?** Panel answer: new people reached across all three senders. It is a ceiling, not a target. (T-10)
12. **When the .app mailbox runs short, follow-ups or new first touches?** Panel answer: follow-ups first. The email budget starts at 30 a day and rises by 10 a week to 60. (T-11)
13. **Accept a freeze of up to 2 weekdays at cutover, then 5, 20 and 50 a day?** Panel answer: yes. (T-12)
14. **Which LinkedIn seats are paid?** Tell us. Until a seat is confirmed, it is treated as free and uses the 200-character note. (T-13)
15. **No sends on holidays?** Panel answer: yes. No sends on US federal holidays, Nov 27, or Dec 24 to Jan 1. (T-14)
16. **Send Track B (VP Eng) by email at accounts Monaco already has?** Panel answer: yes. This is the first volume lever. (N1-08)
17. **A standing guarded rule for creating new Monaco accounts?** Panel answer: yes, as a later lever. It is capped at 10 to 15 a day and switches itself off above a 5% error rate. (T-08)
18. **Account-first sourcing into existing Monaco accounts?** Off unless you say yes. The data reviewer sees it as the biggest risk-free source of volume. (D-16)
19. **Confirm the remaining open questions in one pass?** Panel answer: Q2 no, Q3 Agent Natives, Q4 no, Q9 no, Q11 one subject, Q12 no, Q15 Mondays, Q16 sender-based allowlist. (T-15)

## 5. Where the panel still disagrees

None of the 18 splits is about direction. Each is about wording, one severity level, or one added safeguard.

- **F-03:** 4 agree as written.
  - Runtime: crash cleanup needs a run lease and a shared lock, so the 7 AM reply_watch can't treat a slow 6 AM run's sequences as abandoned.
  - Rules: write every step per person, and check only the body (not the subject) against the template default.
- **F-07:** 4 agree, rated critical.
  - Data: V-09 already covers queued sequences. The real gap is that "active" is undefined, plus timing.
  - Redteam: rate it high. No check can stop a sender who sends after our run unless they honor our company-day reservation, so the report must not claim those collisions were prevented.
- **F-12:** 4 agree.
  - Runtime and redteam: also run reply_watch around the clock. F-11 and D-13 already require this, so this split is effectively resolved.
- **F-19:** 2 agree, 4 modify.
  - Majority (rules, data, autonomy, redteam): per L246, Neo4j-using companies are open on Track B only and stay Nishkarsh's on Tracks A, C and S. Neo4j's own staff are excluded everywhere.
- **F-21:** 5 agree.
  - Monaco: live data shows Monaco already caps each seat at about 15 notes and 10 InMails a day. Set budgets at or below those observed limits and report against them.
- **F-24:** 5 agree.
  - Rules: write out the full list of web endings, and leave out ones that are also file extensions (.py, .md, .sh), so "setup.py" in a hook isn't read as a link.
- **F-27:** 4 agree.
  - Rules: make the check testable. When the person's current job started after the evidence date, the hook may not name their current employer or say "your team".
  - Data: the identity gate would park most OSS leads. Allow canon with no PR reference when a second source confirms the employer.
- **F-35:** 4 agree at medium.
  - Data and redteam: rate it high.
  - Autonomy: volume should recover automatically after 7 clean days, and the 5% stop should be an engineer incident.
- **F-36:** 4 agree at medium.
  - Monaco: the risk is a steady drain of about 15 a day for about 6 weeks, not a single burst.
  - Autonomy: restore a seat to 20 a day automatically after a week at 25% or better acceptance.
  - Redteam: rate it high.
- **D-02:** 4 agree.
  - Runtime: detect a database rollback by comparing against the heartbeat and Monaco.
  - Data: also load Nishkarsh's PLG tracker and all GOT Linear cards into dedupe on every run.
- **D-07:** 5 agree.
  - Data: removing a lane or customer entry needs that lane's owner. Adding exclusions needs only the engineer.
- **D-08:** 5 agree.
  - Rules: the write allowlist must allow the dedicated source field that F-26 needs, and the first-name check should be case-sensitive.
- **D-10:** 4 agree.
  - Data: Amplemarket and Monaco customer signals can only hold someone, never clear them.
  - Autonomy: send the drift line once per new disagreement, not every night.
- **D-11:** 5 agree.
  - Data: never restore Monaco's 60-day account cooldown. Use a 1-day setting as a backstop only if the live test supports it.
- **D-17:** 4 agree at medium.
  - Runtime and autonomy: rate it high, and use only stored, non-interactive credentials.
  - Redteam: after an outage that could hide replies, follow-ups resume only after one full reply check.
- **T-01:** 4 agree.
  - Runtime: switch off the old assistant the same day.
  - Redteam: never release a paused campaign by setting it back to active while work is still queued in it. Pause each sequence individually, then resume them in daily quotas.
- **T-08:** 4 agree.
  - Rules: any account creation outside the guarded path must fail the check.
  - Data: treat it as a secondary lever, because Monaco already holds 8,414 unowned accounts.
- **N1-06:** 4 agree.
  - Rules and autonomy: correct the statement. L92 does name LangChain and "other memory vendors", but only for Track B and with no concrete list. The fix is unchanged.

Reviewed file: /Users/thomashydralaptop/Downloads/CLAUDE.md