import { useMemo } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { errorMessage } from "../lib/errors";
import { historyToMessages } from "../lib/messages";
import { trpc } from "../lib/trpc";
import { useTheme } from "../theme/use-theme";
import { spacing } from "../theme/tokens";
import { ChatView } from "./chat-view";
import { Notice } from "./notice";
import { PrimaryButton } from "./primary-button";

const HISTORY_LIMIT = 50;

interface AssistantThreadProps {
  apiUrl: string;
  token: string;
  conversationId: string;
}

export function AssistantThread({
  apiUrl,
  token,
  conversationId,
}: AssistantThreadProps) {
  const theme = useTheme();
  const history = trpc.trustclaw.getHistory.useQuery(
    { conversationId, limit: HISTORY_LIMIT },
    // Seeded once: the chat owns the message list after mount.
    { staleTime: Infinity, refetchOnWindowFocus: false },
  );
  const initialMessages = useMemo(
    () => historyToMessages(history.data?.messages ?? []),
    [history.data],
  );

  if (history.isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={theme.primary} />
      </View>
    );
  }
  if (history.error) {
    return (
      <View style={styles.padded}>
        <Notice message={errorMessage(history.error)} tone="error" />
        <PrimaryButton
          label="Try again"
          onPress={() => void history.refetch()}
        />
      </View>
    );
  }
  return (
    <ChatView
      apiUrl={apiUrl}
      token={token}
      conversationId={conversationId}
      initialMessages={initialMessages}
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  padded: { padding: spacing.lg, gap: spacing.md },
});
