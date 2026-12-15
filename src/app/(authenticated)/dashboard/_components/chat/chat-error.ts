const GENERIC = "The response failed. Your message is still here - retry it.";

// What to tell the user when a reply failed. The chat route answers with a
// sentence written for them (parseAgentError); anything else, such as a dropped
// connection or a platform error page, gets the generic line.
export function chatErrorNotice(error: Error): {
  text: string;
  // The fix is in Settings (a missing key), so retrying first is pointless.
  fixInSettings: boolean;
} {
  const reason = error.message.trim();
  const readable =
    reason.length > 0 &&
    reason.length <= 400 &&
    !/^[<{[]/.test(reason) &&
    !/failed to fetch|load failed|network ?error|internal server error|an error occurred/i.test(
      reason,
    );
  return readable
    ? { text: reason, fixInSettings: /\bin Settings\b/.test(reason) }
    : { text: GENERIC, fixInSettings: false };
}
