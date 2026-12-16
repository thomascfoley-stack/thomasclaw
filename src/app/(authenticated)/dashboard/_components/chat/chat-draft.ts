import { isLeaving } from "~/lib/leave-page";

// Drafts survive conversation switches (the composer remounts per chat).
// Session-scoped: a draft is work in progress, not something to resurrect
// days later. Logging out clears them, and so does somebody else signing in
// (session-watch.tsx).
function draftKey(conversationId: string): string {
  return `trustclaw-draft:${conversationId}`;
}

export function loadDraft(conversationId: string): string {
  if (typeof window === "undefined") return "";
  try {
    return sessionStorage.getItem(draftKey(conversationId)) ?? "";
  } catch {
    return "";
  }
}

function writeDraft(conversationId: string, value: string): void {
  try {
    if (value) sessionStorage.setItem(draftKey(conversationId), value);
    else sessionStorage.removeItem(draftKey(conversationId));
  } catch {
    // Storage full or unavailable (private mode) - drafts are best-effort.
  }
}

export function saveDraft(conversationId: string, value: string): void {
  // Would overwrite a message put back below, or outlive logging out.
  if (!isLeaving()) writeDraft(conversationId, value);
}

// Puts a message the server didn't take back, ahead of anything typed since,
// for the composer to show when the person returns.
export function returnToDraft(conversationId: string, text: string): void {
  const draft = loadDraft(conversationId);
  // Sent while the page was already leaving: the draft still holds it, or as
  // much of it as was typed by then.
  if (draft.startsWith(text)) return;
  writeDraft(
    conversationId,
    text.startsWith(draft) ? text : `${text}\n\n${draft}`,
  );
}
