import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(),
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: {
      findUnique: mocks.findUnique,
      update: mocks.update,
    },
  },
}));
import { getPrepConsent, grantPrepConsent, revokePrepConsent } from "./consent";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findUnique.mockResolvedValue({
    id: "instance_a",
    anthropicModel: "house/kimi-k3",
    assistantPrepConsentAt: null,
    assistantPrepConsentModel: null,
  });
  mocks.update.mockResolvedValue({});
});

describe("meeting prep consent", () => {
  it("is inactive until granted, and bound to the selected model", async () => {
    await expect(getPrepConsent("user_a")).resolves.toMatchObject({
      instanceId: "instance_a",
      currentModel: "house/kimi-k3",
      granted: null,
      active: false,
    });
    mocks.findUnique.mockResolvedValue({
      id: "instance_a",
      anthropicModel: "claude-sonnet-5-5",
      assistantPrepConsentAt: new Date("2026-10-21T10:00:00Z"),
      assistantPrepConsentModel: "house/kimi-k3",
    });
    await expect(getPrepConsent("user_a")).resolves.toMatchObject({
      granted: { at: "2026-10-21T10:00:00.000Z", model: "house/kimi-k3" },
      active: false,
    });
    expect(mocks.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user_a" } }),
    );
  });

  it("grants only for the model the user was shown", async () => {
    await expect(
      grantPrepConsent("user_a", "claude-sonnet-5-5"),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.update).not.toHaveBeenCalled();
    const granted = await grantPrepConsent("user_a", "house/kimi-k3");
    expect(granted).toMatchObject({
      active: true,
      granted: { model: "house/kimi-k3" },
    });
    const call = mocks.update.mock.calls[0]?.[0] as {
      where: { id: string };
      data: { assistantPrepConsentAt: Date; assistantPrepConsentModel: string };
    };
    expect(call.where).toEqual({ id: "instance_a" });
    expect(call.data.assistantPrepConsentModel).toBe("house/kimi-k3");
    expect(call.data.assistantPrepConsentAt).toBeInstanceOf(Date);
  });

  it("revokes by clearing both columns", async () => {
    await expect(revokePrepConsent("user_a")).resolves.toMatchObject({
      granted: null,
      active: false,
    });
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: "instance_a" },
      data: { assistantPrepConsentAt: null, assistantPrepConsentModel: null },
    });
  });

  it("refuses an account without an instance", async () => {
    mocks.findUnique.mockResolvedValue(null);
    await expect(getPrepConsent("user_a")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
