import { authClient } from "~/clients/auth/react";
import { showErrorToast } from "~/components/core/toast-notifications";
import { leavePage, setLeaving } from "~/lib/leave-page";

// Ends the session and leaves nothing of this person in the tab. Chats and
// agents sit in memory (the data cache, the router's kept pages, the stores),
// which only a real page load drops: after a router.push the next person to
// sign in here was shown them.
export async function logOut(): Promise<void> {
  // A request refused meanwhile would leave first, keeping the drafts.
  setLeaving(true);
  const result = await authClient.signOut().catch(() => null);
  if (!result || result.error) {
    setLeaving(false);
    showErrorToast(
      "Couldn't log you out. Check your connection and try again.",
    );
    return;
  }
  leaveSignedOut("/login");
}

export function leaveSignedOut(to: string): void {
  try {
    // Unsent drafts and the last message sent in each chat (chat-input.tsx).
    sessionStorage.clear();
  } catch {
    // Storage is blocked, so nothing was kept there.
  }
  leavePage(to);
}
