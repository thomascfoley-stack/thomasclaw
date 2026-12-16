"use client";

import { useEffect } from "react";
import { authClient } from "~/clients/auth/react";
import { leaveForLogin, leavePage } from "~/lib/leave-page";

const OWNER_KEY = "trustclaw-tab-user";

interface SessionWatchProps {
  // Who this page was made for.
  userId: string;
}

// Logging out in one tab leaves the others showing that person's chats. The
// auth client asks for the session again each time a tab comes back into view;
// a page whose person is no longer signed in here then goes.
export function SessionWatch({ userId }: SessionWatchProps) {
  const { data, isPending, error } = authClient.useSession();
  const signedInAs = data?.user.id;

  useEffect(() => {
    try {
      // Drafts stay in the tab when a session runs out, for the same person to
      // come back to. Anyone else starts without them, also after a log-out: a
      // message refused just then is put back once the tab was emptied.
      if (sessionStorage.getItem(OWNER_KEY) !== userId) sessionStorage.clear();
      sessionStorage.setItem(OWNER_KEY, userId);
    } catch {
      // Storage is blocked, so there are no drafts either.
    }
  }, [userId]);

  useEffect(() => {
    // No answer says nothing about who is signed in.
    if (isPending || error) return;
    if (!signedInAs) leaveForLogin();
    else if (signedInAs !== userId) leavePage("/dashboard");
  }, [isPending, error, signedInAs, userId]);

  return null;
}
