import { describe, expect, it } from "vitest";
import type { DynamicToolUIPart } from "ai";
import { parseScheduleResult } from "./schema";

function call(output: object, toolName = "schedule"): DynamicToolUIPart {
  return {
    type: "dynamic-tool",
    toolName,
    toolCallId: "t1",
    state: "output-available",
    input: {},
    output,
  };
}

const job = { jobId: "j1", expression: "0 8 * * *", prompt: "Summary" };

describe("parseScheduleResult", () => {
  it.each(["created", "updated", "paused", "resumed", "deleted"] as const)(
    "reads a %s result",
    (action) => {
      expect(parseScheduleResult(call({ [action]: true, ...job }))).toEqual({
        action,
        jobs: [{ ...job, timezone: undefined }],
      });
    },
  );

  it("reads a listing", () => {
    const parsed = parseScheduleResult(
      call({ jobs: [job, { ...job, jobId: "j2", timezone: "UTC" }] }),
    );
    expect(parsed?.action).toBe("list");
    expect(parsed?.jobs.map((j) => j.jobId)).toEqual(["j1", "j2"]);
  });

  it("leaves errors, old deletes, empty lists and other tools to the chip", () => {
    expect(parseScheduleResult(call({ error: "Job not found" }))).toBeNull();
    expect(
      parseScheduleResult(call({ deleted: true, jobId: "j1" })),
    ).toBeNull();
    expect(parseScheduleResult(call({ jobs: [] }))).toBeNull();
    expect(
      parseScheduleResult(call({ created: true, ...job }, "memory_save")),
    ).toBeNull();
  });
});
