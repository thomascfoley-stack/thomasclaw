import { authClient } from "~/clients/auth/react";
import { showErrorToast } from "~/components/core/toast-notifications";

// Ends the session and leaves nothing of this person in the tab. Chats and
// agents sit in memory (the data cache, the router's kept pages, the stores),
// which only a real page load drops: after a router.push the next person to
// sign in here was shown them.
export async function logOut(): Promise<void> {
  const result = await authClient.signOut().catch(() => null);
  if (!result || result.error) {
    showErrorToast(
      "Couldn't log you out. Check your connection and try again.",
    );
    return;
  }
  try {
    // Unsent drafts and the last message sent in each chat (chat-input.tsx).
    sessionStorage.clear();
  } catch {
    // Storage is blocked, so nothing was kept there.
  }
  // A browser may bring this very page back, as it was left, on Back.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) window.location.reload();
  });
  window.location.replace("/login");
}
