// Adapted from pi-mono: packages/coding-agent/src/core/compaction/compaction.ts:376-438 (cut point algorithm)
// Adaptive chunking / staged summarization from openclaw: src/agents/compaction.ts:110-129, 244-305
// Fallback chain from openclaw: src/agents/compaction.ts:176-242
import { generateText, type LanguageModel } from "ai";
import { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { lightThinking } from "../model-traits";
import { resolveAgentModel } from "../resolve-model";
import { rememberInHydra } from "../tools/hydra-memory";
import type { ReconstructedMessage } from "../types";
import {
  COMPACTION_SYSTEM_PROMPT,
  INITIAL_SUMMARIZATION_PROMPT,
  UPDATE_SUMMARIZATION_PROMPT,
  MERGE_SUMMARIES_PROMPT,
  serializeMessages,
  buildToolFailuresSuffix,
} from "./prompts";
import { sanitizeString } from "../context/build-context";

interface CompactionParams {
  instanceId: string;
  conversationId: string;
  anthropicModel: string;
  // Messages BEFORE the cut point (already sliced by the caller, which
  // computes the cut over DB rows so it can also derive cutAt).
  messagesToCompact: ReconstructedMessage[];
  // createdAt of the first KEPT message - stored as lastCompactionAt so the
  // recent window stays loadable after compaction.
  cutAt: Date;
  previousSummary: string | null;
  compactionCount: number;
  // False when the summary may hold a turn that had memory turned off: it stays
  // this chat's own.
  remember: boolean;
}

interface CompactionResult {
  summary: string;
  compactedMessageCount: number;
}

const ADAPTIVE_CHUNK_THRESHOLD = 100_000;
const LARGE_TOOL_RESULT_THRESHOLD = 10_000;
// Thinking counts toward this, so it is far more than a summary needs.
const MAX_OUTPUT_TOKENS = 16_000;

type SummaryModel = { model: LanguageModel } & ReturnType<typeof lightThinking>;

// A model that thinks until it runs out of room returns no text. Saved as the
// summary, that would wipe everything before the cut from the agent's memory.
function nonEmpty(summary: string): string {
  if (!summary.trim()) throw new Error("The model returned an empty summary");
  return summary;
}

async function summarize(
  model: SummaryModel,
  conversationText: string,
  previousSummary: string | null,
): Promise<string> {
  const safeConversation = sanitizeString(conversationText);
  const safePreviousSummary = previousSummary ? sanitizeString(previousSummary) : null;

  let prompt: string;
  if (safePreviousSummary) {
    prompt = `<conversation>\n${safeConversation}\n</conversation>\n\n<previous-summary>\n${safePreviousSummary}\n</previous-summary>\n\n${UPDATE_SUMMARIZATION_PROMPT}`;
  } else {
    prompt = `<conversation>\n${safeConversation}\n</conversation>\n\n${INITIAL_SUMMARIZATION_PROMPT}`;
  }

  const result = await generateText({
    ...model,
    system: COMPACTION_SYSTEM_PROMPT,
    messages: [{ role: "user", content: prompt }],
    maxOutputTokens: MAX_OUTPUT_TOKENS,
  });

  return nonEmpty(result.text);
}

async function stagedSummarize(
  model: SummaryModel,
  messages: ReconstructedMessage[],
  previousSummary: string | null,
): Promise<string> {
  const midpoint = Math.floor(messages.length / 2);
  const firstHalf = messages.slice(0, midpoint);
  const secondHalf = messages.slice(midpoint);

  const firstText = serializeMessages(firstHalf);
  const secondText = serializeMessages(secondHalf);

  const firstSummary = await summarize(model, firstText, previousSummary);

  const secondSummary = await summarize(model, secondText, firstSummary);

  const mergeResult = await generateText({
    ...model,
    system: COMPACTION_SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: `<summary-1>\n${firstSummary}\n</summary-1>\n\n<summary-2>\n${secondSummary}\n</summary-2>\n\n${MERGE_SUMMARIES_PROMPT}`,
      },
    ],
    maxOutputTokens: MAX_OUTPUT_TOKENS,
  });

  return nonEmpty(mergeResult.text);
}

function stripLargeToolResults(
  messages: ReconstructedMessage[],
): ReconstructedMessage[] {
  return messages.map((msg) => {
    if (msg.role !== "tool") return msg;
    return {
      ...msg,
      content: msg.content.map((part) => {
        const outputStr = JSON.stringify(part.output);
        if (outputStr.length > LARGE_TOOL_RESULT_THRESHOLD) {
          return { ...part, output: { type: "text" as const, value: "[Large tool result omitted]" } };
        }
        return part;
      }),
    };
  });
}

export async function runCompaction(
  params: CompactionParams,
): Promise<CompactionResult | null> {
  const { instanceId, conversationId, anthropicModel, messagesToCompact, cutAt, previousSummary, compactionCount, remember } = params;

  if (messagesToCompact.length === 0) return null;

  const model = {
    model: await resolveAgentModel(instanceId, anthropicModel),
    ...lightThinking(anthropicModel),
  };
  let summary: string;

  try {
    const conversationText = serializeMessages(messagesToCompact);

    if (conversationText.length > ADAPTIVE_CHUNK_THRESHOLD) {
      summary = await stagedSummarize(model, messagesToCompact, previousSummary);
    } else {
      summary = await summarize(model, conversationText, previousSummary);
    }
  } catch {
    try {
      const stripped = stripLargeToolResults(messagesToCompact);
      const strippedText = serializeMessages(stripped);
      summary = await summarize(model, strippedText, previousSummary);
    } catch (err) {
      // Keep the messages and the last good summary; the next turn retries.
      console.error(
        `[compaction] no summary for conversation ${conversationId}:`,
        err instanceof Error ? err.message : err,
      );
      return null;
    }
  }

  const failuresSuffix = buildToolFailuresSuffix(messagesToCompact);
  if (failuresSuffix) {
    summary += failuresSuffix;
  }

  const estimatedTokens = Math.ceil(summary.length / 4);

  try {
    await db.conversation.update({
      where: { id: conversationId, compactionCount },
      data: {
        lastCompactionSummary: summary,
        compactionCount: { increment: 1 },
        lastCompactionAt: cutAt,
        tokensAtCompaction: estimatedTokens,
      },
    });
  } catch (err) {
    // P2025 = the optimistic lock lost: a concurrent compaction already advanced
    // compactionCount. Benign - this run's summary is discarded and the next
    // turn recomputes from the winner's boundary. Anything else is a real
    // persistence failure that was previously invisible.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2025"
    ) {
      console.warn(
        `[compaction] optimistic lock lost for conversation ${conversationId} - a concurrent compaction won; skipping`,
      );
    } else {
      console.error(
        `[compaction] failed to persist summary for conversation ${conversationId}:`,
        err instanceof Error ? err.message : err,
      );
    }
    return null;
  }

  // The compacted turns leave the context window here. Mirror the summary
  // into the instance's HydraDB memories (infer: true lets HydraDB extract the
  // durable facts) so what was summarized away stays recallable in later
  // conversations instead of surviving only as this one's rolling summary. The
  // built-in store needs no copy: a search finds the messages themselves.
  if (remember) {
    await rememberInHydra(
      instanceId,
      [`Summary of an earlier conversation:\n${summary}`],
      { infer: true },
    );
  }

  return {
    summary,
    compactedMessageCount: messagesToCompact.length,
  };
}
