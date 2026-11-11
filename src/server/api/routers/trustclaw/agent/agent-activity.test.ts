import { describe, expect, it } from "vitest";
import { HEARTBEAT_JOB_KIND, HEARTBEAT_OK } from "./agent-identity";
import { describeAgentRun } from "./agent-activity";

const heartbeatJob = { kind: HEARTBEAT_JOB_KIND, prompt: "Heartbeat" };
const taskJob = {
  kind: "agent",
  prompt: "Every weekday at 7,\nsend me a briefing",
};

describe("describeAgentRun", () => {
  it("shows a quiet heartbeat as checked, nothing needed", () => {
    expect(
      describeAgentRun({
        status: "succeeded",
        error: null,
        resultText: `${HEARTBEAT_OK}.`,
        job: heartbeatJob,
      }),
    ).toEqual({
      heartbeat: true,
      job: "Heartbeat",
      outcome: "quiet",
      summary: "Checked, nothing needed",
    });
  });

  it("shows what a heartbeat found", () => {
    expect(
      describeAgentRun({
        status: "succeeded",
        error: null,
        resultText: "Flagged the DJ reply.",
        job: heartbeatJob,
      }),
    ).toMatchObject({ outcome: "reported", summary: "Flagged the DJ reply." });
  });

  it("labels a task by its prompt and keeps its result short", () => {
    const run = describeAgentRun({
      status: "succeeded",
      error: null,
      resultText: `Done. ${"x".repeat(1000)}`,
      job: taskJob,
    });
    expect(run.job).toBe("Every weekday at 7, send me a briefing");
    expect(run.outcome).toBe("done");
    expect(run.summary?.length).toBeLessThanOrEqual(240);
  });

  it("shows a failure's error and a running run without a summary", () => {
    expect(
      describeAgentRun({
        status: "failed",
        error: "Rate limit exceeded",
        resultText: null,
        job: taskJob,
      }),
    ).toMatchObject({ outcome: "failed", summary: "Rate limit exceeded" });
    expect(
      describeAgentRun({
        status: "running",
        error: null,
        resultText: null,
        job: heartbeatJob,
      }),
    ).toMatchObject({ outcome: "running", summary: null });
  });
});
