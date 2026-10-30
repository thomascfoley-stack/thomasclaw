// Every run reads and writes HydraDB memory unless the user explicitly said
// otherwise. Incognito is the standing switch; this is the per-request one:
// "answer without memory", "don't use your memory for this", "don't save
// this". Narrow on purpose - only an unmistakable instruction turns memory
// off, so "I don't remember this" or "fix the memory leak" never does.

const SUBJECT = String.raw`(?:your |the |my |any |all )?(?:hydra(?:db)? )?(?:memory|memories)`;
// "memory" must end the clause or lead into a connective, which keeps
// compound nouns ("memory leak", "memory usage") from matching.
const CLAUSE_END = String.raw`(?=\s*(?:$|[.,;:!?)]|(?:for|on|to|this|here|today|please|and|but|just|when|while|now)\b))`;

const OPT_OUT_PATTERNS = [
  new RegExp(
    String.raw`\b(?:do not|don't|dont|never)\s+(?:use|check|search|read|consult|pull from|look (?:at|in))\s+${SUBJECT}${CLAUSE_END}`,
    "i",
  ),
  new RegExp(
    String.raw`\bwithout\s+(?:using\s+|checking\s+|any\s+)?${SUBJECT}${CLAUSE_END}`,
    "i",
  ),
  new RegExp(String.raw`\b(?:ignore|skip)\s+${SUBJECT}${CLAUSE_END}`, "i"),
  // Imperative only (sentence start or "please"), so "I don't remember
  // this" stays a normal message.
  new RegExp(
    String.raw`(?:^|[.!?]\s+|\bplease\s+)(?:do not|don't|dont|never)\s+(?:remember|save|store|memori[sz]e)\s+(?:this|that|any of this|anything)\b`,
    "i",
  ),
];

export function memoryOptOut(text: string): boolean {
  const trimmed = text.trim();
  return OPT_OUT_PATTERNS.some((re) => re.test(trimmed));
}
