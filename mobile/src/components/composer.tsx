import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { MIN_TOUCH, radius, spacing } from "../theme/tokens";
import { useTheme } from "../theme/use-theme";

// Well under the chat route's 32,000-character cap.
const MAX_CHARS = 8_000;

interface ComposerProps {
  busy: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}

export function Composer({ busy, onSend, onStop }: ComposerProps) {
  const theme = useTheme();
  const [text, setText] = useState("");
  const canSend = !busy && text.trim().length > 0;

  const send = () => {
    if (!canSend) return;
    onSend(text.trim());
    setText("");
  };

  return (
    <View
      style={[
        styles.bar,
        { borderTopColor: theme.border, backgroundColor: theme.background },
      ]}
    >
      <TextInput
        accessibilityLabel="Message"
        multiline
        maxLength={MAX_CHARS}
        onChangeText={setText}
        placeholder="Message your Assistant"
        placeholderTextColor={theme.mutedForeground}
        style={[
          styles.input,
          {
            color: theme.foreground,
            backgroundColor: theme.muted,
            borderColor: theme.border,
          },
        ]}
        value={text}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={busy ? "Stop" : "Send"}
        disabled={!busy && !canSend}
        onPress={busy ? onStop : send}
        style={({ pressed }) => [
          styles.action,
          {
            backgroundColor: busy ? theme.muted : theme.primary,
            opacity: !busy && !canSend ? 0.5 : pressed ? 0.8 : 1,
          },
        ]}
      >
        <Text
          style={[
            styles.actionLabel,
            { color: busy ? theme.foreground : theme.primaryForeground },
          ]}
        >
          {busy ? "Stop" : "Send"}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: spacing.sm,
    padding: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    minHeight: MIN_TOUCH,
    maxHeight: 140,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    fontSize: 16,
  },
  action: {
    minHeight: MIN_TOUCH,
    minWidth: 64,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
  },
  actionLabel: { fontSize: 16, fontWeight: "600" },
});
