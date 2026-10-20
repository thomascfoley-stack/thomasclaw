// Composio and MCP tool calls don't take the run's abort signal, and the agent
// loop waits for an in-flight tool before it ends - so Stop hung until the
// call returned (a slow integration could hold it for minutes). Settle on
// abort instead: the run ends now and the abandoned call finishes in the
// background, its result discarded.
export function settleOnAbort<T>(
  work: PromiseLike<T> | T,
  signal: AbortSignal | undefined,
): Promise<T> {
  if (!signal) return Promise.resolve(work);
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve(work)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The run was stopped", "AbortError");
}
