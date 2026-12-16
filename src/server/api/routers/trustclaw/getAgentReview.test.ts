import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instance: vi.fn(),
  job: vi.fn(),
}));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.instance },
    conversation: {
      findFirst: () =>
        Promise.resolve({ id: "conv_1", agentInstructions: null }),
    },
    cronJob: { findFirst: mocks.job },
    agentScorecard: { findMany: () => Promise.resolve([]) },
    agentInstructionProposal: { findMany: () => Promise.resolve([]) },
  },
}));

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { getAgentReview } from "./getAgentReview";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const caller = createCallerFactory(router({ getAgentReview }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

const isOn = async (setting: boolean, job: { enabled: boolean } | null) => {
  mocks.instance.mockResolvedValue({
    id: "inst_1",
    agentReviewEnabled: setting,
    user: { timezone: "UTC" },
  });
  mocks.job.mockResolvedValue(job);
  return (await caller.getAgentReview({ conversationId: "conv_1" }))
    .weeklyReviewOn;
};

beforeEach(() => vi.resetAllMocks());

describe("whether an agent's panel says the weekly review is on", () => {
  it("is off on a new account, which has no job for it", async () => {
    expect(await isOn(false, null)).toBe(false);
  });

  it("follows the job once there is one", async () => {
    expect(await isOn(true, { enabled: true })).toBe(true);
    // Paused after failing: the setting still says on.
    expect(await isOn(true, { enabled: false })).toBe(false);
  });
});
