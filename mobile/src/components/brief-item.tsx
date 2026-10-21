import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { openableSourceUrl } from "../lib/brief-format";
import { MIN_TOUCH, spacing } from "../theme/tokens";
import { useTheme } from "../theme/use-theme";

interface BriefItemProps {
  title: string;
  detail: string;
  url: string | null;
}

// Source text (subjects, senders, event titles) is untrusted and shown as
// plain text only.
export function BriefItem({ title, detail, url }: BriefItemProps) {
  const theme = useTheme();
  const href = openableSourceUrl(url);
  const body = (
    <View style={styles.text}>
      <Text
        numberOfLines={2}
        style={[styles.title, { color: theme.foreground }]}
      >
        {title || "(no title)"}
      </Text>
      <Text
        numberOfLines={1}
        style={[styles.detail, { color: theme.mutedForeground }]}
      >
        {detail}
      </Text>
    </View>
  );
  if (!href) return <View style={styles.row}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityHint="Opens the source in your browser"
      onPress={() => void Linking.openURL(href)}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MIN_TOUCH,
    paddingVertical: spacing.sm,
    justifyContent: "center",
  },
  text: { gap: 2 },
  title: { fontSize: 16, fontWeight: "500" },
  detail: { fontSize: 14 },
});
