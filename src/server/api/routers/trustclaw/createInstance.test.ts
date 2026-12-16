import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  create: vi.fn(),
  updateUsers: vi.fn(),
  updateSetup: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("~/server/clients/anthropic-models", () => ({
  findClaudeModel: () => Promise.resolve({ id: "claude" }),
}));
vi.mock("~/server/company/access", () => ({ isCompanyMember: () => false }));
vi.mock("./setup-prompts", () => ({
  promptsFromSetup: () => Promise.resolve({}),
}));
vi.mock("./agent/resolve-model", () => ({
  assertCompanyModelSelectable: vi.fn(),
  claudeKeyFor: () => null,
}));
vi.mock("~/server/clients/db", () => {
  const tx = {
    composioClawInstance: {
      create: mocks.create,
      update: () => Promise.resolve({}),
    },
    conversation: { create: () => Promise.resolve({ id: "chat_1" }) },
    onboardingState: { updateMany: mocks.updateSetup },
    user: { updateMany: mocks.updateUsers },
  };
  return {
    db: {
      composioClawInstance: { findUnique: mocks.instanceFindUnique },
      $transaction: (run: (client: typeof tx) => unknown) => run(tx),
    },
  };
});

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { createInstance } from "./createInstance";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const caller = createCallerFactory(router({ createInstance }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.instanceFindUnique.mockResolvedValue(null);
  mocks.create.mockResolvedValue({ id: "inst_1", userId: "user_1" });
});

describe("createInstance", () => {
  it("puts an account that is still on UTC in the browser's timezone", async () => {
    await caller.createInstance({ timezone: "America/Los_Angeles" });
    expect(mocks.updateUsers).toHaveBeenCalledWith({
      where: { id: "user_1", timezone: "UTC" },
      data: { timezone: "America/Los_Angeles" },
    });
  });

  it("still makes the agent when the timezone is missing or unknown", async () => {
    for (const input of [{}, { timezone: "Mars/Olympus" }]) {
      expect(await caller.createInstance(input)).toMatchObject({
        id: "inst_1",
      });
    }
    expect(mocks.updateUsers).not.toHaveBeenCalled();
  });

  it("starts with everything that would run by itself off", async () => {
    await caller.createInstance({});
    expect(mocks.create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        smokeBreakEnabled: false,
        standupEnabled: false,
        agentReviewEnabled: false,
      },
    });
  });

  // Otherwise a reload opened the app with the steps after this one skipped.
  it("leaves setup open until its last step", async () => {
    await caller.createInstance({});
    expect(mocks.updateSetup).toHaveBeenCalledWith({
      where: { userId: "user_1" },
      data: { redoRequested: true },
    });
  });
});
