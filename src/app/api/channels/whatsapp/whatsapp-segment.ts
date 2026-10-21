import { env } from "~/env";
import { selfUrl } from "~/server/clients/self-url";
import {
  sendWhatsAppReply,
  sendWhatsAppText,
  showWhatsAppTyping,
} from "~/server/clients/whatsapp";
import { prepareAgentRun } from "~/server/api/routers/trustclaw/agent/setup";
import { parseAgentError } from "~/server/api/routers/trustclaw/agent/error-parser";
import { stripToolResultEchoes } from "~/server/api/routers/trustclaw/agent/strip-tool-echoes";
import {
  generateSegment,
  type GeneratedSegment,
} from "~/server/api/routers/trustclaw/agent/generate-segment";
import {
  CONTINUE_PROMPT,
  SEGMENT_NOTICES,
  segmentStopConditions,
} from "~/server/api/routers/trustclaw/agent/run-segments";
import {
  getWhatsAppActive,
  isWhatsAppContinuationClaimed,
} from "~/server/clients/redis";

// WhatsApp runs always go to the Assistant thread, segmented like Telegram's
// (telegram-segment.ts): each segment stops at the segment budget, persists,
// and hands off to /api/channels/whatsapp/continue before the 300s kill.
// Unlike Telegram there are no per-tool messages: the user sees "typing…",
// any text the agent writes, then the closing reply.

const CONTINUE_REQUEST_TIMEOUT_MS = 20_000;

export type WhatsAppSegmentAction =
  // A newer message took over; it gets its own answer.
  | { kind: "superseded" }
  | { kind: "error"; message: string }
  | { kind: "finish"; reply: string | null }
  | { kind: "continue" }
  | { kind: "pause"; notice: string };

export function decideWhatsAppSegmentAction(
  outcome: Pick<GeneratedSegment, "end" | "errorMessage" | "stopped" | "text">,
  sentText: boolean,
): WhatsAppSegmentAction {
  if (outcome.stopped) return { kind: "superseded" };
  if (outcome.errorMessage !== null) {
    return { kind: "error", message: outcome.errorMessage };
  }
  const { end } = outcome;
  if (end.kind === "continue") return { kind: "continue" };
  if (end.kind === "done") {
    if (sentText) return { kind: "finish", reply: null };
    const finalText = stripToolResultEchoes(outcome.text).trim();
    return { kind: "finish", reply: finalText || "Done." };
  }
  return { kind: "pause", notice: SEGMENT_NOTICES[end.kind] };
}

export interface WhatsAppSegmentParams {
  instanceId: string;
  // The sender's wa_id; replies go here.
  waId: string;
  // The inbound wamid: supersede and segment-claim key, and the message the
  // typing indicator hangs on.
  messageId: string;
  text: string;
  segment: number;
  conversationId: string | null;
  sentText: boolean;
  invocationStartedAt: number;
}

function readMoreUrl(): string {
  return selfUrl("/dashboard/assistant");
}

export async function runWhatsAppSegment(
  p: WhatsAppSegmentParams,
): Promise<void> {
  await showWhatsAppTyping(p.messageId);

  let sentText = p.sentText;
  const abortController = new AbortController();
  let closeMcp: () => Promise<void> = () => Promise.resolve();
  let outcome: GeneratedSegment;
  let conversationId: string;

  try {
    const prepareResult = await prepareAgentRun({
      instanceId: p.instanceId,
      source: "whatsapp",
      dedicatedConversationKind: "assistant",
      stopWhen: segmentStopConditions(p.invocationStartedAt),
      ...(p.segment === 1
        ? { userMessage: p.text }
        : {
            userMessage: CONTINUE_PROMPT,
            userMessageType: "hidden" as const,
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
      logPrefix: "[whatsapp] agent run",
      onStepFinish: async (step) => {
        const active = await getWhatsAppActive(p.instanceId);
        if (active !== null && active !== p.messageId) {
          abortController.abort();
          return;
        }
        const stepText = stripToolResultEchoes(step.text).trim();
        if (stepText) {
          sentText = true;
          await sendWhatsAppReply(p.waId, stepText, readMoreUrl());
        }
        await showWhatsAppTyping(p.messageId);
      },
    });
  } catch (error) {
    console.error(
      "[whatsapp] agent run failed",
      error instanceof Error ? error.message : error,
    );
    await sendWhatsAppText(p.waId, parseAgentError(error));
    return;
  } finally {
    await closeMcp().catch(() => undefined);
  }

  const action = decideWhatsAppSegmentAction(outcome, sentText);
  switch (action.kind) {
    case "superseded":
      return;
    case "error":
      await sendWhatsAppText(p.waId, action.message);
      return;
    case "finish":
      if (action.reply) {
        await sendWhatsAppReply(p.waId, action.reply, readMoreUrl());
      }
      return;
    case "pause":
      await sendWhatsAppText(p.waId, action.notice);
      return;
    case "continue": {
      const handoff = await requestWhatsAppContinuation({
        ...p,
        conversationId,
        sentText,
        segment: p.segment + 1,
      });
      if (handoff === "failed") {
        await sendWhatsAppText(p.waId, SEGMENT_NOTICES.handoffFailed);
      }
      return;
    }
  }
}

type Handoff = "handed-off" | "superseded" | "stopped" | "failed";

async function requestWhatsAppContinuation(
  next: Omit<WhatsAppSegmentParams, "invocationStartedAt"> & {
    conversationId: string;
  },
): Promise<Handoff> {
  try {
    const res = await fetch(selfUrl("/api/channels/whatsapp/continue"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.CRON_SECRET}`,
      },
      body: JSON.stringify({
        instanceId: next.instanceId,
        waId: next.waId,
        messageId: next.messageId,
        text: next.text,
        conversationId: next.conversationId,
        sentText: next.sentText,
        segment: next.segment,
      }),
      signal: AbortSignal.timeout(CONTINUE_REQUEST_TIMEOUT_MS),
    });
    if (res.status === 202) return "handed-off";
    if (res.status === 200) return "superseded";
    if (res.status === 404 || res.status === 409) return "stopped";
    console.error(
      `[whatsapp] continuation for ${next.messageId} refused: ${res.status}`,
    );
  } catch (error) {
    console.error(
      `[whatsapp] continuation for ${next.messageId} failed:`,
      error instanceof Error ? error.message : error,
    );
  }
  return (await isWhatsAppContinuationClaimed(next.messageId, next.segment))
    ? "handed-off"
    : "failed";
}
