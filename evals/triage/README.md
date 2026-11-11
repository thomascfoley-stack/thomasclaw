# Triage eval

Measures how well the brief's triage sorts incoming mail into **needs you** and **can wait**. It runs the triage code in `src/server/brief/triage.ts` (the app's `daily_brief` tool uses its rules; the model step is run only here) against a labelled set. The set and the method come from [CopilotKit/OpenDuet](https://github.com/CopilotKit/OpenDuet/tree/main/evals/triage) (MIT; see `THIRD_PARTY_NOTICES.md`).

## The set

`emails.jsonl` holds 62 invented messages to Maya Okafor, who runs a small ceramics studio, on the morning of Thursday 22 October 2026: 27 need her and 35 can wait, each with the label a careful assistant should give it and the reason a person would accept. `build-set.py` writes the file, so edit that and re-run it (`python3 evals/triage/build-set.py`). No real mail is used.

It includes the cases that go wrong in practice: marketing that sounds urgent; `noreply` mail that does need her (a failed payment, a paused store, a security alert); phishing; a message that tries to instruct the assistant; a thread where she is only copied but asked by name; a request that says there is no rush; a security report to her team's security@ Google Group, with list headers, in Gmail's Forums tab; and a vendor's "rotate your access tokens" notice sent through a mailing service, in Updates.

## Running it

```sh
pnpm exec tsx evals/triage/run.ts --rules-only
TRIAGE_EVAL_MODEL=anthropic/claude-sonnet-5-5 pnpm exec tsx evals/triage/run.ts
TRIAGE_EVAL_PROVIDER=anthropic TRIAGE_EVAL_MODEL=claude-sonnet-5-5 ANTHROPIC_API_KEY=... pnpm exec tsx evals/triage/run.ts
TRIAGE_EVAL_PROVIDER=openai OPENAI_BASE_URL=https://api.moonshot.ai/v1 OPENAI_API_KEY=... TRIAGE_EVAL_MODEL=kimi-k3 pnpm exec tsx evals/triage/run.ts
```

`TRIAGE_EVAL_PROVIDER` is `gateway` (default: the Vercel AI Gateway with `AI_GATEWAY_API_KEY` or `VERCEL_OIDC_TOKEN`), `anthropic` or `openai` (any OpenAI-compatible endpoint through `OPENAI_BASE_URL`). Results go to `results-<model>.md` (or `results-rules-only.md`), with every verdict and its reason. The rules part also runs in `pnpm test` (`src/server/brief/triage.test.ts`): the rules settle 12 of the 62 and must never settle one that needs her.

## What the numbers mean, and what they don't

Precision for needs you is how many of the flagged messages really needed her; a low number means a brief people learn to ignore. Recall is how many of the messages that needed her were flagged; a low number means something important slipped past. Recall matters more.

The set is small and invented, and the same person wrote the labels and the prompt. The brief sorts on the Gmail snippet, not the whole body the set gives the model, so treat a result as a regression check for changes to the rules, the prompt or the model, not as proof of accuracy on a real inbox.
