import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  findFirst: vi.fn(),
  update: vi.fn(),
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    message: {
      findMany: mocks.findMany,
      findFirst: mocks.findFirst,
      update: mocks.update,
    },
  },
}));

import {
  STEER_PART,
  hasPendingSteers,
  steerContent,
  steerText,
  takePendingSteers,
  isAddition,
  isPending,
  takenIn,
  withInjections,
} from "./steer";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.update.mockResolvedValue({});
});

describe("steer content", () => {
  it("marks an addition as pending and reads its text back", () => {
    const content = steerContent("also cc Dana");
    expect(content).toContainEqual({ type: STEER_PART });
    expect(steerText(content)).toBe("also cc Dana");
  });

  it("stays an addition once it is taken in", () => {
    const taken = takenIn(steerContent("also cc Dana"));
    expect(steerText(taken)).toBe("also cc Dana");
    expect([isPending(taken), isAddition(taken)]).toEqual([false, true]);
    expect(isAddition([{ type: "text", text: "Hi" }])).toBe(false);
  });
});

describe("withInjections", () => {
  it("puts each addition back where it arrived, on every step", () => {
    const injections = [
      { at: 2, message: "ADD-1" },
      { at: 2, message: "ADD-2" },
      { at: 4, message: "ADD-3" },
    ];
    expect(withInjections(["u", "a1", "t1", "a2"], injections)).toEqual([
      "u",
      "a1",
      "ADD-1",
      "ADD-2",
      "t1",
      "a2",
      "ADD-3",
    ]);
    expect(
      withInjections(["u", "a1", "t1", "a2", "t2", "a3"], injections),
    ).toEqual(["u", "a1", "ADD-1", "ADD-2", "t1", "a2", "ADD-3", "t2", "a3"]);
  });

  it("returns the same list when there is nothing to add", () => {
    const messages = ["u", "a"];
    expect(withInjections(messages, [])).toBe(messages);
  });
});

describe("takePendingSteers", () => {
  const replyAt = new Date("2026-11-10T10:00:10.000Z");

  it("looks only at this conversation's pending user rows", async () => {
    mocks.findFirst.mockResolvedValue(null);
    await hasPendingSteers("c1");
    expect(mocks.findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: {
        conversationId: "c1",
        role: "user",
        content: { array_contains: [{ type: STEER_PART }] },
      },
    });
  });

  it("clears the mark and moves a late addition to just before the reply", async () => {
    mocks.findMany.mockResolvedValue([
      {
        id: "m1",
        content: steerContent("first"),
        createdAt: new Date("2026-11-10T10:00:30.000Z"),
      },
      {
        id: "m2",
        content: steerContent("second"),
        createdAt: new Date("2026-11-10T10:00:40.000Z"),
      },
    ]);
    mocks.findFirst.mockResolvedValue({
      createdAt: new Date("2026-11-10T10:00:00.000Z"),
    });

    expect(await takePendingSteers("c1", { replyRowAt: replyAt })).toEqual([
      "first",
      "second",
    ]);

    type Update = { data: { content: object[]; createdAt?: Date } };
    const updates = (mocks.update.mock.calls as Array<[Update]>).map(
      ([arg]) => arg.data,
    );
    expect(updates[0]?.content).toEqual(takenIn(steerContent("first")));
    const [first, second] = updates.map((data) => data.createdAt?.getTime());
    expect(first).toBeLessThan(replyAt.getTime());
    expect(second).toBeLessThan(replyAt.getTime());
    expect(first).toBeLessThan(second ?? 0);
    expect(first).toBeGreaterThan(
      new Date("2026-11-10T10:00:00.000Z").getTime(),
    );
  });

  it("leaves rows in place when they were loaded with the transcript", async () => {
    mocks.findMany.mockResolvedValue([
      {
        id: "m1",
        content: steerContent("loaded"),
        createdAt: new Date("2026-11-10T10:00:30.000Z"),
      },
    ]);
    expect(await takePendingSteers("c1")).toEqual(["loaded"]);
    expect(mocks.findFirst).not.toHaveBeenCalled();
    type Update = { data: { createdAt?: Date; memoryOff?: boolean } };
    const data = (mocks.update.mock.calls as Array<[Update]>)[0]?.[0].data;
    expect(data?.createdAt).toBeUndefined();
    expect(data).not.toHaveProperty("memoryOff");
  });

  it("keeps additions to a run with memory off out of memory", async () => {
    mocks.findMany.mockResolvedValue([
      { id: "m1", content: steerContent("also this"), createdAt: new Date() },
    ]);
    await takePendingSteers("c1", { memoryOff: true });
    expect(mocks.update.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "m1" },
      data: { memoryOff: true },
    });
  });
});
