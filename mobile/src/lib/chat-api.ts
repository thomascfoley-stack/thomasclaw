// The chat route's explicit stop (POST /api/chat/stop): closing the stream
// alone doesn't stop a run, it keeps going server-side.
export async function stopRun(
  apiUrl: string,
  token: string,
  conversationId: string,
): Promise<void> {
  await fetch(`${apiUrl}/api/chat/stop`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ conversationId }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => undefined);
}

// Plain sentence for a failed chat send, matching the web chat's mapping.
export function chatErrorMessage(raw: string): string {
  if (/still answering|409/i.test(raw)) {
    return "Your Assistant is still answering. Wait for it to finish.";
  }
  if (/too many|rate|429/i.test(raw)) {
    return "You're sending messages too fast. Give it a moment.";
  }
  if (/unauthorized|401/i.test(raw))
    return "Your session ended. Sign in again.";
  if (/api key|precondition/i.test(raw)) {
    return "Add your model API key in Settings on the web to start chatting.";
  }
  return raw.slice(0, 200) || "Message failed. Try again.";
}
