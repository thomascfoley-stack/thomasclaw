import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ conversationFindMany: vi.fn() }));

vi.mock("~/server/clients/db", () => ({
  db: { conversation: { findMany: mocks.conversationFindMany } },
}));
vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => false,
  hydraCollectionFor: (id: string) => id,
  hydraIngestTextDocument: vi.fn(),
}));

import { listTeamAgents, ownerFirstName } from "./team";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.conversationFindMany.mockResolvedValue([]);
});

describe("listTeamAgents", () => {
  it("leaves deleted agents off the team, so standups, scorecards and proposals skip them", async () => {
    await listTeamAgents("inst_1");
    expect(mocks.conversationFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: { instanceId: "inst_1", isAgent: true, deletedAt: null },
    });
  });
});

describe("ownerFirstName", () => {
  it("uses the first name, or a neutral fallback", () => {
    expect(ownerFirstName("Thomas Example")).toBe("Thomas");
    expect(ownerFirstName("  ")).toBe("the user");
    expect(ownerFirstName(null)).toBe("the user");
  });
});
