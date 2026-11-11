import "server-only";
import { db } from "~/server/clients/db";
import { stampFromDefaults } from "~/server/api/routers/trustclaw/agent/chat-agent";
import { listTeamAgents } from "../team";

export const STANDUP_ROOM_TITLE = "Standup";

export function sameMembers(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

// The "Standup" room: a group chat whose members are all of the user's
// agents. Created on the first standup (create: true); every agent save,
// agent deletion and standup brings its members in step. A room the user
// deleted is made again by the next standup.
export async function syncStandupRoom(
  instanceId: string,
  options: { create: boolean },
): Promise<{ id: string } | null> {
  const instance = await db.composioClawInstance.findUnique({
    where: { id: instanceId },
    select: {
      standupConversationId: true,
      activePersonalityId: true,
      activeMemoryBucket: true,
    },
  });
  if (!instance) return null;
  const agentIds = (await listTeamAgents(instanceId)).map((agent) => agent.id);
  const room = instance.standupConversationId
    ? await db.conversation.findFirst({
        where: { id: instance.standupConversationId, instanceId },
        select: { id: true, memberIds: true },
      })
    : null;

  if (!room) {
    if (!options.create || agentIds.length === 0) return null;
    const created = await db.conversation.create({
      data: {
        instanceId,
        title: STANDUP_ROOM_TITLE,
        memberIds: agentIds,
        ...stampFromDefaults(instance),
      },
      select: { id: true },
    });
    await db.composioClawInstance.update({
      where: { id: instanceId },
      data: { standupConversationId: created.id },
    });
    return created;
  }
  // With no agents left the room keeps its last members rather than
  // turning into an ordinary chat.
  if (agentIds.length > 0 && !sameMembers(room.memberIds, agentIds)) {
    await db.conversation.update({
      where: { id: room.id },
      data: { memberIds: agentIds },
    });
  }
  return { id: room.id };
}

// For agent saves and deletions: never creates the room, never throws.
export function syncStandupRoomMembers(instanceId: string): void {
  void syncStandupRoom(instanceId, { create: false }).catch((error: Error) =>
    console.error(`[standup] couldn't sync the room's members: ${error.message}`),
  );
}
