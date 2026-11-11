interface Orderable {
  id: string;
  title: string;
  agentOrder: number | null;
}

// Placed agents first, in the user's order; never-placed ones after, by name.
export function sortAgents<T extends Orderable>(agents: T[]): T[] {
  return [...agents].sort(
    (a, b) =>
      (a.agentOrder ?? Number.MAX_SAFE_INTEGER) -
        (b.agentOrder ?? Number.MAX_SAFE_INTEGER) ||
      a.title.localeCompare(b.title),
  );
}

// The agents in the order of `ids`; any the list doesn't name keep their
// place after it.
export function applyOrder<T extends Orderable>(
  agents: T[],
  ids: string[],
): T[] {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const listed = new Set(ids);
  return [
    ...ids.flatMap((id) => byId.get(id) ?? []),
    ...agents.filter((agent) => !listed.has(agent.id)),
  ];
}

// `ids` with one id moved a step up (-1) or down (1); null at either end.
export function moveAgent(
  ids: string[],
  id: string,
  step: -1 | 1,
): string[] | null {
  const from = ids.indexOf(id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}
