import { describe, expect, it } from "vitest";
import { parseFindingChunkId, ultraSessionKey } from "./finding-id";

describe("parseFindingChunkId", () => {
  it("reads a chunk id", () => {
    expect(parseFindingChunkId("f_run42_3_p1_chunk_0000")).toEqual({
      run: "run42",
      worker: 3,
      pass: 1,
    });
    expect(parseFindingChunkId("f_run42_12_p2_chunk_0017")).toEqual({
      run: "run42",
      worker: 12,
      pass: 2,
    });
  });

  it("reads a finding id without the chunk suffix", () => {
    expect(parseFindingChunkId("f_run42_0_p2")).toEqual({
      run: "run42",
      worker: 0,
      pass: 2,
    });
  });

  it("keeps hyphens in the run id", () => {
    expect(
      parseFindingChunkId("f_2026-11-13-pricing-a1b2_7_p1_chunk_0003"),
    ).toEqual({ run: "2026-11-13-pricing-a1b2", worker: 7, pass: 1 });
  });

  it("returns null for ids from other sources", () => {
    for (const id of [
      undefined,
      null,
      "",
      "turn_abc123_chunk_0000",
      "asrc_0123456789abcdef0123456789abcdef",
      "run_run42",
      "f_run42_3",
      "f_run42_3_p3",
      "f_run42_x_p1",
      "f_run_42_3_p1",
      "xf_run42_3_p1",
      "f_run42_3_p1_chunk_",
      "f_run42_3_p1_extra",
    ]) {
      expect(parseFindingChunkId(id)).toBeNull();
    }
  });

  it("names a session by run and worker", () => {
    expect(ultraSessionKey({ run: "a-b", worker: 4, pass: 2 })).toBe("a-b:4");
  });
});
