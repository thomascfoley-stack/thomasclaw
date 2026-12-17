import { describe, expect, it, vi } from "vitest";
import { inWorker, NoWorker } from "./in-worker";

interface Told {
  id: number;
  n: number;
}

// Stands in for a worker of the browser's.
class Stand {
  onmessage?: (event: MessageEvent) => void;
  onerror?: () => void;
  constructor(readonly answer: (told: Told, own: Stand) => void) {}
  postMessage(told: Told) {
    this.answer(told, this);
  }
}
const worker = (answer: Stand["answer"]) =>
  new Stand(answer) as object as Worker;
const say = (own: Stand, data: object) =>
  own.onmessage?.({ data } as MessageEvent);

describe("inWorker", () => {
  it("starts one worker, and gives everyone their own answer", async () => {
    const told: Told[] = [];
    const start = vi.fn(() =>
      worker((question, own) => {
        told.push(question);
        // The second one is answered first.
        if (told.length === 2) {
          for (const { id, n } of told.reverse())
            say(own, { id, twice: 2 * n });
        }
      }),
    );
    const ask = inWorker<{ n: number }, { twice: number }>(start);
    expect(start).not.toHaveBeenCalled();
    const answers = await Promise.all([ask({ n: 3 }), ask({ n: 4 })]);
    expect(answers.map(({ twice }) => twice)).toEqual([6, 8]);
    expect(start).toHaveBeenCalledOnce();
  });

  it("passes on what went wrong with one question", async () => {
    const ask = inWorker(() =>
      worker(({ id }, own) => say(own, { id, error: "too large" })),
    );
    await expect(ask({})).rejects.toThrow("too large");
    await expect(ask({})).rejects.not.toBeInstanceOf(NoWorker);
  });

  it("says when there can be no worker", async () => {
    const blocked = inWorker(() => {
      throw new Error("blocked");
    });
    await expect(blocked({})).rejects.toBeInstanceOf(NoWorker);

    const start = vi.fn(() => worker((_, own) => own.onerror?.()));
    const broken = inWorker(start);
    await expect(broken({})).rejects.toBeInstanceOf(NoWorker);
    await expect(broken({})).rejects.toBeInstanceOf(NoWorker);
    expect(start).toHaveBeenCalledOnce();
  });
});
