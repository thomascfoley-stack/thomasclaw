import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { notificationPath } from "../lib/push-path";

// A tapped notification opens the screen it names, and only the app's own
// paths (push-path.ts).
export function NotificationRouting({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const response = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (!enabled || !response) return;
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) {
      return;
    }
    const path = notificationPath(response.notification.request.content.data);
    if (path === "/brief") router.navigate("/brief");
    else if (path === "/settings") router.navigate("/settings");
    else if (path === "/") router.navigate("/");
  }, [enabled, response, router]);

  return null;
}
