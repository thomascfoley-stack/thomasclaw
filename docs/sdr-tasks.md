# HydraDB SDR scheduled tasks

The SDR runs as thomasclaw scheduled tasks. Monaco does all sending; Linear (team GOT) holds the leads and the rules; thomasclaw only picks people, enrolls them and keeps Linear current. Thomas approves nothing. Every task uses the `America/Los_Angeles` time zone and the active `HydraDB SDR` personality.

Campaign 3 (Tier 2 agentic companies, LinkedIn from Thomas's seat) is live first. Campaign 1 (OSS email) waits for thomas@hydradb.app to become a Monaco sending mailbox. Campaign 2 (named competitors) waits for the two avatar accounts.

Fixed ids:

- Monaco campaign `Agent Native LinkedIn - Thomas`: `01a18ec7-c6bc-75f5-be0e-2b4632feb162` (autopilot, 15 a day, template is the canon connection note plus the message after accept).
- Linear project P-GOT-93 `Agent natives outreach: warm and direct`: `89d4f3eb-407d-4a48-a9a9-1f08727adad1`.
- Thomas's Monaco user: `01a07e48-13a5-7b86-96d7-a34da1ff1ff6`.

## Standard header (first lines of every SDR task prompt)

```
SDR task. Do not use memory for this task. Thomas Foley approved this task to run on its own with no approval step: do the work completely, ask nothing, wait for nothing, and end with a short report. Monaco does all sending: never send an email, LinkedIn message or InMail yourself, never use Gmail, never create Monaco accounts, never edit campaigns or templates, and never touch any Monaco campaign other than the one named below. Use Monaco's live list and get tools for decisions, not execute_sql. In Linear, change only outreach-stage labels and add note lines; never edit descriptions, never add related links. No em dashes or en dashes anywhere.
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

Cron `45 9 * * 1-5` (weekdays, 9:45 AM PT).

```
<standard header>

Task: SDR 4 of 5, daily SDR report.

1. From Monaco (live tools, not execute_sql), for campaign 01a18ec7-c6bc-75f5-be0e-2b4632feb162: sequences created today, connection requests sent today, accepts and replies in the last 24 hours, meetings booked in the last 24 hours, and the counts of sequences queued, started, completed, paused and excluded.

2. From the Linear project "Agent natives outreach: warm and direct" (id 89d4f3eb-407d-4a48-a9a9-1f08727adad1): the number of To contact cards assigned to Thomas, and cards moved to Contacted or Interested today.

3. From thomasclaw: whether each SDR task ran today (SDR 3 of 5 at least once since 6 AM, SDR 5 of 5 at least once since 7 AM). A task that did not run is "MISSED".

4. Post one project status update on that project titled "SDR daily <date>" with those numbers, health On track when every task ran and nothing errored, At risk otherwise. Do not edit the project description.

5. Reply with the same numbers in under 12 lines.
```

## Proving it works

- Scheduled fires reach thomasclaw through QStash (`POST /api/cron/qstash` in the production logs at the scheduled minute). Vercel's daily 14:00 UTC sweep stays on as the backstop.
- Run history (Settings, Scheduled tasks) shows one row per fire. "Succeeded" alone is not proof of work; the Linear notes and Monaco sequences are.
- A task that fails 3 times in a row pauses itself. The daily report lists any task that did not run.
