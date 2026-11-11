import "server-only";
import { db } from "~/server/clients/db";
import {
  hydraCollectionFor,
  hydraIngestAppKnowledge,
  isHydraConfigured,
} from "~/server/clients/hydradb";

// Who is on the team: the user's named agents, the same set and order the
// roster lists (createAgent / updateAgent mark a chat isAgent).
export function listTeamAgents(instanceId: string) {
  return db.conversation.findMany({
    where: {
      instanceId,
      isAgent: true,
      kind: "chat",
      isQuick: false,
      memberIds: { isEmpty: true },
    },
    select: {
      id: true,
      title: true,
      agentRole: true,
      agentInstructions: true,
      lastMessageAt: true,
    },
    orderBy: [
      { agentOrder: { sort: "asc", nulls: "last" } },
      { title: "asc" },
      { id: "asc" },
    ],
  });
}

export type TeamAgent = Awaited<ReturnType<typeof listTeamAgents>>[number];

export function ownerFirstName(name: string | null | undefined): string {
  const first = name?.trim().split(/\s+/)[0];
  if (!first) return "the user";
  return first;
}

// One Needs-you item from an agent, unless the same title is still open
// (the flag_for_user tool's rule).
export async function raiseAgentFlag(params: {
  instanceId: string;
  conversationId: string;
  title: string;
  detail: string | null;
}): Promise<boolean> {
  const title = params.title.trim();
  const open = await db.agentFlag.findFirst({
    where: { conversationId: params.conversationId, resolvedAt: null, title },
    select: { id: true },
  });
  if (open) return false;
  await db.agentFlag.create({
    data: {
      instanceId: params.instanceId,
      conversationId: params.conversationId,
      title,
      detail: params.detail,
    },
  });
  return true;
}

// A copy in the user's knowledge corpus, so hydra_search finds standups
// and reviews. Never throws; the row in Neon is the record.
export function mirrorTeamRecord(
  instanceId: string,
  record: {
    id: string;
    type: string;
    title: string;
    text: string;
    metadata: Record<string, string>;
  },
): void {
  if (!isHydraConfigured()) return;
  void hydraIngestAppKnowledge({
    collection: hydraCollectionFor(instanceId),
    source: {
      id: record.id,
      type: record.type,
      title: record.title.slice(0, 160),
      timestamp: new Date().toISOString(),
      text: record.text.slice(0, 24_000),
      additionalMetadata: record.metadata,
    },
  }).catch((error: Error) => {
    console.error(
      `[agents] couldn't mirror ${record.id} into HydraDB: ${error.message}`,
    );
  });
}
