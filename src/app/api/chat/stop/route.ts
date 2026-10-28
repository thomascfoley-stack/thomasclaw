import { z } from "zod";
import { auth } from "~/server/auth";
import { db } from "~/server/clients/db";
import {
  abortRun,
  markRunEnded,
  markRunStopped,
  runIsFresh,
  waitForRunEnd,
} from "~/server/api/routers/trustclaw/agent/run-registry";
import { clearStreamingMessage, requestRunAbort } from "~/server/clients/redis";

const stopBody = z.object({ conversationId: z.string() });

// A remote run sees the abort flag within its 1s poll, then persists its
// partial and releases the claim. Bounded so a wedged run can't pin this
// request; past it the client just refetches a still-busy flag.
const REMOTE_STOP_WAIT_MS = 8_000;

// Explicitly stop a background run. A run in this process is aborted directly;
// a run on another serverless instance is reached via a Redis abort flag that
// the run's driver polls. Only a run we actually aborted here gets its state
// scrubbed - a remote run cleans up after itself when it sees the flag.
export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return new Response("Unauthorized", { status: 401 });
  }
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: session.user.id },
    select: { id: true },
  });
  if (!instance) {
    return new Response("Not found", { status: 404 });
  }

  const body = stopBody.safeParse(await request.json());
  if (!body.success) {
    return new Response("Invalid request body", { status: 400 });
  }

  const owned = await db.conversation.findFirst({
    where: { id: body.data.conversationId, instanceId: instance.id },
    select: { id: true, activeRunStartedAt: true },
  });
  if (!owned) {
    return new Response("Conversation not found", { status: 404 });
  }

  const aborted = abortRun(owned.id);
  let ended = aborted;
  if (aborted) {
    // The abort reached the run in this process: its stream is dead, so
    // release the claim and drop the resume pointer. The partial reply is
    // persisted by the run's own abort handling - never delete the row here.
    await markRunEnded(owned.id);
    await clearStreamingMessage(instance.id, owned.id).catch(() => undefined);
  } else if (owned.activeRunStartedAt && runIsFresh(owned.activeRunStartedAt)) {
    // The run lives on another instance. Mark its claim as stopped (the
    // run's driver polls the row) and let it clear the marker when it aborts
    // - clearing the claim here would let a new send race the still-live
    // orphan into the same conversation. Redis, when configured, is a faster
    // second signal. Answer only once it has wound down, so the client's
    // refetch shows the chat idle.
    await requestRunAbort(owned.id, owned.activeRunStartedAt).catch(
      () => undefined,
    );
    const marker = await markRunStopped(owned.id);
    ended =
      marker === null ||
      (await waitForRunEnd(owned.id, marker, REMOTE_STOP_WAIT_MS));
  } else {
    // Nothing running - the run finished before the click landed.
    ended = true;
  }

  return Response.json({ stopped: true, aborted, ended });
}
