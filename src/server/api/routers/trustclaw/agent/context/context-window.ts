// Claude presets stay at 200K (on the user's key or the company's). Custom
// (BYO) models are ASSUMED to be 200K too - if a smaller-window model is
// added, compaction may trigger late. Map specific custom ids here if that
// becomes a problem.
const CONTEXT_WINDOW = 200_000;

// Models whose window differs from the 200K default, by the start of their id:
// assuming 200K for a smaller-window model makes compaction fire too late and
// the provider 400s on long chats. Best-effort published values; lower if a
// provider rejects long contexts.
const MODEL_CONTEXT_WINDOWS: readonly [prefix: string, tokens: number][] = [
  // DeepSeek V4 and Kimi K3 advertise 1M, Kimi K2.x 262,144; stay conservative
  // so compaction fires well before the provider's real ceiling.
  ["deepseek/", 256_000],
  ["moonshot/", 256_000],
  // The company slots (agent/company-models.ts) follow their lines, so the
  // window is per line, not per release. The GPT-5 lines take at least 272K of
  // input and the Gemini Flash lines advertise 1M; stay at 256K under both.
  ["company/", 256_000],
];

export function getContextWindow(modelId: string): number {
  return (
    MODEL_CONTEXT_WINDOWS.find(([prefix]) => modelId.startsWith(prefix))?.[1] ??
    CONTEXT_WINDOW
  );
}
