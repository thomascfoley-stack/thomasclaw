import { StyleSheet, Text, View } from "react-native";
import { radius, spacing } from "../theme/tokens";
import { useTheme } from "../theme/use-theme";

interface NoticeProps {
  message: string;
  tone?: "info" | "error";
}

export function Notice({ message, tone = "info" }: NoticeProps) {
  const theme = useTheme();
  return (
    <View
      accessibilityRole={tone === "error" ? "alert" : "text"}
      style={[
        styles.box,
        { backgroundColor: theme.muted, borderColor: theme.border },
      ]}
    >
      <Text
        style={[
          styles.text,
          {
            color: tone === "error" ? theme.destructive : theme.mutedForeground,
          },
        ]}
      >
        {message}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  text: { fontSize: 14, lineHeight: 20 },
});
