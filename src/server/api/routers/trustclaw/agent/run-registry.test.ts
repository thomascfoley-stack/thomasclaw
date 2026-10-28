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
  isRunStopMarked,
  markRunEnded,
  markRunStopped,
  releaseLocalController,
  stopMarker,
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

describe("stop markers", () => {
  it("marks a live run's claim, conditional on that claim", async () => {
    const fresh = new Date(Date.now() - 10_000);
    findUnique.mockResolvedValue({ activeRunStartedAt: fresh });
    updateMany.mockResolvedValue({ count: 1 });

    expect(await markRunStopped("conv_1")).toEqual(stopMarker(fresh));
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "conv_1", activeRunStartedAt: fresh },
      data: { activeRunStartedAt: stopMarker(fresh) },
    });
  });

  it("follows a handoff that moved the claim in between", async () => {
    const first = new Date(Date.now() - 20_000);
    const next = new Date(Date.now() - 1_000);
    findUnique
      .mockResolvedValueOnce({ activeRunStartedAt: first })
      .mockResolvedValueOnce({ activeRunStartedAt: next });
    updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });

    expect(await markRunStopped("conv_1")).toEqual(stopMarker(next));
  });

  it("marks nothing when no run is live", async () => {
    findUnique.mockResolvedValue({ activeRunStartedAt: null });

    expect(await markRunStopped("conv_1")).toBeNull();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("lets a run see a stop on its own or its previous segment's claim", async () => {
    const previous = new Date("2026-10-20T11:59:00.000Z");
    findUnique.mockResolvedValue({ activeRunStartedAt: stopMarker(previous) });

    expect(await isRunStopMarked("conv_1", [claimedAt, previous])).toBe(true);
    expect(await isRunStopMarked("conv_1", [claimedAt])).toBe(false);
  });

  it("clears the stop marker along with the run's claim", async () => {
    updateMany.mockResolvedValue({ count: 1 });

    await markRunEnded("conv_1", claimedAt);

    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: "conv_1",
        activeRunStartedAt: { in: [claimedAt, stopMarker(claimedAt)] },
      },
      data: { activeRunStartedAt: null },
    });
  });
});
