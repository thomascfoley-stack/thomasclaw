import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useMemo, useState } from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  View,
} from "react-native";
import { chatErrorMessage, stopRun } from "../lib/chat-api";
import type { ChatMessage } from "../lib/messages";
import { spacing } from "../theme/tokens";
import { Composer } from "./composer";
import { MessageBubble } from "./message-bubble";
import { Notice } from "./notice";

interface ChatViewProps {
  apiUrl: string;
  token: string;
  conversationId: string;
  initialMessages: ChatMessage[];
}

// The web chat's stream (POST /api/chat, AI SDK UI message stream) over
// Expo's streaming fetch, which SDK 58 installs as the global fetch. The run
// lives on the server: leaving the screen doesn't stop it, Stop does.
export function ChatView({
  apiUrl,
  token,
  conversationId,
  initialMessages,
}: ChatViewProps) {
  const [sendError, setSendError] = useState<string | null>(null);

  const transport = useMemo(
    () =>
      new DefaultChatTransport<ChatMessage>({
        api: `${apiUrl}/api/chat`,
        headers: { Authorization: `Bearer ${token}` },
        body: { conversationId },
      }),
    [apiUrl, token, conversationId],
  );

  const chat = useChat<ChatMessage>({
    id: `assistant-${conversationId}`,
    transport,
    messages: initialMessages,
    experimental_throttle: 50,
    onError: (error) => setSendError(chatErrorMessage(error.message)),
  });

  const busy = chat.status === "submitted" || chat.status === "streaming";
  const newestFirst = useMemo(
    () => [...chat.messages].reverse(),
    [chat.messages],
  );

  const send = (text: string) => {
    setSendError(null);
    void chat.sendMessage({ text });
  };

  const stop = () => {
    void chat.stop();
    void stopRun(apiUrl, token, conversationId);
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.flex}
    >
      <FlatList
        contentContainerStyle={styles.list}
        data={newestFirst}
        inverted
        keyboardDismissMode="interactive"
        keyExtractor={(message) => message.id}
        renderItem={({ item }) => <MessageBubble message={item} />}
        style={styles.flex}
      />
      {sendError ? (
        <View style={styles.error}>
          <Notice message={sendError} tone="error" />
        </View>
      ) : null}
      <Composer busy={busy} onSend={send} onStop={stop} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { padding: spacing.md },
  error: { paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
});
