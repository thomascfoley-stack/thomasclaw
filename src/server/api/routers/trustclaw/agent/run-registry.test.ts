import { beforeEach, describe, expect, it, vi } from "vitest";

const findUnique = vi.hoisted(() => vi.fn());
vi.mock("~/server/clients/db", () => ({
  db: { conversation: { findUnique } },
}));

import { waitForRunEnd } from "./run-registry";

const claimedAt = new Date("2026-10-20T12:00:00.000Z");

beforeEach(() => {
  findUnique.mockReset();
});

describe("waitForRunEnd", () => {
  it("resolves once the run releases its claim", async () => {
    findUnique
      .mockResolvedValueOnce({ activeRunStartedAt: claimedAt })
      .mockResolvedValueOnce({ activeRunStartedAt: null });

    expect(await waitForRunEnd("conv_1", claimedAt, 5_000)).toBe(true);
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it("treats a successor's claim as the stopped run having ended", async () => {
    findUnique.mockResolvedValue({
      activeRunStartedAt: new Date("2026-10-20T12:00:09.000Z"),
    });

    expect(await waitForRunEnd("conv_1", claimedAt, 5_000)).toBe(true);
  });

  it("gives up after the timeout while the run still holds the claim", async () => {
    findUnique.mockResolvedValue({ activeRunStartedAt: claimedAt });

    expect(await waitForRunEnd("conv_1", claimedAt, 100)).toBe(false);
  });
});
