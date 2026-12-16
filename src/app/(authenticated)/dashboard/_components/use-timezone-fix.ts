"use client";

import { useEffect } from "react";
import { trpc } from "~/clients/trpc";
import { browserTimezone } from "./browser-timezone";

const checkedKey = (userId: string) => `trustclaw-timezone-checked:${userId}`;

// Accounts used to start on UTC and stay there, so "every day at 8am" ran at
// the wrong hour. The first time this browser sees an account that is still on
// UTC, the account takes the browser's zone. Only that once: from then on UTC
// is the person's own choice in Settings. Existing schedules keep their zone.
export function useTimezoneFix(): void {
  const utils = trpc.useUtils();
  const { data } = trpc.trustclaw.getInstance.useQuery();
  const { mutateAsync } = trpc.trustclaw.updateSettings.useMutation();
  const userId = data?.instance?.userId;
  const saved = data?.timezone;

  useEffect(() => {
    if (!userId || !saved) return;
    const key = checkedKey(userId);
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
    } catch {
      return; // It couldn't be remembered, and would undo a choice of UTC.
    }
    const timezone = browserTimezone();
    if (saved !== "UTC" || !timezone) return;
    void mutateAsync({ timezone })
      .then(() => utils.trustclaw.getInstance.invalidate())
      // Nobody asked for this, so a failure is left for the next visit.
      .catch(() => localStorage.removeItem(key));
  }, [userId, saved, mutateAsync, utils]);
}
