import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { StyleSheet, Switch, Text, View } from "react-native";
import { errorMessage } from "../lib/errors";
import { registerForPush } from "../lib/push";
import {
  clearPushToken,
  readPushToken,
  writePushToken,
} from "../lib/secure-store";
import { trpc } from "../lib/trpc";
import { MIN_TOUCH, spacing } from "../theme/tokens";
import { useTheme } from "../theme/use-theme";
import { Notice } from "./notice";

export const PUSH_TOKEN_QUERY_KEY = ["local", "pushToken"] as const;

// Push carries only a short notice (for example "Your daily brief is
// ready"); the content stays in the app.
export function PushToggle() {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const stored = useQuery({
    queryKey: PUSH_TOKEN_QUERY_KEY,
    queryFn: readPushToken,
  });
  const register = trpc.assistant.devices.register.useMutation();
  const unregister = trpc.assistant.devices.unregister.useMutation();
  const [message, setMessage] = useState<{
    text: string;
    tone: "info" | "error";
  } | null>(null);

  const enabled = Boolean(stored.data);
  const busy = stored.isLoading || register.isPending || unregister.isPending;

  const toggle = async (next: boolean) => {
    setMessage(null);
    try {
      if (next) {
        const result = await registerForPush();
        if (result.kind === "unavailable") {
          setMessage({ text: result.message, tone: "error" });
          return;
        }
        await register.mutateAsync({
          token: result.token,
          platform: result.platform,
          ...(result.deviceName ? { deviceName: result.deviceName } : {}),
        });
        await writePushToken(result.token);
        setMessage({
          text: "Notifications are on for this phone.",
          tone: "info",
        });
      } else if (stored.data) {
        await unregister.mutateAsync({ token: stored.data });
        await clearPushToken();
      }
    } catch (error) {
      setMessage({ text: errorMessage(error), tone: "error" });
    } finally {
      await queryClient.invalidateQueries({ queryKey: PUSH_TOKEN_QUERY_KEY });
    }
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <Text style={[styles.label, { color: theme.foreground }]}>
          Notifications
        </Text>
        <Switch
          accessibilityLabel="Notifications"
          disabled={busy}
          onValueChange={(next) => void toggle(next)}
          trackColor={{ true: theme.primary, false: theme.border }}
          value={enabled}
        />
      </View>
      {message ? <Notice message={message.text} tone={message.tone} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  row: {
    minHeight: MIN_TOUCH,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  label: { fontSize: 16 },
});
