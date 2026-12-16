import { after } from "next/server";
import {
  smoothStream,
  UI_MESSAGE_STREAM_HEADERS,
  createUIMessageStreamResponse,
} from "ai";
import { z } from "zod";
import { auth } from "~/server/auth";
import { db } from "~/server/clients/db";
import { TRPCError } from "@trpc/server";
import { prepareAgentRun } from "~/server/api/routers/trustclaw/agent/setup";
import { parseAgentError } from "~/server/api/routers/trustclaw/agent/error-parser";
import { keepThinkingSignature } from "~/server/api/routers/trustclaw/agent/keep-thinking-signature";
import {
  fileMarkers,
  isMarkedRefused,
  retriedAfterRefusal,
} from "~/server/api/routers/trustclaw/agent/context/attachments";
import { toPrismaJson } from "~/server/api/routers/trustclaw/agent/context/build-context";
import {
  tryClaimRun,
  markRunEnded,
  RUN_STALE_MS,
} from "~/server/api/routers/trustclaw/agent/run-registry";
import { segmentStopConditions } from "~/server/api/routers/trustclaw/agent/run-segments";
import {
  setStreamingMessage,
  getStreamingMessage,
  clearStreamingMessage,
  isRedisConfigured,
  slidingWindowAllow,
} from "~/server/clients/redis";
import { getStreamContext } from "./stream-store";
import { driveRunSegment } from "./drive-run";

const MAX_MESSAGE_CHARS = 32_000;
const MAX_ATTACHMENTS = 8;
// Attachments travel base64-encoded inside the JSON POST body, and Vercel caps
// request bodies at 4.5MB - so the real budget is decoded bytes * 4/3 + text.
// 3MB decoded keeps the encoded body safely under the platform limit.
const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;
// Max simultaneous background runs per account.
const MAX_CONCURRENT_RUNS = 3;

// Per-instance request rate limit (sliding window). Redis-backed so the limit
// is shared across all serverless instances; the in-process map is only the
// fallback when Redis isn't configured (local dev). Fail-open on Redis errors,
// so an infra hiccup degrades to "no limit" rather than blocking chat.
const RATE_WINDOW_MS = 5 * 60 * 1000;
const RATE_MAX_REQUESTS = 30;
const requestTimestamps = new Map<string, number[]>();

function checkRateLimitInMemory(instanceId: string): boolean {
  const now = Date.now();
  const stamps = (requestTimestamps.get(instanceId) ?? []).filter(
    (t) => now - t < RATE_WINDOW_MS,
  );
  if (stamps.length >= RATE_MAX_REQUESTS) {
    requestTimestamps.set(instanceId, stamps);
    return false;
  }
  stamps.push(now);
  requestTimestamps.set(instanceId, stamps);
  return true;
}

async function checkRateLimit(instanceId: string): Promise<boolean> {
  if (isRedisConfigured()) {
    return slidingWindowAllow(
      `chat:${instanceId}`,
      RATE_WINDOW_MS,
      RATE_MAX_REQUESTS,
    );
  }
  return checkRateLimitInMemory(instanceId);
}

const chatRequestBody = z.object({
  messages: z.array(
    z.object({
      role: z.enum(["user", "assistant", "system"]),
      content: z.string().optional(),
      parts: z.array(z.record(z.unknown())).optional(),
    }),
  ),
  conversationId: z.string(),
  // Sent by the AI SDK transport: "regenerate-message" re-runs the last user
  // turn without persisting a duplicate user row.
  trigger: z.enum(["submit-message", "regenerate-message"]).optional(),
});

function fileKey(name: string, size: number | undefined): string {
  return `${name}:${size ?? ""}`;
}

async function getAuthenticatedInstance(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return null;
  }

  const userId = session.user.id;
  const instance = await db.composioClawInstance.findUnique({
    where: { userId },
    select: { id: true, userId: true },
  });

  if (!instance) {
    return null;
  }

  return { userId, instanceId: instance.id };
}

// TEXT CHAT IS SINGLE-AGENT: the agent's full text streams straight through to
// the client, live. No Agent A narration/condensing here - the two-agent split
// exists only on the voice plane (/api/voice-turn + the realtime worker), where
// replies must be short enough to speak.

// The Vercel Hobby ceiling, after() work included. Runs that need longer are
// segmented and continue in /api/chat/continue (see run-segments.ts).
export const maxDuration = 300;

export async function POST(request: Request) {
  const invocationStartedAt = Date.now();
  const authResult = await getAuthenticatedInstance(request);
  if (!authResult) {
    return new Response("Please log in again.", { status: 401 });
  }

  const { instanceId } = authResult;

  if (!(await checkRateLimit(instanceId))) {
    return new Response("Too many requests - slow down a little", {
      status: 429,
    });
  }

  const body = chatRequestBody.safeParse(await request.json());
  if (!body.success) {
    return new Response("Invalid request body", { status: 400 });
  }

  // Validate the pinned conversation belongs to this instance, and that it
  // doesn't already have a run in flight (runs are per-session; one at a time
  // per session, up to MAX_CONCURRENT_RUNS per account).
  // A deleted agent can't run until it is restored.
  const owned = await db.conversation.findFirst({
    where: { id: body.data.conversationId, instanceId, deletedAt: null },
    select: { id: true },
  });
  if (!owned) {
    return new Response("Conversation not found", { status: 404 });
  }
  const runningCount = await db.conversation.count({
    where: {
      instanceId,
      activeRunStartedAt: { gt: new Date(Date.now() - RUN_STALE_MS) },
    },
  });
  if (runningCount >= MAX_CONCURRENT_RUNS) {
    return new Response(
      `Too many chats running at once (max ${MAX_CONCURRENT_RUNS}) - wait for one to finish`,
      { status: 429 },
    );
  }
  const conversationId = owned.id;

  const lastUserMessage = [...body.data.messages]
    .reverse()
    .find((m) => m.role === "user");
  const userText =
    lastUserMessage?.parts
      ?.filter(
        (p): p is { type: string; text: string } =>
          typeof p === "object" &&
          p !== null &&
          "type" in p &&
          p.type === "text" &&
          "text" in p &&
          typeof p.text === "string",
      )
      .map((p) => p.text)
      .join("\n") ?? "";

  // Extract attached files (AI SDK sends them as file parts with data URLs).
  const attachments: Array<{ name: string; mediaType: string; data: string }> =
    [];
  let attachmentBytes = 0;
  for (const p of lastUserMessage?.parts ?? []) {
    if (
      typeof p !== "object" ||
      p === null ||
      (p as { type?: unknown }).type !== "file"
    ) {
      continue;
    }
    const fp = p as { mediaType?: unknown; url?: unknown; filename?: unknown };
    if (typeof fp.url !== "string") continue;
    const match = /^data:([^;,]+)(?:;base64)?,(.*)$/s.exec(fp.url);
    if (!match) continue;
    const base64 = match[2]!;
    attachmentBytes += Math.floor(base64.length * 0.75);
    attachments.push({
      name: typeof fp.filename === "string" ? fp.filename : "file",
      mediaType:
        typeof fp.mediaType === "string"
          ? fp.mediaType
          : (match[1] ?? "application/octet-stream"),
      data: base64,
    });
  }
  if (attachments.length > MAX_ATTACHMENTS) {
    return new Response(`Too many files (max ${MAX_ATTACHMENTS})`, {
      status: 400,
    });
  }
  if (attachmentBytes > MAX_ATTACHMENT_BYTES) {
    return new Response("Attachments too large (max 3MB total)", {
      status: 413,
    });
  }

  // Once the chat has reloaded, a message's files are in the request by name
  // only: a retry gets them back from the stored message.
  const storedFiles = fileMarkers(lastUserMessage?.parts);
  const nothingNew = !userText.trim() && attachments.length === 0;
  const mayRetry =
    body.data.trigger === "regenerate-message" && storedFiles.length > 0;
  if (nothingNew && !mayRetry) {
    return new Response("Empty message", { status: 400 });
  }
  if (userText.length > MAX_MESSAGE_CHARS) {
    return new Response("Message too long", { status: 413 });
  }

  const streamId = crypto.randomUUID();
  let result;
  // The run is driven by a server-side controller, NOT request.signal: closing
  // the tab or switching sessions detaches the viewer but the run continues in
  // the background and persists its result via onFinish. Explicit stop comes
  // through /api/chat/stop, which aborts this controller. The claim is atomic:
  // concurrent sends to the same session can't start two runs.
  const claim = await tryClaimRun(conversationId);
  if (!claim) {
    return new Response(
      "This chat is still answering - wait for it to finish",
      { status: 409 },
    );
  }
  const { controller: runController, claimedAt } = claim;
  let closeMcp: () => Promise<void> = () => Promise.resolve();
  let assistantMessageId = "";
  let canResume = false;

  // Regenerate re-runs the conversation's last user turn: drop the replies it
  // already got (so the new one doesn't stack on the old) and skip
  // re-persisting the user row. Only honored when the persisted last user turn
  // actually matches this request - if the original send failed BEFORE its
  // user row was persisted (409/429/setup error), the retry must run as a
  // normal submit or the turn is silently lost.
  let isRegenerate = false;
  if (body.data.trigger === "regenerate-message") {
    const lastUser = await db.message.findFirst({
      where: { conversationId, role: "user", messageType: "regular" },
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true, content: true },
    });
    const lastUserText = Array.isArray(lastUser?.content)
      ? (lastUser.content as Array<{ type?: unknown; text?: unknown }>)
          .filter((p) => p?.type === "text" && typeof p.text === "string")
          .map((p) => p.text as string)
          .join("\n")
      : "";
    // By its files as well: two messages that are only a picture have the
    // same (empty) text.
    const sentFiles = [
      ...attachments.map((file) =>
        fileKey(file.name, Buffer.from(file.data, "base64").length),
      ),
      ...storedFiles.map((file) => fileKey(file.name, file.size)),
    ];
    const lastFiles = fileMarkers(lastUser?.content).map((file) =>
      fileKey(file.name, file.size),
    );
    if (
      lastUser &&
      lastUserText === userText &&
      sentFiles.join("\n") === lastFiles.join("\n")
    ) {
      isRegenerate = true;
      const replies = {
        conversationId,
        role: "assistant" as const,
        createdAt: { gte: lastUser.createdAt },
      };
      // Sent again as it was, a refused request would only be refused again.
      const dropped = await db.message
        .findMany({ where: replies, select: { content: true } })
        .catch(() => []);
      if (dropped.some((reply) => isMarkedRefused(reply.content))) {
        await db.message
          .update({
            where: { id: lastUser.id },
            data: {
              content: toPrismaJson(retriedAfterRefusal(lastUser.content)),
            },
          })
          .catch(() => undefined);
      }
      await db.message.deleteMany({ where: replies }).catch(() => undefined);
    }
  }
  if (nothingNew && !isRegenerate) {
    await markRunEnded(conversationId, claimedAt);
    return new Response("Empty message", { status: 400 });
  }

  try {
    const prepareResult = await prepareAgentRun({
      instanceId,
      userMessage: userText,
      source: "web",
      conversationId,
      attachments,
      regenerate: isRegenerate,
      stopWhen: segmentStopConditions(invocationStartedAt),
    });

    const { agent, messages } = prepareResult.result;
    closeMcp = prepareResult.result.closeMcp;
    assistantMessageId = prepareResult.result.assistantMessageId;
    canResume = prepareResult.result.canResume;

    await setStreamingMessage(instanceId, conversationId, streamId);

    // agent.stream() returns streamText() result - supports toUIMessageStreamResponse
    result = await agent.stream({
      prompt: messages,
      experimental_transform: [keepThinkingSignature(), smoothStream()],
      abortSignal: runController.signal,
    });
  } catch (error) {
    // Run died before streaming started (e.g. provider rejected the call):
    // turn the pre-created assistant row into a visible error bubble so the
    // failure is never silent.
    await db.message
      .updateMany({
        where: {
          conversationId,
          role: "assistant",
          source: "web",
          content: { equals: [] },
        },
        data: {
          content: [{ type: "text", text: parseAgentError(error) }],
        },
      })
      .catch(() => undefined);
    // Setup failures after the MCP clients opened (e.g. the provider rejected
    // the call) never reach onFinish - close them here or they leak.
    await closeMcp().catch(() => undefined);
    await clearStreamingMessage(instanceId, conversationId, streamId).catch(
      () => undefined,
    );
    // Guard the unclaim: a throw here would mask the real error above, and a
    // silent failure would strand the run flag (blocking the chat until the
    // 5-min stale timeout). Worst case is bounded, but log it.
    await markRunEnded(conversationId, claimedAt).catch((err) =>
      console.error("[chat] markRunEnded after setup failure failed:", err),
    );
    // Say why in the response. A bare throw answered 500 with an empty body,
    // and when the failure came before the assistant row existed (a model
    // with no key) nothing was shown at all beyond "the response failed".
    console.error(
      "[chat] run failed before streaming:",
      error instanceof Error ? error.message : error,
    );
    return new Response(parseAgentError(error), {
      status:
        error instanceof TRPCError && error.code === "PRECONDITION_FAILED"
          ? 412
          : 500,
    });
  }

  // A promise, not a callback: after(() => ...) only starts once the response
  // has finished streaming, so while a viewer watched the run its hard
  // deadline and cross-instance stop poll were never armed - a long tool step
  // ran into the platform kill and the run was lost. Driving it now reads the
  // same stream alongside the viewer's copy.
  after(
    driveRunSegment({
      result,
      runController,
      instanceId,
      conversationId,
      claimedAt,
      previousClaimedAt: null,
      streamId,
      assistantMessageId,
      canResume,
      closeMcp,
      segment: 1,
      invocationStartedAt,
    }),
  );

  const streamContext = getStreamContext();
  // The agent's UI stream, text and tools alike, with the error parser
  // attached so live viewers get the friendly error text. It is NOT a run
  // failure signal: the SDK calls onError for every failed tool call too, and
  // treating those as fatal ended long runs at their checkpoint with no
  // continuation. driveRunSegment reads real stream errors itself.
  const uiStream = result.toUIMessageStream({
    onError: (error) => parseAgentError(error),
  });
  return createUIMessageStreamResponse({
    stream: uiStream,
    headers: {
      "X-Stream-Id": streamId,
    },
    ...(streamContext
      ? {
          consumeSseStream: ({ stream }) => {
            void streamContext.createNewResumableStream(streamId, () => stream);
          },
        }
      : {}),
  });
}

export async function GET(request: Request) {
  const authResult = await getAuthenticatedInstance(request);
  if (!authResult) {
    return new Response("Please log in again.", { status: 401 });
  }

  const { instanceId } = authResult;
  const url = new URL(request.url);
  const streamId = url.searchParams.get("streamId");
  const conversationId = url.searchParams.get("conversationId");

  if (!streamId || !conversationId) {
    return new Response("Missing streamId/conversationId", { status: 400 });
  }

  const activeStreamId = await getStreamingMessage(instanceId, conversationId);
  if (activeStreamId !== streamId) {
    // A stale/finished pointer is "nothing to resume", not an error - a 404
    // here made the SDK's reconnect throw a spurious toast on idle chats.
    return new Response(null, { status: 204 });
  }

  const streamContext = getStreamContext();
  // 204 is a null-body status - passing a body string makes the Response
  // constructor itself throw (500) instead of returning "nothing to resume".
  if (!streamContext) {
    return new Response(null, { status: 204 });
  }
  const stream = await streamContext.resumeExistingStream(streamId);
  if (!stream) {
    return new Response(null, { status: 204 });
  }

  return new Response(stream.pipeThrough(new TextEncoderStream()), {
    headers: UI_MESSAGE_STREAM_HEADERS,
  });
}
