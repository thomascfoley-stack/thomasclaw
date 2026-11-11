import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  configured: true,
  instanceFindUnique: vi.fn(),
  conversationFindFirst: vi.fn(),
  profileFindUnique: vi.fn(),
  readAgentProfiles: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => mocks.configured,
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.instanceFindUnique },
    conversation: { findFirst: mocks.conversationFindFirst },
    agentProfile: { findUnique: mocks.profileFindUnique },
  },
}));
vi.mock("./agent/agent-profile-service", () => ({
  readAgentProfiles: mocks.readAgentProfiles,
}));

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { getAgentProfile } from "./getAgentProfile";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const caller = createCallerFactory(router({ getAgentProfile }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});
const refreshedAt = new Date("2026-11-10T09:00:00Z");
const get = () => caller.getAgentProfile({ conversationId: "c1" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.configured = true;
  mocks.instanceFindUnique.mockResolvedValue({ id: "inst_1" });
  mocks.conversationFindFirst.mockResolvedValue({ id: "c1" });
  mocks.profileFindUnique.mockResolvedValue({ refreshedAt });
  mocks.readAgentProfiles.mockResolvedValue(
    new Map([
      ["c1", { text: "Finance owns invoices.", relevance: 0.5 }],
      ["c2", { text: "Legal reviews contracts.", relevance: 0.9 }],
    ]),
  );
});

describe("getAgentProfile", () => {
  it("shows the agent's profile as HydraDB holds it", async () => {
    await expect(get()).resolves.toEqual({
      text: "Finance owns invoices.",
      refreshedAt,
      state: "ready",
    });
    expect(mocks.readAgentProfiles).toHaveBeenCalledWith("inst_1");
  });

  it("reads nothing for a chat that isn't the caller's own named agent", async () => {
    mocks.conversationFindFirst.mockResolvedValue(null);
    await expect(
      caller.getAgentProfile({ conversationId: "c_other" }),
    ).resolves.toBeNull();
    expect(mocks.conversationFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: {
        id: "c_other",
        instanceId: "inst_1",
        isAgent: true,
        deletedAt: null,
      },
    });
    expect(mocks.readAgentProfiles).not.toHaveBeenCalled();
    expect(mocks.profileFindUnique).not.toHaveBeenCalled();
  });

  it("reads nothing without an account or without HydraDB", async () => {
    mocks.instanceFindUnique.mockResolvedValue(null);
    await expect(get()).resolves.toBeNull();
    mocks.configured = false;
    await expect(get()).resolves.toBeNull();
    expect(mocks.readAgentProfiles).not.toHaveBeenCalled();
  });

  it("tells a profile still being indexed from one never written", async () => {
    mocks.readAgentProfiles.mockResolvedValue(new Map());
    await expect(get()).resolves.toMatchObject({ text: null, state: "writing" });

    mocks.profileFindUnique.mockResolvedValue(null);
    await expect(get()).resolves.toEqual({
      text: null,
      refreshedAt: null,
      state: "none",
    });
  });

  it("says so when HydraDB didn't answer", async () => {
    mocks.readAgentProfiles.mockRejectedValue(new Error("HydraDB down"));
    await expect(get()).resolves.toEqual({
      text: null,
      refreshedAt,
      state: "unavailable",
    });
  });
});
