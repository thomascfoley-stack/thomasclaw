import { describe, expect, it } from "vitest";
import { HEARTBEAT_JOB_KIND } from "./agent-identity";
import {
  AGENT_RESTORE_DAYS,
  agentPurgeAt,
  agentPurgeCutoff,
  planAgentDelete,
  planAgentRestore,
} from "./agent-lifecycle";

const heartbeat = { id: "hb", kind: HEARTBEAT_JOB_KIND, enabled: true };
const running = { id: "t1", kind: "agent", enabled: true };
const paused = { id: "t2", kind: "agent", enabled: false };

describe("planAgentDelete", () => {
  it("pauses the heartbeat and every task by default, resuming only what ran", () => {
    expect(planAgentDelete([heartbeat, running, paused], "pause")).toEqual({
      pause: ["hb", "t1", "t2"],
      move: [],
      resumeOnRestore: ["hb", "t1"],
    });
  });

  it("moves the tasks and still pauses the heartbeat on a handoff", () => {
    expect(planAgentDelete([heartbeat, running, paused], "handoff")).toEqual({
      pause: ["hb"],
      move: ["t1", "t2"],
      resumeOnRestore: ["hb"],
    });
  });

  it("treats unassign like a handoff to no agent", () => {
    expect(planAgentDelete([running], "unassign")).toEqual({
      pause: [],
      move: ["t1"],
      resumeOnRestore: [],
    });
  });

  it("remembers nothing to resume when the heartbeat was already off", () => {
    const off = { ...heartbeat, enabled: false };
    expect(planAgentDelete([off], "pause").resumeOnRestore).toEqual([]);
  });
});

describe("planAgentRestore", () => {
  it("turns back on only the jobs the delete paused while running", () => {
    const now = [
      { ...heartbeat, enabled: false },
      { ...running, enabled: false },
      paused,
    ];
    expect(planAgentRestore(["hb", "t1"], now)).toEqual(["hb", "t1"]);
  });

  it("skips jobs that are gone, moved away or already on", () => {
    expect(planAgentRestore(["hb", "t1", "gone"], [running])).toEqual([]);
  });
});

describe("restore window", () => {
  it("purges 30 days after the delete", () => {
    const deletedAt = new Date("2026-11-10T12:00:00Z");
    expect(AGENT_RESTORE_DAYS).toBe(30);
    expect(agentPurgeAt(deletedAt).toISOString()).toBe(
      "2026-12-10T12:00:00.000Z",
    );
    expect(
      agentPurgeCutoff(new Date("2026-12-10T12:00:00Z")).toISOString(),
    ).toBe(deletedAt.toISOString());
  });
});
