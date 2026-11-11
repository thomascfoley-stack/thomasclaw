import { describe, expect, it } from "vitest";
import { HEARTBEAT_OK } from "~/server/api/routers/trustclaw/agent/agent-identity";
import type { ThreadEvent } from "./corrections";
import {
  computeScorecard,
  describeStats,
  hadActivity,
  scorecardScore,
  type ScorecardInput,
} from "./scorecard";

const at = (iso: string) => new Date(iso);
const user = (iso: string, text: string, source = "web"): ThreadEvent => ({
  role: "user",
  at: at(iso),
  text,
  source,
});
const reply = (iso: string, regenerated = false): ThreadEvent => ({
  role: "assistant",
  at: at(iso),
  regenerated,
});

const empty: ScorecardInput = {
  timezone: "America/Los_Angeles",
  runs: [],
  flagsRaised: [],
  flagsCleared: [],
  openFlags: 0,
  thread: [],
};

describe("computeScorecard", () => {
  const input: ScorecardInput = {
    ...empty,
    runs: [
      { heartbeat: false, status: "succeeded", resultText: "Sent the digest" },
      { heartbeat: false, status: "failed", resultText: null },
      { heartbeat: false, status: "running", resultText: null },
      { heartbeat: true, status: "succeeded", resultText: HEARTBEAT_OK },
      { heartbeat: true, status: "succeeded", resultText: `${HEARTBEAT_OK}.` },
      { heartbeat: true, status: "succeeded", resultText: "Flagged the late invoice." },
      { heartbeat: true, status: "failed", resultText: null },
    ],
    flagsRaised: [
      { createdAt: at("2026-11-10T17:00:00Z"), resolvedAt: null },
      { createdAt: at("2026-11-11T17:00:00Z"), resolvedAt: at("2026-11-11T19:00:00Z") },
    ],
    flagsCleared: [
      { createdAt: at("2026-11-11T17:00:00Z"), resolvedAt: at("2026-11-11T19:00:00Z") },
      { createdAt: at("2026-11-03T17:00:00Z"), resolvedAt: at("2026-11-10T03:00:00Z") },
      { createdAt: at("2026-11-12T10:00:00Z"), resolvedAt: at("2026-11-12T16:00:00Z") },
    ],
    openFlags: 1,
    thread: [
      user("2026-11-10T17:00:00Z", "Draft the Acme reply"),
      reply("2026-11-10T17:01:00Z"),
      user("2026-11-10T17:05:00Z", "No, that's the wrong contact"),
      reply("2026-11-10T17:06:00Z"),
      reply("2026-11-10T17:08:00Z", true),
      user("2026-11-12T18:00:00Z", "<scheduled-task>\nSend the digest\n</scheduled-task>", "cron"),
      reply("2026-11-12T18:01:00Z"),
      // Late Thursday in Los Angeles: still the 12th there.
      user("2026-11-13T06:00:00Z", "Thanks, looks good"),
      user(
        "2026-11-13T07:00:00Z",
        '<agent-message from="Max">\nWhat did Acme say?\n</agent-message>',
      ),
    ],
  };
  const stats = computeScorecard(input);

  it("splits runs into tasks and heartbeats, ignoring ones still running", () => {
    expect(stats.tasks).toEqual({ runs: 2, failed: 1 });
    expect(stats.heartbeats).toEqual({ runs: 4, found: 1, quiet: 2, failed: 1 });
  });

  it("counts flags and the median time the user took to clear them", () => {
    expect(stats.flags).toEqual({
      raised: 2,
      cleared: 3,
      open: 1,
      medianHoursToClear: 6,
    });
  });

  it("counts only the user's own turns, by local day", () => {
    expect(stats.work).toEqual({ userMessages: 3, replies: 4, activeDays: 2 });
  });

  it("counts corrections and regenerations", () => {
    expect(stats.corrections).toEqual({ corrected: 1, regenerated: 1 });
  });

  it("derives reliability and acceptance", () => {
    expect(stats.reliability).toBe(0.67);
    expect(stats.acceptance).toBe(0.5);
    expect(scorecardScore(stats)).toBe(59);
  });

  it("describes the week in plain lines", () => {
    const text = describeStats(stats);
    expect(text).toContain("Scheduled tasks: 2 runs, 1 failed.");
    expect(text).toContain("median 6 h to clear");
    expect(text).toContain("pushed back 1 times and asked for 1 replies again");
    expect(text).toContain("Reliability 67%, acceptance 50%.");
  });
});

describe("scorecard edges", () => {
  it("has nothing to score and no activity for an idle week", () => {
    const stats = computeScorecard(empty);
    expect(stats.reliability).toBeNull();
    expect(stats.acceptance).toBeNull();
    expect(stats.flags.medianHoursToClear).toBeNull();
    expect(scorecardScore(stats)).toBeNull();
    expect(hadActivity(stats)).toBe(false);
  });

  it("scores on reliability alone when the user never wrote", () => {
    const stats = computeScorecard({
      ...empty,
      runs: [
        { heartbeat: true, status: "succeeded", resultText: HEARTBEAT_OK },
        { heartbeat: true, status: "succeeded", resultText: HEARTBEAT_OK },
      ],
      thread: [reply("2026-11-10T17:01:00Z")],
    });
    expect(stats.acceptance).toBeNull();
    expect(scorecardScore(stats)).toBe(100);
    expect(hadActivity(stats)).toBe(true);
  });

  it("never lets acceptance go below zero", () => {
    const stats = computeScorecard({
      ...empty,
      thread: [
        user("2026-11-10T17:00:00Z", "Write it"),
        reply("2026-11-10T17:01:00Z", true),
        user("2026-11-10T17:02:00Z", "Wrong, try again"),
      ],
    });
    expect(stats.acceptance).toBe(0);
  });

  it("counts a flag cleared this week even when an earlier week raised it", () => {
    const stats = computeScorecard({
      ...empty,
      flagsCleared: [
        { createdAt: at("2026-11-01T10:00:00Z"), resolvedAt: at("2026-11-11T10:00:00Z") },
      ],
    });
    expect(stats.flags.cleared).toBe(1);
    expect(stats.flags.medianHoursToClear).toBe(240);
    expect(hadActivity(stats)).toBe(true);
  });
});
