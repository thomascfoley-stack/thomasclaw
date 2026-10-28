import {
  ruleVerdict,
  triage,
  type Complete,
  type TriageMessage,
  type TriagePerson,
} from "./triage";

export type SortedVerdict = "needs_you" | "can_wait" | "not_sorted";

export interface SortedMail {
  verdict: SortedVerdict;
  reason: string | null;
  // `rule:<id>`, `model:<id>`, `error` when the model failed, null when no
  // model was asked.
  decidedBy: string | null;
}

export interface MailSorter {
  complete: Complete;
  model: string;
}

export const UNSORTED_REASON = "Could not be sorted, so it is here to be safe.";

async function inParallel<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (let index = next++; index < items.length; index = next++)
        results[index] = await work(items[index]!);
    }),
  );
  return results;
}

// Rules always run. Without a sorter the rest is "not_sorted"; with one, a
// message the model could not sort in time is shown under needs you, never
// hidden under can wait.
export async function sortBriefMail(
  messages: readonly TriageMessage[],
  person: TriagePerson,
  sorter: MailSorter | null,
  options: { now: Date; perCallMs: number; totalMs: number },
): Promise<{
  results: SortedMail[];
  byRules: number;
  byModel: number;
  failed: number;
}> {
  const deadline = Date.now() + options.totalMs;
  const results = await inParallel(
    messages,
    8,
    async (message): Promise<SortedMail> => {
      const ruled = ruleVerdict(message);
      if (ruled) return ruled;
      if (!sorter)
        return { verdict: "not_sorted", reason: null, decidedBy: null };
      const remaining = Math.min(options.perCallMs, deadline - Date.now());
      if (remaining <= 0)
        return {
          verdict: "needs_you",
          reason: UNSORTED_REASON,
          decidedBy: "error",
        };
      try {
        return await triage(message, person, {
          complete: sorter.complete,
          model: sorter.model,
          now: options.now,
          signal: AbortSignal.timeout(remaining),
        });
      } catch {
        return {
          verdict: "needs_you",
          reason: UNSORTED_REASON,
          decidedBy: "error",
        };
      }
    },
  );
  return {
    results,
    byRules: results.filter((entry) => entry.decidedBy?.startsWith("rule:"))
      .length,
    byModel: results.filter((entry) => entry.decidedBy?.startsWith("model:"))
      .length,
    failed: results.filter((entry) => entry.decidedBy === "error").length,
  };
}
