import type { ItemKind } from "../items";
import { instanceOwner } from "../owner";
import { getItems } from "../read";
import { type Connection, ownConnection, recordProblem } from "./connection";
import { copyCounts, nextToSend, settle } from "./ledger";
import { checkAuth, type Problem, PROBLEM_WORDS, type Stop } from "./problems";
import { removeForgotten } from "./removals";
import { batchSize, sendItems } from "./upload";

// The longest one request may take.
export const REQUEST_MS = 20_000;

// Until HydraDB has taken anything, a few are enough to see that it doesn't.
const FIRST_BATCH = 10;

type Pass = {
  connection: Connection;
  // No request starts after this.
  until: number;
  newestFirst: boolean;
  // HydraDB has taken something from here, so what it refuses is wrong with
  // that item, and not with everything.
  trusted: boolean;
  copied: number;
};

// Copies what waits of one kind, and answers what stopped it, if anything did.
async function copyKind(pass: Pass, kind: ItemKind): Promise<Stop | null> {
  const { connection, until, newestFirst } = pass;
  const { instanceId } = connection;
  // Each once per pass, so that one without an answer doesn't go round.
  const tried: string[] = [];
  while (Date.now() < until) {
    const ids = await nextToSend(connection, kind, {
      limit: pass.trusted ? batchSize(kind) : FIRST_BATCH,
      newestFirst,
      skip: tried,
    });
    if (ids === null) return "replaced";
    if (ids.length === 0) return null;
    tried.push(...ids);
    const readAt = new Date();
    const items = await getItems(instanceOwner(instanceId), kind, ids);
    const { outcomes, problem } = await sendItems(
      connection,
      kind,
      items,
      REQUEST_MS,
      until,
    );
    const all = [...outcomes.values()];
    const copied = all.filter((outcome) => outcome === "copied").length;
    pass.copied += copied;
    pass.trusted ||= copied > 0;
    // Also the ones without an answer: they can be there, and forgotten here.
    const sent = items.map(({ id, updatedAt }) => {
      const outcome = outcomes.get(id) ?? "unsure";
      const doubtful = outcome === "refused" && !pass.trusted;
      return { id, updatedAt, outcome: doubtful ? "unsure" : outcome } as const;
    });
    if (!(await settle(connection, kind, sent, readAt))) return "replaced";
    if (problem) return problem;
    if (!pass.trusted && all.includes("refused")) return "refused";
  }
  return null;
}

async function run(pass: Pass, hasRemovals: boolean): Promise<Stop | null> {
  const { connection, until } = pass;
  return (
    (await checkAuth(connection.auth)) ??
    (hasRemovals
      ? await removeForgotten(connection, REQUEST_MS, until)
      : null) ??
    (await copyKind(pass, "memory")) ??
    (await copyKind(pass, "document"))
  );
}

// One pass over what a person's own HydraDB still has to get or to lose, until
// it is done or `until` is reached. Two at once only do some of it twice. What
// goes wrong is in Settings afterwards (memoryIndexError) and in the answer.
export async function copyMemory(
  instanceId: string,
  options: { until: number; newestFirst?: boolean },
): Promise<Problem | null> {
  const connection = await ownConnection(instanceId);
  if (!connection) return null;
  const { total, copied, refused, toRemove } = await copyCounts(instanceId);
  const nothingToDo = total === copied + refused && toRemove === 0;
  if (nothingToDo && !connection.problem) return null;

  const pass: Pass = {
    connection,
    until: options.until,
    newestFirst: options.newestFirst ?? false,
    trusted: copied > 0,
    copied: 0,
  };
  const stop = await run(pass, toRemove > 0);
  if (stop === "replaced") return null;
  // Asked to slow down halfway: it goes on next time.
  const problem = stop === "busy" && pass.copied > 0 ? null : stop;
  await recordProblem(connection, problem && PROBLEM_WORDS[problem]);
  return problem;
}
