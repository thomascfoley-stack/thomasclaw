# HydraDB SDR scheduled tasks

> **Moving to its own feature.** The SDR is being rebuilt as its own feature, like Radar (`docs/sdr.md`, decision O10). The new build has fixed tools per lane, caps and a ledger in code, its own Monaco and Linear keys, and a command center at `/dashboard/sdr`. The four tasks below stay live until each new lane passes its canary. The owner then pauses each old task, and finally deletes the four tasks and the two MCP servers (`docs/sdr.md`, "Migration from the prompt jobs"). The prompts below are the reference the new lanes were built from. The fixed ids are the defaults of the new build's settings. Change ids in the command center, not here.

The SDR runs as HydraSpace scheduled tasks. Monaco does all sending; Linear (team GOT) holds the leads and the rules; HydraSpace only picks people, enrolls them and keeps Linear current. Thomas approves nothing. Every task uses the `America/Los_Angeles` time zone and the active `HydraDB SDR` personality.

Campaign 3 (Tier 2 agentic companies, LinkedIn from Thomas's seat) and the daily email lane (SDR 1, ramping 20, 30, 40, then 50 new people a weekday from Nov 23) are live. Campaign 2 (named competitors) waits for the two avatar accounts.

Fixed ids:

- Monaco campaign `Agent Native LinkedIn - Thomas`: `01a18ec7-c6bc-75f5-be0e-2b4632feb162` (autopilot, 15 a day, template is the canon connection note plus the message after accept).
- Monaco campaign `Thomas Email Daily`: `01a19d93-cc30-7349-9afe-7f278f1a7f8c`, template `01a19d93-9430-791e-b90d-24c8dd8b24c8` (supervised, one email with the Random Email Thomas 1028 copy; Monaco rotates thomas@hydradb.com, thomas@hydradb.app and agent@hydradb.com).
- Linear project P-GOT-93 `Agent natives outreach: warm and direct`: `89d4f3eb-407d-4a48-a9a9-1f08727adad1`.
- Thomas's Monaco user: `01a07e48-13a5-7b86-96d7-a34da1ff1ff6`.

## Standard header (first lines of every SDR task prompt)

```
SDR task. Do not use memory for this task. Thomas Foley approved this task to run on its own with no approval step: do the work completely, ask nothing, wait for nothing, and end with a short report. Monaco does all sending: never send an email, LinkedIn message or InMail yourself, never use Gmail, never create Monaco accounts, never edit campaigns or templates, and never touch any Monaco campaign other than the one named below. Use Monaco's live list and get tools for decisions, not execute_sql. In Linear, change only outreach-stage labels and add note lines; never edit descriptions, never add related links. No em dashes or en dashes anywhere.
```

## SDR 1 of 5: Daily email outbound

Cron `10,40 6-8 * * 1-5` (weekdays, every 30 minutes from 6:10 to 8:40 AM PT, off the :00/:30 slots SDR 3 uses). Each run enrolls up to 10 people; the day's cap ramps 20 (to Nov 8), 30 (from Nov 9), 40 (from Nov 16), 50 (from Nov 23) to warm the thomas@hydradb.app mailbox. The prompt carries its own header (no Linear, contacts read from Monaco), so it is stored here in full.

```
SDR 1 of 5: Daily email outbound. SDR task. Do not use memory for this task. Thomas Foley approved this task to run on its own with no approval step: do the work completely, ask nothing, wait for nothing, and end with a short report. Monaco does all sending: never send an email, LinkedIn message or InMail yourself, never use Gmail, never create Monaco accounts or contacts, never edit campaigns, templates or sequence steps, and never touch any Monaco campaign other than Thomas Email Daily (campaign 01a19d93-cc30-7349-9afe-7f278f1a7f8c, template 01a19d93-9430-791e-b90d-24c8dd8b24c8). Use Monaco's live list and get tools for decisions, not execute_sql. No em dashes or en dashes anywhere. Steps. (1) Today's cap by Pacific date: 20 through 2026-11-08, 30 from 2026-11-09, 40 from 2026-11-16, 50 from 2026-11-23 (a ramp that warms the thomas@hydradb.app mailbox). Count today's enrollments: list Monaco sequences with template_id 01a19d93-9430-791e-b90d-24c8dd8b24c8 created today (Pacific time). If the count is at or above today's cap, report cap reached and stop. This run may enroll up to 10, and no more than today's cap minus today's count. (2) Candidates: list Monaco contacts, newest first, 50 per page, filtered to: email is not empty; last_outbound_at is empty; last_inbound_at is empty; do_not_contact equals false; account.status is NEW or PROSPECTING; account.owner is Not Assigned or 01a07e48-13a5-7b86-96d7-a34da1ff1ff6 (Thomas); title contains any of CTO, Chief Technology, Chief AI, VP of Engineering, VP Engineering, Vice President of Engineering, Head of Engineering, Head of AI, VP of AI, Head of Data, Head of Platform, VP Platform, Director of Engineering. If those pages run out before the allowance is filled, repeat with the title filter changed to title contains any of Engineering, Engineer, AI, Data, Founder, Platform, Architect. (3) Screen each candidate and pass over, without counting, anyone who fails: the email domain is personal (gmail.com, googlemail.com, yahoo.com, hotmail.com, outlook.com, icloud.com, me.com, proton.me, protonmail.com, aol.com) or a university (.edu or .ac.); the contact notes say LinkedIn only, not to email, or to get a work email first; the company is Neo4j, Pinecone, Qdrant, Weaviate, Zilliz, Milvus, Chroma, Memgraph, TigerGraph, Zep, Letta, LangChain, Vectorize, mem0, Supermemory, Graphiti or HydraDB; another contact at the same account was already picked in this run; any contact at the same account has last_outbound_at in the last 30 days (list Monaco contacts with account_id equal to that account and last_outbound_at greater than 30 days ago). Keep going until the allowance is filled or the candidates run out. (4) Enroll: create one Monaco audience named Email Daily <YYYY-MM-DD> <HH:MM> with the chosen contact ids, then add it to campaign 01a19d93-cc30-7349-9afe-7f278f1a7f8c. Read back the sequences with template_id 01a19d93-9430-791e-b90d-24c8dd8b24c8 created today and confirm each chosen person has one. A sequence Monaco marked Excluded stays excluded; report its reason. For every one of today's sequences on that template whose status is Needs Review or Staged, call update_sequence with action enqueue and confirm it reads Queued. Monaco then sends from Thomas's mailboxes at its own pace. (5) Report in under 12 lines: enrolled count with name, title and company for each, passed-over counts by reason, today's total after this run, and any tool error. If Monaco is unreachable, report BLOCKED: Monaco and stop.
```

## SDR 3 of 5: Daily outbound, Tier 2 LinkedIn

Cron `0,30 6-8 * * 1-5` (weekdays, every 30 minutes from 6:00 to 8:30 AM PT). Each run enrolls up to 5 people; the campaign's own cap holds the day at 15.

```
<standard header>

Task: SDR 3 of 5, daily outbound for the Tier 2 agentic companies campaign.

1. Count today's enrollments: list Monaco sequences on campaign 01a18ec7-c6bc-75f5-be0e-2b4632feb162 created today (PT). If 15 or more, report "cap reached" and stop. Otherwise this run may enroll up to 5, and no more than 15 minus today's count.

2. Candidates: issues in the Linear project "Agent natives outreach: warm and direct" (id 89d4f3eb-407d-4a48-a9a9-1f08727adad1, team GOT; the P-GOT-93 identifier is not searchable through the Linear tools) labeled Direct and To contact, assigned to Thomas, oldest first, in pages of 12. Pass over, without screening them, Warm intros cards, any card whose description says Tier 1, any card with a note line "SDR skipped" dated in the last 30 days or "SDR enrolled", and every company the project guide lists for Nishkarsh. Passed-over cards do not count toward the run's limit: keep paging past them. Screen the remaining cards a page at a time; if fewer than 5 people pass, take the next page, until 36 cards have been screened in this run or no candidates are left.

3. For each candidate company, in Monaco: find the account by domain, then by name. An account with no owner is fine. Skip (and add the Linear note "SDR skipped <date>: <reason>") when the account has an owner who is not Thomas; its status is CUSTOMER, OPPORTUNITY, DISQUALIFIED, CHURNED or INBOUND; it has any open opportunity; anyone at the account is in a Monaco sequence that is queued, started or in review; or anyone at the account was contacted by HydraDB in the last 90 days. Then pick one contact at the account with a LinkedIn URL, not Do Not Contact, whose current title is VP of Engineering, VP of Data Engineering, CTO, Chief AI Architect, Head of Transformation or Head of AI, or the closest equivalent (Head of Engineering, Co-founder and CTO, VP Platform) when the company has none of those exact titles. No matching contact means skip with the reason "no target title".

4. Enroll: create one Monaco audience named "Tier2 LinkedIn <YYYY-MM-DD> <HH:MM>" with the chosen contact ids, then add it to campaign 01a18ec7-c6bc-75f5-be0e-2b4632feb162. Read the campaign's sequences back and confirm each person now has a sequence. A sequence Monaco marked Excluded stays excluded; report its reason. Then for every sequence on the campaign whose status is Staged, call update_sequence with action enqueue and confirm it reads Queued; Monaco only sends from the queue, at the campaign's daily rate. Do not edit any sequence step; the template copy is already approved.

5. Linear: for each enrolled person add the note line "SDR enrolled <date>: <name>, <title>, Agent Native LinkedIn - Thomas (Monaco)". Leave the stage at To contact; the reply watch moves it to Contacted once Monaco shows the connection request sent.

6. Report in under 15 lines: enrolled (name, title, company), skipped (company, reason), today's total after this run, and any tool error. If Monaco or Linear is unreachable, report "BLOCKED: <which>" and stop.
```

## SDR 5 of 5: Reply and meeting watch

Cron `15 7-19 * * 1-5` (weekdays, hourly from 7:15 AM to 7:15 PM PT).

```
<standard header>

Task: SDR 5 of 5, reply and meeting watch for campaign 01a18ec7-c6bc-75f5-be0e-2b4632feb162.

1. List the campaign's sequences updated in the last 2 days. For each, read the contact's messages on the linkedin channel.

2. Stage moves in Linear (the company's card in project "Agent natives outreach: warm and direct", id 89d4f3eb-407d-4a48-a9a9-1f08727adad1, found by company name or domain): a sent connection request and the card still To contact means set Contacted and add "SDR contacted <date>". A booked meeting, or a reply that clearly accepts a call or asks to talk, means set Interested and add "SDR interested <date>: <one line>". Any other real reply means add the note "SDR replied <date>: <one line>" and leave the stage.

3. Opt-outs: a reply saying stop, not interested, remove me, do not contact, or unsubscribe means set do_not_contact true on that Monaco contact, stop the person's sequence, and add the note "SDR opted out <date>".

4. Meetings: list Monaco meetings created in the last 2 days with any contact in this campaign; treat each as a booked meeting in step 2.

5. Report in under 10 lines: contacted, replied, interested, opted out, meetings. If nothing changed, reply exactly "No changes."
```

## SDR 4 of 5: Daily SDR report

Cron `45 9 * * 1-5` (weekdays, 9:45 AM PT). Its header reads "other than the two named below, and only read those" instead of "the one named below", since it reads both campaigns.

```
<standard header>

Task: SDR 4 of 5, daily SDR report.

1. From Monaco (live tools, not execute_sql), for campaign 01a18ec7-c6bc-75f5-be0e-2b4632feb162: sequences created today, connection requests sent today, accepts and replies in the last 24 hours, meetings booked in the last 24 hours, and the counts of sequences queued, started, completed, paused and excluded. Then, for the email lane Thomas Email Daily (campaign 01a19d93-cc30-7349-9afe-7f278f1a7f8c; its sequences have template_id 01a19d93-9430-791e-b90d-24c8dd8b24c8): sequences created today, emails sent today (sequences on that template started today), replies in the last 24 hours, sequences that failed, bounced or were stopped today, and the counts of sequences queued, completed and excluded.

2. From the Linear project "Agent natives outreach: warm and direct" (id 89d4f3eb-407d-4a48-a9a9-1f08727adad1): the number of To contact cards assigned to Thomas, and cards moved to Contacted or Interested today.

3. From HydraSpace: whether each SDR task ran today (SDR 1 of 5 at least once since 6:10 AM, SDR 3 of 5 at least once since 6 AM, SDR 5 of 5 at least once since 7 AM). A task that did not run is "MISSED".

4. Post one project status update on that project titled "SDR daily <date>" with those numbers, the LinkedIn campaign and the email lane in separate sections, health On track when every task ran and nothing errored, At risk otherwise. Do not edit the project description.

5. Reply with the same numbers in under 16 lines.
```

## Proving it works

- Scheduled fires reach HydraSpace through QStash (`POST /api/cron/qstash` in the production logs at the scheduled minute). Vercel's daily 14:00 UTC sweep stays on as the backstop.
- Run history (Settings, Scheduled tasks) shows one row per fire. "Succeeded" alone is not proof of work; the Linear notes and Monaco sequences are.
- A task that fails 3 times in a row pauses itself. The daily report lists any task that did not run.
