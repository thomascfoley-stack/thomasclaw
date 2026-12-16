import { after } from "next/server";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { type MemoryOwner, MemoryOwnerGoneError } from "../owner";
import { ownConnection } from "./connection";
import { copyMemory } from "./copy";
import { peopleToCopyFor } from "./ledger";
import { errorName } from "./problems";

export const sleep = (ms: number) =>
  new Promise<void>((done) => setTimeout(done, ms).unref());

// After the answer is sent, or next to the caller outside of a request. Nobody
// waits for it, so it never throws.
export function inBackground(what: string, work: () => Promise<void>): void {
  const run = () =>
    work().catch((error: Error) => {
      // The account was deleted meanwhile: nobody is left to do it for.
      if (error instanceof MemoryOwnerGoneError) return;
      console.error(`[own-index] ${what} failed: ${errorName(error)}`);
    });
  try {
    after(run);
  } catch {
    void run();
  }
}

// Saves that follow each other at once are copied together, and a transaction
// they are in is over by then.
const SETTLE_MS = 1_000;
// What is left after this waits for the scheduled run.
const AFTER_SAVE_MS = 15_000;
// A copy that was asked for and never ran doesn't hold up the next for longer.
const FORGET_ASKED_MS = 60_000;

const askedAt = new Map<string, number>();
const running = new Map<string, Promise<void>>();

// One pass per person at a time in this process.
async function inTurn(
  instanceId: string,
  pass: () => Promise<void>,
): Promise<void> {
  const before = running.get(instanceId) ?? Promise.resolve();
  const mine = before.catch(() => undefined).then(pass);
  running.set(instanceId, mine);
  try {
    await mine;
  } finally {
    if (running.get(instanceId) === mine) running.delete(instanceId);
  }
}

// Something was saved or forgotten: their own HydraDB gets it in a moment, the
// newest first. Does nothing for a space, or without a key of their own.
export function copySoon({ instanceId }: MemoryOwner): void {
  if (!instanceId || isHydraConfigured()) return;
  const asked = askedAt.get(instanceId) ?? 0;
  if (Date.now() - asked < FORGET_ASKED_MS) return;
  askedAt.set(instanceId, Date.now());
  inBackground("copying", async () => {
    try {
      if (!(await ownConnection(instanceId))) return;
      await sleep(SETTLE_MS);
    } finally {
      askedAt.delete(instanceId);
    }
    await inTurn(instanceId, async () => {
      const until = Date.now() + AFTER_SAVE_MS;
      await copyMemory(instanceId, { until, newestFirst: true });
    });
  });
}

// The first copy, right after a key was saved.
const FIRST_COPY_MS = 60_000;
export function copyAll(instanceId: string): void {
  if (isHydraConfigured()) return;
  inBackground("the first copy", () =>
    inTurn(instanceId, async () => {
      await copyMemory(instanceId, { until: Date.now() + FIRST_COPY_MS });
    }),
  );
}

const AT_ONCE = 4;
const MAX_PEOPLE = 500;
const MIN_SHARE_MS = 5_000;
// So many in a row without an answer: it is down for everybody.
const MAX_DOWN = 3;

// What the passes after a save left undone, for everybody. Each gets an equal
// part of the time, and what one doesn't need goes to the next. Never throws.
export async function copyForEverybody(until: number): Promise<void> {
  if (isHydraConfigured()) return;
  try {
    const people = await peopleToCopyFor(MAX_PEOPLE);
    let down = 0;
    const work = async () => {
      while (down < MAX_DOWN) {
        const left = until - Date.now();
        const share = Math.max(
          MIN_SHARE_MS,
          (left * AT_ONCE) / Math.max(AT_ONCE, people.length),
        );
        const instanceId = left > 0 ? people.shift() : undefined;
        if (!instanceId) return;
        try {
          const problem = await copyMemory(instanceId, {
            until: Math.min(until, Date.now() + share),
          });
          down = problem === "down" ? down + 1 : 0;
        } catch (error) {
          if (error instanceof MemoryOwnerGoneError) continue;
          const name = errorName(error instanceof Error ? error : null);
          console.error(`[own-index] copying failed: ${name}`);
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
  } catch (error) {
    const name = errorName(error instanceof Error ? error : null);
    console.error(`[own-index] the scheduled copy failed: ${name}`);
  }
}
