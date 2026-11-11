import { describe, expect, it } from "vitest";
import { runPool, tokenCapReached, tokensUsed } from "./bounded";

const step = (input: number, output: number) => ({
  usage: { inputTokens: input, outputTokens: output },
});

describe("tokenCapReached", () => {
  it("stops once the steps have spent the cap", () => {
    const stop = tokenCapReached(10_000);
    expect(stop({ steps: [] })).toBe(false);
    expect(stop({ steps: [step(4_000, 500)] })).toBe(false);
    expect(stop({ steps: [step(4_000, 500), step(5_000, 600)] })).toBe(true);
  });

  it("counts missing usage as zero", () => {
    expect(tokensUsed([{ usage: {} }, step(10, 5)])).toBe(15);
  });
});

describe("runPool", () => {
  it("never runs more than the limit at once and keeps order", async () => {
    let running = 0;
    let peak = 0;
    const results = await runPool([1, 2, 3, 4, 5], 2, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      return n * 10;
    });
    expect(peak).toBe(2);
    expect(results).toEqual([10, 20, 30, 40, 50].map((value) => ({ ok: true, value })));
  });

  it("keeps a failed task's error in its slot and runs the rest", async () => {
    const results = await runPool([1, 2, 3], 3, (n) =>
      n === 2 ? Promise.reject(new Error("boom")) : Promise.resolve(n),
    );
    expect(results).toEqual([
      { ok: true, value: 1 },
      { ok: false, error: "boom" },
      { ok: true, value: 3 },
    ]);
  });

  it("skips items not started by the deadline", async () => {
    let clock = 0;
    const results = await runPool(
      ["a", "b", "c"],
      1,
      (item) => {
        clock += 10;
        return Promise.resolve(item);
      },
      15,
      () => clock,
    );
    expect(results).toEqual([
      { ok: true, value: "a" },
      { ok: true, value: "b" },
      "skipped",
    ]);
  });
});
