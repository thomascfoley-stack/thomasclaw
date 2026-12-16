// Mirror of the server's run-staleness window: runs older than this are
// treated as dead even if the flag wasn't cleared (crashed function).
const RUN_STALE_MS = 5 * 60 * 1000;

export function runningNow(activeRunStartedAt: string | Date | null): boolean {
  if (!activeRunStartedAt) return false;
  return Date.now() - new Date(activeRunStartedAt).getTime() < RUN_STALE_MS;
}

// How often to look at the chat list again: closely while a chat has a run in
// the background, so spinners and replies show up by themselves, and once a
// minute otherwise, because a scheduled task can answer at any time.
export function conversationsPoll(
  conversations: { activeRunStartedAt: string | Date | null }[] | undefined,
): number {
  return conversations?.some((c) => runningNow(c.activeRunStartedAt))
    ? 4000
    : 60_000;
}
