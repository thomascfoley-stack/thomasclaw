import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<{ user: { id: string } } | null>>(),
  findInstance:
    vi.fn<() => Promise<{ id: string; incognitoMode: boolean } | null>>(),
  findConversation:
    vi.fn<
      (args: {
        where: Record<string, unknown>;
      }) => Promise<{ id: string; activeRunStartedAt: Date | null } | null>
    >(),
}));

vi.mock("~/server/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.findInstance },
    conversation: { findFirst: mocks.findConversation },
  },
}));
vi.mock("~/server/api/routers/trustclaw/agent/run-registry", () => ({
  runIsFresh: () => true,
}));
vi.mock("~/server/api/routers/trustclaw/agent/steer", () => ({
  steerContent: vi.fn(),
}));

import { POST } from "./route";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getSession.mockResolvedValue({ user: { id: "user_1" } });
  mocks.findInstance.mockResolvedValue({ id: "inst_1", incognitoMode: false });
});

describe("POST /api/chat/steer", () => {
  it("refuses a deleted agent's thread like a missing one", async () => {
    mocks.findConversation.mockResolvedValue(null);

    const res = await POST(
      new Request("http://localhost/api/chat/steer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: "lena", text: "Also check X" }),
      }),
    );

    expect(res.status).toBe(404);
    expect(mocks.findConversation.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "lena", instanceId: "inst_1", deletedAt: null },
    });
  });
});
