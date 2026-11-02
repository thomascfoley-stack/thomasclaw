# Can thomasclaw replace Grok Bot? The panel's answer (15 reviewers)

## 1. The answer

Yes. thomasclaw can be both the scheduler and the executor of the SDR routines, using its existing scheduled tasks and the rules already written in Linear, and Grok Bot is switched off Friday night (S-10). The one thing that makes the schedule reliable is turning on QStash, which thomasclaw already supports: three keys in Vercel Production and a redeploy. Today every task fires together once a day at 14:00 UTC, which is 7 AM PDT now and 6 AM PST from Nov 2 (F-01, S-02). The change needs no code and no new vendor, but the real approval gate is not in Grok Bot: it is Monaco's "supervised" mode plus the "waits on Thomas" wording in Monaco and Linear, which Thomas clears once over this weekend (F-02, S-03, S-04, N1-10).

## 2. The scheduled tasks

All five use the America/Los_Angeles time zone (R-07). Start minutes are staggered so no two tasks start in the same minute (F-08).

**Campaigns and channels (Thomas, Oct 30). This overrides any lane or channel described elsewhere in this plan.**

| Campaign | Who | Channel and sender |
|---|---|---|
| 1. OSS open source, always on | Every contributor on the OSS repos who passes the checks, any title | Email only, from thomas@hydradb.app. Contributors with no work email are skipped |
| 1b. Job posts and Amplemarket signals (kept) | One exec per company from job posts; people from Amplemarket signals | Email from thomas@hydradb.app, like campaign 1 |
| 2. Named competitor lists | People at companies on the named competitor lists | Email and LinkedIn from two avatar accounts Thomas is adding. Paused until the avatars exist. Thomas's InMail campaign is retired |
| 3. Tier 2 agentic companies | Tier 2 companies (P-GOT-93 Direct cards, from the Tier Map) | LinkedIn only, from Thomas, Aditya and Jitesh. Thomas's campaign "Agent Native LinkedIn - Thomas" (01a18ec7-c6bc-75f5-be0e-2b4632feb162) was created Oct 30, empty and supervised: same copy as Aditya's minus the "efficiency gains" claim, message 3 days after accept |

**Target titles (campaigns 1b, 2 and 3):** VP of Engineering, VP of Data Engineering, CTO, Chief AI Architect, Head of Transformation, Head of AI. Campaign 1 has no title filter: it targets contributors only.

**Retired:** Thomas's Sales Nav VP Eng, GitHub LinkedIn and Random LinkedIn campaigns, and Thomas InMail - Neo4j/Pinecone VP Eng 1027.

**Follow-up timing (Thomas, Oct 30): the email follow-up goes 7 days after the first touch with no reply, not 3.** Seven calendar days always lands on the same weekday, so it never falls on a weekend. This applies to Monaco's step 2 delay on every email campaign and to T-04. The Linear guides' "3 days" lines and P-GOT-93's "follow-ups due Nov 4" are updated to match in the Linear edits (step 6).

| Task | When (cron, plain words) | What it does |
|---|---|---|
| T-01 Lead intake | `30 5 * * 1-5`, weekdays 5:30 AM | Pulls leads from GitHub (through Composio), treg and Amplemarket (only if connected). Removes duplicates against Linear and Monaco and skips owned, customer and open-opportunity accounts. Creates "To contact" cards and Monaco contacts. Spends at most $50 per treg run (stops at $45). Never sends. (T-01, R-13) |
| T-02 Weekly refill | `30 10 * * 1`, Mondays 10:30 AM | Finds VP Eng and CTO contacts at existing Monaco accounts in the agent-native and Neo4j/Pinecone lanes. Has its own $50 treg cap. Never sends. (T-02) |
| T-03 Daily outbound | `0,30 6-8 * * 1-5`, weekdays every 30 min, 6:00 to 8:30 | Enrolls up to 10 people per run, at most 50 a day, into the existing lane campaigns in a new audience each time. Monaco does the sending. Writes only the per-person hook. (T-03, F-07) |
| T-04 Follow-ups and daily report | `45 9 * * 1-5`, weekdays 9:45 AM | Sends one same-thread follow-up, 7 days after the first touch, only to people first emailed outside Monaco (Oct 27 to 29, so due Nov 3 to 5). Posts one Linear status update per project with health set. From Nov 23, lists OSS cards nearing 35 days (report only). (T-04, F-13) |
| T-05 Reply and meeting watch | `15 7-19 * * 1-5`, weekdays hourly 7:15 AM to 7:15 PM | Reads and labels only. Marks bookings and positive replies Interested (matching by name and company domain, not just email), sets Do Not Contact for opt-outs, moves cards to Contacted once Monaco shows a real send, flags any sends from outside Monaco. Stays silent when nothing is new. (T-05, F-11) |

## 3. Switch-over steps, in order

Steps marked **[Thomas login]** need Thomas's own login. Between creating, running or toggling the same task, leave at least 10 minutes (N1-01).

**Friday after 7 PM PT**
1. **Switch Grok Bot off.** **[Thomas login]** About 45 min (S-10). Delete every HydraDB routine and one-off in Grok Bot. Remove its Google/Gmail access to thomas@hydradb.app, plus any app password or SMTP/IMAP access on thomas@ and agent@hydradb.com. Sign out its Monaco connector and revoke its Linear key. Sign out its treg CLI and rotate the treg and Amplemarket keys. Tell Nishkarsh and Soham before stopping the agent@ email stream. Note the cutover time on both checkpoints. Must be done before Mon 5:15 AM PT.

**Friday or Saturday**
2. **Review thomasclaw's existing scheduled tasks.** **[Thomas login]** About 5 min, Thomas plus an engineer (N1-09). Delete any task that sends, enrolls or edits Monaco or GOT cards. The engineer finds the owner of job cmun7dxtn000404jnk9evbgzf.
3. **Turn on QStash.** Thomas or an engineer, about 10 min, needs Upstash and Vercel access (S-02). Add QSTASH_TOKEN, QSTASH_CURRENT_SIGNING_KEY and QSTASH_NEXT_SIGNING_KEY to Vercel Production with `vercel env add`, then redeploy. Leave NEXT_PUBLIC_APP_URL, vercel.json and WORKER_QUEUE_ENABLED as they are (S-01, K-01).

**Saturday, Thomas, about 2 hours**
4. **Pick a working model.** **[Thomas login]** (S-05 step 4, N1-04). House Kimi fails in production today. Either save his own Anthropic key and pick Claude, or the engineer re-enters MOONSHOT_API_KEY in the step 3 redeploy.
5. **Prove one real QStash delivery.** About 10 min (N1-02). In a normal chat, create a test task 5 minutes out that replies "QSTASH OK". It passes if `vercel logs` shows POST /api/cron/qstash 200 and run history shows a succeeded "schedule" row. Then delete the test task. If it returns 308, 402 or 404, the engineer ships the S-01 fallback (about 20 min).
6. **Linear edits.** **[Thomas login]** About 15 min plus one admin click (S-04).
   - Reword the "waits on Thomas" lines.
   - Add "SDR sending switch: OFF" under each Agent quick guide.
   - Write the follow-up copy into P-GOT-95 and settle the first-touch rule.
   - A Linear admin (Nishkarsh or Jitesh) turns on project update reminders, weekdays at 1 PM PT.
   - Ask the owner of the Loops Summary automation to stop posting status updates on these two projects.
7. **thomasclaw Settings.** **[Thomas login]** About 30 min (S-05).
   - Set the time zone to America/Los_Angeles and link Telegram.
   - Create a new "HydraDB SDR" Personality from the blank form (never a preset) carrying the standing authorization, and make it active.
   - Confirm his personal Composio key is saved.
   - Make sure no Composio Gmail is connected to thomas@hydradb.app or agent@hydradb.com.
   - Turn off unneeded Skills, delete Grok Bot and approval memories, and delete the "Scheduled tasks" conversation.
   - Decide once on new Monaco accounts (N1-08).
8. **Connections.** **[Thomas login]** About 40 min (S-06).
   - Monaco: an API key created under Thomas's own login. Confirm this first; if Monaco can't issue one, stop.
   - Linear: an API key that can write team GOT.
   - treg: a team or agent token with `X-Treg-Route-Max-Cost: 1`.
   - GitHub: through Composio.
   - Amplemarket: skipped unless it has a key-based MCP route.
   - Then check everything with read-only questions in a normal chat.
9. **Monaco one-time setup, steps 0 to 4.** **[Thomas login]** About 45 min (S-03).
   - Settle the backlog: leave the 60 people already emailed outside Monaco excluded, and decide the rest by hand.
   - Make thomas@hydradb.app the sending mailbox. Keep thomas@hydradb.com connected, because bookings arrive on that calendar.
   - Remove the approval wording from the templates.
   - Rewrite OSS step 1, and set step 2 to the follow-up that booked the meeting, with a 7-day delay after step 1 (was 3). Change delays only in campaigns with no sequences still pending (N1-04).
   - Name one campaign per lane.
   - Do not turn on autopilot yet.
10. **Record bookings and replies by hand.** **[Thomas login]** About 20 min (S-09). Create cards for Shubham Tiwary and LSquare after checking who owns those accounts. Set Do Not Contact for every opt-out since Oct 27, starting with conversation 1a17f2828adc0826.
11. **Create the 5 tasks.** **[Thomas login]** About 20 min (S-07). Use a fresh normal chat with the standard header, then compare each stored prompt word for word. Then check the queue (V-01).
12. **Dry run with the switch OFF.** About 30 min, at least 10 min after creating each task (S-08, V-02). Use Run now on each task and read the full replies.

**Sunday after 6 PM PT**
13. **Go live.** **[Thomas login]** About 10 min (S-11).
    - Delete the "Scheduled tasks" conversation again.
    - Set Monaco daily caps on the lane campaigns (S-03 step 5): email about 50 first touches a day (about 100 if follow-up steps count against the cap), LinkedIn about 15, InMail 10.
    - Turn the Linear switch ON.
    - Confirm each task shows a Monday PST next-run time, then check the queue again (V-01).

**Monday to Friday**
14. Run the V-03 checks daily. After a clean week, delete Grok Bot's HydraDB crew and revoke its Bot Office pass (V-04, S-12).

## 4. What stays exactly as it is

- **Linear** stays the only rulebook, and its automations stay. Nothing is copied into thomasclaw memory (K-02).
- **Monaco** stays the only sender and system of record, with its rules of engagement and campaigns unchanged. Aditya's and Jitesh's campaigns are untouched (K-03).
- **Outreach rules:** send from @hydradb.app only, subject "quick ask on graph db feedback", no dashes, treg up to $50 per run, and nothing more to Shubham, Lisa or Ludovico (K-04).
- **Unchanged links and connections:** cal.com/foley, the repo link, the thomas@hydradb.com calendar in Monaco, and Monaco's read-only sync of thomas@ and agent@ (S-03, S-10).
- **thomasclaw platform:** the 14:00 UTC sweep (now a backstop), segment limits, maxDuration 300 and CRON_SECRET stay; the worker stays off; NEXT_PUBLIC_APP_URL and the domains stay (K-01, S-01).
- **Memory and keys:** chat memory stays on, ENCRYPTION_KEY stays, Radar approvals stay, and the assistant-mode send modes stay off (K-05).
- **Code:** no code change.

## 5. Must-fix risks before it runs daily

- **Every task fires in one burst at 14:00 UTC.** Fix: turn on QStash (F-01, S-02).
- **Monaco "supervised" mode and "waits on Thomas" wording stall any executor.** Fix: Monaco setup and Linear edits by Thomas (F-02, S-03, S-04).
- **Grok Bot sends straight through Gmail, outside Monaco.** Fix: revoke that access first, then make thomas@hydradb.app Monaco's sending mailbox (F-03, S-10).
- **thomasclaw's own prompt says "ask before acting externally".** Fix: a blank-form Personality plus a scope line in each task (F-04, S-05, S-07).
- **House Kimi fails in production, and with no Personality the bot uses a cursing "Unhinged" persona.** Fix: a working model plus the active Personality (N1-04).
- **No personal Composio key means every run fails.** Fix: confirm the key in Settings (F-06, S-05).
- **Monaco's own tool descriptions say "ask the user".** Fix: the task header pre-answers that, and enrollments go into new audiences only (N1-07).
- **Double sends.** Fix: Grok Bot off first, backlog settled, never retry a send, never add to an existing audience (R-05).
- **Admin Monaco access exposes every tool and colleagues' campaigns.** Fix: header bans plus no Gmail in SDR tasks (R-04).
- **A Space read or a Composio connect-and-wait holds every write.** Fix: the header bans both; connect every tool before cutover (R-02, R-03).
- **Grok Bot's "waiting for Thomas" history can reach runs.** Fix: the memory opt-out sentence, banned search tools, a memory cleanup and a cleared conversation (F-14).
- **A task created without a time zone fires on the wrong evenings.** Fix: set America/Los_Angeles everywhere (R-07).
- **QStash's 10-minute duplicate filter can drop a re-booked fire.** Fix: wait 10 minutes between changes to the same task (N1-01).
- **One 50-lead run would hit the 30-segment limit.** Fix: batches of 10 (F-07).
- **Saving a whole project description can wipe parts of it.** Fix: change only the exact checkpoint line (R-10).
- **Adding Lost hands OSS people to the Loops mailing list.** Fix: no task adds Lost; Thomas sets the policy before Nov 26 (R-11).
- **Customers and colleagues' accounts can be reached.** Fix: the skip list runs before each person (R-08).
- **Three failures in a row pause a task.** Fix: link Telegram; to recover, Run now and toggle the task back on (R-06).
- **Agent-written hooks can invent facts.** Fix: the hook comes only from a real GitHub item read in the run (R-09).
- **Keys can lapse silently.** Fix: long-lived keys, a BLOCKED preflight, and recorded expiry dates (R-14).

## 6. How Thomas will know it worked, with zero touch

- **Telegram, each weekday morning:** T-04's reply leads with each project's health and names any task that is not OK. BLOCKED lines and auto-pause notices also arrive there (T-04, R-06).
- **Linear, both projects:** a T-04 status update every weekday with health set. Checkpoint lines read "Last successful run ... run by thomasclaw" (F-13, V-03).
- **No 1 PM Linear reminder.** If one arrives, T-04 did not post, so something is down (S-04).
- **Monaco:** new sequences each day (50 or fewer), emails going out from thomas@hydradb.app, and none to the 60 people already emailed (V-03).
- **Meetings:** each new booking gets an Interested card within the hour (V-04).
- **Note:** a "succeeded" run row alone is not proof of work. Monaco and Linear counts are the proof (F-05).

## 7. Where the panel still disagrees

- **T-04 "missed" rule (8 of 15 want it changed).** As written, the report could call T-03 or T-05 "missed" whenever a later slot is skipped because the previous run was still going. The majority wants each task judged against its first run of the day, so a healthy day doesn't post Off track.
- **Hook wording (T-03, R-09, S-03).** As written: one plain sentence. Four reviewers want a short noun phrase that also reads correctly after "Still thinking about" in step 2. Red-team also wants a shape check before writing, and one test enrollment per run before the rest of the batch.
- **Monaco merge tags (S-03).** As written: `{{first_name}}` and `{{hook}}`. Monaco-reality and red-team say to insert Monaco's own tags with its field picker, or prospects get raw braces. Red-team also wants the mailbox proved with a real campaign send to Thomas, not a hand-composed test.
- **Paused and excluded sequences under autopilot (S-03).** As written: checked Monday. Cutover wants a check 30 minutes after Sunday's autopilot switch that the paused and excluded counts haven't moved.
- **Campaign IDs (S-03).** Minimal-proof wants full IDs in prompts, because five campaigns share the 01a17a5f prefix. GitHub Outreach is 01a17a5f-569d-728c-b813-c5111e94bc5c.
- **T-01 cutoff and treg errors.** As written: no new lead after 5:55 AM, and any 402 error means treg is down. Cutover says manual runs should instead take at most 10 leads, or the dry run can't pass. Treg-sourcing says a 402 caused by the $1 per-call cap means "use a smaller page", and a late start should not stamp "Last successful run".
- **Grok Bot inventory (F-10, T-01, T-04).** As written: complete. Grokbot-inventory wants the P-GOT-93 Checkpoint 1 Monaco campaign sync moved into T-04, and the Reddit/HN/X pain-post watcher openly dropped. Red-team wants the Nov 26 Loops decision to keep opt-outs off the mailing list.
- **T-03 if batches run slow.** As written: raise the batch to 17. Platform-limits says do that only if batches finish in under about 35 minutes. Otherwise widen the slots to 6 to 10 AM and move T-04 to 11:15.
- **Cost limits (S-05, R-12).** As written: no check. Platform-limits wants Thomas to check his Anthropic spend cap ($500 a month on the Start tier) and Vercel usage after the first weekday.
- **Where the key expiry date lives (R-14).** As written: in T-01's prompt. Tool-access says prompts can't be edited, so the date belongs on a live Linear line next to the switch.
- **Dry run order (V-02).** Scheduler wants 10-minute gaps around every Run now and toggle. Cutover wants T-04 run last, and expects it to post real status updates during the dry run.
- **Smaller points.** T-05: red-team wants send and enroll calls banned outright. S-07: each checkpoint stamp should name its checkpoint so edits always hit the right line. F-15: plan for the Amplemarket lane being skipped. F-12: add the Abhiraj Singh bookings (inbound, not SDR). Treg (R-13): there is no per-day ceiling for a paid team.