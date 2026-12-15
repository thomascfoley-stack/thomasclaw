import { auth } from "~/server/auth";
import { db } from "~/server/clients/db";

const UUID_RE = /^[0-9a-f-]{36}$/;

// The picture behind an uploaded avatar. It never changes once saved (only
// its rig does), so the browser may keep it.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!UUID_RE.test(id)) {
    return new Response("Not found", { status: 404 });
  }

  // Avatars are user content: require a session, and only serve the
  // requesting user's own.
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

  const avatar = await db.customAvatar.findFirst({
    where: { id, instanceId: instance.id },
    select: { data: true, mimeType: true },
  });
  if (!avatar) {
    return new Response("Not found", { status: 404 });
  }

  return new Response(new Uint8Array(avatar.data), {
    headers: {
      "Content-Type": avatar.mimeType,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
