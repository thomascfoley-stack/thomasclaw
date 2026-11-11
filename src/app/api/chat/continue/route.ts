import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { env } from "~/env";
import { db } from "~/server/clients/db";
import { prepareAgentRun } from "~/server/api/routers/trustclaw/agent/setup";
import { parseAgentError } from "~/server/api/routers/trustclaw/agent/error-parser";
import {
  ASSISTANT_NOT_ENABLED_MESSAGE,
  isAssistantThreadRefused,
} from "~/server/assistant/access";
import {
  handOffRun,
  markRunEnded,
} from "~/server/api/routers/trustclaw/agent/run-registry";
import {
  CONTINUE_PROMPT,
  STEER_CONTINUE_PROMPT,
  MAX_RUN_SEGMENTS,
  segmentStopConditions,
} from "~/server/api/routers/trustclaw/agent/run-segments";
import {
  clearRunAbortRequest,
  clearStreamingMessage,
  isRunAbortRequested,
  setStreamingMessage,
} from "~/server/clients/redis";
import { getStreamContext } from "../stream-store";
import { driveRunSegment } from "../drive-run";

// Same ceiling as /api/chat: each segment ends well inside it.
export const maxDuration = 300;

const continueBody = z.object({
  conversationId: z.string(),
  instanceId: z.string(),
  // The handing-off segment's claim - only that segment can pass the run on.
  claimedAt: z.string().datetime(),
  segment: z.number().int().min(2).max(MAX_RUN_SEGMENTS),
  // The previous segment finished its reply, but the user had added to the
  // task meanwhile (see steer.ts): this segment answers the addition.
  steer: z.boolean().optional(),
});

// Constant-time compare so the bearer check can't leak CRON_SECRET via timing.
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

// Next segment of a long web run (see run-segments.ts), called server-to-
// server by the segment before it. Answers as soon as it holds the claim; the
// agent work runs in after(), so the caller can wind down.
export async function POST(request: Request) {
  const invocationStartedAt = Date.now();
  // Always bearer-gated, dev included: only our own segments call this.
  if (!env.CRON_SECRET) {
    return new Response("Server misconfigured: CRON_SECRET missing", {
      status: 503,
    });
  }
  const authorization = request.headers.get("authorization") ?? "";
  if (!safeEqual(authorization, `Bearer ${env.CRON_SECRET}`)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const body = continueBody.safeParse(await request.json());
  if (!body.success) {
    return new Response("Invalid request body", { status: 400 });
  }
  const { conversationId, instanceId, segment } = body.data;
  const previousClaimedAt = new Date(body.data.claimedAt);

  // Deleting an agent ends its long run at the next segment.
  const owned = await db.conversation.findFirst({
    where: { id: conversationId, instanceId, deletedAt: null },
    select: { id: true, kind: true, instance: { select: { userId: true } } },
  });
  if (!owned) {
    return new Response("Conversation not found", { status: 404 });
  }

  // Each segment of an Assistant-thread run re-checks the gate before taking
  // the claim over. A refusal releases the previous segment's claim (it is
  // conditional, so a claim that moved on is untouched) and the chat stops.
  if (await isAssistantThreadRefused(owned.kind, owned.instance.userId)) {
    await markRunEnded(conversationId, previousClaimedAt);
    return new Response(ASSISTANT_NOT_ENABLED_MESSAGE, { status: 403 });
  }

  // A stop that landed after the previous segment's last poll ends the chain
  // here rather than starting another segment.
  if (await isRunAbortRequested(conversationId, previousClaimedAt)) {
    await markRunEnded(conversationId, previousClaimedAt);
    await clearRunAbortRequest(conversationId);
    return Response.json({ continued: false });
  }
  const claim = await handOffRun(conversationId, previousClaimedAt);
  if (!claim) {
    return new Response("Run is no longer active", { status: 409 });
  }

  after(() =>
    runContinuationSegment({
      instanceId,
      conversationId,
      claimedAt: claim.claimedAt,
      previousClaimedAt,
      runController: claim.controller,
      segment,
      invocationStartedAt,
      steer: body.data.steer === true,
    }),
  );
  return Response.json({ continued: true }, { status: 202 });
}

async function runContinuationSegment(p: {
  instanceId: string;
  conversationId: string;
  claimedAt: Date;
  previousClaimedAt: Date;
  runController: AbortController;
  segment: number;
  invocationStartedAt: number;
  steer: boolean;
}): Promise<void> {
  const streamId = crypto.randomUUID();
  let closeMcp: () => Promise<void> = () => Promise.resolve();
  let assistantMessageId: string | null = null;
  let canResume = false;
  let result;
  try {
    // Recall and skill selection should match the task, not the hidden
    // continuation prompt.
    const lastUser = await db.message.findFirst({
      where: {
        conversationId: p.conversationId,
        role: "user",
        messageType: "regular",
      },
      orderBy: { createdAt: "desc" },
      select: { content: true },
    });
    const taskText = Array.isArray(lastUser?.content)
      ? (lastUser.content as Array<{ type?: unknown; text?: unknown }>)
          .filter(
            (part) => part?.type === "text" && typeof part.text === "string",
          )
          .map((part) => part.text as string)
          .join("\n")
      : "";

    const prepared = await prepareAgentRun({
      instanceId: p.instanceId,
      userMessage: p.steer ? STEER_CONTINUE_PROMPT : CONTINUE_PROMPT,
      userMessageType: "hidden",
      source: "web",
      conversationId: p.conversationId,
      stopWhen: segmentStopConditions(p.invocationStartedAt),
      ...(taskText ? { recallQuery: taskText } : {}),
    });
    const { agent, messages } = prepared.result;
    closeMcp = prepared.result.closeMcp;
    assistantMessageId = prepared.result.assistantMessageId;
    canResume = prepared.result.canResume;

    await setStreamingMessage(p.instanceId, p.conversationId, streamId);
    result = await agent.stream({
      prompt: messages,
      abortSignal: p.runController.signal,
    });
  } catch (error) {
    // The chain dies here (e.g. the user removed their key mid-run) - say so
    // in the chat instead of leaving the earlier segments hanging.
    const content = [{ type: "text", text: parseAgentError(error) }];
    if (assistantMessageId) {
      await db.message
        .updateMany({
          where: { id: assistantMessageId, content: { equals: [] } },
          data: { content },
        })
        .catch(() => undefined);
    } else {
      await db.message
        .create({
          data: {
            instanceId: p.instanceId,
            conversationId: p.conversationId,
            role: "assistant",
            content,
            source: "web",
          },
        })
        .catch(() => undefined);
    }
    await closeMcp().catch(() => undefined);
    await clearStreamingMessage(p.instanceId, p.conversationId, streamId).catch(
      () => undefined,
    );
    await markRunEnded(p.conversationId, p.claimedAt).catch((err) =>
      console.error(
        "[chat/continue] markRunEnded after setup failure failed:",
        err,
      ),
    );
    return;
  }

  // Tool failures also reach onError - they are not run failures, so nothing
  // is captured here (see the same note in ../route.ts).
  const uiStream = result.toUIMessageStream({
    onError: (error) => parseAgentError(error),
  });
  // Nobody holds this response open, but a viewer who reloads mid-segment
  // resumes from the resumable copy - so build it and drain the body.
  const streamContext = getStreamContext();
  const response = createUIMessageStreamResponse({
    stream: uiStream,
    ...(streamContext
      ? {
          consumeSseStream: ({ stream }) => {
            void streamContext.createNewResumableStream(streamId, () => stream);
          },
        }
      : {}),
  });
  const drained = response.body
    ? response.body.pipeTo(new WritableStream()).catch(() => undefined)
    : Promise.resolve();

  await Promise.all([
    driveRunSegment({
      result,
      runController: p.runController,
      instanceId: p.instanceId,
      conversationId: p.conversationId,
      claimedAt: p.claimedAt,
      previousClaimedAt: p.previousClaimedAt,
      streamId,
      assistantMessageId,
      canResume,
      closeMcp,
      segment: p.segment,
      invocationStartedAt: p.invocationStartedAt,
    }),
    drained,
  ]);
}
