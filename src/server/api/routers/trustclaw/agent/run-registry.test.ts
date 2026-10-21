import { beforeEach, describe, expect, it, vi } from "vitest";

const findUnique = vi.hoisted(() => vi.fn());
const updateMany = vi.hoisted(() => vi.fn());
vi.mock("~/server/clients/db", () => ({
  db: { conversation: { findUnique, updateMany } },
}));

import {
  abortRun,
  handOffRun,
  isRunActiveHere,
  releaseLocalController,
  waitForRunEnd,
} from "./run-registry";

const claimedAt = new Date("2026-10-20T12:00:00.000Z");

beforeEach(() => {
  findUnique.mockReset();
  updateMany.mockReset();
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

describe("handOffRun", () => {
  it("re-stamps the claim only while the handing-off segment holds it", async () => {
    updateMany.mockResolvedValue({ count: 1 });

    const next = await handOffRun("conv_handoff", claimedAt);

    expect(next).not.toBeNull();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "conv_handoff", activeRunStartedAt: claimedAt },
      data: { activeRunStartedAt: next!.claimedAt },
    });
    expect(isRunActiveHere("conv_handoff")).toBe(true);
    abortRun("conv_handoff");
  });

  it("refuses when the claim moved on (stopped or taken over)", async () => {
    updateMany.mockResolvedValue({ count: 0 });

    expect(await handOffRun("conv_gone", claimedAt)).toBeNull();
    expect(isRunActiveHere("conv_gone")).toBe(false);
  });

  it("lets the old segment let go without dropping the new one's controller", async () => {
    updateMany.mockResolvedValue({ count: 1 });
    const first = await handOffRun("conv_same_process", claimedAt);
    const second = await handOffRun("conv_same_process", first!.claimedAt);

    releaseLocalController("conv_same_process", first!.controller);
    expect(isRunActiveHere("conv_same_process")).toBe(true);

    releaseLocalController("conv_same_process", second!.controller);
    expect(isRunActiveHere("conv_same_process")).toBe(false);
  });
});
