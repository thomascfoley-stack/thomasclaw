import "server-only";
import { TRPCError } from "@trpc/server";
import { db } from "~/server/clients/db";
import {
  hydraDeleteKnowledge,
  hydraIngestKnowledgeFile,
  hydraIngestTextDocument,
  isHydraConfigured,
  type HydraTextDocument,
} from "~/server/clients/hydradb";
import { recordActivityForUser } from "~/server/api/routers/trustclaw/activity-memory";
import {
  hasAllowedExtension,
  KNOWLEDGE_MAX_UPLOAD_BYTES,
  KNOWLEDGE_UPLOAD_EXTENSIONS,
} from "~/server/api/routers/trustclaw/knowledge-limits";
import {
  requireSpaceOwner,
  spaceCollection,
  type SpaceMembership,
} from "./access";
import {
  renderSpaceDocument,
  spaceMetadata,
  type SpaceItemKind,
  type SpaceProvenance,
} from "./documents";
import { SHARE_TEXT_MAX, SHARE_TITLE_MAX } from "./limits";
import { firstName, logSpaceEvent } from "./log";

// Shared memory, one explicit share at a time: the document goes to the
// space's HydraDB collection (upsert, under a stable id), its id and who put
// it there go to Neon, the log gets a line. Deleting reverses all three and
// uses HydraDB's strict delete, so a delete that removed nothing is an
// error, not a silent success.

const LABEL_MAX = 120;
export { SHARE_TEXT_MAX, SHARE_TITLE_MAX };

export const HYDRA_OFF_MESSAGE =
  "Shared memory needs HydraDB. Set HYDRADB_API_KEY and HYDRADB_DATABASE.";

async function memberProvenance(
  membership: SpaceMembership,
  at: Date,
): Promise<SpaceProvenance> {
  const user = await db.user.findUnique({
    where: { id: membership.userId },
    select: { name: true, email: true },
  });
  return {
    spaceId: membership.space.id,
    spaceName: membership.space.name,
    owner: { name: firstName(user?.name), email: user?.email ?? "" },
    at,
  };
}

export async function recordSpaceItem(params: {
  spaceId: string;
  hydraId: string;
  kind: SpaceItemKind;
  userId: string;
  botId?: string | null;
  label: string;
}): Promise<void> {
  await db.officeSpaceItem.upsert({
    where: {
      spaceId_hydraId: { spaceId: params.spaceId, hydraId: params.hydraId },
    },
    create: {
      spaceId: params.spaceId,
      hydraId: params.hydraId,
      kind: params.kind,
      userId: params.userId,
      botId: params.botId ?? null,
      label: params.label.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX),
    },
    update: {
      label: params.label.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX),
    },
  });
}

// Drop the rows of items whose HydraDB documents are already gone (the
// caller confirmed the strict delete).
export async function forgetSpaceItems(
  spaceId: string,
  hydraIds: readonly string[],
): Promise<void> {
  if (hydraIds.length === 0) return;
  await db.officeSpaceItem.deleteMany({
    where: { spaceId, hydraId: { in: [...hydraIds] } },
  });
}

export async function shareToSpace(params: {
  membership: SpaceMembership;
  title: string;
  text: string;
  kind?: Extract<SpaceItemKind, "share" | "task_result">;
  botId?: string | null;
  bot?: { name: string; via: string } | null;
  id?: string;
  now?: Date;
}): Promise<{ id: string; hydraId: string }> {
  if (!isHydraConfigured()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: HYDRA_OFF_MESSAGE,
    });
  }
  const text = params.text.trim();
  const title = params.title.replace(/\s+/g, " ").trim();
  if (!text || !title) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Give the share a title and some text.",
    });
  }
  const now = params.now ?? new Date();
  const { space, userId } = params.membership;
  const kind = params.kind ?? "share";
  const provenance = {
    ...(await memberProvenance(params.membership, now)),
    bot: params.bot ?? null,
  };
  const hydraId =
    params.id ?? `space_${kind}_${crypto.randomUUID().replace(/-/g, "")}`;
  const source: HydraTextDocument = renderSpaceDocument({
    id: hydraId,
    kind,
    title,
    text: text.slice(0, SHARE_TEXT_MAX),
    provenance,
  });
  const result = await hydraIngestTextDocument({
    collection: spaceCollection(params.membership),
    source,
  });
  if (result.status === "failed") {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: `HydraDB didn't take the share: ${result.error ?? "unknown error"}`,
    });
  }
  await recordSpaceItem({
    spaceId: space.id,
    hydraId,
    kind,
    userId,
    botId: params.botId ?? null,
    label: title,
  });
  await logSpaceEvent(space.id, {
    userId,
    kind: "shared",
    label: `${provenance.owner.name} shared "${title.slice(0, 80)}"`,
  });
  recordActivityForUser(userId, {
    kind: "space",
    title: `Shared "${title.slice(0, 80)}" with the ${space.name} space`,
    key: `space_item_${hydraId}`,
  });
  const row = await db.officeSpaceItem.findUnique({
    where: { spaceId_hydraId: { spaceId: space.id, hydraId } },
    select: { id: true },
  });
  return { id: row?.id ?? hydraId, hydraId };
}

// A file a member uploads into the space. HydraDB parses the file itself, so
// unlike a note it carries no provenance header in its text: who shared it
// and where rides in its metadata instead, as on every other space document.
export async function uploadFileToSpace(params: {
  membership: SpaceMembership;
  file: File;
  now?: Date;
}): Promise<{ id: string; hydraId: string }> {
  if (!isHydraConfigured()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: HYDRA_OFF_MESSAGE,
    });
  }
  const { file } = params;
  if (file.size === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "That file is empty.",
    });
  }
  if (file.size > KNOWLEDGE_MAX_UPLOAD_BYTES) {
    throw new TRPCError({
      code: "PAYLOAD_TOO_LARGE",
      message: "Files must be 4 MB or smaller.",
    });
  }
  if (!hasAllowedExtension(file.name)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Unsupported file type. Use ${KNOWLEDGE_UPLOAD_EXTENSIONS.join(", ")}.`,
    });
  }
  const now = params.now ?? new Date();
  const { space, userId } = params.membership;
  const provenance = await memberProvenance(params.membership, now);
  const hydraId = `space_file_${crypto.randomUUID().replace(/-/g, "")}`;
  let result: Awaited<ReturnType<typeof hydraIngestKnowledgeFile>>;
  try {
    result = await hydraIngestKnowledgeFile({
      id: hydraId,
      collection: spaceCollection(params.membership),
      file,
      fileName: file.name,
      additionalMetadata: spaceMetadata(provenance, "file", ""),
    });
  } catch (error) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: `HydraDB didn't take the file: ${error instanceof Error ? error.message : "unknown error"}`,
    });
  }
  if (result.status === "failed") {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: `HydraDB didn't take the file: ${result.error ?? "unknown error"}`,
    });
  }
  await recordSpaceItem({
    spaceId: space.id,
    hydraId,
    kind: "file",
    userId,
    label: file.name,
  });
  await logSpaceEvent(space.id, {
    userId,
    kind: "shared",
    label: `${provenance.owner.name} uploaded "${file.name.slice(0, 80)}"`,
  });
  recordActivityForUser(userId, {
    kind: "space",
    title: `Uploaded "${file.name.slice(0, 80)}" to the ${space.name} space`,
    key: `space_item_${hydraId}`,
  });
  const row = await db.officeSpaceItem.findUnique({
    where: { spaceId_hydraId: { spaceId: space.id, hydraId } },
    select: { id: true },
  });
  return { id: row?.id ?? hydraId, hydraId };
}

export async function listSpaceItems(membership: SpaceMembership, take = 40) {
  const rows = await db.officeSpaceItem.findMany({
    where: { spaceId: membership.space.id },
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true,
      kind: true,
      userId: true,
      botId: true,
      label: true,
      createdAt: true,
    },
  });
  const users = await db.user.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.userId))] } },
    select: { id: true, name: true },
  });
  const nameOf = new Map(users.map((u) => [u.id, firstName(u.name)]));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    label: r.label,
    botId: r.botId,
    ownerUserId: r.userId,
    ownerName: nameOf.get(r.userId) ?? "Someone",
    mine: r.userId === membership.userId,
    createdAt: r.createdAt.toISOString(),
  }));
}

// The item's owner or the space's owner may delete it.
export async function deleteSpaceItem(params: {
  membership: SpaceMembership;
  itemId: string;
}): Promise<void> {
  const { space, userId } = params.membership;
  const item = await db.officeSpaceItem.findFirst({
    where: { id: params.itemId, spaceId: space.id },
    select: { id: true, hydraId: true, userId: true, label: true },
  });
  if (!item) {
    throw new TRPCError({ code: "NOT_FOUND", message: "No such item." });
  }
  if (item.userId !== userId) requireSpaceOwner(params.membership);
  if (isHydraConfigured()) {
    await hydraDeleteKnowledge({
      collection: spaceCollection(params.membership),
      ids: [item.hydraId],
    });
  }
  await db.officeSpaceItem.delete({ where: { id: item.id } });
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { name: true },
  });
  await logSpaceEvent(space.id, {
    userId,
    kind: "deleted",
    label: `${firstName(user?.name)} removed "${item.label.slice(0, 80)}" from the space's memory`,
  });
}
