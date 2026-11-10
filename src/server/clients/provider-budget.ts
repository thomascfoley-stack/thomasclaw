// A wait budget for provider calls: each operation gets at most `perOpMs`
// inside an aggregate `totalMs`. A timed-out call may still finish at the
// provider, but its late result is dropped. No retries here.
export class ProviderDeadlineError extends Error {
  constructor() {
    super("provider_deadline");
    this.name = "ProviderDeadlineError";
  }
}

export function createProviderBudget(totalMs: number, perOpMs: number) {
  const deadline = Date.now() + totalMs;
  return async function bounded<T>(work: () => Promise<T>): Promise<T> {
    const remaining = Math.min(perOpMs, deadline - Date.now());
    if (remaining <= 0) throw new ProviderDeadlineError();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        work(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new ProviderDeadlineError()),
            remaining,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}
