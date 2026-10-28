// Measures the brief's inbox sorting (src/server/assistant/brief/triage.ts)
// against the labelled set in emails.jsonl and writes results-<model>.md
// beside this file. See README.md.
//
//   pnpm exec tsx evals/triage/run.ts --rules-only
//   TRIAGE_EVAL_MODEL=anthropic/claude-sonnet-5-5 pnpm exec tsx evals/triage/run.ts
//
// TRIAGE_EVAL_PROVIDER picks how the model is reached: "gateway" (default,
// the Vercel AI Gateway with AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN),
// "anthropic" (ANTHROPIC_API_KEY) or "openai" (OPENAI_API_KEY, with
// OPENAI_BASE_URL for any OpenAI-compatible endpoint such as Moonshot,
// DeepSeek or OpenRouter).
import { readFile, writeFile } from "node:fs/promises";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { generateText, type LanguageModel } from "ai";
import { z } from "zod";
import {
  ruleVerdict,
  triage,
  type TriageMessage,
  type TriagePerson,
  type TriageResult,
} from "../../src/server/assistant/brief/triage";

const labelled = z.object({
  id: z.string(),
  label: z.enum(["needs_you", "can_wait"]),
  why: z.string(),
  from: z.string(),
  to: z.array(z.string()),
  cc: z.array(z.string()),
  subject: z.string(),
  date: z.string(),
  headers: z.record(z.string(), z.string()),
  gmail_labels: z.array(z.string()),
  body: z.string(),
});
type Labelled = z.infer<typeof labelled>;

const PERSON: TriagePerson = {
  name: "Maya Okafor",
  addresses: ["maya@marlowceramics.com"],
  about:
    "Runs Marlow Ceramics, a small studio that makes mugs and tableware for shops such as Hearth & Co.",
};
// The morning the set was written for.
const NOW = new Date("2026-10-22T07:30:00-07:00");

const rulesOnly = process.argv.includes("--rules-only");
const modelId = process.env.TRIAGE_EVAL_MODEL?.trim() ?? "";
const provider = process.env.TRIAGE_EVAL_PROVIDER?.trim() ?? "gateway";
if (!rulesOnly && !modelId) {
  throw new Error("Set TRIAGE_EVAL_MODEL, or pass --rules-only.");
}

function languageModel(): LanguageModel {
  if (provider === "anthropic") return createAnthropic()(modelId);
  if (provider === "openai")
    return createOpenAI({ baseURL: process.env.OPENAI_BASE_URL }).chat(modelId);
  return modelId;
}

const set: Labelled[] = (
  await readFile(new URL("emails.jsonl", import.meta.url), "utf8")
)
  .split("\n")
  .filter(Boolean)
  .map((line) => labelled.parse(JSON.parse(line)));

const toMessage = (item: Labelled): TriageMessage => ({
  id: item.id,
  from: item.from,
  to: item.to,
  cc: item.cc,
  subject: item.subject,
  date: item.date,
  headers: Object.entries(item.headers).map(([name, value]) => ({
    name,
    value,
  })),
  labels: item.gmail_labels,
  body: item.body,
});

const model = rulesOnly ? null : languageModel();
const complete = async (prompt: string, signal: AbortSignal) => {
  if (!model) throw new Error("no model");
  return (
    await generateText({
      model,
      prompt,
      maxOutputTokens: 1000,
      maxRetries: 1,
      abortSignal: signal,
    })
  ).text;
};

interface Row {
  item: Labelled;
  result: TriageResult | null;
  error?: string;
}
const rows: Row[] = [];
const queue = [...set];
async function worker() {
  for (let item = queue.shift(); item; item = queue.shift()) {
    const message = toMessage(item);
    if (rulesOnly) {
      rows.push({ item, result: ruleVerdict(message) });
      continue;
    }
    try {
      rows.push({
        item,
        result: await triage(message, PERSON, {
          complete,
          model: modelId,
          now: NOW,
          signal: AbortSignal.timeout(60_000),
        }),
      });
    } catch (error) {
      rows.push({
        item,
        result: null,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
rows.sort((a, b) => a.item.id.localeCompare(b.item.id));

const decided = rows.filter((row) => row.result);
const count = (label: string, verdict: string) =>
  decided.filter(
    (row) => row.item.label === label && row.result?.verdict === verdict,
  ).length;
const truePositive = count("needs_you", "needs_you");
const falsePositive = count("can_wait", "needs_you");
const falseNegative = count("needs_you", "can_wait");
const trueNegative = count("can_wait", "can_wait");
const byRule = decided.filter((row) =>
  row.result?.decidedBy.startsWith("rule:"),
);
const ruleErrors = byRule.filter((row) => row.item.label !== "can_wait");
const failed = rows.filter((row) => !row.result);
const pct = (n: number, d: number) =>
  d ? `${((100 * n) / d).toFixed(1)}%` : "n/a";
const wrong = decided.filter((row) => row.result?.verdict !== row.item.label);
const name = rulesOnly ? "none" : modelId;

const lines = [
  `# Triage eval${rulesOnly ? " (rules only)" : ""}`,
  "",
  `Run ${new Date().toISOString()} against ${set.length} labelled messages (${set.filter((i) => i.label === "needs_you").length} needs_you, ${set.filter((i) => i.label === "can_wait").length} can_wait). Model: ${name}${rulesOnly ? "" : ` via ${provider}`}.`,
  "",
  "| Measure | Value |",
  "| --- | --- |",
  `| Precision for needs_you | ${pct(truePositive, truePositive + falsePositive)} (${truePositive} of ${truePositive + falsePositive} flagged were right) |`,
  `| Recall for needs_you | ${pct(truePositive, truePositive + falseNegative)} (${truePositive} of ${truePositive + falseNegative} that needed her were flagged) |`,
  `| Accuracy | ${pct(truePositive + trueNegative, decided.length)} of ${decided.length} decided |`,
  `| Decided by rules, no model call | ${byRule.length} of ${set.length}, ${ruleErrors.length} wrong |`,
  `| Not decided (model error${rulesOnly ? " or left for the model" : ""}) | ${failed.length} |`,
  "",
  wrong.length ? "## Disagreements" : "## Disagreements\n\nNone.",
  ...wrong.map(
    (row) =>
      `- **${row.item.id}** "${row.item.subject}": labelled ${row.item.label}, got ${row.result?.verdict} by ${row.result?.decidedBy}. Its reason: "${row.result?.reason}". Label's reason: "${row.item.why}"`,
  ),
  ...(failed.length && !rulesOnly
    ? [
        "",
        "## Errors",
        ...failed.map((row) => `- **${row.item.id}**: ${row.error}`),
      ]
    : []),
  "",
  "## Every verdict",
  "",
  "| id | label | verdict | decided by | reason |",
  "| --- | --- | --- | --- | --- |",
  ...rows.map(
    (row) =>
      `| ${row.item.id} | ${row.item.label} | ${row.result?.verdict ?? "-"} | ${row.result?.decidedBy ?? "-"} | ${(row.result?.reason ?? row.error ?? "").replaceAll("|", "/")} |`,
  ),
  "",
];
const file = rulesOnly
  ? "results-rules-only.md"
  : `results-${modelId.replaceAll(/[^a-zA-Z0-9.-]+/g, "_")}.md`;
await writeFile(new URL(file, import.meta.url), lines.join("\n"));
process.stdout.write(`${lines.slice(0, 13).join("\n")}\n\nWrote ${file}\n`);
