import { describe, expect, it, vi } from "vitest";
import {
  decideSegmentEnd,
  MAX_RUN_SEGMENTS,
  SEGMENT_SOFT_MS,
  segmentStopConditions,
} from "./run-segments";

const base = {
  userStopped: false,
  budgetExpired: false,
  hadError: false,
  finishReason: null,
  completedSteps: 12,
  segment: 1,
  canResume: true,
} as const;

describe("decideSegmentEnd", () => {
  it("ends when the model finished on its own", () => {
    expect(decideSegmentEnd({ ...base, finishReason: "stop" }).kind).toBe(
      "done",
    );
  });

  it("continues when the budget cut the loop mid-task", () => {
    expect(decideSegmentEnd({ ...base, finishReason: "tool-calls" }).kind).toBe(
      "continue",
    );
    expect(decideSegmentEnd({ ...base, budgetExpired: true }).kind).toBe(
      "continue",
    );
  });

  it("never continues past a stop or an error", () => {
    expect(
      decideSegmentEnd({
        ...base,
        userStopped: true,
        finishReason: "tool-calls",
      }).kind,
    ).toBe("done");
    expect(
      decideSegmentEnd({ ...base, hadError: true, budgetExpired: true }).kind,
    ).toBe("done");
  });

  it("pauses instead of looping when a cut segment made no progress", () => {
    expect(
      decideSegmentEnd({ ...base, budgetExpired: true, completedSteps: 0 })
        .kind,
    ).toBe("stalled");
  });

  it("pauses instead of resuming blind in a chat with no history", () => {
    expect(
      decideSegmentEnd({
        ...base,
        finishReason: "tool-calls",
        canResume: false,
      }).kind,
    ).toBe("noHistory");
  });

  it("pauses once the chain is out of segments", () => {
    expect(
      decideSegmentEnd({
        ...base,
        finishReason: "tool-calls",
        segment: MAX_RUN_SEGMENTS,
      }).kind,
    ).toBe("cap");
  });
});

describe("segmentStopConditions", () => {
  it("stops starting new steps once the soft budget has elapsed", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000_000);
      const [, timeUp] = segmentStopConditions(Date.now());
      expect(await timeUp!({ steps: [] })).toBe(false);
      vi.setSystemTime(1_000_000 + SEGMENT_SOFT_MS);
      expect(await timeUp!({ steps: [] })).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
