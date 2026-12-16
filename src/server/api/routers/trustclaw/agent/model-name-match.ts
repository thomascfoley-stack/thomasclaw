// Pure helpers for a model name typed by hand, against the ids its provider
// lists.

// Names a provider takes but leaves out of its list. OpenRouter: any model with
// a routing suffix ("kimi-k3:nitro"). xAI: a model without its date, or with
// "-latest" ("grok-4-latest" for "grok-4-0709"). Anthropic: a model without its
// date ("claude-haiku-4-5" for "claude-haiku-4-5-20251001").
export function isUnlistedName(
  provider: string,
  name: string,
  listed: readonly string[],
): boolean {
  const hasDated = (model: string) =>
    listed.some(
      (id) =>
        id.startsWith(model) && /^-\d{4,8}$/.test(id.slice(model.length)),
    );
  switch (provider) {
    case "openrouter": {
      const model = name.replace(/:(nitro|floor|online|exacto)$/, "");
      return model !== name && listed.includes(model);
    }
    case "xai": {
      const model = name.replace(/-latest$/, "");
      return hasDated(model) || (model !== name && listed.includes(model));
    }
    case "anthropic":
      return hasDated(name);
    default:
      return false;
  }
}

const MAX_TYPOS = 3;
const MAX_SUGGESTIONS = 3;

// The listed ids closest to a misspelled name, newest first, or none when
// nothing is close. Compared without what comes before the last slash, so
// "kimi-k3" finds "moonshotai/kimi-k3".
export function closestNames(
  name: string,
  listed: readonly string[],
): string[] {
  const typed = lastPart(name);
  const near = listed.map((id) => ({
    id,
    typos: editDistance(typed, lastPart(id)),
  }));
  const fewest = Math.min(...near.map((n) => n.typos));
  if (fewest > Math.min(MAX_TYPOS, typed.length / 3)) return [];
  return near
    .filter((n) => n.typos === fewest)
    .map((n) => n.id)
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
    .slice(0, MAX_SUGGESTIONS);
}

function lastPart(id: string): string {
  return id.slice(id.lastIndexOf("/") + 1).toLowerCase();
}

// Letters to add, drop or change to turn one into the other.
function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const swap = (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      next.push(Math.min(swap, (row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1));
    }
    row = next;
  }
  return row[b.length] ?? 0;
}
