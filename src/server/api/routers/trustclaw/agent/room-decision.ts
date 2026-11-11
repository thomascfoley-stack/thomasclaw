import moment from "moment-timezone";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { DEFAULT_MEMORY_BUCKET } from "../memory-buckets";
import type { TurnPart } from "../activity-memory";
import { MAX_MEMORY_CHARS, storeMemory } from "./tools/hydra-memory";

// A room (a chat with memberIds) asks its members and adds a wrap-up. When a
// turn ends with members having answered, that wrap-up is the room's
// decision: one memory in General, which every agent's recall covers, with
// where it came from (the room, who said what, the date). HydraDB only.

export const ROOM_DECISION_ORIGIN = "room_decision";
const ID_PREFIX = "roomdec_";
const QUESTION_MAX = 400;
const WRAP_UP_MAX = 2500;
const SAID_MAX = 700;

export type RoomDecision = {
  // The memory's text: provenance first, then the wrap-up, then who said what.
  text: string;
  members: string[];
};

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function roomDecisionHydraId(
  roomId: string,
  assistantMessageId: string,
): string {
  return `${ID_PREFIX}${roomId}_${assistantMessageId}`;
}

export function isRoomDecisionId(sourceId: string | undefined): boolean {
  return Boolean(sourceId?.startsWith(ID_PREFIX));
}

type MemberAnswer = { agent: string; said: string };

function memberAnswers(parts: TurnPart[]): MemberAnswer[] {
  const answers: MemberAnswer[] = [];
  for (const part of parts) {
    if (part.type !== "dynamic-tool" || part.toolName !== "ask_agent") continue;
    const output = part.output;
    if (output?.asked !== true) continue;
    const { agent, reply } = output;
    if (typeof agent !== "string" || typeof reply !== "string") continue;
    if (!agent.trim() || !reply.trim()) continue;
    answers.push({ agent: agent.trim(), said: reply });
  }
  return answers;
}

// Null when the turn decided nothing: no member answered, or the room added
// no wrap-up of its own.
export function roomDecisionFromTurn(turn: {
  roomName: string;
  userText: string;
  parts: TurnPart[];
  at: Date;
}): RoomDecision | null {
  const answers = memberAnswers(turn.parts);
  if (answers.length === 0) return null;
  const wrapUp = turn.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")
    .trim();
  if (!wrapUp) return null;

  const members = [...new Set(answers.map((answer) => answer.agent))];
  const room = turn.roomName.trim() || "Room";
  const date = moment.utc(turn.at).format("YYYY-MM-DD");
  const question = clip(turn.userText, QUESTION_MAX);
  const lines = [
    `Decision in the room "${room}" on ${date}, with ${members.join(", ")}: ${clip(wrapUp, WRAP_UP_MAX)}`,
    question ? `The user asked: ${question}` : null,
    ...answers.map(
      (answer) => `${answer.agent} said: ${clip(answer.said, SAID_MAX)}`,
    ),
  ].filter((line): line is string => line !== null);
  return { text: lines.join("\n").slice(0, MAX_MEMORY_CHARS), members };
}

// Never throws: a room's reply has already been sent when this runs.
export async function saveRoomDecision(turn: {
  instanceId: string;
  roomId: string;
  roomName: string;
  assistantMessageId: string;
  userText: string;
  parts: TurnPart[];
  at?: Date;
}): Promise<boolean> {
  if (!isHydraConfigured()) return false;
  const at = turn.at ?? new Date();
  const decision = roomDecisionFromTurn({
    roomName: turn.roomName,
    userText: turn.userText,
    parts: turn.parts,
    at,
  });
  if (!decision) return false;
  try {
    await storeMemory(turn.instanceId, decision.text, DEFAULT_MEMORY_BUCKET, {
      id: roomDecisionHydraId(turn.roomId, turn.assistantMessageId),
      metadata: {
        origin: ROOM_DECISION_ORIGIN,
        source: `room:${turn.roomId}`,
        authorized_at: at.toISOString(),
      },
    });
    return true;
  } catch (error) {
    console.error(
      `[room-decision] couldn't save the decision of room ${turn.roomId}: ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
    return false;
  }
}
