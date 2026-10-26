// Shared helpers for the competitor dialogs: the aliases field is one
// comma-separated input; the schema takes an array.
export function splitAliases(raw: string): string[] {
  return raw
    .split(",")
    .map((a) => a.trim())
    .filter((a) => a.length > 0);
}

export function joinAliases(aliases: readonly string[]): string {
  return aliases.join(", ");
}
