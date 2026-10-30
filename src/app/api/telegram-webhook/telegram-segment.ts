import { env } from "~/env";
import { selfUrl } from "~/server/clients/self-url";
import { publishSelfPost } from "~/server/clients/qstash";
import {
  sendTelegramMessage,
  sendTelegramMessageChunked,
  sendChatAction,
} from "~/server/clients/telegram";
import { prepareAgentRun } from "~/server/api/routers/trustclaw/agent/setup";
import { parseAgentError } from "~/server/api/routers/trustclaw/agent/error-parser";
import { stripToolResultEchoes } from "~/server/api/routers/trustclaw/agent/strip-tool-echoes";
import { toPlainRecordSafe } from "~/server/api/routers/trustclaw/agent/context/build-context";
import {
  generateSegment,
  type GeneratedSegment,
} from "~/server/api/routers/trustclaw/agent/generate-segment";
import {
  CONTINUE_PROMPT,
  SEGMENT_NOTICES,
  segmentStopConditions,
} from "~/server/api/routers/trustclaw/agent/run-segments";
import { parseManageConnectionsResult } from "~/app/(authenticated)/dashboard/_components/tool-results/connections/schema";
import {
  getTelegramActive,
  isTelegramContinuationClaimed,
} from "~/server/clients/redis";

// Long Telegram runs are segmented like the web chat's (run-segments.ts):
// the webhook's after() work dies with the function at 300s. Each segment
// stops at the segment budget, persists to the Telegram conversation and
// hands the run to /api/telegram-webhook/continue, which resumes it from the
// persisted transcript. Progress messages go out as each step finishes; the
// closing reply (or pause notice) only when the chain ends.

// The next segment answers as soon as it has claimed its slot. Bounded so a
// hung request can't eat the time this invocation needs to wind down.
const CONTINUE_REQUEST_TIMEOUT_MS = 20_000;

const DEDICATED_CONVERSATION_TITLE = "Telegram";

function describeToolCall(tc: {
  toolName: string;
  input: Record<string, unknown>;
  result?: { output: unknown };
}): string | null {
  const name = tc.toolName;

  if (name.endsWith("WAIT_FOR_CONNECTIONS")) return null;
  if (name.endsWith("SEARCH_TOOLS")) return "Searching for tools...";
  if (name.endsWith("REMOTE_BASH_TOOL")) return "Running a command...";
  if (name === "schedule") return "Managing schedule...";

  if (name.endsWith("MANAGE_CONNECTIONS")) {
    if (tc.result) {
      const parsed = parseManageConnectionsResult(tc.result.output, tc.input);
      if (parsed) {
        const urls = Object.entries(parsed.results)
          .filter(([, entry]) => entry.redirect_url?.startsWith("https://"))
          .map(
            ([toolkit, entry]) =>
              `Connect your ${toolkit}: ${entry.redirect_url}`,
          );
        if (urls.length > 0) return urls.join("\n");
      }
    }
    return "Setting up connections...";
  }

  if (
    name.endsWith("MULTI_EXECUTE_TOOL") ||
    name.endsWith("REMOTE_WORKBENCH")
  ) {
    const thought =
      typeof tc.input.thought === "string" ? tc.input.thought : null;
    return thought ?? "Working on it...";
  }

  return "Working on it...";
}

export type TelegramSegmentAction =
  // A newer message superseded the run - mark the truncation.
  | { kind: "superseded" }
  | { kind: "error"; message: string }
  // The chain is done; reply is what's still unsent (null: already sent).
  | { kind: "finish"; reply: string | null }
  | { kind: "continue" }
  // Ended unfinished - tell the user how to pick it back up.
  | { kind: "pause"; notice: string };

// What a segment's outcome means for the chat. sentText: some segment of the
// chain already sent the user text.
export function decideTelegramSegmentAction(
  outcome: Pick<GeneratedSegment, "end" | "errorMessage" | "stopped" | "text">,
  sentText: boolean,
): TelegramSegmentAction {
  if (outcome.stopped) return { kind: "superseded" };
  if (outcome.errorMessage !== null) {
    return { kind: "error", message: outcome.errorMessage };
  }
  const { end } = outcome;
  if (end.kind === "continue") return { kind: "continue" };
  if (end.kind === "done") {
    if (sentText) return { kind: "finish", reply: null };
    const finalText = stripToolResultEchoes(outcome.text).trim();
    return { kind: "finish", reply: finalText || "I processed your request." };
  }
  return { kind: "pause", notice: SEGMENT_NOTICES[end.kind] };
}

interface TelegramSegmentParams {
  instanceId: string;
  chatId: string;
  updateId: number;
  // The user's message - the task every segment of the chain works on.
  text: string;
  segment: number;
  // The Telegram conversation, once a segment has resolved it.
  conversationId: string | null;
  sentText: boolean;
  // The user routed Telegram to the Assistant: the run shares its
  // (restricted) thread instead of the "Telegram" one.
  assistantThread: boolean;
  invocationStartedAt: number;
}

export async function runTelegramSegment(
  p: TelegramSegmentParams,
): Promise<void> {
  await sendChatAction(p.chatId, "typing");

  let sentText = p.sentText;
  const abortController = new AbortController();
  let closeMcp: () => Promise<void> = () => Promise.resolve();
  let outcome: GeneratedSegment;
  let conversationId: string;

  try {
    // prepareAgentRun lives INSIDE the guarded path: its failures (including
    // PRECONDITION_FAILED when no Anthropic key is set) must reach the user
    // as a Telegram message, not die silently in the background.
    // Telegram chats live in their own dedicated session so phone messages
    // never teleport into whatever web chat the user has open. A user who
    // routed Telegram to the Assistant shares its (restricted) thread instead.
    const prepareResult = await prepareAgentRun({
      instanceId: p.instanceId,
      source: "telegram",
      ...(p.assistantThread
        ? { dedicatedConversationKind: "assistant" as const }
        : { dedicatedConversationTitle: DEDICATED_CONVERSATION_TITLE }),
      stopWhen: segmentStopConditions(p.invocationStartedAt),
      ...(p.segment === 1
        ? { userMessage: p.text }
        : {
            userMessage: CONTINUE_PROMPT,
            userMessageType: "hidden" as const,
            // Recall and skill selection should match the task, not the
            // hidden continuation prompt.
            recallQuery: p.text,
            ...(p.conversationId ? { conversationId: p.conversationId } : {}),
          }),
    });

    const { agent, messages, assistantMessageId, canResume } =
      prepareResult.result;
    conversationId = prepareResult.result.conversationId;
    closeMcp = prepareResult.result.closeMcp;

    outcome = await generateSegment({
      agent,
      messages,
      assistantMessageId,
      canResume,
      segment: p.segment,
      invocationStartedAt: p.invocationStartedAt,
      abortController,
      logPrefix: "[telegram] agent run",
      onStepFinish: async (step) => {
        // Check if a newer message has superseded this one
        const activeUpdateId = await getTelegramActive(p.instanceId);
        if (activeUpdateId !== null && activeUpdateId !== p.updateId) {
          abortController.abort();
          return;
        }

        // Send tool call descriptions (with results for connection URLs).
        // Match results by toolCallId - toolResults excludes tool-error parts,
        // so index pairing mislabels calls after an errored one.
        for (const tc of step.toolCalls) {
          const tr = step.toolResults.find(
            (r) => r.toolCallId === tc.toolCallId,
          );
          const tcInput = toPlainRecordSafe(tc.input);
          const desc = describeToolCall({
            toolName: tc.toolName,
            input: tcInput,
            ...(tr ? { result: { output: tr.output } } : {}),
          });
          if (desc) {
            await sendTelegramMessage(p.chatId, desc);
          }
        }

        // Send any text generated in this step
        const stepText = stripToolResultEchoes(step.text).trim();
        if (stepText) {
          sentText = true;
          await sendTelegramMessage(p.chatId, stepText.slice(0, 4096));
          await sendChatAction(p.chatId, "typing");
        }
      },
    });
  } catch (error) {
    // Tell the user the run failed - parseAgentError passes our own
    // precondition messages through verbatim ("Add your Anthropic API key in
    // Settings to start chatting.") and maps provider errors to plain
    // sentences. Without this the failure only ever reached the server logs.
    console.error(
      "[telegram] agent run failed",
      error instanceof Error ? error.message : error,
    );
    await sendTelegramMessage(p.chatId, parseAgentError(error));
    return;
  } finally {
    // Aborted/errored runs never reach onFinish's mcp.close - idempotent.
    await closeMcp().catch(() => undefined);
  }

  const action = decideTelegramSegmentAction(outcome, sentText);
  switch (action.kind) {
    case "superseded":
      await sendTelegramMessage(p.chatId, "-");
      return;
    case "error":
      await sendTelegramMessage(p.chatId, action.message);
      return;
    case "finish":
      if (action.reply) {
        await sendTelegramMessageChunked(p.chatId, action.reply);
      }
      return;
    case "pause":
      await sendTelegramMessage(p.chatId, action.notice);
      return;
    case "continue": {
      const handoff = await requestTelegramContinuation({
        ...p,
        conversationId,
        sentText,
        segment: p.segment + 1,
      });
      if (handoff === "superseded") {
        await sendTelegramMessage(p.chatId, "-");
      } else if (handoff === "failed") {
        await sendTelegramMessage(p.chatId, SEGMENT_NOTICES.handoffFailed);
      }
      return;
    }
  }
}

type Handoff = "handed-off" | "superseded" | "stopped" | "failed";

async function requestTelegramContinuation(
  next: Omit<TelegramSegmentParams, "invocationStartedAt"> & {
    conversationId: string;
  },
): Promise<Handoff> {
  const body = {
    instanceId: next.instanceId,
    chatId: next.chatId,
    updateId: next.updateId,
    text: next.text,
    conversationId: next.conversationId,
    sentText: next.sentText,
    segment: next.segment,
  };
  // Through QStash when it is on, so the segments don't form one chain of
  // self-invocations (Vercel ends those with 508 after a few hops). The
  // continue route claims each segment once, so a stale delivery is refused.
  if (
    await publishSelfPost({
      path: "/api/telegram-webhook/continue",
      body,
      deduplicationId: `telegram:${next.updateId}:${next.segment}`,
    })
  ) {
    return "handed-off";
  }
  try {
    const res = await fetch(selfUrl("/api/telegram-webhook/continue"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.CRON_SECRET}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(CONTINUE_REQUEST_TIMEOUT_MS),
    });
    if (res.status === 202) return "handed-off";
    // 200: a newer message took over between segments.
    if (res.status === 200) return "superseded";
    // 404: the chat was unlinked. 409: the segment already started.
    if (res.status === 404 || res.status === 409) return "stopped";
    console.error(
      `[telegram] continuation for update ${next.updateId} refused: ${res.status}`,
    );
  } catch (error) {
    console.error(
      `[telegram] continuation for update ${next.updateId} failed:`,
      error instanceof Error ? error.message : error,
    );
  }
  // A timed-out request may still have landed and claimed the segment.
  return (await isTelegramContinuationClaimed(next.updateId, next.segment))
    ? "handed-off"
    : "failed";
}
