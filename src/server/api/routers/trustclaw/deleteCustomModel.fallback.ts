// What an agent moves to when the model it runs on is deleted. Null means the
// default Claude model: the choice when Claude has a key, and all that is left
// when nothing else has one. `others` is oldest first; the newest wins.
export function modelAfterDelete<Model extends { hasKey: boolean }>(
  others: Model[],
  claudeHasKey: boolean,
): Model | null {
  if (claudeHasKey) return null;
  return others.filter((model) => model.hasKey).at(-1) ?? null;
}
