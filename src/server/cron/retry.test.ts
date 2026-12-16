import { describe, expect, it } from "vitest";
import {
  AGENT_JOB_RETRIES,
  AGENT_JOB_RETRY_DELAY_MS,
  AUTO_PAUSE_THRESHOLD,
  agentJobFailureFlag,
  planCronFailure,
} from "./retry";

const now = new Date("2026-11-10T12:00:00Z");
const base = {
  enabled: true,
  consecutiveFailures: 0,
  retryAttempt: 0,
  retryable: true,
  now,
};

describe("planCronFailure", () => {
  it("retries an agent's job a few minutes later without counting the failure", () => {
    expect(planCronFailure(base)).toEqual({
      kind: "retry",
      retryAttempt: 1,
      retryAt: new Date(now.getTime() + AGENT_JOB_RETRY_DELAY_MS),
    });
    expect(planCronFailure({ ...base, retryAttempt: 1 })).toMatchObject({
      kind: "retry",
      retryAttempt: 2,
    });
  });

  it("counts the occurrence once when its retries run out", () => {
    expect(
      planCronFailure({ ...base, retryAttempt: AGENT_JOB_RETRIES }),
    ).toEqual({
      kind: "settle",
      consecutiveFailures: 1,
      autoPause: false,
      retried: AGENT_JOB_RETRIES,
    });
  });

  it("auto-pauses at the threshold only after the retries", () => {
    const failing = {
      ...base,
      consecutiveFailures: AUTO_PAUSE_THRESHOLD - 1,
    };
    expect(planCronFailure(failing).kind).toBe("retry");
    expect(
      planCronFailure({ ...failing, retryAttempt: AGENT_JOB_RETRIES }),
    ).toMatchObject({ kind: "settle", autoPause: true });
  });

  it("never retries a job without an agent, a manual run or a paused job", () => {
    expect(planCronFailure({ ...base, retryable: false })).toMatchObject({
      kind: "settle",
      consecutiveFailures: 1,
      retried: 0,
    });
    expect(
      planCronFailure({
        ...base,
        enabled: false,
        consecutiveFailures: AUTO_PAUSE_THRESHOLD,
      }),
    ).toMatchObject({ kind: "settle", autoPause: false });
  });
});

describe("agentJobFailureFlag", () => {
  it("names the task, the error and the retries", () => {
    const flag = agentJobFailureFlag({
      heartbeat: false,
      prompt: "Send me the morning\n   briefing",
      error: "Rate limit exceeded",
      retried: 2,
      autoPaused: false,
    });
    expect(flag.title).toBe("Task failed: Send me the morning briefing");
    expect(flag.detail).toContain("Error: Rate limit exceeded");
    expect(flag.detail).toContain("ran 3 times");
    expect(flag.detail).toContain("next scheduled time");
  });

  it("gives a paused job its own title so it isn't deduped into the failure", () => {
    const failed = agentJobFailureFlag({
      heartbeat: false,
      prompt: "Briefing",
      error: "x",
      retried: 2,
      autoPaused: false,
    });
    const paused = agentJobFailureFlag({
      heartbeat: false,
      prompt: "Briefing",
      error: "x",
      retried: 2,
      autoPaused: true,
    });
    expect(paused.title).not.toBe(failed.title);
    expect(paused.title).toContain("paused");
    expect(paused.detail).toContain("turn it back on");
    expect(paused.detail).toContain("Work panel");
  });

  it("points a paused heartbeat to Agent setup, where its switch is", () => {
    const { detail } = agentJobFailureFlag({
      heartbeat: true,
      prompt: "Heartbeat",
      error: "x",
      retried: 2,
      autoPaused: true,
    });
    expect(detail).toContain("Agent setup");
    expect(detail).not.toContain("Work panel");
  });

  it("doesn't promise another run of a one-time task", () => {
    const { detail } = agentJobFailureFlag({
      heartbeat: false,
      prompt: "Call Sam",
      error: "x",
      retried: 2,
      autoPaused: false,
      spent: true,
    });
    expect(detail).toContain("set to run once");
    expect(detail).not.toContain("next scheduled time");
  });

  it("names a heartbeat as such and keeps titles short", () => {
    expect(
      agentJobFailureFlag({
        heartbeat: true,
        prompt: "Heartbeat",
        error: "boom",
        retried: 0,
        autoPaused: false,
      }).title,
    ).toBe("Heartbeat check failed");
    const long = agentJobFailureFlag({
      heartbeat: false,
      prompt: "a".repeat(500),
      error: "e".repeat(5000),
      retried: 0,
      autoPaused: true,
    });
    expect(long.title.length).toBeLessThanOrEqual(140);
    expect(long.detail.length).toBeLessThan(1000);
    expect(long.detail).not.toContain("ran ");
  });
});
