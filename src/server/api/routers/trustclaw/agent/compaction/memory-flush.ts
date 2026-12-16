import { generateText, stepCountIs } from "ai";
import { db } from "~/server/clients/db";
import { createMemorySaveTool } from "../tools/memory-save";
import { lightThinking } from "../model-traits";
import { resolveAgentModel } from "../resolve-model";
import { serializeMessages } from "./prompts";
import type { ReconstructedMessage } from "../types";

const FLUSH_SYSTEM_PROMPT =
  "Pre-compaction memory flush turn. " +
  "The session is near auto-compaction; capture durable memories now. " +
  "Save any important context, user preferences, decisions, or ongoing task state that should persist beyond this conversation window. " +
  "This is your only answer: call memory_save once for each memory, all of them together. " +
  "Leave out what is saved already: the notes listed as saved, and what the conversation shows was saved with memory_save. " +
  "Leave out whatever the person asked not to save or remember, however they put it. " +
  "If nothing needs saving, respond with <silent/>.";

const FLUSH_USER_PROMPT =
  "Pre-compaction memory flush. " +
  "Store durable memories now using memory_save. " +
  "Focus on: user preferences, key decisions, task progress, important context. " +
  "If nothing to store, reply with <silent/>.";

const MAX_MS = 120_000;
// With less time than this, sending the whole conversation is wasted money.
const MIN_MS = 20_000;

interface MemoryFlushParams {
  instanceId: string;
  conversationId: string;
  anthropicModel: string;
  // What was said since the chat was last summed up.
  messages: ReconstructedMessage[];
  // Memories the run had in front of it.
  saved: string[];
  compactionCount: number;
  // When the server stops.
  until: number;
}

// One request to the model, once before each compaction. Never throws: when it
// doesn't work out, the next reply tries again.
export async function runMemoryFlush(params: MemoryFlushParams): Promise<void> {
  const { conversationId, compactionCount } = params;
  if (params.until - Date.now() < MIN_MS) return;
  // Atomically claim this flush cycle BEFORE invoking the LLM. Two
  // concurrent post-response tasks for the same conversation can both
  // observe the same stale `memoryFlushCount`, but only one can win this
  // UPDATE. The loser sees count === 0 and exits without spending tokens
  // or duplicating memory_save inserts.
  let claimed = false;
  try {
    const claim = await db.conversation.updateMany({
      where: {
        id: conversationId,
        memoryFlushCount: { lte: compactionCount },
      },
      data: { memoryFlushCount: compactionCount + 1 },
    });
    claimed = claim.count > 0;
    if (claimed) await flush(params);
  } catch (error) {
    console.error(
      `[memory] flush of conversation ${conversationId} failed:`,
      error instanceof Error ? error.message : error,
    );
    if (!claimed) return;
    await db.conversation
      .updateMany({
        where: { id: conversationId, memoryFlushCount: compactionCount + 1 },
        data: { memoryFlushCount: compactionCount },
      })
      .catch(() => undefined);
  }
}

async function flush(params: MemoryFlushParams): Promise<void> {
  const { instanceId, conversationId, anthropicModel, messages } = params;
  const { saved, until } = params;
  const model = await resolveAgentModel(instanceId, anthropicModel);

  // The flush writes to this chat's own bucket, or the instance default
  // when the chat doesn't set one.
  const [instanceForBucket, chatForBucket] = await Promise.all([
    db.composioClawInstance.findUnique({
      where: { id: instanceId },
      select: { activeMemoryBucket: true },
    }),
    db.conversation.findUnique({
      where: { id: conversationId },
      select: { memoryBucket: true },
    }),
  ]);
  const activeBucket =
    chatForBucket?.memoryBucket ?? instanceForBucket?.activeMemoryBucket;

  const notes = saved.map((text) => `- ${JSON.stringify(text)}`).join("\n");
  const prompt = [
    `Here is the recent conversation context:\n\n${serializeMessages(messages)}`,
    ...(notes ? [`Notes that are saved already:\n\n${notes}`] : []),
    FLUSH_USER_PROMPT,
  ].join("\n\n");

  const result = await generateText({
    model,
    system: FLUSH_SYSTEM_PROMPT,
    messages: [{ role: "user" as const, content: prompt }],
    tools: {
      memory_save: createMemorySaveTool(
        instanceId,
        activeBucket,
        conversationId,
      ),
    },
    // The conversation is long and on the person's key: it is sent once.
    stopWhen: stepCountIs(1),
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(
      Math.max(0, Math.min(MAX_MS, until - Date.now())),
    ),
    // Thinking counts toward this.
    maxOutputTokens: 16_000,
    ...lightThinking(anthropicModel),
  });

  // Persist the flush turn for transcript history. The memories are saved by
  // now, so failing here is no reason to do it all again.
  const turn = [
    { role: "user" as const, text: FLUSH_USER_PROMPT },
    { role: "assistant" as const, text: result.text || "<silent/>" },
  ];
  await db
    .$transaction(
      turn.map(({ role, text }) =>
        db.message.create({
          data: {
            instanceId,
            conversationId,
            role,
            content: [{ type: "text", text }],
            source: "web",
            messageType: "memory_flush",
          },
        }),
      ),
    )
    .catch((error: Error) =>
      console.error(`[memory] flush not written down: ${error.message}`),
    );
}
