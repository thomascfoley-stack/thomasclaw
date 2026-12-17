import { prepareAgentRun } from "~/server/api/routers/trustclaw/agent/setup";
import type { MessageSource } from "~/server/api/routers/trustclaw/agent/setup";
import { parseAgentError } from "~/server/api/routers/trustclaw/agent/error-parser";
import { db } from "~/server/clients/db";

export interface RunAgentInput {
  instanceId: string;
  userMessage: string;
  source: MessageSource;
  conversationId?: string;
  dedicatedConversationTitle?: string;
  attachments?: Array<{ name: string; mediaType: string; data: string }>;
  userMessageType?: "hidden";
  // Another agent is asking this one (ask_agent): answer only, no writes.
  // `hidden` keeps the exchange out of the answering agent's thread.
  consult?: { from: string; fromId?: string; hidden?: boolean };
  // What recall looks for when the message has more in it than the question.
  recallQuery?: string;
  // The request it comes from had memory turned off; so has this run.
  memoryOff?: boolean;
  // Told when a space is read for this run.
  onSpaceRead?: () => void;
  // Lets a caller (e.g. a hung-up voice session) cancel an in-flight run.
  abortSignal?: AbortSignal;
  // Saved as the reply when abortSignal ends the run before it answered.
  abortNotice?: string;
}

export interface RunAgentResult {
  conversationId: string;
  text: string;
}

/**
 * Portable, non-streaming agent run callable from any runtime - the existing
 * Vercel background path today, and (Phase 2) the standalone worker process.
 *
 * Wraps prepareAgentRun + agent.generate(). All persistence (assistant row,
 * memory flush, compaction, cleanup) already runs inside the agent's onFinish,
 * so callers receive only the final text; errors propagate to the caller.
 *
 * This is the single seam the worker tier reuses (see docs/audio-mode-plan.md
 * §4). It deliberately mirrors the telegram/cron consumers, which already drive
 * runs to completion via agent.generate() - NOT the web streaming path, which
 * stays untouched.
 */
export async function runAgent(input: RunAgentInput): Promise<RunAgentResult> {
  const { abortSignal, abortNotice, ...prepareParams } = input;

  const prepared = await prepareAgentRun(prepareParams);
  const { agent, messages, conversationId, closeMcp, assistantMessageId } =
    prepared.result;

  try {
    const result = await agent.generate({
      prompt: messages,
      ...(abortSignal ? { abortSignal } : {}),
    });
    return { conversationId, text: result.text };
  } catch (error) {
    // onFinish never ran: say why in the reply row instead of leaving it
    // empty (empty rows are hidden, so the run looked like it never happened).
    const text =
      abortSignal?.aborted && abortNotice
        ? abortNotice
        : parseAgentError(error);
    await db.message
      .updateMany({
        where: { id: assistantMessageId, content: { equals: [] } },
        data: { content: [{ type: "text", text }] },
      })
      .catch(() => undefined);
    throw error;
  } finally {
    // onFinish closes MCP on a normal finish; an abort or a zero-step
    // provider error never reaches it (closeMcp is idempotent).
    await closeMcp().catch(() => undefined);
  }
}
