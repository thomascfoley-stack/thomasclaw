# v2 changes: Thomas approves nothing

To: the assistant that wrote "HydraDB Outbound Pipeline: Build Spec v2"
From: Thomas Foley
Date: Oct 30, 2026

v2 is close. What's left is that it still routes work through me. I am not an approver of anything: not sends, not copy, not cleanups, not fallbacks, not resumes, not acknowledgements. My messaging is already approved (my Oct 28, 2:47 PM copy, and the copy already live or already sent). Make the edits below and send v3.

Same rules as before: no sends or writes while you edit, no new approval steps, no tool changes.

---

## 1. The rule (replace the approval wording in §0 and §6 with this)

- Thomas approves nothing. No step, default, cutover gate, fallback, resume or report anywhere in the system or the build waits on him, asks him to sign off, or asks him to acknowledge something.
- Every open question has a standing answer (section 2). The code runs on it from day one. I can change any answer later by telling the engineer. That is a config change, not an approval.
- Only two things need me, because they need my own login: creating the Monaco API key once (T-02), and reconnecting my Gmail or LinkedIn in Monaco when an alert says Monaco dropped them. These are chores with a runbook link, not decisions.
- Everything technical goes to the named engineer. Anything about Jitesh's or Aditya's LinkedIn seats goes to them.
- Extend the CI test in §5.14 and §6 ("no path waits on a person") to cover the spec itself: no line in v3 may make anything wait on Thomas.
- Rename the `approval(item, version, approved_by, at)` table in §10 to `standing_answer(item, value, source, set_at)`. It records what was decided and where, not who signed.

---

## 2. Standing answers (replace the "Decisions for Thomas" block and every T-item default with these; they are final)

1. **Old backlog (T-01).** The queue audit acts on its first run. It is not report-only. In owned campaigns, sequences that pass every current check stay queued; sequences that fail are paused or excluded. Nothing that fails is ever released. This includes Jitesh's and Aditya's campaigns (answer 7). Run it before Jitesh reconnects LinkedIn.
2. **Subject.** Exactly "quick ask on graph db feedback". The copy book is the only source of copy and rules. Linear guides are not inputs to the code. The engineer edits the Linear OSS guide to match the copy book. Nothing waits on me agreeing.
3. **No-Loops terminal state.** The engineer creates the REPLIED_CLOSED and NO_LOOPS_CLOSED labels (or states) and tests them on one card. A new label that neither the 35-day cleanup nor the Loop watches should not require changing Nishkarsh's Loop. If the test shows it does, the engineer asks Nishkarsh directly. The OSS track does NOT wait on this. Its own deadline: live and tested by Nov 19, before the Oct 22 to 28 cards reach day 30. lost_guard runs daily from go-live regardless.
4. **Panel items not adopted** (company cap of 2 per 14 days, opt-out line, Jeff Dean ban, sourcing from about 8,400 unowned accounts): not done. Final.
5. **Copy book (T-05).** Version 1 of rules_and_copy.yaml is built from copy I already approved: the Oct 28, 2:47 PM canon (7.1, 7.3), the Oct 29 follow-up as sent (7.2), my Oct 27 Neo4j positioning sentence (7.5), and the live LinkedIn step text (7.4). The engineer merges it when CI passes. No merge, review or sign-off by me. Future copy changes: I say it, the engineer edits the file, CI validates.
6. **Claims (T-06).** Any claim that is not in the copy book is dropped, not held for sign-off. In Jitesh's and Aditya's step 2 and Jitesh's step 3, remove the clause "agent native teams get real efficiency gains building knowledge graphs on it." No message waits on a claim decision.
7. **Jitesh's and Aditya's campaigns (T-09, Q18).** Yes. The system owns them from day one: queue audit, pausing failing sequences, company pacing, reply checks before each step, and the step 3 InMail subject fix. The engineer sends Jitesh and Aditya a one-time notice. Reconnecting their seats stays their job.
8. **Monaco data cleanup and built-in rule settings (T-03, §13).** Already decided (the Himanshu and Nishkarsh account lists were set Oct 30). The engineer or a Monaco admin does it once during setup. It blocks nothing, because config lists already override Monaco.
9. **Sandbox fallback (§6).** Pre-approved. If enqueue does not release Needs Review sequences, the engineer switches to the documented fallback (full canon in every template step, autopilot with daily_rate_target set each morning to that day's enrollments). No OK from me.
10. **Everything else in §17 is final:** Q1 the 50 counts my sends only; Q2 no commit emails; Q3 Tier 2 is Agent Natives; Q4 no unverified emails, reroute to LinkedIn; Q9 no auto replies; Q12 no "96%"; Q15 Mondays; T-07 one message per person ever; T-08 never create accounts; T-10 as Q1; T-11 follow-ups first; T-12 freeze then canary; T-13 assume free seats (200 chars); T-14 blackout days as listed in §11.

---

## 3. Line-by-line edits

| Where in v2 | Current text (makes Thomas a gate) | Replace with |
|---|---|---|
| L5 to L9, "Decisions for Thomas (the code runs on the default until he answers)" | Four open decisions | Section 2 above, titled "Standing answers (final)" |
| §0, L22 | "Thomas approves the copy book once (a merged PR of rules_and_copy.yaml)." | "The copy book is built from copy Thomas already approved. The engineer merges it when CI passes." |
| Step 0, item 3, L118 | "Report-only until T-01 is answered." and "changed only after T-09" | "Acts from the first run: failing sequences in owned campaigns, including Jitesh's and Aditya's, are paused or excluded; passing ones stay." |
| Step 1, item 6, L129 | A template hash mismatch "stops enrolling into that campaign" | "Restore the template step from the copy book (owned campaign), re-hash, continue, and log one digest line. Stop that campaign only if the restore fails, and alert the engineer." |
| Step 1, item 7, L130 | A Linear guide change "is one standing report line until acknowledged" | "Guides are not inputs. A change is logged once in the digest and cleared automatically." |
| 7.2, L298 | "no angle sentence until Thomas approves one" | "no angle sentence" |
| 7.5, L324 | "pending copy book sign-off" | Delete |
| 7.6, L329 to L331 | Step 2 text with the efficiency claim; "listed in section 17 for the copy book sign-off" | Step 2 and step 3 text without that clause; delete the sign-off note |
| 7.7, L339 | "needs T-05 sign-off; a template edit is a Monaco write" | "The engineer replaces the placeholder with 7.5 canon during setup (owned campaign, allowed write)." |
| §6, L250 | "that fallback needs Thomas's one-time OK" | "the fallback is pre-approved (standing answer 9)" |
| §6, L251 | "Thomas's one-time touchpoints: merge the copy book PR (T-05), create the Monaco key (T-02), approve the Monaco data and rule cleanup (T-03), answer the Decisions block." | "Thomas's only touchpoints: create the Monaco API key once (T-02), and reconnect his Gmail or LinkedIn in Monaco when an alert says so." |
| §12, L447 | Morning report ends with "and the open Decisions" | Delete. No report lists open decisions. |
| §12, L449 | Act-today alert to Thomas on "any other reply" | Keep for real human replies. Out-of-office and automated replies (Monaco tags ooo, automated): no alert, no REPLIED_CLOSED; the follow-up moves to the return date, or 5 PT business days if none is given. |
| §13, L454 and L456 | "one-time settings pass, needs T-03 OK"; "Done by Thomas or an admin" | "one-time settings pass by the engineer during setup"; "Done by the engineer or a Monaco admin" |
| §14, L483 | "resuming after an automatic stop (one deliberate action)"; treg top-up with no owner | Track-level stops resume automatically when the condition clears and a fresh queue audit passes. Mailbox, customer or lane stops are resumed by the engineer after the cause is fixed. Never Thomas. treg top-ups: the engineer, from a standing budget; the 7-day runway alert goes to the engineer. |
| §16 step 0, L498 | "and the T-01 decision" | Delete. The audit acts per standing answer 1. |
| §16 step 3, L501 | "Thomas gets one 20-minute review of the written disagreement list." | "The engineer reviews the disagreement list and fixes rules or data. Thomas sees the summary in the morning report." |
| §16 step 6, L504 | "OSS track waits for Decision 3." | Delete. The no-Loops state has its own Nov 19 deadline (standing answer 3). |
| §17, L510 | "Open, on safe defaults" | "Standing answers (final)" |
| Appendix B, T-01 to T-15 | "Open" or "PARTLY answered" | "Answered: standing answer N" |

---

## 4. Check before you send v3

Search v3 for each of these: "approve", "sign-off", "sign off", "OK", "once he agrees", "until he answers", "until acknowledged", "needs T-", "waits for", "pending", "review" (when a person does the reviewing).

Every remaining hit must be one of:
- "Thomas approves nothing", or
- one of the two login chores (Monaco key, reconnecting Gmail or LinkedIn), or
- an engineer task.

At the top of v3, report how many hits you found and confirm that none of them makes anything wait on Thomas.
