// Limits every per-agent model call shares: a token cap across a run's
// steps and a small worker pool, so a team of agents never fans out into
// unbounded parallel calls.

type StepUsage = {
  usage: { inputTokens?: number | undefined; outputTokens?: number | undefined };
};

export function tokensUsed(steps: readonly StepUsage[]): number {
  return steps.reduce(
    (sum, step) =>
      sum + (step.usage.inputTokens ?? 0) + (step.usage.outputTokens ?? 0),
    0,
  );
}

// A stopWhen condition: no further step once the run has spent its cap. The
// step that crosses it still finishes, so a run spends at most the cap plus
// one step.
export function tokenCapReached(cap: number) {
  return ({ steps }: { steps: readonly StepUsage[] }): boolean =>
    tokensUsed(steps) >= cap;
}

// Runs task(item) for every item with at most `limit` in flight, in order.
// A task that throws yields its error in that slot; the others still run.
// Items not started by `deadlineAt` (epoch ms) resolve to "skipped".
export async function runPool<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>,
  deadlineAt = Number.POSITIVE_INFINITY,
  now: () => number = Date.now,
): Promise<Array<{ ok: true; value: R } | { ok: false; error: string } | "skipped">> {
  const results: Array<
    { ok: true; value: R } | { ok: false; error: string } | "skipped"
  > = items.map(() => "skipped");
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      if (now() >= deadlineAt) continue;
      try {
        results[index] = { ok: true, value: await task(items[index]!) };
      } catch (error) {
        results[index] = {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker),
  );
  return results;
}
