import "server-only";
import { TRPCError } from "@trpc/server";
import { db } from "~/server/clients/db";
import {
  hydraDeleteKnowledge,
  HydraError,
  hydraIngestKnowledgeFile,
  hydraIngestTextDocument,
  isHydraConfigured,
} from "~/server/clients/hydradb";
import { extractFileText } from "~/server/knowledge/extract-text";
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
  storedSpaceDocument,
  type SpaceItemKind,
  type SpaceProvenance,
} from "./documents";
import { recordSpaceItem } from "./item-records";
import { SHARE_TEXT_MAX, SHARE_TITLE_MAX } from "./limits";
import { firstName, logSpaceEvent } from "./log";
import { addSharedItem, removeSharedItem } from "./shared-memory";

// Shared memory, one explicit share at a time: the document goes into the
// space's memory under a stable id, its id and who put it there into
// office_space_item, and the log gets a line. The memory is the app's own
// (shared-memory.ts), or the space's HydraDB collection where the site has one.

export { forgetSpaceItems, recordSpaceItem } from "./item-records";
export { SHARE_TEXT_MAX, SHARE_TITLE_MAX };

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
    company: membership.space.company,
    at,
  };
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
  const document = {
    id: hydraId,
    kind,
    title,
    text: text.slice(0, SHARE_TEXT_MAX),
    provenance,
  };
  const item = { kind, botId: params.botId ?? null, label: title };
  let id: string;
  if (isHydraConfigured()) {
    const result = await hydraIngestTextDocument({
      collection: spaceCollection(params.membership),
      source: renderSpaceDocument(document),
    });
    if (result.status === "failed") {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: `Couldn't share that: ${result.error ?? "unknown error"}`,
      });
    }
    ({ id } = await recordSpaceItem({
      ...item,
      spaceId: space.id,
      hydraId,
      userId,
    }));
  } else {
    ({ id } = await addSharedItem({
      membership: params.membership,
      document: storedSpaceDocument(document),
      item,
    }));
  }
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
  return { id, hydraId };
}

// A file into the space's HydraDB collection. HydraDB parses the file itself,
// so unlike a note it carries no provenance header in its text: who shared it
// and where rides in its metadata instead, as on every other space document.
async function uploadToCollection(params: {
  membership: SpaceMembership;
  hydraId: string;
  file: File;
  provenance: SpaceProvenance;
}): Promise<{ id: string }> {
  const { membership, hydraId, file } = params;
  let result: Awaited<ReturnType<typeof hydraIngestKnowledgeFile>>;
  try {
    result = await hydraIngestKnowledgeFile({
      id: hydraId,
      collection: spaceCollection(membership),
      file,
      fileName: file.name,
      additionalMetadata: spaceMetadata(params.provenance, "file", ""),
    });
  } catch (error) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: `Couldn't add that file: ${error instanceof Error ? error.message : "unknown error"}`,
    });
  }
  if (result.status === "failed") {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: `Couldn't add that file: ${result.error ?? "unknown error"}`,
    });
  }
  return recordSpaceItem({
    spaceId: membership.space.id,
    hydraId,
    kind: "file",
    userId: membership.userId,
    label: file.name,
  });
}

// The text of a file into the built-in memory; the file itself isn't kept.
async function saveFileText(params: {
  membership: SpaceMembership;
  hydraId: string;
  file: File;
  provenance: SpaceProvenance;
}): Promise<{ id: string; clipped: boolean }> {
  const { file } = params;
  let extracted: Awaited<ReturnType<typeof extractFileText>>;
  try {
    extracted = await extractFileText({
      name: file.name,
      type: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
  } catch (error) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        error instanceof Error ? error.message : "That file couldn't be read.",
    });
  }
  const saved = await addSharedItem({
    membership: params.membership,
    document: storedSpaceDocument({
      id: params.hydraId,
      kind: "file",
      title: file.name,
      text: extracted.text,
      provenance: params.provenance,
    }),
    item: { kind: "file", label: file.name },
  });
  return { id: saved.id, clipped: saved.clipped || extracted.clipped };
}

// A file a member uploads into the space. `clipped`: it was too long, so only
// its beginning was kept.
export async function uploadFileToSpace(params: {
  membership: SpaceMembership;
  file: File;
  now?: Date;
}): Promise<{ id: string; hydraId: string; clipped: boolean }> {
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
  const upload = { membership: params.membership, hydraId, file, provenance };
  const { id, clipped } = isHydraConfigured()
    ? { ...(await uploadToCollection(upload)), clipped: false }
    : await saveFileText(upload);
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
  return { id, hydraId, clipped };
}

// The newest `limit` of what the space's memory lists, and how many there are.
// Without `botLines` only what people put there: a busy bot buries it.
export async function listSpaceItems(
  membership: SpaceMembership,
  { limit, botLines }: { limit: number; botLines: boolean },
) {
  const where = {
    spaceId: membership.space.id,
    ...(botLines ? {} : { kind: { not: "bot_line" } }),
  };
  const total = await db.officeSpaceItem.count({ where });
  const rows = await db.officeSpaceItem.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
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
  const items = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    label: r.label,
    botId: r.botId,
    ownerUserId: r.userId,
    ownerName: nameOf.get(r.userId) ?? "Someone",
    mine: r.userId === membership.userId,
    createdAt: r.createdAt.toISOString(),
  }));
  return { items, total };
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
    }).catch((error: unknown) => {
      // Not there, which is what was asked for.
      if (!(error instanceof HydraError && error.status === 404)) throw error;
    });
  }
  await removeSharedItem({ membership: params.membership, item });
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
