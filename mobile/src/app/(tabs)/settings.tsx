import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { PrimaryButton } from "../../components/primary-button";
import { PushToggle } from "../../components/push-toggle";
import { clearPushToken, readPushToken } from "../../lib/secure-store";
import { trpc } from "../../lib/trpc";
import { useAuth } from "../../providers/auth-provider";
import { radius, spacing } from "../../theme/tokens";
import { useTheme } from "../../theme/use-theme";

export default function SettingsScreen() {
  const theme = useTheme();
  const { state, apiUrl, signOut } = useAuth();
  const unregister = trpc.assistant.devices.unregister.useMutation();
  const [signingOut, setSigningOut] = useState(false);
  const user = state.status === "signed-in" ? state.user : null;

  // Unregister this phone's push token first, while the session still works,
  // then revoke the session itself.
  const leave = async () => {
    setSigningOut(true);
    const pushToken = await readPushToken();
    if (pushToken) {
      await unregister.mutateAsync({ token: pushToken }).catch(() => undefined);
      await clearPushToken();
    }
    await signOut();
  };

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      style={{ backgroundColor: theme.background }}
    >
      <View
        style={[
          styles.card,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}
      >
        <Text style={[styles.heading, { color: theme.foreground }]}>
          Account
        </Text>
        <Text style={[styles.value, { color: theme.foreground }]}>
          {user ? `${user.name} · ${user.email}` : "Signed in"}
        </Text>
        <Text style={[styles.hint, { color: theme.mutedForeground }]}>
          Server: {apiUrl}
        </Text>
      </View>
      <View
        style={[
          styles.card,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}
      >
        <Text style={[styles.heading, { color: theme.foreground }]}>
          This phone
        </Text>
        <PushToggle />
      </View>
      <PrimaryButton
        label="Sign out"
        variant="destructive"
        loading={signingOut}
        onPress={() => void leave()}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.lg },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  heading: { fontSize: 18, fontWeight: "600" },
  value: { fontSize: 16 },
  hint: { fontSize: 14 },
});
