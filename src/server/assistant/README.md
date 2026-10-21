# Assistant preparation

This directory is staged preparation, not an enabled Assistant feature. It has no runtime, router, database, scheduler or outbound execution wiring. The committed baseline is `643da9af23f916f9d7db132247bfcc6604385f87`; the active Signal and long-run work must be integrated before wiring it into the application.

## Ready component

`brief/selectBriefMail` selects bounded, direct-message review candidates from normalized Gmail metadata. The future Composio adapter must provide validated bare addresses (including the user's verified aliases) and messages in the desired order. Provider headers and labels are heuristics, not trusted security assertions. Missing metadata cannot prove a message is human-authored.

It excludes sent/draft/spam/trash and promotional/social labels, self-mail, standards-marked automation, mailing lists and CC-only messages. It reports skipped ids/reasons without modifying Gmail. Returned text remains tainted. A candidate is not a claim that a reply is required, permission to draft, or authorization to send. Skipped mail remains available in Gmail; this filter is not a complete inbox summary.

Tests use synthetic email only. Run `pnpm exec vitest run src/server/assistant/brief/mail-candidates.test.ts`.

## Reuse assessment

Inspected Clira at `e0a23372c2a1d1b9eaf562b92030dc88526dd379` and LangChain EAIA at `758db7174223da7864feea7c9f8d1aba12923037`. Both inspected repositories carry MIT licences. No upstream code or prompt text is copied into this preparation; any later substantial copying must retain the applicable copyright and licence notice.

- Clira `src/lib/email/emailFilterService.ts`: adapt the deterministic prefilter approach, not the database-coupled service, email-content logging or substring self-address matching.
- Clira `src/lib/ai/agents/replyRouterAgent.ts`: reference its structured proposal stage, but not its non-strict fallback to `shouldReply=true` after classification errors or its Gmail labeling dependencies.
- Clira `src/lib/ai/agents/styleAgent.ts`: planner/style separation is useful, but the inspected generation path relies on prompt instructions to preserve facts. It is not a deterministic factual-equivalence guarantee.
- EAIA `eaia/main/triage.py` and `rewrite.py`: adapt review categories and workflow evaluation scenarios; do not import the Python runtime, default OpenAI model or reflection store.

## Integration handoff

1. Confirm the current source/deployment mapping and Claude's final commit.
2. Reuse the existing selected-model resolver, HydraDB client and integration connection ownership checks.
3. Add a read-only on-demand brief consumer with source links and explicit unavailable sections. Keep raw mail in untrusted model context, not system instructions.
4. Reuse and independently review the completed Signal action/continuation interfaces. The current Radar ledger is Radar-specific and is not automatically a tenant-safe general email executor.
5. Do not enable sends or unattended outbound loops until the shared policy, approvals, ownership and unknown-outcome handling are verified. No vault, payment or financial transaction implementation is included here.
