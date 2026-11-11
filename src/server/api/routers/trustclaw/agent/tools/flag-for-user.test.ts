import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findFirst: vi.fn(), create: vi.fn() }));
vi.mock("~/server/clients/db", () => ({
  db: { agentFlag: { findFirst: mocks.findFirst, create: mocks.create } },
}));

import { createFlagForUserTool } from "./flag-for-user";

function flag(title: string, detail?: string) {
  const tool = createFlagForUserTool("inst_1", "c1");
  if (!tool.execute) throw new Error("flag_for_user has no execute");
  return tool.execute({ title, detail }, { toolCallId: "t", messages: [] });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findFirst.mockResolvedValue(null);
  mocks.create.mockResolvedValue({ id: "f1" });
});

describe("flag_for_user", () => {
  it("files the flag under the agent's own thread and account", async () => {
    const result = await flag(" Reply to DJ ", "Draft is in Gmail.");
    expect(mocks.create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        instanceId: "inst_1",
        conversationId: "c1",
        title: "Reply to DJ",
        detail: "Draft is in Gmail.",
      },
    });
    expect(result).toMatchObject({ flagged: true, alreadyOpen: false });
  });

  it("does not file the same open flag twice", async () => {
    mocks.findFirst.mockResolvedValue({ id: "f0" });
    const result = await flag("Reply to DJ");
    expect(mocks.create).not.toHaveBeenCalled();
    expect(result).toMatchObject({ id: "f0", alreadyOpen: true });
  });
});
