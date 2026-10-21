import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

// Live proof against a real HydraDB, in a throwaway collection that is
// deleted afterwards. Skipped unless the owner opts in:
//
//   ASSISTANT_MEMORY_LIVE_PROOF=1 HYDRADB_API_KEY=... HYDRADB_DATABASE=... \
//     pnpm exec vitest run src/server/assistant/memory/live-proof.test.ts
//
// It prints the observed evidence (every recall's ids and texts, and the
// graph relations after the forget) so the result can be pasted into a PR.

const live =
  process.env.ASSISTANT_MEMORY_LIVE_PROOF === "1" &&
  !!process.env.HYDRADB_API_KEY &&
  !!process.env.HYDRADB_DATABASE;

const proofInstanceId = `proof_${randomUUID().replace(/-/g, "").slice(0, 12)}`;

vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: {
      findUnique: async () => ({ id: proofInstanceId }),
    },
    memoryBucket: {
      count: async () => 1,
      createMany: async () => ({ count: 0 }),
      findMany: async () => [{ slug: "general" }],
    },
    memory: { deleteMany: async () => ({ count: 0 }) },
  },
}));

import {
  hydraCollectionFor,
  hydraDeleteCollection,
} from "~/server/clients/hydradb";
import {
  correctAssistantMemory,
  forgetAssistantMemory,
  recallAssistantMemories,
  saveAssistantMemory,
} from "./memory-service";

const evidence: Record<string, unknown>[] = [];
function record(step: string, data: Record<string, unknown>) {
  evidence.push({ step, at: new Date().toISOString(), ...data });
}

async function until<T>(
  label: string,
  probe: () => Promise<T>,
  done: (value: T) => boolean,
  timeoutMs = 90_000,
): Promise<T> {
  const start = Date.now();
  let last = await probe();
  while (!done(last) && Date.now() - start < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    last = await probe();
  }
  record(label, { waitedMs: Date.now() - start, settled: done(last) });
  return last;
}

afterAll(async () => {
  if (!live) return;
  const deleted = await hydraDeleteCollection(
    hydraCollectionFor(proofInstanceId),
  ).catch((err: Error) => `cleanup failed: ${err.message}`);
  record("cleanup", {
    collection: hydraCollectionFor(proofInstanceId),
    deleted,
  });
  process.stdout.write(
    `\nASSISTANT MEMORY LIVE PROOF (${proofInstanceId})\n${JSON.stringify(evidence, null, 2)}\n`,
  );
});

describe.skipIf(!live)("Assistant memory against live HydraDB", () => {
  it("a correction and a forget are what the next recall sees, derived content included", async () => {
    const token = randomUUID().slice(0, 8);
    const first = `Proof ${token}: the courier prefers Tuesday deliveries`;
    const second = `Proof ${token}: the courier prefers Thursday deliveries`;
    const user = "proof_user";

    const saved = await saveAssistantMemory(user, { text: first });
    record("save", { id: saved.item.id, verification: saved.verification });

    const afterSave = await until(
      "recall-after-save",
      () => recallAssistantMemories(user, { query: first, limit: 10 }),
      (r) => r.items.some((i) => i.id === saved.item.id),
    );
    record("recall-after-save:items", {
      items: afterSave.items.map((i) => [
        i.id,
        i.text,
        i.provenance?.authorizedBy ?? null,
      ]),
    });
    expect(afterSave.items.some((i) => i.id === saved.item.id)).toBe(true);

    const corrected = await correctAssistantMemory(user, {
      id: saved.item.id,
      text: second,
      previousText: first,
      confirm: true,
    });
    record("correct", {
      id: corrected.item.id,
      verification: corrected.verification,
    });
    const afterCorrect = await until(
      "recall-after-correct",
      () =>
        recallAssistantMemories(user, {
          query: `Proof ${token} courier`,
          limit: 10,
        }),
      (r) =>
        r.items.some((i) => i.id === saved.item.id && i.text === second) &&
        !r.items.some((i) => i.text === first),
    );
    record("recall-after-correct:items", {
      items: afterCorrect.items.map((i) => [i.id, i.text]),
    });
    expect(afterCorrect.items.some((i) => i.text === first)).toBe(false);
    expect(
      afterCorrect.items.some(
        (i) => i.id === saved.item.id && i.text === second,
      ),
    ).toBe(true);

    const forgotten = await until(
      "forget",
      () =>
        forgetAssistantMemory(user, {
          id: saved.item.id,
          text: second,
          confirm: true,
        }).catch((err: Error & { code?: string }) => ({
          code: err.code,
          message: err.message,
        })),
      (r) => "forgotten" in r,
    );
    record("forget:result", { forgotten });
    expect("forgotten" in forgotten).toBe(true);

    const afterForget = await until(
      "recall-after-forget",
      () =>
        recallAssistantMemories(user, { query: `Proof ${token}`, limit: 10 }),
      (r) =>
        !r.items.some((i) => i.id === saved.item.id || i.text.includes(token)),
    );
    record("recall-after-forget:items", {
      items: afterForget.items.map((i) => [i.id, i.text]),
    });
    expect(afterForget.items.some((i) => i.id === saved.item.id)).toBe(false);
    expect(afterForget.items.some((i) => i.text.includes(token))).toBe(false);
  }, 300_000);
});
