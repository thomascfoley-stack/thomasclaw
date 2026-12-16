import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "~/generated/prisma/client";

vi.mock("~/server/clients/db", () => ({ db: {} }));
vi.mock("~/server/clients/qstash", () => ({}));

import { syncJobSwitch } from "./job-switch";

const instance = vi.fn();
const space = vi.fn();
const client = {
  composioClawInstance: { update: instance },
  officeSpace: { update: space },
} as unknown as Prisma.TransactionClient;
const job = (kind: string, spaceId: string | null = null) => ({
  kind,
  instanceId: "inst_1",
  spaceId,
});

beforeEach(() => vi.clearAllMocks());

describe("syncJobSwitch", () => {
  it.each([
    ["agent_standup", { standupEnabled: false }],
    ["agent_weekly_review", { agentReviewEnabled: false }],
    ["office_smoke_break", { smokeBreakEnabled: false }],
  ])("moves the switch behind %s", async (kind, data) => {
    await syncJobSwitch(client, job(kind), false);
    expect(instance).toHaveBeenCalledWith({ where: { id: "inst_1" }, data });
    expect(space).not.toHaveBeenCalled();
  });

  it("moves a space's own switch, not its owner's", async () => {
    await syncJobSwitch(client, job("office_space_smoke_break", "space_1"), true);
    expect(space).toHaveBeenCalledWith({
      where: { id: "space_1" },
      data: { smokeBreakEnabled: true },
    });
    expect(instance).not.toHaveBeenCalled();
  });

  it("leaves everything alone for an ordinary task", async () => {
    await syncJobSwitch(client, job("agent"), false);
    expect(instance).not.toHaveBeenCalled();
    expect(space).not.toHaveBeenCalled();
  });
});
