import { useEffect } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AssistantThread } from "../../components/assistant-thread";
import { Notice } from "../../components/notice";
import { PrimaryButton } from "../../components/primary-button";
import { errorMessage } from "../../lib/errors";
import { trpc } from "../../lib/trpc";
import { useAuth } from "../../providers/auth-provider";
import { spacing } from "../../theme/tokens";
import { useTheme } from "../../theme/use-theme";

// The one Assistant thread, shared with the web app, Telegram and WhatsApp.
export default function AssistantScreen() {
  const theme = useTheme();
  const { state, apiUrl } = useAuth();
  const ensure = trpc.assistant.thread.ensure.useMutation();
  const { mutate, isIdle } = ensure;

  // Find-or-create the thread once per mount; a failure waits for Retry.
  useEffect(() => {
    if (isIdle) mutate();
  }, [isIdle, mutate]);

  const token = state.status === "signed-in" ? state.token : null;

  return (
    <SafeAreaView
      edges={["top"]}
      style={[styles.safe, { backgroundColor: theme.background }]}
    >
      <Text
        style={[
          styles.title,
          { color: theme.foreground, borderBottomColor: theme.border },
        ]}
      >
        Assistant
      </Text>
      {ensure.error ? (
        <View style={styles.padded}>
          <Notice message={errorMessage(ensure.error)} tone="error" />
          <PrimaryButton label="Try again" onPress={() => ensure.reset()} />
        </View>
      ) : ensure.data && token ? (
        <AssistantThread
          apiUrl={apiUrl}
          token={token}
          conversationId={ensure.data.conversationId}
        />
      ) : (
        <View style={styles.center}>
          <ActivityIndicator color={theme.primary} />
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  title: {
    fontSize: 17,
    fontWeight: "600",
    textAlign: "center",
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  padded: { padding: spacing.lg, gap: spacing.md },
});
