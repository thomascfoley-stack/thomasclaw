# SDR go-live report, Friday Oct 30, 2026

Status: live. thomasclaw is the scheduler and executor. Grok Bot is no longer needed for the SDR.

## What runs, starting Monday Nov 2 (all Pacific, Mon to Fri)

| Task | When | What it does |
|---|---|---|
| SDR 3 of 5, outbound | 6:00, 6:30, 7:00, 7:30, 8:00, 8:30 AM | Picks Tier 2 cards from Linear (Direct, To contact, assigned to Thomas), screens them against Monaco, enrolls up to 5 per run into "Agent Native LinkedIn - Thomas", enqueues them, writes an "SDR enrolled" or "SDR skipped" note on each card. Day cap 15. |
| SDR 5 of 5, reply and meeting watch | hourly, 7:15 AM to 7:15 PM | Moves cards To contact to Contacted when the connection request went out, Contacted to Interested on a positive reply or booked meeting, flags opt-outs (do_not_contact plus stop sequence). Replies "No changes." when nothing moved. |
| SDR 4 of 5, daily report | 9:45 AM | Posts "SDR daily <date>" as a status update on the Linear project "Agent natives outreach: warm and direct" with the day's numbers and whether every task ran. |

Monaco does all sending from the queue at 15 a day from Thomas's LinkedIn seat. thomasclaw never sends anything itself.

## Proof it works

- Scheduled fires reach thomasclaw through QStash (Upstash). Today's chain after the fixes: 5:15, 5:16, 5:40, 5:48, 5:56, 6:00, 6:08, 6:15, 6:16 and 6:24 PM, every one within a second of the minute, no booking errors, no "Infinite loop detected". The gap between 5:16 and 5:40 was me pausing the test task while a fix deployed, not a missed fire.
- SDR 5 of 5's first scheduled run (6:15 PM) replied "No changes." and touched nothing, which is right: the two queued connection requests had not gone out yet.
- Live canary of SDR 3 of 5 at 5:33 PM: screened 36 Linear cards, created Monaco audience "Tier2 LinkedIn 2026-10-30 17:40", enrolled 4, Monaco's own rules excluded 2 (one already in Jitesh's sequence, one account in NURTURE), 2 are queued for Thomas's seat: Nikhil Mathew (CTO, Mutiny) and Matthew King (CTO, Keeper). Linear notes landed on GOT-520 and GOT-552; 32 other cards got "SDR skipped <date>: <reason>" notes. No tool errors.
- Five thomasclaw fixes shipped today (PRs #21 to #25): QStash regional URL, raw destination URLs, dedup ids without ":", segment handoffs through QStash instead of self-calls, and each run loading only its own turns (runs had been dragging the whole shared conversation, about 1M tokens a step).
- One Monaco fact found during the canary and fixed in the task: Monaco leaves new sequences "Staged" and sends nothing until they are enqueued. The outbound task now enqueues after enrollment. Grok Bot did the same step by hand.

## What only Thomas can do

1. Turn off the Grok Bot routines, including the agent@hydradb.com Gmail morning stream. Nothing in thomasclaw reads or depends on them.
2. OSS email (campaign 1) stays off until thomas@hydradb.app is a sending mailbox in Monaco.
3. Competitor campaign (campaign 2) stays paused until the two avatar LinkedIn accounts exist in Monaco.
4. Weekly look: the Linear project's status updates ("SDR daily <date>") and the Monaco campaign "Agent Native LinkedIn - Thomas". Meetings show up in Monaco and as Interested cards in Linear.

## Cost note

Scheduled runs use the model selected in thomasclaw (Sonnet 5.5 today). Today's numbers: a full outbound run 1.2M tokens, the hourly reply watch about 480k even when nothing changed (most of it is re-reading Monaco and Linear tool schemas), the daily report untested. At the Monday schedule that is roughly 6 outbound runs plus 13 watch runs a day, on the order of 12M to 15M tokens a day on Sonnet. Switching the instance to a house model in Settings cuts the bill; the tasks were only tested on Sonnet, so watch the first day's reports after a switch.

## Test tasks

The QSTASH OK one-shots and the SDR TEST pulse were test tasks created today and are removed once the test window closes tonight.
