const GENERIC = "The response failed. Your message is still here - retry it.";

// What to tell the user when a reply failed. The chat route answers with a
// sentence written for them (parseAgentError); anything else, such as a dropped
// connection or a platform error page, gets the generic line.
export function chatErrorNotice(error: Error): {
  text: string;
  // The fix is in Settings (a missing key), so retrying first is pointless.
  fixInSettings: boolean;
  // Only the connection failed, or the chat was still busy: the run goes on
  // without this page, and its reply settles the error when it turns up.
  replyMayArrive: boolean;
} {
  const reason = error.message.trim();
  const readable =
    reason.length > 0 &&
    reason.length <= 400 &&
    !/^[<{[]/.test(reason) &&
    !/failed to fetch|load failed|network ?error|connection was lost|input stream|internal server error|an error occurred/i.test(
      reason,
    );
  return readable
    ? {
        text: reason,
        fixInSettings: /\bin Settings\b/.test(reason),
        replyMayArrive: /still answering/i.test(reason),
      }
    : { text: GENERIC, fixInSettings: false, replyMayArrive: true };
}

// The pop-up for the same failure. Only the app's own limits (the 409 and 429
// in api/chat/route.ts) are reworded; anything else is the server's own
// sentence, such as a provider limiting the user's key, and is shown as it is.
export function chatErrorToast(error: Error): string {
  const reason = error.message;
  if (/still answering|\b409\b/i.test(reason)) {
    return "This chat is still answering. Wait for it to finish.";
  }
  if (/^too many requests - slow down/i.test(reason)) {
    return "You're sending messages too fast. Give it a moment.";
  }
  return reason.slice(0, 200) || "Message failed - try again";
}
