import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { radius, spacing } from "../theme/tokens";
import { useTheme } from "../theme/use-theme";

interface BriefSectionProps {
  title: string;
  status: "ready" | "partial" | "unavailable";
  notice: string | null;
  empty: string;
  count: number;
  children: ReactNode;
}

export function BriefSection({
  title,
  status,
  notice,
  empty,
  count,
  children,
}: BriefSectionProps) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.card, borderColor: theme.border },
      ]}
    >
      <Text style={[styles.title, { color: theme.foreground }]}>{title}</Text>
      {notice ? (
        <Text style={[styles.notice, { color: theme.mutedForeground }]}>
          {notice}
        </Text>
      ) : null}
      {status === "unavailable" ? (
        <Text style={[styles.notice, { color: theme.destructive }]}>
          This source couldn't be read. It may not be empty.
        </Text>
      ) : count === 0 ? (
        <Text style={[styles.notice, { color: theme.mutedForeground }]}>
          {empty}
        </Text>
      ) : (
        children
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.xs,
  },
  title: { fontSize: 18, fontWeight: "600", marginBottom: spacing.xs },
  notice: { fontSize: 14, lineHeight: 20 },
});
