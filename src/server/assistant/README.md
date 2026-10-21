# Assistant: read-only brief pilot

This is the first integrated Assistant slice on published baseline `68a53b01330794ad6cd6fa1bc3ce8a2c8f1d5c79`. It adds `/dashboard/assistant` and the protected `assistant.getBrief` query, not the full Assistant-mode plan. It makes no model calls, persists no source content, creates no drafts or sends, and changes no chat capabilities, workers, scheduling, memory or Radar execution.

## Activation and access

The pilot is off by default. Set `ASSISTANT_BRIEF_ENABLED=true` to expose it to verified signed-in accounts. Optionally set `ASSISTANT_BRIEF_ALLOWED_EMAILS` to a comma-separated list of exact verified addresses for a staged rollout. Both the page and query enforce this gate. The query accepts no caller-selected account, owner, toolkit, tool slug, query or calendar id.

The user presses **Generate brief** to authorize a read of their connected sources. There is no source prefetch, automatic retry, mount/focus/reconnect refresh or scheduled job. Results leave the query cache when the view unmounts; the existing API responds with `Cache-Control: no-store`. Source text is rendered as escaped text, never HTML, markdown instructions, automatic images or link previews.

## Read boundaries

- Gmail: the connected mailbox profile, at most 10 message ids from the inbox/last-seven-days query, then headers/labels in `metadata` format. No bodies or attachments are requested or returned. The sample is not guaranteed to be the latest ten messages. Identity comes from the connected mailbox profile, never the app login email. Alias-only recipients are not included in this pilot.
- Calendar: at most 25 events from the connected primary calendar in the caller's saved local calendar day, expanding recurring events. Calendar day boundaries account for daylight saving; invalid saved timezones fall back to UTC, shown in the view. Cancelled, self-declined, duplicate and non-overlapping events are excluded.
- Every tool execution binds both the existing per-user Composio id and the connected account id resolved from that user's session. Only four fixed read slugs are available to this code. The existing Composio provider handles credentials; none enter a model or this result.
- Each provider operation has a 15-second wait budget inside a 60-second aggregate provider budget. Timed-out read requests may still finish at the provider, but their late data does not modify returned results. There are no automatic retries in this module.
- Source failures are independent and content-free: an unavailable source is not called empty. Pagination and unsupported individual metadata are shown as partial results. No continuation pages are fetched.

The Composio adapter follows the documented `GMAIL_GET_PROFILE`, `GMAIL_FETCH_EMAILS`, `GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID` and `GOOGLECALENDAR_EVENTS_LIST` contracts at `https://docs.composio.dev/toolkits/gmail` and `https://docs.composio.dev/toolkits/googlecalendar`. Like existing Radar execution, it uses the provider's latest tool definitions; schemas fail closed on incompatible responses. Tests use synthetic provider responses, not a live connected mailbox. Live OAuth/provider-shape verification is required before enabling this pilot in production.

## Candidate selection

`brief/selectBriefMail` selects bounded, direct-message review candidates from normalized Gmail metadata. The adapter conservatively parses header addresses and omits unsupported metadata; it never guesses an address. Provider headers and labels are heuristics, not trusted security assertions. Missing metadata cannot prove a message is human-authored.

It excludes sent/draft/spam/trash and promotional/social labels, self-mail, standards-marked automation, mailing lists and CC-only messages. It reports skipped ids/reasons without modifying Gmail. Returned text remains tainted. A candidate is not a claim that a reply is required, permission to draft, or authorization to send. Skipped mail remains available in Gmail; this filter is not a complete inbox summary.

Tests use synthetic data only. Run `pnpm exec vitest run src/server/assistant src/server/api/routers/assistant 'src/app/(authenticated)/dashboard/assistant'`.

## Reuse assessment

Inspected Clira at `e0a23372c2a1d1b9eaf562b92030dc88526dd379` and LangChain EAIA at `758db7174223da7864feea7c9f8d1aba12923037`. Both inspected repositories carry MIT licences. No upstream code or prompt text is copied into this preparation; any later substantial copying must retain the applicable copyright and licence notice.

- Clira `src/lib/email/emailFilterService.ts`: adapt the deterministic prefilter approach, not the database-coupled service, email-content logging or substring self-address matching.
- Clira `src/lib/ai/agents/replyRouterAgent.ts`: reference its structured proposal stage, but not its non-strict fallback to `shouldReply=true` after classification errors or its Gmail labeling dependencies.
- Clira `src/lib/ai/agents/styleAgent.ts`: planner/style separation is useful, but the inspected generation path relies on prompt instructions to preserve facts. It is not a deterministic factual-equivalence guarantee.
- EAIA `eaia/main/triage.py` and `rewrite.py`: adapt review categories and workflow evaluation scenarios; do not import the Python runtime, default OpenAI model or reflection store.

## Integration handoff

1. Verify the production deployment mapping and live Composio responses before enabling the pilot; publishing a branch does not enable or deploy it.
2. Before adding model-generated meeting prep, obtain provider consent and reuse the existing selected-model resolver. Keep source data tainted and out of system instructions.
3. Before memory integration, reuse HydraDB and verify provenance-aware correction/forget behavior rather than adding another store.
4. The current Radar ledger is Radar-specific, not a tenant-safe general email executor. Do not enable sends or unattended outbound loops until shared policy, approvals and unknown-outcome handling are independently verified across every tool route.
5. Full Assistant-mode readiness, settings/consent, cross-chat policy, scheduling, drafts, memory, channel routing, vaults, payments and financial transactions are not delivered by this pilot.
