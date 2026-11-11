import { describe, expect, it } from "vitest";
import { SEGMENT_NOTICES } from "../run-segments";
import {
  HANDOFF_RESULT_MAX,
  HANDOFF_STALE_MS,
  HANDOFF_TITLE_MAX,
  decideHandoffStep,
  handoffIsStale,
  handoffTitle,
  isHandoffStatus,
  isOpenHandoff,
  renderHandoffReport,
  runCanDelegate,
} from "./handoff";

const ordinary = {
  consult: false,
  heartbeat: false,
  handoff: false,
  assistantThread: false,
  incognito: false,
};

describe("runCanDelegate", () => {
  it("lets an ordinary run hand work over", () => {
    expect(runCanDelegate(ordinary)).toBe(true);
  });

  it.each(["consult", "heartbeat", "handoff", "assistantThread", "incognito"])(
    "never in a %s run",
    (kind) => {
      expect(runCanDelegate({ ...ordinary, [kind]: true })).toBe(false);
    },
  );
});

describe("handoff status", () => {
  it("counts only queued and running as open", () => {
    expect(isOpenHandoff("queued")).toBe(true);
    expect(isOpenHandoff("running")).toBe(true);
    expect(isOpenHandoff("done")).toBe(false);
    expect(isOpenHandoff("failed")).toBe(false);
    expect(isOpenHandoff("stopped")).toBe(false);
  });

  it("rejects a status it doesn't know", () => {
    expect(isHandoffStatus("done")).toBe(true);
    expect(isHandoffStatus("cancelled")).toBe(false);
  });

  it("calls an open handoff stale only once nothing touched it for the window", () => {
    const now = new Date("2026-11-10T12:00:00Z");
    const touched = (msAgo: number) => new Date(now.getTime() - msAgo);
    expect(
      handoffIsStale(
        { status: "running", updatedAt: touched(HANDOFF_STALE_MS + 1) },
        now,
      ),
    ).toBe(true);
    expect(
      handoffIsStale(
        { status: "running", updatedAt: touched(HANDOFF_STALE_MS - 1) },
        now,
      ),
    ).toBe(false);
    expect(
      handoffIsStale(
        { status: "done", updatedAt: touched(HANDOFF_STALE_MS * 10) },
        now,
      ),
    ).toBe(false);
  });
});

describe("handoffTitle", () => {
  it("uses the given title, else the brief's first line, bounded", () => {
    expect(handoffTitle("  Chase   Acme ", "ignored")).toBe("Chase Acme");
    expect(handoffTitle(undefined, "Chase the invoice\nDetails follow")).toBe(
      "Chase the invoice",
    );
    expect(handoffTitle("", "x".repeat(500)).length).toBe(HANDOFF_TITLE_MAX);
    expect(handoffTitle(undefined, "   ")).toBe("Handoff");
  });
});

describe("decideHandoffStep", () => {
  const segment = (
    over: Partial<Parameters<typeof decideHandoffStep>[0]>,
  ): Parameters<typeof decideHandoffStep>[0] => ({
    end: { kind: "done" },
    errorMessage: null,
    stopped: false,
    text: "Sent the reminder.",
    ...over,
  });

  it("finishes a completed run with its report", () => {
    expect(decideHandoffStep(segment({}))).toEqual({
      kind: "finish",
      outcome: { status: "done", summary: "Sent the reminder." },
    });
  });

  it("bounds a long report and names an empty one", () => {
    const long = decideHandoffStep(segment({ text: "y".repeat(9000) }));
    expect(long).toMatchObject({ outcome: { status: "done" } });
    if (long.kind === "finish" && long.outcome.status === "done") {
      expect(long.outcome.summary.length).toBe(HANDOFF_RESULT_MAX);
    }
    expect(decideHandoffStep(segment({ text: "  " }))).toEqual({
      kind: "finish",
      outcome: { status: "done", summary: "Finished without a written report." },
    });
  });

  it("keeps going only when the segment was cut mid-task", () => {
    expect(decideHandoffStep(segment({ end: { kind: "continue" } }))).toEqual({
      kind: "continue",
    });
  });

  it("treats a stop as stopped and an error as failed, before anything else", () => {
    expect(
      decideHandoffStep(segment({ stopped: true, end: { kind: "continue" } })),
    ).toEqual({ kind: "finish", outcome: { status: "stopped" } });
    expect(decideHandoffStep(segment({ errorMessage: "No key" }))).toEqual({
      kind: "finish",
      outcome: { status: "failed", error: "No key" },
    });
  });

  it.each(["cap", "stalled", "noHistory"] as const)(
    "fails a chain that ends unfinished (%s)",
    (kind) => {
      expect(decideHandoffStep(segment({ end: { kind } }))).toEqual({
        kind: "finish",
        outcome: { status: "failed", error: SEGMENT_NOTICES[kind] },
      });
    },
  );
});

describe("renderHandoffReport", () => {
  const base = { agent: "Finance", title: "Chase Acme" };

  it("says who finished what, with the result", () => {
    expect(
      renderHandoffReport({
        ...base,
        outcome: { status: "done", summary: "Paid on the 3rd." },
      }),
    ).toBe('**Finance finished the handoff "Chase Acme".**\n\nPaid on the 3rd.');
  });

  it("never reads as done when it failed or was stopped", () => {
    const failed = renderHandoffReport({
      ...base,
      outcome: { status: "failed", error: "Gmail isn't connected." },
    });
    expect(failed).toContain("couldn't finish");
    expect(failed).toContain("Gmail isn't connected.");
    expect(
      renderHandoffReport({ ...base, outcome: { status: "stopped" } }),
    ).toContain("was stopped");
  });
});
