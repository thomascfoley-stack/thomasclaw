import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  configured: true,
  storeMemory: vi.fn(),
}));

vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => mocks.configured,
}));
vi.mock("./tools/hydra-memory", () => ({
  MAX_MEMORY_CHARS: 8000,
  storeMemory: mocks.storeMemory,
}));

import type { TurnPart } from "../activity-memory";
import {
  ROOM_DECISION_ORIGIN,
  isRoomDecisionId,
  roomDecisionFromTurn,
  roomDecisionHydraId,
  saveRoomDecision,
} from "./room-decision";

const at = new Date("2026-11-10T14:02:00Z");

function answer(agent: string, reply: string): TurnPart {
  return {
    type: "dynamic-tool",
    toolName: "ask_agent",
    input: { agent, message: "q" },
    output: { asked: true, agent, agentId: `c_${agent}`, reply },
  };
}
const wrapUp: TurnPart = {
  type: "text",
  text: "Both agree: ship Friday. I recommend telling Acme today.",
};
const turn = {
  roomName: "Launch",
  userText: "Can we ship Friday?",
  parts: [
    answer("Scout", "QA is green."),
    answer("Atlas", "Docs are ready."),
    wrapUp,
  ],
  at,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.configured = true;
  mocks.storeMemory.mockResolvedValue("id");
});

describe("roomDecisionFromTurn", () => {
  it("keeps the wrap-up with the room, the date and who said what", () => {
    const decision = roomDecisionFromTurn(turn);
    expect(decision?.members).toEqual(["Scout", "Atlas"]);
    expect(decision?.text).toBe(
      [
        'Decision in the room "Launch" on 2026-11-10, with Scout, Atlas: Both agree: ship Friday. I recommend telling Acme today.',
        "The user asked: Can we ship Friday?",
        "Scout said: QA is green.",
        "Atlas said: Docs are ready.",
      ].join("\n"),
    );
  });

  it("decides nothing when no member answered", () => {
    const failed: TurnPart = {
      type: "dynamic-tool",
      toolName: "ask_agent",
      input: {},
      output: { asked: false, error: "busy" },
    };
    const interrupted: TurnPart = {
      type: "dynamic-tool",
      toolName: "ask_agent",
      input: {},
      errorText: "interrupted",
    };
    expect(roomDecisionFromTurn({ ...turn, parts: [wrapUp] })).toBeNull();
    expect(
      roomDecisionFromTurn({ ...turn, parts: [failed, interrupted, wrapUp] }),
    ).toBeNull();
  });

  it("keeps the members' answers when the room added nothing of its own", () => {
    const decision = roomDecisionFromTurn({
      ...turn,
      parts: [answer("Scout", "QA is green.")],
    });
    expect(decision?.text).toContain("Discussion in the room");
    expect(decision?.text).toContain("Scout said: QA is green.");
    expect(decision?.members).toEqual(["Scout"]);
  });

  it("decides nothing when no member answered", () => {
    expect(
      roomDecisionFromTurn({ ...turn, parts: [{ type: "text", text: "Hi." }] }),
    ).toBeNull();
  });

  it("ignores other tools' results that look like answers", () => {
    const other: TurnPart = {
      type: "dynamic-tool",
      toolName: "delegate_to_agent",
      input: {},
      output: { asked: true, agent: "Scout", reply: "x" },
    };
    expect(
      roomDecisionFromTurn({ ...turn, parts: [other, wrapUp] }),
    ).toBeNull();
  });

  it("stays inside a memory's size however long the answers are", () => {
    const decision = roomDecisionFromTurn({
      ...turn,
      parts: [
        ...Array.from({ length: 6 }, (_, i) =>
          answer(`A${i}`, "x".repeat(5000)),
        ),
        { type: "text", text: "y".repeat(9000) },
      ],
    });
    expect(decision?.text.length).toBeLessThanOrEqual(8000);
  });
});

describe("saveRoomDecision", () => {
  const save = {
    instanceId: "inst_1",
    roomId: "croom",
    roomName: "Launch",
    assistantMessageId: "m1",
    userText: turn.userText,
    parts: turn.parts,
    at,
  };

  it("stores one General memory with where it came from, under a stable id", async () => {
    await expect(saveRoomDecision(save)).resolves.toBe(true);
    expect(mocks.storeMemory).toHaveBeenCalledTimes(1);
    const [instanceId, text, bucket, options] = mocks.storeMemory.mock
      .calls[0] as [string, string, string, { id: string; metadata: object }];
    expect(instanceId).toBe("inst_1");
    expect(text).toContain('Decision in the room "Launch"');
    // General is in every agent's recall, so every member finds it.
    expect(bucket).toBe("general");
    expect(options.id).toBe(roomDecisionHydraId("croom", "m1"));
    expect(isRoomDecisionId(options.id)).toBe(true);
    expect(options.metadata).toEqual({
      origin: ROOM_DECISION_ORIGIN,
      source: "room:croom",
      authorized_at: at.toISOString(),
    });
  });

  it("stores nothing for a turn that decided nothing, or without HydraDB", async () => {
    await expect(saveRoomDecision({ ...save, parts: [wrapUp] })).resolves.toBe(
      false,
    );
    mocks.configured = false;
    await expect(saveRoomDecision(save)).resolves.toBe(false);
    expect(mocks.storeMemory).not.toHaveBeenCalled();
  });

  it("never throws when the save fails", async () => {
    mocks.storeMemory.mockRejectedValue(new Error("HydraDB down"));
    await expect(saveRoomDecision(save)).resolves.toBe(false);
  });
});
