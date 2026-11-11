import { z } from "zod";
import { auth } from "~/server/auth";
import { db } from "~/server/clients/db";
import { runIsFresh } from "~/server/api/routers/trustclaw/agent/run-registry";
import { steerContent } from "~/server/api/routers/trustclaw/agent/steer";

// Same cap as /api/chat.
const MAX_MESSAGE_CHARS = 32_000;

const steerBody = z.object({
  conversationId: z.string(),
  text: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
});

const claimRow = z.array(z.object({ activeRunStartedAt: z.date().nullable() }));

const notAccepted = () => Response.json({ accepted: false });

// Add to a task that is already running. The message is stored as a pending
// user row that the run folds in at its next step, or answers in a further
// segment if it was already finishing (steer.ts). With no run in flight
// there is nothing to add to: the client sends it as an ordinary message.
export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return new Response("Unauthorized", { status: 401 });
  }
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: session.user.id },
    select: { id: true, incognitoMode: true },
  });
  if (!instance) {
    return new Response("Not found", { status: 404 });
  }

  const body = steerBody.safeParse(await request.json());
  if (!body.success) {
    return new Response("Invalid request body", { status: 400 });
  }

  // A deleted agent's thread refuses a steer like it refuses a new run.
  const owned = await db.conversation.findFirst({
    where: {
      id: body.data.conversationId,
      instanceId: instance.id,
      deletedAt: null,
    },
    select: { id: true, activeRunStartedAt: true },
  });
  if (!owned) {
    return new Response("Conversation not found", { status: 404 });
  }
  // An incognito run keeps no history, so it has nothing to fold this into.
  if (instance.incognitoMode || !runIsFresh(owned.activeRunStartedAt)) {
    return notAccepted();
  }

  // The claim is read under a row lock and the message written in the same
  // transaction, so this can't interleave with the run letting go: either
  // the run still holds its claim and will find the row (it looks again
  // after releasing, see drive-run.ts), or it already let go and nothing is
  // written.
  const row = await db.$transaction(async (tx) => {
    const locked = claimRow.parse(
      await tx.$queryRaw`
        SELECT "activeRunStartedAt"
        FROM composio_claw_conversation
        WHERE id = ${owned.id}
        FOR UPDATE
      `,
    );
    if (!runIsFresh(locked[0]?.activeRunStartedAt ?? null)) return null;
    return tx.message.create({
      data: {
        instanceId: instance.id,
        conversationId: owned.id,
        role: "user",
        content: steerContent(body.data.text),
        source: "web",
      },
      select: { id: true },
    });
  });
  if (!row) return notAccepted();
  return Response.json({ accepted: true, id: row.id });
}
