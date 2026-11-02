# v4 changes: it runs on its own, and I only hear about meetings

To: the assistant that wrote "HydraDB Outbound Pipeline: Build Spec v3"
From: Thomas Foley
Date: Oct 30, 2026

v3 removed me as an approver. Good. Now make it match how I will actually use it:

- I never touch it. I look once a week, at the weekly report.
- The only real-time notification I get is a meeting booked by someone the system contacted.
- No engineer and no approvals. Nobody starts a job. Jobs run in the background on their own schedule, all the time.
- When something breaks, the system holds only what is affected, keeps everything else running, and gets repaired without me.

Make the edits below and send v4. Same rules as before: no sends or writes while you edit, no new approval steps, no tool changes.

---

## 1. Notifications (replace §12; fix §4 step 10.5 and §11)

v3 contradicts itself here. L455 sends "act-today" alerts to me on every reply, L456 says no alert ever goes to me, L215 sends me an alert for "every other reply", and L453 still ends the morning report with "the open Decisions". Replace all of it with:

**Meeting ping (the only real-time notification).**
- When: within 15 minutes of a booking, for a meeting with anyone the system contacted (the person is in the ledger), on any track and from any sender.
- Where: Slack DM to me; email to thomas@hydradb.com if Slack fails.
- Content: name, title, company, track, who contacted them and how (with a link to the first message), the meeting time, and how they booked.
- Sources: Monaco meetings plus cal.com bookings (as in v3 step 10.6), checked every 15 minutes.

**Weekly report.** Monday 7:00 AM PT, by email to thomas@hydradb.com from a system address. It includes:
- meetings booked (a list)
- first touches and follow-ups per track and per sender
- replies by type, auto-replies sent (section 2), and replies that need a human answer, with links
- the shortfall against 50 a day and the top reasons people were held or dropped
- how many leads each source has left
- health of every connection
- incidents opened and closed
- every change the operator merged that week, with a one-line reason
- anything that needs my login

**Remove:**
- the daily morning report to me (a daily summary goes to the operator queue only)
- the eod_report to me
- all act-today alerts to me
- "the open Decisions"

**One exception.** If a connection that only my login can fix (my .app Gmail or my LinkedIn inside Monaco, or the Monaco key) has been down for 4 business hours, send me one ping with the reconnect link. Nothing else can fix it, and a week of waiting would stop that channel for a week.

---

## 2. Replies: auto-send my booking link (changes Q9 from "no auto replies")

- **Trigger.** A positive reply from someone who has not booked. Use rule signals only: Monaco's positive_sentiment tag or the narrow positive phrase list. No AI judgment.
- **The reply.** One reply per person, ever, sent the same way the person was contacted:
  - Email: in the same .app thread, using send_message reply mode. Copy book text: `great, here's my calendar, grab whatever works: https://cal.com/foley` then a blank line, then `thomas`.
  - LinkedIn: from the same sender's seat. For Jitesh and Aditya, use the same line without "thomas".
- **New validator V-27:** auto-reply text equals the copy book entry; cal.com/foley appears exactly once; no other link.
- **After it's sent.** If they book, I get the meeting ping. If they don't, nothing more is sent, ever.
- **Questions, objections and anything that isn't clearly positive:** no auto-reply and no ping. They stay in the inbox where they arrived and are listed in the weekly report.
- **Out-of-office and automated replies** are not replies. Don't close the card. The follow-up moves to the return date, or 5 PT business days if none is given.
- Any real reply still stops all of that person's sequences (unchanged).

---

## 3. Runtime: what "runs in the background at all times" means (§0, §3.5, §14)

- **Name the host.** v3 says "one always-on worker" but never says where it runs. Name the host and the Postgres in §3.5. Claude Code deploys it once. It restarts on its own. Every merge to main that passes CI deploys automatically.
- **The operator.** The "operating AI assistant" is a scheduled Claude Code routine, not an interactive session. It runs every 2 hours and whenever an incident opens. It reads the operator queue and the logs, and it fixes things by pull request. It cannot send messages, change Monaco campaigns, or change anything listed under "locked" below.
- **The pipeline never depends on the operator.** If the operator does not run, the worker keeps sending under its rules. Open incidents wait, and they show up in the weekly report. The watchdog stays on a separate host, as in v3.
- **Locked: the operator may never auto-merge these:** rules.py validators, their tests, the copy book entries, the exclusion lists (customers, lanes, investors), the volume caps. CI rejects any operator pull request that touches them. They change only when I ask for a change in a conversation with Claude Code. Without this lock, the operator can loosen a rule to make an error go away, which is exactly how the old assistant failed.
- **Operator health.** The worker records the operator's last run. If it hasn't run for 24 hours, the weekly report says so. No ping.

---

## 4. One-time setup (replace L7 and §16 step 2: v3 understates what needs a person)

v3 says my only setup task is the Monaco key. In reality, several credentials need a person who has that login. Do all of them in one sitting, with Claude Code walking through each:

1. Monaco API key, created under my Monaco login.
2. Linear API key for a bot user (needs a Linear admin).
3. A Google service account with view access to three sheets:
   - "HydraDB Prospects - Pinecone+Neo4j" (owner Himanshu)
   - "AI Agent Company Tier Map" (owner me)
   - Nishkarsh's PLG tracker. Nishkarsh must share it: its ID in v3 (1aEsBI83VvQQN6S3BNkAw3uoTjv8ZpxOwHZBQbkkCO7o) is not visible from my Google Drive.
4. A GitHub token for Track A. v3 never lists GitHub as a system, and GitHub's search API allows very few calls without a token.
5. treg token and Amplemarket key.
6. The hosting account, Postgres, the system email sender for the weekly report (with SPF and DKIM), and a Slack bot for the meeting ping.

After that session, the only thing that comes back to me is re-creating the Monaco key when it expires, plus the reconnect exception in section 1.

---

## 5. Lead sources (fix §2 and Step 2; checked in my Google Drive on Oct 30)

**Track A, OSS Contributors (GitHub).**
- Source: the 22 repos from my Oct 26 list.
- Add GitHub to the §2 systems table, with the token, rate limits, and a checkpoint per repo.

**Track B, Neo4j/Pinecone VP Eng.**
- Source: sheet 1wQNWlPDFkAtskIx3-pKnIhTfnz1JuXJ2AlN7IaCVL_Q, titled "HydraDB Prospects - Pinecone+Neo4j (250-1K emp, $5M+ rev, Series A+)". Owner Himanshu, last edited Oct 27.
- Columns include Company, Database, DB type, HydraDB track, Also uses, Domain.
- The sheet includes Hiver, which is on Himanshu's lane list, so the lane check must run on every row.
- Read the sheet live at each refill and record its modified time.

**Tier list.**
- Source: "AI Agent Company Tier Map", sheet 1m5Y4YDOT7j2Ar2oVaLvF9V3Tvose0IVUq-_VqHdoX40. Owner me, about 758 companies.
- Columns: Category, Tier, Company, What they do, Latest round, HQ, Source, Notes, Is YC, YC Batch, YC Connection.
- Track B's "Skip Tier 1" uses this sheet, but v3 never names it. Add it to §2 and to the config.

**Tier 2 is Track C, not a new track.** My answer was "both": the Agent Natives project and the Tier Map's Tier 2. Linear shows these are the same list. Every Agent Natives card was loaded from the Tier Map and carries its tier (for example, GOT-925 EvenUp: "Tier: Tier 2, Source: Company tier map"). So there is no Track D. Section 6 has the Track C rules.
- Observe.AI is Tier 2 and is a customer. Make it a test fixture.

**PLG tracker (Nishkarsh's lane dedupe).**
- Not readable from my Drive today.
- Make it a go-live requirement: Nishkarsh shares it with the service account during setup.
- After go-live, a failed read holds that day's sends at the affected tracks (the panel's F-08: a lane list that fails to load must never look like an empty list). It is not skipped.

---

## 6. Linear (read directly, read-only, Oct 30, 2026)

**Principle: the system follows Linear.**
- The GOT project guides are the source that the copy book and rules file are built from. The running code reads only the built file, so it behaves the same every day.
- When I edit a guide, that counts as my instruction. The operator rebuilds the file by pull request, CI checks it, it merges, and the change is listed in the weekly report.
- Edits to a guide by anyone else are listed in the weekly report and not applied.
- Where a guide still conflicts with a later dated decision of mine (for example, the OSS guide's four rotating subjects against my Oct 28 single subject), the guide is updated once to match, and that update is logged.

Contradictions in v3 that need fixing either way:
- V-25 limits Linear writes to the stage label, a notes line, and the checkpoint. But v3 also:
  - creates labels (L12, L223)
  - rewrites the OSS guide's subject lines (L11)
  - has the operator change the Loops trigger and the 35-day cleanup (L12, L223), which are Nishkarsh's automations
- **Fix:**
  - Allow exactly one one-time write: creating the two no-Loops labels.
  - Do not edit guide text. The copy book wins, and guides are not inputs (v3 L136 already says this).
  - Do not edit Nishkarsh's automations. Protection comes from lost_guard moving each card off Contacted to a no-Loops label before day 30, so the 35-day cleanup never picks it up.

### 6.1 What Linear actually says (P-GOT-95 and P-GOT-93 guides, GOT labels and statuses)

- **The lead record lives in Linear.** The guides require:
  - one card per person or company, labeled `Outreach` with one stage
  - source, owner, contact or profile, next action and due date recorded on the card
  - dedupe against the lead queue, other projects, sent history and Monaco
  - leads saved before the checkpoint is updated

  Live cards use this format: Name; Company (domain), title, location; Email (with a verification note); LinkedIn; Source URL (see GOT-2260).
- **Stages.** They are a single-select label group, "Outreach stage": `To contact`, `Contacted`, `Interested`, `Opportunity`, `Lost`. v3 matches.
- **Workflow statuses:** Backlog, Todo, In Progress, In Review, Done, Canceled, Duplicate.
- **Status loop.** Adding any label sets the status from the stage: To contact → Todo; Contacted or Interested → In Progress; Opportunity or Lost → Done. Stages it doesn't know are ignored.
- **Monaco loop.** Adding `Interested` creates or reuses a Monaco opportunity and posts the result on the card.
  - OSS cards need a domain or an unambiguous Monaco account, plus the person's email or LinkedIn.
  - Agent Natives cards need only the domain or account.
  - A rep is assigned at `Opportunity`.
- **OSS cleanup (P-GOT-95 only).** Daily at 9 PM Linear time, a `Contacted` card with no update for 35 full days moves to `Lost` and Done. Done cards are hidden after 30 days.
- **Loops.so handoff (P-GOT-95 only).** Adding `Lost` sends the contact to the "OSS Contributors" list. It needs a valid email and keeps opt-outs.
- **These automations are themselves AI agents.** Their own daily "Loops Summary" reports say runs were incomplete. The system checks their outcomes; it never assumes them (v3 already checks the Monaco loop's comment).
- **Owners.**
  - OSS: Nishkarsh has Neo4j and FalkorDB.
  - Agent Natives: Nishkarsh has the 33 named companies; I have every other Direct card (724 as of Oct 28).
  - The linked "GTM Experiments" sheet (owner Nishkarsh) adds: agent natives Tier 1 = Nishkarsh, through warm and investor intros; Tier 2 = direct outreach (Nishkarsh, Aditya, Jitesh); I took the Neo4j/Pinecone company list back from Himanshu; Nishkarsh runs Chroma company outreach.

### 6.2 What v4 must change so the system follows Linear

1. **Create the Linear cards.** v3 never creates cards (V-25 allows only stage, notes and checkpoint), so most new leads would never appear in Linear.
   - Every new lead gets a card, in the live card format, before it is contacted: Track A, Track B, job posts and signals go in P-GOT-95.
   - Track C adds the chosen person to the existing company card in P-GOT-93; it does not create a new card.
   - Every card carries what the Monaco loop needs: a domain or account, plus an email or LinkedIn.
   - Widen V-25 to exactly: create a card, add a contact line, set the stage label, add a notes line, set status Done for the two closed stages below, and update the checkpoint.
2. **Close cards without Loops.** Create two labels in the "Outreach stage" group: `Replied` (replied but not Interested) and `Closed` (bounced, Do Not Contact, Neo4j staff, customers, other reps' lanes, and anyone with no recorded opt-in).
   - The group is single-select, so either label replaces `Contacted`. The 35-day cleanup only acts on Contacted and the Loops handoff only on Lost, so neither fires.
   - The status loop ignores unknown stages, so the system sets those cards to Done itself.
   - Nishkarsh's automations are not changed. Make the labels once and test them on one card.
3. **lost_guard covers the whole OSS project.** P-GOT-95 holds GitHub contributors, job-post execs (e.g. GOT-2260, the CTO of Datasite) and Amplemarket signal people, and the Loops handoff fires on all of them.
   - On Oct 28 there were 989 Contacted cards.
   - Each card's clock runs from its last update, not from its send date. Grok bot's Oct 28 and 29 edits restarted many of them.
   - From day 30, move every card with no recorded opt-in to `Closed`.
4. **Add the job-post track (Track E).** P-GOT-95's Checkpoint 3 runs it and v3 has no such track.
   - Source: LinkedIn job posts for graph, knowledge graph, ontology, semantic data and agent memory roles, found with treg job search. One exec per company.
   - Linear says it sends through "Random Outreach", an email-step campaign that v3 makes read-only. Send it by .app email through send_message instead.
5. **Make Track S (Amplemarket signals) a real track, not "optional".** Linear runs it (Checkpoint 2 in both projects). Cards go to whichever project fits.
6. **Track C rules.**
   - Agent Natives cards are company-level ("Next action: Identify the right contact"). The guide defines no target titles, so use Track B's title list.
   - The real label name is `Warm intros`, not "Warm intro": never contact those.
   - Tier 1 cards are Nishkarsh's. Eight of them have open Monaco opportunities, which the open-deal check must catch.
   - New Tier 2 rows added to the Tier Map are synced into P-GOT-93 as Direct cards assigned to me.
7. **Dedupe across every Outreach project:** P-GOT-93, P-GOT-95, P-GOT-97 Bookface outreach (Nishkarsh) and P-GOT-98 Channel partnerships (Jitesh).
8. **No follow-ups to people sourced from lanes that are now excluded.** The checkpoint shows Neo4j orgs, mem0, graphiti, supermemory and tigergraph contributors were contacted Oct 26 and 27.

### 6.3 Where Linear conflicts with my later decisions (my latest dated decision wins; the guide is updated once to match, and the update is logged)

- **Template.** The OSS "Outreach Rules" template ("hi <name>, im building hydradb - its a fast graphDB... backed by jeff dean, paul graham... 10 mins") is older than my Oct 28, 2:47 PM copy. It also breaks its own no-dash rule. Checkpoint 1 in the same guide already follows my Oct 28 rules. Replace the template block with the canon.
- **Subjects.** The guide's four rotating subjects become the single subject.
- **Repos.** The lists don't agree:
  - Linear guide: Zep, Letta, LangChain, Pinecone, Weaviate, LangMem.
  - GTM Experiments sheet: Pinecone, Qdrant, Weaviate, Milvus, Chroma, pgvector, Letta, Zep, Hindsight.
  - My Oct 26 list, reconfirmed Oct 30: v3's 22 repos.
  - Checkpoint "Next": langchain-ai/langchain, lancedb (banned), kuzu (on no list), memgraph.

  Use my Oct 30 list, and update the guide and the checkpoint to match.
- **Approval lines written into Linear go away.** "Contacted waits on Thomas" (15 Agent Natives cards with real sends) is replaced by the system setting Contacted from confirmed Monaco sends. "Signal campaign waits on Thomas setting the .app mailbox" goes too, because the Signal campaign is never used and signals go out through send_message.
- **GitHub emails.** The Linear checkpoint says "with a public email". My Oct 26 rule says emails come only through treg, Monaco or Amplemarket, never personal domains. Keep the rule and update the checkpoint text.

---

## 7. What the six-reviewer panel adds (final consensus, Oct 30: 62 items agreed by all six reviewers)

v3 already covers most of the panel's consensus. These items are missing from v3 or contradict it. Add them.

1. **Contain the backlog now, before the build (F-01, T-01, F-16).** v3's step 0 audit only runs once the system exists, and the panel expects 1 to 3 weeks before sending is fully back. Until then, the old queue keeps sending on Monaco's schedule. Add a step that runs before the build:
   - Pause the queued and paused work in my four LinkedIn and InMail campaigns.
   - Exclude the 115 Needs Review sequences created before go-live.
   - Jitesh does not reconnect LinkedIn until his queue is paused.
   - Turn off the old routines: daily outbound, reply watch, Lost guard, treg refill.
   - Never resume a paused campaign by setting it back to active while work is still queued in it. Resume sequence by sequence, in daily quotas, after the audit passes.
2. **No template edits while a campaign has pending work (N1-04).** Monaco warns that saving a template can overwrite the per-person copy on sequences that are already queued. v3 auto-restores templates when the hash doesn't match (Step 1.6) and edits the InMail template (7.7).
   - Change: the system never edits a template while that campaign has any pending sequence.
   - The sandbox probe first measures how a template change affects existing sequences.
   - On a hash mismatch: stop enrolling into that campaign and open an operator incident. Do not auto-restore.
   - Per-sequence step writes (update_sequence_step) are unchanged.
3. **Exclude employees of the vendors whose repos we mine (N1-06).** The "not org members" check misses private memberships. Keep a config list of every source repo's owning company and its domains: Vectorize (Hindsight), Zep, Letta, LangChain, Memgraph, Pinecone, Qdrant, Weaviate, Zilliz (Milvus), Chroma. Drop anyone matched on employer, email domain or merge rights, on every track.
4. **Don't hammer one project's community (N1-07).** At most 3 first touches per source repo per week (a config value), and skip each repo's top 20 contributors. This lowers Track A volume, but it stops a repo's own team from seeing a wave of identical emails.
5. **Ramp the .app mailbox (F-35, T-11).** The email budget starts at 30 a day and rises by 10 a week to 60, automatically. Keep v3's bounce slow-down.
6. **LinkedIn budgets at Monaco's real limits (F-21).** Live data shows Monaco already caps each seat at about 15 connection notes and 10 InMails a day. Set per-seat budgets at or below those, not 20.
7. **Turn sending on one channel at a time (D-05).** First email, then my LinkedIn and InMail, then Jitesh's and Aditya's campaigns. Each goes 5, then 20, then 50 a day, and moves up automatically when the previous step ran clean.
8. **Load all history before the first send (D-02).**
   - Before the first send: import every past HydraDB touch (all senders, all channels) and every inbound message into the ledger.
   - On every run: load Nishkarsh's PLG tracker and every GOT Linear card into dedupe.
9. **Neo4j lane (F-19, majority).** Companies that use Neo4j are open on Track B only. On Tracks A, C, E and S they stay Nishkarsh's. Neo4j's own staff are excluded everywhere.
10. **Track B by email first (N1-08).** At accounts Monaco already has, Track B goes out by email from .app before InMail, within the email budget. This is the first volume lever, and it needs no new accounts.
11. **A third sender (N1-05).** A morning GitHub email stream goes out from agent@hydradb.com and nishkarsh@hydradb.app, using the same subject and a "backed by jeff dean" pitch.
    - **Answer (Thomas, Oct 30): it is an old grok bot routine.** Switch it off at the same moment as the other old routines (section 7 item 1), not later.
    - At cutover, disconnect agent@hydradb.com from my Monaco user. That stops any campaign rotation from picking it.
    - Before the first send, import every message that stream ever sent (from agent@hydradb.com, and from nishkarsh@hydradb.app if the routine used it) into the ledger as outside touches. Those people count as already contacted under the one-message-per-person rule.
    - List every HydraDB sending identity in config. Match on mailbox and thread IDs, never on subject.
    - Add a check: if any message goes out from agent@hydradb.com after cutover, treat it as a forbidden-mailbox send and trip the kill switch.

---

## 8. Weekdays only (Thomas, Oct 30)

- **Sends happen only Monday to Friday, PT, on every channel and from every sender:**
  - first touches and follow-ups
  - LinkedIn notes and messages
  - InMails
  - the booking-link auto-reply

  The blackout days in §11 are skipped as well.
- **Monaco paces LinkedIn and InMail tasks itself.** A sequence released on Friday could go out on Saturday. Fix:
  - Set each owned campaign's sending days to weekdays, if Monaco has that setting (verify in build step 2).
  - If it doesn't, release on a Friday only what Monaco will send that same day.
  - Either way, Monday's queue audit reports any message that went out on a weekend.
- **Auto-reply on weekends.** A positive reply that arrives on a weekend gets its booking-link reply Monday at 7 AM PT.
- **Follow-up delays count business days.** A Thursday first touch is followed up on Tuesday.
- **What still runs every day, including weekends.** None of these send anything to prospects:
  - reply watching, so a weekend reply stops Monday's follow-up
  - meeting pings
  - the nightly reconcile and the queue audit
  - lost_guard (Linear's own 35-day cleanup also runs every night)
  - the watchdog
