// A house slot that follows a model line ("DeepSeek Flash", "Kimi flagship")
// serves the newest id in it. `line` matches the line's ids exactly, with the
// dotted version as its first capture group - anchored, so dated snapshots,
// -exp/-preview builds and :batch variants never match. The pinned id is
// always a candidate, so a missing or partial catalog never downgrades a slot.
export function newestInLine(
  pinned: string,
  line: RegExp,
  available: readonly string[],
): string {
  let best = pinned;
  let bestVersion = lineVersion(pinned, line) ?? [];
  for (const id of available) {
    const version = lineVersion(id, line);
    if (version && compareVersions(version, bestVersion) > 0) {
      best = id;
      bestVersion = version;
    }
  }
  return best;
}

// A provider drops a model it has retired from its list, and calls to it then
// fail. The slot serves the family's newest listed model instead, so agents
// saved on the old one keep answering. An empty list means it couldn't be
// read, not that everything is gone.
export function replaceRetired(
  model: string,
  family: RegExp,
  available: readonly string[],
): string {
  if (available.length === 0 || available.includes(model)) return model;
  const [first, ...rest] = available.filter((id) => family.test(id));
  return first ? newestInLine(first, family, rest) : model;
}

function lineVersion(id: string, line: RegExp): number[] | null {
  const version = line.exec(id)?.[1];
  return version ? version.split(".").map(Number) : null;
}

function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

const BRAND_WORDS: Record<string, string> = {
  deepseek: "DeepSeek",
  kimi: "Kimi",
  gpt: "GPT",
  gemini: "Gemini",
};

// Display name from a provider model id: "deepseek/deepseek-v4.1-flash" ->
// "DeepSeek V4.1 Flash", "kimi-k2.7-code-highspeed" -> "Kimi K2.7 Code
// Highspeed", "openai/gpt-5.4-mini" -> "GPT 5.4 Mini".
export function houseModelLabel(providerModelId: string): string {
  const bare = providerModelId.slice(providerModelId.lastIndexOf("/") + 1);
  return bare
    .split("-")
    .map(
      (word) =>
        BRAND_WORDS[word] ??
        (/^[vk]\d/.test(word)
          ? word.toUpperCase()
          : word.charAt(0).toUpperCase() + word.slice(1)),
    )
    .join(" ");
}
