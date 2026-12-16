import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MemoryClient } from "./owner";

// Each open transaction is a database connection taken.
const pool = vi.hoisted(() => ({ open: 0, most: 0 }));
vi.mock("~/server/clients/db", () => ({
  db: {
    $transaction: async <T>(run: (tx: MemoryClient) => Promise<T>) => {
      pool.most = Math.max(pool.most, ++pool.open);
      try {
        await new Promise((done) => setTimeout(done, 1));
        return await run({
          $executeRaw: () => Promise.resolve(1),
        } as unknown as MemoryClient);
      } finally {
        pool.open--;
      }
    },
  },
}));

import { withOwnerLocked } from "./owner";

beforeEach(() => {
  pool.most = 0;
});

describe("writes that arrive at once", () => {
  it("take one connection for one owner, in the order they came", async () => {
    const order: number[] = [];
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) =>
        withOwnerLocked({ instanceId: "ann" }, undefined, () => {
          order.push(i);
          return i === 3
            ? Promise.reject(new Error("no room"))
            : Promise.resolve(i);
        }),
      ),
    );
    expect(pool.most).toBe(1);
    expect(order).toEqual(Array.from({ length: 20 }, (_, i) => i));
    // One that fails doesn't stop the ones behind it.
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  });

  it("don't wait for another owner's", async () => {
    await Promise.all(
      ["ann", "bob", "cleo"].map((instanceId) =>
        withOwnerLocked({ instanceId }, undefined, () => Promise.resolve()),
      ),
    );
    expect(pool.most).toBe(3);
  });
});
