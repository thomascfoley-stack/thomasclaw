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
import {
  getSortingConsent,
  grantSortingConsent,
  revokeSortingConsent,
} from "./sorting-consent";

const row = {
  id: "instance_a",
  anthropicModel: "house/kimi-k3",
  assistantSortingConsentAt: null,
  assistantSortingConsentModel: null,
  user: { name: "Owner Example" },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findUnique.mockResolvedValue(row);
  mocks.update.mockResolvedValue({});
});

describe("inbox sorting consent", () => {
  it("is inactive until granted, and bound to the selected model", async () => {
    await expect(getSortingConsent("user_a")).resolves.toEqual({
      instanceId: "instance_a",
      userName: "Owner Example",
      currentModel: "house/kimi-k3",
      granted: null,
      active: false,
    });
    mocks.findUnique.mockResolvedValue({
      ...row,
      anthropicModel: "claude-sonnet-5-5",
      assistantSortingConsentAt: new Date("2026-10-27T10:00:00Z"),
      assistantSortingConsentModel: "house/kimi-k3",
    });
    await expect(getSortingConsent("user_a")).resolves.toMatchObject({
      granted: { at: "2026-10-27T10:00:00.000Z", model: "house/kimi-k3" },
      active: false,
    });
    expect(mocks.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user_a" } }),
    );
  });

  it("grants only for the model the user was shown", async () => {
    await expect(
      grantSortingConsent("user_a", "claude-sonnet-5-5"),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.update).not.toHaveBeenCalled();
    await expect(
      grantSortingConsent("user_a", "house/kimi-k3"),
    ).resolves.toMatchObject({
      active: true,
      granted: { model: "house/kimi-k3" },
    });
    const call = mocks.update.mock.calls[0]?.[0] as {
      where: { id: string };
      data: {
        assistantSortingConsentAt: Date;
        assistantSortingConsentModel: string;
      };
    };
    expect(call.where).toEqual({ id: "instance_a" });
    expect(call.data.assistantSortingConsentModel).toBe("house/kimi-k3");
    expect(call.data.assistantSortingConsentAt).toBeInstanceOf(Date);
  });

  it("revokes by clearing both columns", async () => {
    await expect(revokeSortingConsent("user_a")).resolves.toMatchObject({
      granted: null,
      active: false,
    });
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: "instance_a" },
      data: {
        assistantSortingConsentAt: null,
        assistantSortingConsentModel: null,
      },
    });
  });

  it("refuses a user without an instance", async () => {
    mocks.findUnique.mockResolvedValue(null);
    await expect(getSortingConsent("user_a")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
