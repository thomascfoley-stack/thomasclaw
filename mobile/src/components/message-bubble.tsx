import { StyleSheet, Text, View } from "react-native";
import {
  messageText,
  messageUsedTools,
  type ChatMessage,
} from "../lib/messages";
import { radius, spacing } from "../theme/tokens";
import { useTheme } from "../theme/use-theme";

// Model and source text is rendered as plain text: no markdown, links or
// images are interpreted.
export function MessageBubble({ message }: { message: ChatMessage }) {
  const theme = useTheme();
  const mine = message.role === "user";
  const text = messageText(message.parts);
  const working = !mine && messageUsedTools(message);

  return (
    <View style={[styles.row, mine ? styles.mine : styles.theirs]}>
      {working ? (
        <Text style={[styles.working, { color: theme.mutedForeground }]}>
          Working…
        </Text>
      ) : null}
      {text ? (
        <View
          style={[
            styles.bubble,
            {
              backgroundColor: mine ? theme.userBubble : theme.card,
              borderColor: theme.border,
            },
          ]}
        >
          <Text
            selectable
            style={[
              styles.text,
              { color: mine ? theme.userBubbleForeground : theme.foreground },
            ]}
          >
            {text}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { marginVertical: spacing.xs, maxWidth: "88%" },
  mine: { alignSelf: "flex-end", alignItems: "flex-end" },
  theirs: { alignSelf: "flex-start", alignItems: "flex-start" },
  bubble: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  text: { fontSize: 16, lineHeight: 22 },
  working: { fontSize: 13, marginBottom: spacing.xs },
});
