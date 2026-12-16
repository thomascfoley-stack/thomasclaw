import { auth } from "~/server/auth";
import { db } from "~/server/clients/db";

const UUID_RE = /^[0-9a-f-]{36}$/;
const IMAGE_TYPE_RE = /^image\/[\w.+-]+$/;

// A picture attached to a chat message, for the chat to show after a reload.
// It never changes once sent, so the browser may keep it.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!UUID_RE.test(id)) {
    return new Response("Not found", { status: 404 });
  }

  // Attachments are user content: require a session, and only serve the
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

  // Pictures only: nothing in the chat opens the other kinds.
  const file = await db.chatAttachment.findFirst({
    where: {
      id,
      instanceId: instance.id,
      mimeType: { startsWith: "image/" },
    },
    select: { name: true, data: true, mimeType: true },
  });
  if (!file || !IMAGE_TYPE_RE.test(file.mimeType)) {
    return new Response("Not found", { status: 404 });
  }

  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.mimeType,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      // Shown inside the chat all the same. Opened by itself it downloads,
      // because an SVG can carry scripts that would run as this site.
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    },
  });
}
