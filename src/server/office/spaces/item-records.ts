import "server-only";
import { db } from "~/server/clients/db";
import type { MemoryClient } from "~/server/memory";
import type { SpaceItemKind } from "./documents";

// The rows that list what a space's memory holds, and who put it there. The
// content is in the memory itself, under the same id.

const LABEL_MAX = 120;

export function itemLabel(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX);
}

export type SpaceItemRecord = {
  spaceId: string;
  hydraId: string;
  kind: SpaceItemKind;
  userId: string;
  botId?: string | null;
  label: string;
};

export async function recordSpaceItem(
  params: SpaceItemRecord,
  client: MemoryClient = db,
): Promise<{ id: string; userId: string }> {
  const label = itemLabel(params.label);
  return client.officeSpaceItem.upsert({
    where: {
      spaceId_hydraId: { spaceId: params.spaceId, hydraId: params.hydraId },
    },
    create: { ...params, botId: params.botId ?? null, label },
    update: { label },
    select: { id: true, userId: true },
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
